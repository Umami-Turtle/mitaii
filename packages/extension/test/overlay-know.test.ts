// @vitest-environment jsdom
/**
 * W35 in the subtitle overlay: exposures count every word of a line only while the learner is
 * watching (KNOW-09), words taken as known that are fading get a faint underline (KNOW-22), and the
 * session's summary (DISC-04) collects new words, words now known, lookups, replays and cards, is
 * saved when the page goes, and shows on the end card.
 */
import type { Cue, Token } from '@mitaii/engine/view';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ExposureConditions } from '../lib/knowledge/exposure.ts';
import type { WatchSummary } from '../lib/knowledge/watch.ts';

const sent: { type: string; [k: string]: unknown }[] = [];
const modules: { type: string; [k: string]: unknown }[] = [];
let conditions: ExposureConditions;

vi.mock('../lib/protocol.ts', () => ({
  send: vi.fn(async (request: { type: string; lines?: string[]; keys?: string[] }) => {
    sent.push(request);
    if (request.type === 'analyze') return { lines: request.lines!.map(tokenize), states: { 'ich|x': 'known', 'dich|x': 'known', 'egal|x': 'ignored', 'sehe|x': 'seen' } };
    // "sehe" is seen often enough to be taken as known now.
    if (request.type === 'exposures') return Object.fromEntries(request.keys!.map((k) => [k, k === 'sehe|x' ? 'known' : 'seen']));
    if (request.type === 'event') return { state: 'lookedUp' };
    return null;
  }),
}));
vi.mock('../lib/modules/types.ts', () => ({
  callModule: vi.fn(async (message: { type: string; keys?: string[] }) => {
    modules.push(message);
    if (message.type === 'knowledge:fading') return message.keys!.filter((k) => k === 'dich|x');
    if (message.type.startsWith('ai:')) return { enabled: false };
    if (message.type === 'overlay:states') return {};
    if (message.type === 'knowledge:explain') return { state: 'known', confirmed: false, cause: 'seenOften', at: 1, text: 'Seen 9 times in 3 sessions, never looked up.', undoOf: 1, pKnown: 0.8 };
    return null;
  }),
}));
vi.mock('../lib/knowledge/exposure.ts', async (original) => ({
  ...(await original<typeof import('../lib/knowledge/exposure.ts')>()),
  pageConditions: () => conditions,
}));
vi.mock('../lib/capture.ts', () => ({
  LineCapture: class {
    lineShown() {}
    dispose() {}
  },
}));

function tokenize(line: string): Token[] {
  const out: Token[] = [];
  for (const m of line.matchAll(/\p{L}+/gu)) {
    const word = m[0];
    out.push({ text: word, start: m.index, end: m.index + word.length, isWord: true, lemma: word.toLowerCase(), itemKey: `${word.toLowerCase()}|x`, gloss: `gloss of ${word}` });
  }
  return out;
}

describe('knowing words over time in the overlay (W35)', () => {
  const cues: Cue[] = [
    { startMs: 1000, endMs: 3000, text: 'ich sehe dich egal neu' },
    { startMs: 4000, endMs: 6000, text: 'wir gehen' },
  ];
  let video: HTMLVideoElement;
  let mount: HTMLElement;
  let overlay: import('../lib/overlay.ts').SubtitleOverlay;
  let state: { time: number; paused: boolean };
  // Private parts reached on purpose: the frame loop's timing is not what is tested here.
  const inner = () => overlay as unknown as { expose(i: number): void; flushExposures(): void; watch: { summary(): WatchSummary }; showEndCard(a: number, b: number): void };

  beforeEach(async () => {
    sent.length = 0;
    modules.length = 0;
    conditions = { playing: true, visible: true, onScreen: true, masked: false, hidden: false, focused: true, inFrame: false };
    state = { time: 1.5, paused: false };
    video = document.createElement('video');
    Object.defineProperties(video, {
      currentTime: { get: () => state.time, set: (v: number) => (state.time = v) },
      paused: { get: () => state.paused },
      duration: { get: () => 80 },
    });
    video.play = vi.fn(async () => void (state.paused = false));
    mount = document.createElement('div');
    document.body.append(video, mount);
    const { SubtitleOverlay } = await import('../lib/overlay.ts');
    overlay = new SubtitleOverlay({ video, mount, lang: 'de', source: () => ({ site: 'web', id: 'v', title: 'Test', url: 'https://example.com/' }) });
    overlay.setCues(cues);
    await vi.waitFor(() => expect(sent.some((r) => r.type === 'analyze')).toBe(true));
    await vi.waitFor(() => expect(modules.some((m) => m.type === 'knowledge:fading')).toBe(true));
    video.dispatchEvent(new Event('timeupdate'));
  });

  afterEach(() => {
    overlay.destroy();
    document.body.replaceChildren();
  });

  const root = () => mount.querySelector('[data-mitaii="overlay"]')!.shadowRoot!;
  const word = (text: string) => [...root().querySelectorAll<HTMLElement>('.line .word')].find((w) => w.textContent === text)!;

  it('counts every word of a watched line, known ones too, but not ignored ones (KNOW-09)', async () => {
    inner().expose(0);
    inner().flushExposures();
    await vi.waitFor(() => expect(sent.some((r) => r.type === 'exposures')).toBe(true));
    expect(sent.find((r) => r.type === 'exposures')!.keys).toEqual(['ich|x', 'sehe|x', 'dich|x', 'neu|x']);
    const s = inner().watch.summary();
    expect(s.newWords).toEqual(['neu|x']);
    expect(s.lines).toBe(1);
    // The background's answer says "sehe" is now taken as known: the summary lists it.
    await vi.waitFor(() => expect(inner().watch.summary().nowKnown).toEqual(['sehe|x']));
  });

  it('does not count a line while the learner is not watching', () => {
    for (const off of [{ focused: false }, { onScreen: false }, { masked: true }, { visible: false }]) {
      conditions = { ...conditions, ...off };
      (overlay as unknown as { engaged: { at: number } }).engaged.at = 0;
      inner().expose(0);
      inner().flushExposures();
      conditions = { playing: true, visible: true, onScreen: true, masked: false, hidden: false, focused: true, inFrame: false };
    }
    expect(sent.some((r) => r.type === 'exposures')).toBe(false);
    expect(inner().watch.summary().lines).toBe(0);
  });

  it('draws a fading known word with a faint underline (KNOW-22)', () => {
    expect(modules.find((m) => m.type === 'knowledge:fading')!.keys).toEqual(['ich|x', 'dich|x']);
    expect(word('dich').classList.contains('fading')).toBe(true);
    expect(word('ich').classList.contains('fading')).toBe(false);
  });

  it('notes lookups and replays as hard lines, and saves the summary as the page goes (DISC-04)', async () => {
    word('neu').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 's', code: 'KeyS', bubbles: true, cancelable: true }));
    const s = inner().watch.summary();
    expect(s.hardLines).toEqual([expect.objectContaining({ text: 'ich sehe dich egal neu', atMs: 1000, lookups: 1 })]);
    window.dispatchEvent(new Event('pagehide'));
    await vi.waitFor(() => expect(modules.some((m) => m.type === 'knowledge:watch')).toBe(true));
    expect((modules.find((m) => m.type === 'knowledge:watch')!.summary as WatchSummary).hardLines).toHaveLength(1);
  });

  it('says why a word is taken as known in the quick popup, where a hover keeps it (KNOW-10)', async () => {
    word('ich').dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    const popup = () => root().querySelector('.popup');
    await vi.waitFor(() => expect(popup()?.querySelector('.wp-reason-quick')?.textContent).toBe('Seen 9 times in 3 sessions, never looked up.'), { timeout: 3000 });
    expect(modules.filter((m) => m.type === 'knowledge:explain')).toHaveLength(1);
    // A word that is not known has no reason line in its quick popup.
    word('neu').dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    await vi.waitFor(() => expect(popup()?.textContent).toContain('gloss of neu'));
    expect(popup()!.querySelector('.wp-reason-quick')).toBeNull();
  });

  it('shows the session on the end card, with a way to the progress page', () => {
    inner().expose(0);
    inner().showEndCard(40, 45);
    const card = root().querySelector('.endcard')!;
    expect(card.querySelector('.endcard-summary')!.textContent).toContain('1 new word met');
    (card.querySelector('.endcard-progress') as HTMLButtonElement).click();
    expect(modules.at(-1)).toMatchObject({ type: 'knowledge:openProgress', session: inner().watch.summary().id });
  });
});

describe('the reason in the learner’s language (W35)', () => {
  it('translates "seen often" and the fading note, and keeps the engine’s English as the check', async () => {
    const { explanationText, reasonText } = await import('../lib/overlay/explain-text.ts');
    const { englishText } = await import('../lib/i18n/core.ts');
    const record = { lang: 'de', key: 'x', state: 'known' as const, confirmed: false, exposures: 9, glances: 0, lookups: 0, lapses: 0, firstSeen: 0, lastSeen: 0, updated: 0, streak: 9, streakSessions: 3, change: { cause: 'seenOften' as const, at: 1, from: 'seen' as const } };
    const say = englishText as unknown as Parameters<typeof reasonText>[2];
    const ex = { state: 'known' as const, confirmed: false, cause: 'seenOften' as const, text: 'Seen 9 times in 3 sessions, never looked up. You have not met it for about 7 months, so it may be fading.', pKnown: 0.8, fading: true, idleDays: 215 };
    expect(reasonText(ex, record, say)).toBe(ex.text);
    expect(explanationText(ex, record)).toBe(ex.text);
    expect(reasonText({ ...ex, idleDays: 40, text: '' }, record, say)).toBe('Seen 9 times in 3 sessions, never looked up. You have not met it for about a month, so it may be fading.');
  });

  it('says it as the engine does after a quick look, and for the vocabulary check', async () => {
    const { reasonText } = await import('../lib/overlay/explain-text.ts');
    const { englishText, t } = await import('../lib/i18n/core.ts');
    const say = englishText as unknown as Parameters<typeof reasonText>[2];
    const de = t as unknown as Parameters<typeof reasonText>[2];
    // explain.rs: keeps_a_reason_for_a_word_seen_often_after_a_quick_look
    const glanced = { lang: 'de', key: 'x', state: 'known' as const, confirmed: false, exposures: 8, glances: 1, lookups: 0, lapses: 0, firstSeen: 0, lastSeen: 0, updated: 0, streak: 0, streakSessions: 0, change: { cause: 'seenOften' as const, at: 1, from: 'seen' as const } };
    const ex = { state: 'known' as const, confirmed: false, cause: 'seenOften' as const, text: '', pKnown: 0.8 };
    expect(reasonText(ex, glanced, say)).toBe('Taken as known from watching. Seen 8 times, looked up once.');
    const vocab = { ...glanced, exposures: 0, glances: 0, change: { cause: 'assumedKnown' as const, at: 1, from: 'new' as const } };
    expect(reasonText({ ...ex, cause: 'assumedKnown' }, vocab, say)).toBe('Taken as known from your vocabulary check. Look it up and it stops counting as known.');
    expect(reasonText({ ...ex, cause: 'assumedKnown' }, vocab, de)).toBeTruthy();
  });
});
