// @vitest-environment jsdom
/**
 * UX-01 inside video pages: the overlay, its panels, the word popup and the page lookup in German,
 * loaded the way a content script loads it (the texts come from the background, `overlay:texts`),
 * with no text missing; and DISC-01's end card at the end of a video.
 */
import type { Cue, Entry, Explanation, KnowledgeRecord, Token } from '@mitaii/engine/view';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { content } from '../lib/i18n/en/content.ts';
import deTexts from '../lib/i18n/locales/de/index.ts';
import { messages, resetBrowser, storage } from './dictionaries/helpers.ts';

vi.mock('wxt/browser', async () => ({ browser: (await import('./dictionaries/helpers.ts')).browserMock }));

const sent: { type: string; [k: string]: unknown }[] = [];
const entry: Entry = { id: 7, headword: 'Hund', pos: ['noun'], keys: [], senses: [{ glosses: ['dog'] }, { glosses: ['hound'] }], info: { gender: 'm', plural: 'Hunde' }, freq: 412 };

vi.mock('../lib/protocol.ts', () => ({
  send: vi.fn(async (request: { type: string; lines?: string[]; keys?: string[] }) => {
    sent.push(request);
    if (request.type === 'analyze') return { lines: request.lines!.map(tokenize), states: {} };
    if (request.type === 'entries') return [entry];
    if (request.type === 'markItems') return Object.fromEntries(request.keys!.map((k) => [k, 'known']));
    if (request.type === 'event') return { state: 'lookedUp' };
    if (request.type === 'exposures') return {};
    return null;
  }),
}));
vi.mock('../lib/capture.ts', () => ({
  LineCapture: class {
    lineShown() {}
    prepareLine() {}
    dispose() {}
  },
}));

function tokenize(line: string): Token[] {
  return [...line.matchAll(/\p{L}+/gu)].map((m) => ({ text: m[0], start: m.index, end: m.index + m[0].length, isWord: true, lemma: m[0], itemKey: `${m[0].toLowerCase()}|x`, gloss: `gloss of ${m[0]}`, entryIds: [7], pos: 'noun' }));
}

const { contentTexts, ensureOverlayI18n } = await import('../lib/overlay/i18n.ts');
const { getLocale, setLocale } = await import('../lib/i18n/core.ts');
const { SubtitleOverlay, endCardPercent } = await import('../lib/overlay.ts');
const { WordPopup, STATE_LABEL } = await import('../lib/word-popup.ts');
const { LOOKUP_KEYS } = await import('../lib/dictionaries/page-lookup.ts');
const { SHORTCUTS, displayKey } = await import('../lib/shortcuts.ts');
const { formatOffset } = await import('../lib/overlay-appearance.ts');
const { describeAlignment } = await import('../lib/session.ts');
const { errorText } = await import('../lib/errors.ts');
const { BAND_LABELS, entryFrequency } = await import('../lib/frequency.ts');
const { explanationText } = await import('../lib/overlay/explain-text.ts');

let comprehension: { now: { known: number; total: number; ratio: number; excluded: number }; before: { known: number; total: number; ratio: number; excluded: number } };
const warnings: string[] = [];
const press = (key: string, init: KeyboardEventInit = {}) => window.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init }));

beforeAll(async () => {
  resetBrowser();
  storage.set('interfaceLanguage', 'de');
  messages.route = async (m) => {
    sent.push(m);
    if (m.type === 'overlay:texts') return contentTexts(m.locale === 'de' ? deTexts : {});
    if (m.type === 'onboarding:videoComprehension') return comprehension;
    if (m.type === 'knowledge:explain') return { state: 'lookedUp', confirmed: false, cause: 'lookup', at: 5, text: 'Looked up once.', pKnown: 0.1 } satisfies Explanation;
    if (m.type === 'overlay:record') return { lang: 'de', key: String(m.key), state: 'lookedUp', confirmed: false, exposures: 0, glances: 0, lookups: 1, lapses: 0, firstSeen: 5, lastSeen: 5, updated: 5, change: { cause: 'lookup', at: 5, from: 'new' } } satisfies KnowledgeRecord;
    if (m.type === 'dict:lookup') return [];
    if (m.type === 'overlay:states') return {};
    if (m.type.startsWith('ai:')) return { enabled: false };
    return null;
  };
  vi.spyOn(console, 'warn').mockImplementation((...args: unknown[]) => void warnings.push(args.map(String).join(' ')));
  await ensureOverlayI18n();
});

afterAll(async () => {
  await setLocale('en');
  vi.restoreAllMocks();
});

describe('interface language in content scripts', () => {
  it('loads German from the background, for the content areas only', () => {
    expect(getLocale()).toBe('de');
    const asked = sent.filter((m) => m.type === 'overlay:texts');
    expect(asked).toEqual([{ type: 'overlay:texts', locale: 'de' }]);
    const given = contentTexts(deTexts);
    expect(Object.keys(given).length).toBe(Object.keys(content).length);
    expect(Object.keys(given).every((k) => k in content)).toBe(true);
    expect(Object.keys(contentTexts(deTexts)).some((k) => k.startsWith('review.'))).toBe(false);
  });

  it('says shortcuts, offsets, alignment notes, errors and bands in German', () => {
    expect(SHORTCUTS.find((s) => s.action === 'mine')!.label).toBe('Karte speichern (den Ausdruck oder die Zeile)');
    expect(displayKey('Shift+ArrowLeft')).toBe('Umschalt + ←');
    expect(displayKey('Space')).toBe('Leertaste');
    expect(displayKey('')).toBe('aus');
    expect(formatOffset(1500)).toBe('+1,5 s');
    expect(formatOffset(-250)).toBe('−0,25 s');
    expect(describeAlignment([{ offsetMs: 800 }, { offsetMs: 30_000 }], 1.0427)).toBe('0,8 s zu früh, für eine andere Bildrate getimt und anders geschnitten (2 Teile)');
    expect(errorText(new Error('Failed to fetch'))).toBe('Die Verbindung ist fehlgeschlagen. Prüfe, ob du online bist, und versuch es noch einmal.');
    expect(BAND_LABELS['very-common']).toBe('Sehr häufig');
    expect(entryFrequency({ freq: 412 })!.detail).toBe('Sehr häufig: das 412. häufigste Wort');
    expect(STATE_LABEL.lookedUp).toBe('schon nachgeschlagen');
    expect(LOOKUP_KEYS.pinned).toBe('K bekannt · I ignorieren · U unbekannt · Esc schließen');
  });

  it('gives the end card the toolbar popup’s rounding', async () => {
    const { percentOf } = await import('../lib/onboarding/strings.ts');
    for (const ratio of [0, 0.004, 0.5, 0.934, 0.949, 0.95, 0.985, 0.994, 0.995, 0.9999, 1]) expect(endCardPercent(ratio)).toBe(percentOf(ratio));
  });
});

describe('the reason for a word’s state in German (KNOW-14)', () => {
  const record = (r: Partial<KnowledgeRecord>): KnowledgeRecord => ({ lang: 'de', key: 'x', state: 'seen', confirmed: false, exposures: 0, glances: 0, lookups: 0, lapses: 0, firstSeen: 0, lastSeen: 0, updated: 0, ...r });
  const ex = (e: Partial<Explanation>): Explanation => ({ state: 'seen', confirmed: false, text: '', pKnown: 0.2, ...e });

  it('says each reason the engine gives, from its cause and the counts', () => {
    expect(explanationText(ex({ cause: 'exposure', text: 'Seen 3 times, never looked up.' }), record({ exposures: 3, change: { cause: 'exposure', at: 1, from: 'new' } }))).toBe('3-mal gesehen, nie nachgeschlagen.');
    expect(explanationText(ex({ cause: 'lookup', text: 'Seen once, looked up once.' }), record({ exposures: 1, lookups: 1, change: { cause: 'lookup', at: 2, from: 'seen' } }))).toBe('Einmal gesehen, einmal nachgeschlagen.');
    expect(
      explanationText(ex({ state: 'known', cause: 'assumedKnown', text: 'Seen 9 times in 3 sessions, never looked up.' }), record({ state: 'known', exposures: 9, streak: 9, streakSessions: 3, change: { cause: 'assumedKnown', at: 3, from: 'seen' } })),
    ).toBe('9-mal in 3 Sitzungen gesehen, nie nachgeschlagen.');
    expect(
      explanationText(ex({ state: 'known', cause: 'mark', text: 'You marked it known. You have looked it up again twice since.' }), record({ state: 'known', lapses: 2, change: { cause: 'mark', at: 4, from: 'seen' } })),
    ).toBe('Du hast es als bekannt markiert. Seitdem hast du es zweimal wieder nachgeschlagen.');
    expect(explanationText(ex({ autoIgnore: 'name', text: 'You have not met this word yet. It looks like a name, so it is not counted in how much you understand.' }), undefined)).toBe(
      'Dieses Wort ist dir noch nicht begegnet. Es sieht aus wie ein Name und zählt deshalb nicht dazu, wie viel du verstehst.',
    );
  });

  it('keeps the engine’s own text when it does not match what the counts say', () => {
    const seeded = 'Taken as known from your vocabulary check.';
    expect(explanationText(ex({ state: 'known', cause: 'assumedKnown', text: seeded }), record({ state: 'known', streak: 0, change: { cause: 'assumedKnown', at: 3, from: 'new' } }))).toBe(seeded);
  });
});

describe('the overlay in German', () => {
  const cues: Cue[] = [
    { startMs: 1000, endMs: 3000, text: 'der Hund bellt' },
    { startMs: 4000, endMs: 6000, text: 'wir gehen nach Hause' },
    { startMs: 70_000, endMs: 72_000, text: 'das Ende' },
  ];
  let video: HTMLVideoElement;
  let mount: HTMLElement;
  let overlay: InstanceType<typeof SubtitleOverlay>;
  let state: { time: number; paused: boolean };

  beforeEach(async () => {
    sent.length = 0;
    warnings.length = 0;
    comprehension = { now: { known: 19, total: 20, ratio: 0.95, excluded: 0 }, before: { known: 18, total: 20, ratio: 0.9, excluded: 0 } };
    state = { time: 1.5, paused: false };
    video = document.createElement('video');
    Object.defineProperties(video, {
      currentTime: { get: () => state.time, set: (v: number) => (state.time = v) },
      paused: { get: () => state.paused },
      duration: { get: () => 80 },
      playbackRate: { get: () => 1, set: () => {} },
    });
    video.play = vi.fn(async () => {
      state.paused = false;
    });
    video.pause = vi.fn(() => {
      state.paused = true;
    });
    mount = document.createElement('div');
    document.body.append(video, mount);
    overlay = new SubtitleOverlay({ video, mount, lang: 'de', source: () => ({ site: 'web', id: 'v', title: 'Test', url: 'https://example.com/' }), watchStartedAt: 1000 });
    overlay.setCues(cues);
    await vi.waitFor(() => expect(sent.some((r) => r.type === 'analyze')).toBe(true));
    await Promise.resolve();
    video.dispatchEvent(new Event('timeupdate'));
  });

  afterEach(() => {
    overlay.destroy();
    document.body.replaceChildren();
  });

  const root = () => mount.querySelector('[data-mitaii="overlay"]')!.shadowRoot!;
  const missing = () => warnings.filter((w) => w.includes('no de text'));

  it('labels the line and the cheat sheet in German', () => {
    expect(root().querySelector<HTMLElement>('.grip')!.title).toBe('Ziehen, um die Untertitel zu verschieben; Doppelklick setzt sie zurück');
    press('?', { shiftKey: true });
    const sheet = root().querySelector<HTMLElement>('.cheatsheet')!;
    expect(sheet.hidden).toBe(false);
    expect(sheet.querySelector('.panel-head b')!.textContent).toBe('Tastenkürzel');
    expect([...sheet.querySelectorAll('h3')].map((e) => e.textContent)).toEqual(['Wiedergabe', 'Wörter', 'Karten', 'Timing', 'Bereiche']);
    expect(sheet.textContent).toContain('Diese Zeile wiederholen');
    expect(sheet.textContent).toContain('Leertaste');
    expect(sheet.textContent).toContain('Ändern kannst du sie in den Einstellungen von mitaii');
    expect(missing()).toEqual([]);
  });

  it('shows the word popup in German', async () => {
    const word = root().querySelectorAll<HTMLElement>('.line .word')[1]!;
    word.click();
    const popup = root().querySelector<HTMLElement>('.popup')!;
    await vi.waitFor(() => expect(popup.querySelector('.headword')?.textContent).toBe('Hund'));
    await vi.waitFor(() => expect(popup.textContent).toContain('Eingebautes Wörterbuch'));
    expect(popup.querySelector('.chip')!.textContent).toBe('neu');
    expect(popup.querySelector('.keys')!.textContent).toBe('E Karte speichern · N Bedeutung wählen · K bekannt · I ignorieren · U unbekannt · Esc schließen');
    expect(popup.textContent).toContain('Sehr häufig');
    expect(popup.textContent).toContain('das 412. häufigste Wort');
    expect(popup.querySelector('.grammar')!.textContent).toContain('Plural');
    await vi.waitFor(() => expect(popup.querySelector('.wp-reason-text')?.textContent).toBe('Einmal nachgeschlagen.'));
    expect(missing()).toEqual([]);
  });

  it('says what a key did in German', () => {
    press('ArrowRight', { shiftKey: true });
    expect(root().querySelector('.message')!.textContent).toBe('Untertitel-Timing +0,1 s');
    press('r');
    expect(root().querySelector('.message')!.textContent).toBe('Diese Zeile in Schleife (R beendet sie)');
  });

  it('offers the sweep and the end card at the end, in German, without pausing', async () => {
    (overlay as unknown as { exposed: Set<number> }).exposed = new Set([0, 1]);
    state.time = 80;
    video.dispatchEvent(new Event('ended'));
    const sweep = root().querySelector<HTMLElement>('.sweep')!;
    expect(sweep.hidden).toBe(false);
    expect(sweep.querySelector('.panel-head b')!.textContent).toMatch(/Wörter aus dieser Folge sind noch neu$/);
    const card = root().querySelector<HTMLElement>('.endcard')!;
    await vi.waitFor(() => expect(card.hidden).toBe(false));
    expect(card.querySelector('.panel-head b')!.textContent).toBe('Du kennst 95 % der Wörter in diesem Video');
    expect(card.querySelector('.endcard-change')!.textContent).toBe('90 % → 95 %, seit du angefangen hast');
    expect(sent.find((m) => m.type === 'onboarding:videoComprehension')).toMatchObject({ lang: 'de', lines: cues.map((c) => c.text), since: 1000 });
    expect(video.pause).not.toHaveBeenCalled();
    card.querySelector<HTMLElement>('.panel-close')!.click();
    expect(card.hidden).toBe(true);
    expect(missing()).toEqual([]);
  });

  it('shows no end card when the video was skipped through', async () => {
    (overlay as unknown as { exposed: Set<number> }).exposed = new Set([2]);
    video.dispatchEvent(new Event('ended'));
    await new Promise((r) => setTimeout(r, 10));
    expect(root().querySelector<HTMLElement>('.endcard')!.hidden).toBe(true);
    expect(sent.some((m) => m.type === 'onboarding:videoComprehension')).toBe(false);
  });

  it('redraws open panels when the interface language changes', async () => {
    press('?', { shiftKey: true });
    await setLocale('en');
    expect(root().querySelector('.cheatsheet .panel-head b')!.textContent).toBe('Keyboard shortcuts');
    expect(root().querySelector<HTMLElement>('.grip')!.title).toBe('Drag to move the subtitles; double-click to put them back');
    await setLocale('de');
    expect(root().querySelector('.cheatsheet .panel-head b')!.textContent).toBe('Tastenkürzel');
  });
});

describe('the page lookup popup in German', () => {
  it('draws the default key hints and the state in German', () => {
    const host = document.createElement('div');
    document.body.append(host);
    const popup = new WordPopup('de', host);
    const anchor = document.createElement('span');
    host.append(anchor, popup.el);
    popup.show({ token: tokenize('Hund')[0]!, state: 'seen', pinned: false }, anchor);
    expect(popup.el.querySelector('.chip')!.textContent).toBe('schon gesehen');
    expect(popup.el.querySelector('.keys')!.textContent).toBe('Klick für mehr · E Karte speichern · K bekannt');
    popup.destroy();
    expect(warnings.filter((w) => w.includes('no de text'))).toEqual([]);
  });
});
