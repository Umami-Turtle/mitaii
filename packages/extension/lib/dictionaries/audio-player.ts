/**
 * Word audio in the word panel (DICT-09): which sound the play button plays, what the menu next to it
 * lists, and what the panel says about it. Runs in the page (content scripts); recordings are found by
 * the background (`audio:find`), the computer voice is `speak.ts`'s.
 *
 * The play button plays the first source in the learner's order that has the word. Recordings the
 * pack lists for the entry play at once, before the search answers; the search fills the menu and the
 * credit (who recorded it, the licence) while the sound plays. A computer voice is always labelled as
 * one. When recordings are off, the panel says so and offers to turn them on (one click), rather than
 * saying none exist.
 */
import { t } from '../i18n/core.ts';
import { callModule } from '../modules/types.ts';
import { commonsClip, entryAudioFiles } from './audio.ts';
import { activeSources, DEFAULT_WORD_AUDIO, loadWordAudio, ONLINE_SOURCES, type WordAudioSettings } from './audio-settings.ts';
import type { AudioClip, AudioFound, AudioSourceId, CommonsCredit } from './audio-types.ts';
import { speak, warmVoice, type PlayResult, type SpeakOptions } from './speak.ts';

export { entryAudioFiles };

/** What is shown under the play button. */
export type AudioLine =
  | { kind: 'clip'; clip: AudioClip }
  | { kind: 'voice'; label: string }
  | { kind: 'loading' }
  | { kind: 'none'; online: boolean }
  /** The computer voice was asked for (from the menu) and this device has none for the language. */
  | { kind: 'noVoice' }
  | { kind: 'blocked' }
  /** Turning recordings on failed (storage full, extension reloaded): say so rather than do nothing. */
  | { kind: 'enableFailed' };

/** One item of the menu. */
export type AudioChoice = { kind: 'clip'; clip: AudioClip } | { kind: 'voice' };

export interface WordAudioDeps {
  find?: (request: { lang: string; term: string; reading?: string; files: string[] }) => Promise<AudioFound>;
  credits?: (files: string[]) => Promise<CommonsCredit[]>;
  enable?: () => Promise<unknown>;
  settings?: () => Promise<WordAudioSettings>;
  voice?: (lang: string, text: string, options?: SpeakOptions) => Promise<PlayResult>;
  /** Loads the built-in voice ahead of use (`warmVoice`). */
  warm?: (lang: string) => Promise<void>;
  /** Starts playing a URL; rejects when the page or the file will not play. */
  playUrl?: (url: string) => Promise<void>;
}

let playing: HTMLAudioElement | undefined;

function playInPage(url: string): Promise<void> {
  playing?.pause();
  const audio = new Audio(url);
  playing = audio;
  return audio.play();
}

/** Region names in the interface language (`at` → Austria). */
function regionName(code: string): string {
  try {
    return new Intl.DisplayNames([document.documentElement.lang || navigator.language || 'en'], { type: 'region' }).of(code.toUpperCase()) ?? code;
  } catch {
    return code;
  }
}

export const sourceName = (id: AudioSourceId): string => t(`audio.source.${id}`);

/** The credit line for a recording: who, which licence, where from (CC BY and BY-SA ask for all three). */
export function clipLabel(clip: AudioClip): string {
  const source = clip.name ?? sourceName(clip.source);
  const where = clip.region ? `${source} (${t('audio.region', { region: regionName(clip.region) })})` : source;
  if (clip.kind === 'sentence' && clip.text) {
    const credit = clip.author ? t('audio.recordingBy', { author: clip.author, license: clip.license ?? '?', source: where }) : t('audio.recording', { source: where });
    return `${t('audio.sentence', { text: clip.text })} — ${credit}`;
  }
  if (clip.author && clip.license) return t('audio.recordingBy', { author: clip.author, license: clip.license, source: where });
  if (clip.author) return t('audio.recordingByNoLicense', { author: clip.author, source: where });
  return t('audio.recording', { source: where });
}

/** One word's audio in one panel. `onChange` redraws the panel. */
export class WordAudio {
  line: AudioLine | undefined;
  menuOpen = false;
  /** Clips found so far, in the learner's order (bundled ones first until the search answers). */
  clips: AudioClip[];
  found: AudioFound | undefined;
  settings: WordAudioSettings = DEFAULT_WORD_AUDIO;
  busy = false;
  /** Why the computer voice did not speak (no voice, and where to download one; or the built-in voice's error). */
  voiceNote: string | undefined;
  private warming = false;
  /** The play button was used: from then on the panel offers to turn recordings on when they are off. */
  tried = false;
  private searching: Promise<AudioFound> | undefined;
  private readonly deps: Required<WordAudioDeps>;
  private readonly files: string[];

  constructor(
    readonly lang: string,
    readonly term: string,
    readonly reading: string | undefined,
    files: string[],
    private readonly onChange: () => void,
    deps: WordAudioDeps = {},
  ) {
    this.files = files;
    this.clips = files.map((f) => commonsClip(f, 'wiktionary'));
    this.deps = {
      find: deps.find ?? ((request) => callModule<AudioFound>({ type: 'audio:find', ...request })),
      credits: deps.credits ?? ((list) => callModule<CommonsCredit[]>({ type: 'audio:credits', files: list })),
      enable: deps.enable ?? (() => callModule({ type: 'audio:enable' })),
      settings: deps.settings ?? loadWordAudio,
      voice: deps.voice ?? speak,
      warm: deps.warm ?? ((lang) => warmVoice(lang)),
      playUrl: deps.playUrl ?? playInPage,
    };
  }

  /**
   * The pinned panel opened: when the computer voice is what the play button will use (no recording can
   * play before it), the built-in voice starts loading now, so the first word plays sooner (Kokoro takes
   * about 2 s to load). `warmVoice` itself skips it when the device's own voice will speak.
   */
  async warm(): Promise<void> {
    if (this.warming) return;
    this.warming = true;
    const settings = await this.deps.settings().catch(() => DEFAULT_WORD_AUDIO);
    const order = activeSources(settings);
    const at = order.indexOf('voice');
    if (at < 0) return;
    const recordingFirst = order.slice(0, at).some((id) => (id === 'custom' ? settings.custom.length > 0 : id !== 'tatoeba' && settings.online));
    if (recordingFirst) return;
    await this.deps.warm(this.lang).catch(() => {});
  }

  /** The pack lists a recording of this word (so the offer can say one exists). */
  get hasBundled(): boolean {
    return this.files.length > 0;
  }

  /** Recordings are off, and the learner has tried to play: offer to turn them on. */
  get offer(): boolean {
    return this.tried && !this.busy && !this.settings.online;
  }

  /** Menu items: every recording, then the computer voice, in the learner's order. */
  choices(): AudioChoice[] {
    const order = activeSources(this.settings);
    const items: AudioChoice[] = this.clips.filter((c) => this.settings.online || !ONLINE_SOURCES.includes(c.source)).map((clip) => ({ kind: 'clip', clip }));
    if (order.includes('voice')) items.push({ kind: 'voice' });
    const rank = (c: AudioChoice) => order.indexOf(c.kind === 'voice' ? 'voice' : c.clip.source);
    return items.map((c, i) => ({ c, i })).sort((a, b) => rank(a.c) - rank(b.c) || a.i - b.i).map((x) => x.c);
  }

  private search(): Promise<AudioFound> {
    this.searching ??= this.deps
      .find({ lang: this.lang, term: this.term, reading: this.reading, files: this.files })
      .then((found) => {
        this.found = found;
        // While recordings are off the answer holds only the learner's own sources; the pack's names stay for later.
        const clips = found.status === 'ok' ? found.clips : [...this.clips.filter((c) => c.source === 'wiktionary'), ...found.clips];
        // A credit already read stays, should the search have come back without it.
        const known = new Map(this.clips.filter((c) => c.file && c.license).map((c) => [c.file, c]));
        this.clips = clips.map((c) => (c.license ? c : (known.get(c.file) ?? c)));
        return found;
      })
      .catch(() => {
        this.searching = undefined;
        return { status: 'ok', clips: this.clips } as AudioFound;
      });
    return this.searching;
  }

  /** The play button: the best source that plays. */
  async play(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    this.tried = true;
    this.line = { kind: 'loading' };
    this.onChange();
    try {
      this.settings = await this.deps.settings().catch(() => DEFAULT_WORD_AUDIO);
      const order = activeSources(this.settings);
      const online = this.settings.online;
      // Recordings the pack lists play at once when Wiktionary comes first; the search runs meanwhile.
      const quick = online && order[0] === 'wiktionary' ? this.clips.find((c) => c.source === 'wiktionary') : undefined;
      const search = online || this.settings.custom.length ? this.search() : undefined;
      if (quick && (await this.tryClip(quick))) {
        void search?.then(() => this.refreshLine(quick));
        return;
      }
      if (search) await search;
      let blocked = false;
      for (const id of order) {
        if (id === 'voice') {
          if (await this.tryVoice()) return;
          continue;
        }
        // Recordings found online only play once the learner allowed them.
        if (!online && ONLINE_SOURCES.includes(id)) continue;
        for (const clip of this.clips.filter((c) => c.source === id && c.kind === 'word')) {
          if (await this.tryClip(clip)) return;
          blocked = true;
        }
      }
      this.line = blocked ? { kind: 'blocked' } : { kind: 'none', online };
    } finally {
      this.busy = false;
      this.onChange();
    }
  }

  /** A menu item. */
  async choose(choice: AudioChoice): Promise<void> {
    this.menuOpen = false;
    if (choice.kind === 'voice') await this.tryVoice(true);
    else if (!(await this.tryClip(choice.clip))) this.line = { kind: 'blocked' };
    this.onChange();
  }

  /** The offer when recordings are off: turn them on and play. */
  async enable(): Promise<void> {
    try {
      await this.deps.enable();
    } catch {
      this.line = { kind: 'enableFailed' };
      this.onChange();
      return;
    }
    this.searching = undefined;
    await this.play();
  }

  async toggleMenu(): Promise<void> {
    this.menuOpen = !this.menuOpen;
    this.onChange();
    if (!this.menuOpen || this.found) return;
    this.settings = await this.deps.settings().catch(() => this.settings);
    if (this.settings.online || this.settings.custom.length) await this.search();
    this.onChange();
  }

  private async tryClip(clip: AudioClip): Promise<boolean> {
    try {
      await this.deps.playUrl(clip.url);
    } catch {
      return false;
    }
    this.line = { kind: 'clip', clip };
    this.onChange();
    // Asked for on its own: the licences want the name shown, and the search waits for its slowest site.
    if (clip.file && !clip.license) void this.credit(clip);
    return true;
  }

  private async tryVoice(always = false): Promise<boolean> {
    // The reading the panel knows (kana, pinyin) spares the built-in voice analysing the word.
    const result = await this.deps.voice(this.lang, this.term, this.reading ? { reading: this.reading } : {}).catch((): PlayResult => ({ kind: 'none', label: '' }));
    if (result.kind === 'none') {
      this.voiceNote = result.label || undefined;
      // Only the voice is missing: recordings may well exist (one may just have played).
      if (always) this.line = { kind: 'noVoice' };
      return false;
    }
    this.line = { kind: 'voice', label: result.label };
    return true;
  }

  /** The playing recording's credit, once the search or the credit lookup knows it. */
  private refreshLine(playingClip: AudioClip): void {
    const better = this.clips.find((c) => c.file === playingClip.file);
    if (better && this.line?.kind === 'clip' && this.line.clip.file === playingClip.file) {
      this.line = { kind: 'clip', clip: better };
      this.onChange();
    }
  }

  private async credit(clip: AudioClip): Promise<void> {
    if (this.clips.some((c) => c.file === clip.file && c.license)) return this.refreshLine(clip);
    const credits = await this.deps.credits([clip.file!]).catch(() => []);
    const c = credits.find((x) => x.file === clip.file);
    if (!c) return;
    this.clips = this.clips.map((x) => (x.file === clip.file ? { ...x, author: x.author ?? c.author, license: c.license, licenseUrl: c.licenseUrl } : x));
    this.refreshLine(clip);
  }
}
