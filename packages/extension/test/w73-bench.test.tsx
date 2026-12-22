// @vitest-environment jsdom
/** W73 (DISC-12): the monthly listening check: which lines and meanings are asked, the score, the page, the backup. */
import './setup-dom.ts';
import { cleanup, configure, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Token } from '@mitaii/engine/view';
import type { ModuleMessage } from '../lib/modules/types.ts';

vi.setConfig({ testTimeout: 30_000 });
configure({ asyncUtilTimeout: 8000 });

const stored: Record<string, unknown> = {};
vi.mock('wxt/browser', () => ({
  browser: {
    storage: { local: { get: async (keys: string | string[]) => Object.fromEntries([keys].flat().filter((k) => k in stored).map((k) => [k, structuredClone(stored[k])])), set: async (v: Record<string, unknown>) => void Object.assign(stored, structuredClone(v)) }, onChanged: { addListener: () => {}, removeListener: () => {} } },
    runtime: { getURL: (p: string) => p, onMessage: { addListener: () => {} }, sendMessage: async () => ({ ok: true }) },
    i18n: { getUILanguage: () => 'en-US' },
  },
}));
const rows = new Map<string, { id: string }>();
vi.mock('../lib/library/store.ts', () => ({
  allIndexes: async () => [],
  getRow: async (_store: string, id: string) => rows.get(id),
  putRow: async (_store: string, row: { id: string }) => void rows.set(row.id, row),
}));
/** 14 lines of five words: "w0a w0b w0c w0d w0e." and so on; the c and d words are nouns with meanings. */
const LINES = Array.from({ length: 14 }, (_, i) => ({ id: `card:c${i}:s${i}`, kind: 'card', text: `${['a', 'b', 'c', 'd', 'e'].map((x) => `w${i}${x}`).join(' ')}.`, marks: [], title: `T${i % 3}`, sceneId: `s${i}`, at: i }));
vi.mock('../lib/library/service.ts', () => ({
  drillLines: async () => LINES,
  analyzeWithClasses: async (_lang: string, lines: string[]) => ({
    tokens: lines.map((line) =>
      line.replace('.', '').split(' ').map((text, k): Token => ({ text, lemma: text, start: k * 4, end: k * 4 + text.length, isWord: true, itemKey: `${text}|noun`, ...(k >= 2 && { pos: 'noun', gloss: `${text}meaning`, entryIds: [1000 + Number(/\d+/.exec(text)![0]) * 5 + k] }) })),
    ),
  }),
}));
const pool = Array.from({ length: 300 }, (_, i) => ({ id: i + 1, headword: `p${i}`, pos: ['noun'], rank: 500 + i, key: `p${i}|noun` }));
vi.mock('../lib/onboarding/packs.ts', () => ({ packWords: async () => ({ words: pool }) }));
vi.mock('../lib/languages.ts', () => ({ entriesById: async (_l: string, ids: number[]) => ids.map((id) => ({ id, senses: [{ glosses: [`${id}wrong`] }] })) }));
vi.mock('../lib/capture/store.ts', () => ({ sceneAudio: async (id: string) => ({ data: `data:audio/wav;base64,${id}`, clipStartMs: 0, clipEndMs: 10 }) }));
vi.mock('../lib/capture/moments.ts', () => ({ momentMedia: async () => ({}) }));
vi.mock('../lib/knowledge/progress.ts', () => ({ recordsOf: async () => LINES.slice(0, 7).flatMap((_, i) => ['a', 'b', 'c', 'd', 'e'].map((x) => ({ key: `w${i}${x}|noun`, state: 'known' }))) }));

const answers = new Map<string, (m: ModuleMessage) => unknown>();
vi.mock('../lib/modules/types.ts', () => ({ callModule: async (m: ModuleMessage) => answers.get(m.type)?.(m) ?? null }));
const played: string[] = [];
vi.mock('../lib/library/drill-audio.ts', () => ({ playAt: (clip: { data: string }) => (played.push(clip.data), { done: Promise.resolve(), stop: () => {} }), sayLine: async () => undefined, stopVoice: () => {} }));

const { ensureI18n } = await import('../lib/i18n/index.ts');
await ensureI18n();
const { BENCH_EVERY, cleanResults, scoreOf, viewOf } = await import('../lib/library/benchmark.ts');
const { benchView, finishBench, makeBenchSet, startBench } = await import('../lib/library/benchmark-service.ts');
const { dumpLibrary, restoreLibrary } = await import('../lib/library/backup.ts');
const { ListeningCheck } = await import('../entrypoints/progress/ListeningCheck.tsx');

const NOW = Date.now();
beforeEach(() => {
  for (const k of Object.keys(stored)) delete stored[k];
  rows.clear();
  answers.clear();
  played.length = 0;
});
afterEach(cleanup);

describe('the score', () => {
  const line = { options: [{ text: 'a', there: true }, { text: 'b', there: false }, { text: 'c', there: true }, { text: 'd', there: false }] };
  it('counts wrong ticks against right ones, so ticking everything or nothing is worth nothing', () => {
    expect(scoreOf([line], [[0, 2]])).toBe(1);
    expect(scoreOf([line], [[0]])).toBe(0.5);
    expect(scoreOf([line], [[0, 1, 2, 3]])).toBe(0);
    expect(scoreOf([line], [[]])).toBe(0);
    expect(scoreOf([line, line], [[0, 2], [1, 3]])).toBe(0);
    expect(scoreOf([line], [[1]])).toBe(0);
  });
  it('compares only results of the same lines, and is due after four weeks', () => {
    const r = (at: number, set: number) => ({ at, set, score: 0.5, known: 0.5, lines: 10 });
    const v = viewOf([r(NOW - 1000, 2), r(5, 1)], 2, true, NOW);
    expect(v).toMatchObject({ earlier: 1, due: NOW - 1000 + BENCH_EVERY });
    expect(v.results).toHaveLength(1);
    expect(viewOf([r(NOW - BENCH_EVERY, 2)], 2, true, NOW)).not.toHaveProperty('due');
  });
});

describe('the lines asked', () => {
  it('are ten with sound, of every title, each with two meanings of its own and two others', async () => {
    const set = (await makeBenchSet('de-DE', false, NOW))!;
    expect(set.lines).toHaveLength(10);
    expect(new Set(set.lines.map((l) => l.title)).size).toBe(3);
    for (const l of set.lines) {
      const n = /w(\d+)a/.exec(l.text)![1];
      expect(l.clip).toBeTruthy();
      expect(l.options.filter((o) => o.there)).toHaveLength(2);
      expect(l.options.filter((o) => !o.there)).toHaveLength(2);
      for (const o of l.options) expect(o.text.startsWith(`w${n}`)).toBe(o.there);
    }
  });
  it('stay the same from month to month, and the page never learns which meanings are right', async () => {
    const first = (await startBench('de', false))!;
    expect(JSON.stringify(first.questions)).not.toContain('there');
    expect(await startBench('de', false)).toEqual(first);
    const set = rows.get('de') as unknown as { lines: { options: { there: boolean }[] }[] };
    const right = set.lines.map((l) => l.options.flatMap((o, i) => (o.there ? [i] : [])));
    const result = (await finishBench('de', first.set, right, NOW))!;
    expect(result.score).toBe(1);
    expect(result.known).toBeGreaterThan(0.2);
    expect(await benchView('de', false, NOW)).toMatchObject({ enough: true, results: [result], due: NOW + BENCH_EVERY });
    // Answers to lines that were replaced meanwhile do not count.
    expect(await finishBench('de', first.set - 1, right, NOW)).toBeNull();
  });
  it('travel as results only', async () => {
    stored.listeningChecks = { de: [{ at: 5, set: 1, score: 0.4, known: 0.6, lines: 10 }] };
    const dump = await dumpLibrary();
    delete stored.listeningChecks;
    await restoreLibrary(dump);
    expect(stored.listeningChecks).toEqual({ de: [{ at: 5, set: 1, score: 0.4, known: 0.6, lines: 10 }] });
    expect(cleanResults({ de: [{ at: 1, set: 1, score: 7, known: 0 }], 'not a language': [] })).toEqual({});
  });
});

describe('the page', () => {
  const view = (over = {}) => ({ enough: true, results: [], earlier: 0, ...over });
  it('is not there without enough lines', async () => {
    answers.set('library:bench', () => view({ enough: false }));
    const { container } = render(<ListeningCheck lang="de" />);
    await new Promise((r) => setTimeout(r, 1200));
    expect(container.textContent).toBe('');
  });
  it('plays each line without its text, takes keys, and sends the ticks', async () => {
    let done: unknown;
    answers.set('library:bench', () => view(done ? { results: [{ at: NOW, set: 1, score: 0.5, known: 0.7, lines: 2 }], due: NOW + BENCH_EVERY } : {}));
    answers.set('library:benchStart', () => ({ set: 1, questions: ['eins', 'zwei'].map((text) => ({ text, clip: { data: `data:${text}`, clipStartMs: 0, clipEndMs: 5 }, options: ['dog', 'cat', 'tree', 'house'] })) }));
    answers.set('library:benchDone', (m) => ((done = m.ticks), { at: NOW, set: 1, score: 0.5, known: 0.7, lines: 2 }));
    const user = userEvent.setup();
    render(<ListeningCheck lang="de" />);
    await user.click(await screen.findByRole('button', { name: 'Start the check' }));
    expect(await screen.findByText('Line 1 of 2')).toBeTruthy();
    await waitFor(() => expect(played).toEqual(['data:eins']));
    expect(screen.queryByText('eins')).toBeNull();
    (document.activeElement as HTMLElement).blur();
    await user.keyboard('r');
    await user.keyboard('r'); // once more, not twice
    expect(played).toEqual(['data:eins', 'data:eins']);
    await user.keyboard('13');
    expect(screen.getAllByRole('checkbox').map((c) => c.getAttribute('aria-checked'))).toEqual(['true', 'false', 'true', 'false']);
    await user.keyboard('{Enter}');
    expect(await screen.findByText('Line 2 of 2')).toBeTruthy();
    await user.click(screen.getByRole('checkbox', { name: /cat/ }));
    await user.click(screen.getByRole('button', { name: /Finish/ }));
    expect(await screen.findByText(/You caught 50% of what was asked/)).toBeTruthy();
    expect(done).toEqual([[0, 2], [1]]);
    expect(screen.getByText(/^Next check from/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Start the check' })).toBeNull();
  });
  it('draws the months once there are two', async () => {
    answers.set('library:bench', () => view({ results: [0.4, 0.55].map((score, i) => ({ at: NOW - (3 - i) * BENCH_EVERY, set: 1, score, known: 0.6, lines: 10 })) }));
    render(<ListeningCheck lang="de" />);
    expect(await screen.findByText('Caught by ear')).toBeTruthy();
    expect(screen.getAllByRole('listitem')).toHaveLength(4);
    expect(screen.getByRole('button', { name: 'Start the check' })).toBeTruthy();
  });
});
