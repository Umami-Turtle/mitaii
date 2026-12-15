// @vitest-environment jsdom
import '../../test/setup-dom.ts';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createAgent } from '@ui-sdk/react/agent';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { LocalPlayerOptions } from '../../lib/local-video/player.ts';
import type { SessionState, Settings } from '../../lib/protocol.ts';

const settings: Settings = { enabled: true, targetLang: 'de', nativeLang: 'en', showTranslation: true, retention: 0.9, newPerDay: 10 } as Settings;

/** Stand-in for the overlay and session: what the page started, and what it asked of it. */
const players: FakePlayer[] = [];
class FakePlayer {
  destroyed = false;
  isAlive = true;
  selected: [string, string | null][] = [];
  loaded: [string, string][] = [];
  session = {
    overlay: { setAppearance: vi.fn() },
    state: (): SessionState => ({
      title: this.options.fileName,
      pageUrl: '',
      sources: [
        { id: 's1', label: 'film.de.srt', lang: 'de', origin: 'file', lines: 12 },
        { id: 's2', label: 'film.en.srt', lang: 'en', origin: 'file', lines: 12 },
      ],
      subtitles: 's1',
      translation: 's2',
      offsetMs: 0,
      translationOffsetMs: 0,
    }),
  };
  constructor(readonly options: LocalPlayerOptions) {
    players.push(this);
  }
  destroy() {
    this.destroyed = true;
    this.isAlive = false;
  }
  async select(role: string, id: string | null) {
    this.selected.push([role, id]);
    return this.session.state();
  }
  async loadFile(role: string, file: File) {
    this.loaded.push([role, file.name]);
    return 3;
  }
  async addFile(file: File) {
    this.loaded.push(['auto', file.name]);
  }
}

vi.mock('wxt/browser', () => ({
  browser: {
    storage: { onChanged: { addListener: () => {}, removeListener: () => {} }, local: { get: async () => ({}) } },
    runtime: { getURL: (p: string) => `chrome-extension://id${p}` },
  },
}));
vi.mock('../../lib/protocol.ts', async (original) => ({
  ...(await original<typeof import('../../lib/protocol.ts')>()),
  loadSettings: async () => settings,
  send: async () => null,
}));
vi.mock('../../lib/local-video/player.ts', () => ({ LocalPlayer: FakePlayer }));
// The online search has its own tests with the subtitle manager.
vi.mock('../subtitles/OnlineSearch.tsx', () => ({ OnlineSearch: () => <p>online search</p> }));

URL.createObjectURL = vi.fn(() => 'blob:video');
URL.revokeObjectURL = vi.fn();
HTMLMediaElement.prototype.load = function () {};

const { Player, formatClock } = await import('./Player.tsx');
const agent = createAgent();

const file = (name: string, type = '') => new File(['x'], name, { type });

/** A drop of files anywhere on the page. */
function drop(files: File[]): Event {
  const event = new Event('drop', { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'dataTransfer', { value: { types: ['Files'], files } });
  act(() => {
    document.body.dispatchEvent(event);
  });
  return event;
}

function videoEl(): HTMLVideoElement {
  return document.querySelector('video')!;
}

async function ready(): Promise<void> {
  await act(async () => {
    videoEl().dispatchEvent(new Event('loadedmetadata'));
  });
}

beforeEach(() => {
  players.length = 0;
});

describe('the player page', () => {
  it('asks for a file, and says nothing leaves the computer', async () => {
    render(<Player search="" />);
    expect(await screen.findByText('Drop a video file here, with its subtitle files if you have them.')).toBeTruthy();
    expect(screen.getByText('Nothing is uploaded: the video plays straight from your computer.')).toBeTruthy();
    const labels = agent.snapshot().filter((e) => !e.offPage).map((e) => e.label);
    expect(labels).toContain('Choose files…');
    for (const label of labels) expect(label).toBeTruthy();
  });

  it('says which dropped files it left out, and when there is no video', async () => {
    render(<Player search="" />);
    drop([file('notes.pdf')]);
    expect(await screen.findByText('Left out 1 file that is neither a video nor subtitles: notes.pdf')).toBeTruthy();
    drop([file('film.de.srt')]);
    expect(await screen.findByText('There is no video among these files. Add the video file too.')).toBeTruthy();
    expect(players).toHaveLength(0);
  });

  it('plays a dropped video with its subtitles, ahead of the session’s own drop handler', async () => {
    render(<Player search="" />);
    const event = drop([file('film.mkv'), file('film.de.srt'), file('film.en.srt')]);
    expect(event.defaultPrevented).toBe(true);
    expect(await screen.findByText('Opening “film.mkv”…')).toBeTruthy();
    expect(videoEl().getAttribute('src')).toBe('blob:video');
    await ready();
    await waitFor(() => expect(players).toHaveLength(1));
    const options = players[0]!.options;
    expect(options.fileName).toBe('film.mkv');
    expect(options.video).toBe(videoEl());
    expect(options.mount.parentElement?.className).toBe('stage');
    expect(options.subtitles.map((s) => [s.file.name, s.lang])).toEqual([
      ['film.de.srt', 'de'],
      ['film.en.srt', 'en'],
    ]);
    expect(await screen.findByRole('heading', { name: 'Subtitles for this video' })).toBeTruthy();
    expect(document.title).toBe('film.mkv · mitaii');

    // The learner switches the translation off; a subtitle file dropped later goes to the video playing.
    const result = await agent.act({ steps: [{ ref: 'Translation track', action: 'setValue', args: ['None'] }] });
    expect(result.ok, result.error?.message).toBe(true);
    await waitFor(() => expect(players[0]!.selected).toEqual([['translation', null]]));
    drop([file('film.ja.srt')]);
    await waitFor(() => expect(players[0]!.loaded).toEqual([['auto', 'film.ja.srt']]));
    expect(players).toHaveLength(1);
  });

  it('says clearly when the browser cannot play a file', async () => {
    render(<Player search="" />);
    drop([file('old.avi')]);
    Object.defineProperty(videoEl(), 'error', { configurable: true, value: { code: 4 } });
    await act(async () => {
      videoEl().dispatchEvent(new Event('error'));
    });
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', expect.stringContaining('Your browser can’t play “old.avi”.'));
    expect(players).toHaveLength(0);
  });

  it('warns when a file plays without its sound', async () => {
    render(<Player search="" />);
    drop([file('film.mkv')]);
    await ready();
    const v = videoEl();
    Object.defineProperties(v, { videoWidth: { value: 640 }, currentTime: { configurable: true, value: 2 }, mozHasAudio: { value: false } });
    await act(async () => {
      v.dispatchEvent(new Event('timeupdate'));
    });
    expect(await screen.findByText('Your browser can’t play this file’s sound (often AC-3, E-AC-3 or DTS audio), so cards from it get no sound.')).toBeTruthy();
  });

  it('opened from a card, asks for the file and jumps to the moment', async () => {
    render(<Player search="?moment=film.mkv&t=61" />);
    expect(await screen.findByText('This card’s moment is in “film.mkv” at 1:01. Choose that file again to watch it.')).toBeTruthy();
    drop([file('film.mkv')]);
    let time = 0;
    Object.defineProperty(videoEl(), 'currentTime', { configurable: true, get: () => time, set: (v: number) => (time = v) });
    await ready();
    await waitFor(() => expect(time).toBe(61));
  });

  it('offers to jump anyway when another file is picked for a moment', async () => {
    const user = userEvent.setup();
    render(<Player search="?moment=film.mkv&t=61" />);
    drop([file('film (copy).mkv')]);
    let time = 0;
    Object.defineProperty(videoEl(), 'currentTime', { configurable: true, get: () => time, set: (v: number) => (time = v) });
    await ready();
    expect(await screen.findByText('“film (copy).mkv” is not the file the card came from (“film.mkv”).')).toBeTruthy();
    expect(time).toBe(0);
    await user.click(screen.getByRole('button', { name: 'Jump to 1:01 anyway' }));
    expect(time).toBe(61);
  });

  it('lists several videos, and moves to another one', async () => {
    render(<Player search="" />);
    drop([file('Show.S01E02.mkv'), file('Show.S01E01.mkv'), file('Show.S01E02.de.srt'), file('stray.srt')]);
    await ready();
    await waitFor(() => expect(players).toHaveLength(1));
    expect(players[0]!.options.fileName).toBe('Show.S01E01.mkv');
    expect(players[0]!.options.subtitles).toEqual([]);
    expect(await screen.findByRole('button', { name: 'Show stray.srt as subtitles' })).toBeTruthy();
    const result = await agent.act({ steps: [{ ref: 'Video', action: 'setValue', args: ['Show.S01E02.mkv'] }] });
    expect(result.ok, result.error?.message).toBe(true);
    await ready();
    await waitFor(() => expect(players).toHaveLength(2));
    expect(players[0]!.destroyed).toBe(true);
    expect(players[1]!.options.subtitles.map((s) => s.file.name)).toEqual(['Show.S01E02.de.srt']);
  });
});

describe('times on the page', () => {
  it('are minutes and seconds, with hours when long', () => {
    expect(formatClock(61)).toBe('1:01');
    expect(formatClock(3723)).toBe('1:02:03');
    expect(formatClock(-4)).toBe('0:00');
  });
});
