// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ParsedSubtitles } from '../protocol.ts';
import type { SessionOptions } from '../session.ts';
import type { SourceInfo } from '../protocol.ts';

/** A stand-in for VideoSession: records what the player asks of it and picks by language as the real one does. */
const sessions: FakeSession[] = [];
class FakeSession {
  sources: { info: SourceInfo; load: () => Promise<ParsedSubtitles> }[] = [];
  selected: { subtitles?: string; translation?: string } = {};
  searched: string[] = [];
  destroyed = false;
  overlay = { setAppearance: vi.fn() };
  constructor(readonly options: SessionOptions) {
    sessions.push(this);
  }
  addSource(info: Omit<SourceInfo, 'id'> & { id?: string }, load: () => Promise<ParsedSubtitles>, peek = false): string {
    const id = info.id ?? `s${this.sources.length + 1}`;
    const source = { info: { ...info, id } as SourceInfo, load };
    this.sources.push(source);
    // As the real session does: a track with no language is read at once, and a failure is listed.
    if (peek && !info.lang) load().catch((e: Error) => (source.info = { ...source.info, error: e.message }));
    if (!this.selected.subtitles && info.lang === this.options.settings.targetLang) this.selected.subtitles = id;
    return id;
  }
  async select(role: 'subtitles' | 'translation', id: string) {
    this.selected[role] = id;
  }
  async loadParsed(role: 'subtitles' | 'translation', label: string) {
    const id = this.addSource({ label, origin: 'file' }, async () => ({ cues: [], format: 'srt' }));
    this.selected[role] = id;
  }
  async handle() {
    return this.state();
  }
  async noSubtitlesFound(language: string) {
    this.searched.push(language);
  }
  state() {
    return { title: this.options.title(), pageUrl: '', sources: this.sources.map((s) => s.info), ...this.selected, offsetMs: 0, translationOffsetMs: 0 };
  }
  destroy() {
    this.destroyed = true;
  }
}

const read = vi.fn(async (request: { type: string; name: string }): Promise<ParsedSubtitles> => {
  if (request.name.includes('broken')) throw new Error('not a subtitle file');
  // A file whose name gives no language is guessed from its text: these are French.
  return { cues: [{ startMs: 0, endMs: 1000, text: 'x' }], format: 'srt', lang: request.name.includes('unknown') ? 'fr' : undefined };
});

vi.mock('../session.ts', () => ({ VideoSession: FakeSession, toBase64: async () => 'AAAA' }));
vi.mock('../protocol.ts', () => ({ send: (request: { type: string; name: string }) => read(request) }));
vi.mock('../overlay/i18n.ts', () => ({ languageNameOf: (code: string) => ({ de: 'German' })[code] ?? code }));

const { LocalPlayer, guessFromFileName } = await import('./player.ts');

const settings = { enabled: true, targetLang: 'de', nativeLang: 'en', showTranslation: true, retention: 0.9, newPerDay: 10 } as never;
const file = (name: string) => new File(['1\n00:00:00,000 --> 00:00:01,000\nx\n'], name);
const settle = () => new Promise((r) => setTimeout(r, 20));

/** jsdom's text track list cannot be listened to or added to; this one can. */
class Tracks extends EventTarget {
  items: Partial<TextTrack>[] = [];
  [Symbol.iterator]() {
    return this.items[Symbol.iterator]();
  }
  add(track: Partial<TextTrack>) {
    this.items.push(track);
    this.dispatchEvent(new Event('addtrack'));
  }
}

let video: HTMLVideoElement;
let tracks: Tracks;
beforeEach(() => {
  sessions.length = 0;
  read.mockClear();
  video = document.createElement('video');
  tracks = new Tracks();
  Object.defineProperty(video, 'textTracks', { value: tracks });
});
afterEach(() => vi.useRealTimers());

describe('a local video’s session', () => {
  it('gives cards the file’s name as their source, and remembers timing under it', () => {
    const player = new LocalPlayer({ video, mount: document.createElement('div'), fileName: 'Show.S01E02.1080p.mkv', subtitles: [], settings });
    const options = sessions[0]!.options;
    expect(options.source!()).toEqual({ site: 'local', id: 'local:Show.S01E02.1080p.mkv', title: 'Show.S01E02.1080p.mkv', url: '' });
    expect(options.titleKey).toBe('local:Show.S01E02.1080p.mkv');
    expect(options.title()).toBe('Show.S01E02.1080p.mkv');
    expect(options.guess!()).toMatchObject({ title: 'Show', season: 1, episode: 2 });
    player.destroy();
    expect(sessions[0]!.destroyed).toBe(true);
  });

  it('guesses the title to search for from the file name', () => {
    expect(guessFromFileName('Dark.S02E05.German.1080p.WEB.x264.mkv')).toEqual({ title: 'Dark', season: 2, episode: 5 });
    expect(guessFromFileName('Lola_rennt_1998_German_DVDRip.mp4')).toEqual({ title: 'Lola rennt', year: 1998 });
    expect(guessFromFileName('Die.Welle.1080p.BluRay.x264-GROUP.mkv')).toEqual({ title: 'Die Welle' });
    expect(guessFromFileName('[SubsPlease] Frieren - 07 (1080p) [ABCD1234].mkv')).toEqual({ title: 'Frieren', season: 1, episode: 7 });
    expect(guessFromFileName('holiday.mp4')).toEqual({ title: 'holiday' });
  });

  it('offers the files best first, so the plain German file wins over the signs-only one', async () => {
    new LocalPlayer({
      video,
      mount: document.createElement('div'),
      fileName: 'Show.S01E02.mkv',
      subtitles: [
        { file: file('Show.S01E02.de.forced.srt'), lang: 'de' },
        { file: file('Show.S01E02.en.srt'), lang: 'en' },
        { file: file('Show.S01E02.de.srt'), lang: 'de' },
      ],
      settings,
    });
    await settle();
    const session = sessions[0]!;
    expect(session.sources.map((s) => s.info.label)).toEqual(['Show.S01E02.de.srt', 'Show.S01E02.en.srt', 'Show.S01E02.de.forced.srt']);
    expect(session.state().subtitles).toBe('s1');
    // The translation line is filled after every file was read.
    expect(session.state().translation).toBe('s2');
    expect(session.searched).toEqual([]);
  });

  it('shows a file in another language rather than nothing, lists a broken one with its error', async () => {
    new LocalPlayer({ video, mount: document.createElement('div'), fileName: 'film.mp4', subtitles: [{ file: file('film.unknown.srt') }, { file: file('film.broken.srt') }], settings });
    await settle();
    const session = sessions[0]!;
    expect(session.sources.map((s) => [s.info.label, s.info.lang, s.info.error])).toEqual([
      ['film.broken.srt', undefined, 'not a subtitle file'],
      ['film.unknown.srt', 'fr', undefined],
    ]);
    await expect(session.sources[0]!.load()).rejects.toThrow('not a subtitle file');
    expect(session.state().subtitles).toBe('s2');
  });

  it('looks online when no subtitles came with the file', async () => {
    vi.useFakeTimers();
    new LocalPlayer({ video, mount: document.createElement('div'), fileName: 'film.mp4', subtitles: [], settings });
    await vi.advanceTimersByTimeAsync(2000);
    expect(sessions[0]!.searched).toEqual(['German']);
  });

  it('offers the file’s own text tracks, timed to the video, and hides the browser’s drawing of them', async () => {
    const player = new LocalPlayer({ video, mount: document.createElement('div'), fileName: 'film.mkv', subtitles: [], settings, trackLabel: (n) => `Track ${n} in the file` });
    const cue = { startTime: 1, endTime: 2.5, text: '<i>Hallo</i> &amp; tschüss' };
    const embedded: Partial<TextTrack> = { kind: 'subtitles', label: '', language: 'de', mode: 'showing', cues: [cue] as unknown as TextTrackCueList };
    tracks.add(embedded);
    tracks.add({ kind: 'metadata', label: 'chapters', language: '', mode: 'hidden' });
    const session = sessions[0]!;
    expect(session.sources.map((s) => s.info)).toEqual([{ id: 't0', label: 'Track 1 in the file', lang: 'de', origin: 'page' }]);
    expect(embedded.mode).toBe('hidden');
    expect(await session.sources[0]!.load()).toEqual({ cues: [{ startMs: 1000, endMs: 2500, text: 'Hallo & tschüss' }], format: 'texttrack', lang: 'de' });
    player.destroy();
    expect(embedded.mode).toBe('showing');
  });

  it('loads a file picked for a role as the learner’s choice', async () => {
    const player = new LocalPlayer({ video, mount: document.createElement('div'), fileName: 'film.mp4', subtitles: [], settings });
    expect(await player.loadFile('translation', file('film.en.srt'))).toBe(1);
    expect(sessions[0]!.state().translation).toBe('s1');
    await player.addFile(file('later.unknown.srt'));
    expect(sessions[0]!.sources.at(-1)!.info).toMatchObject({ label: 'later.unknown.srt', lang: 'fr', origin: 'file' });
    await expect(player.addFile(file('x.broken.srt'))).rejects.toThrow();
  });
});
