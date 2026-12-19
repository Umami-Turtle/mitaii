/** The knowledge model through WebAssembly: replay, undo, card removal, explanations, ignore classes. */
import { beforeAll, describe, expect, it } from 'vitest';
import {
  applyEvent,
  cardHistoryEvents,
  classifyTokens,
  emptyRecord,
  eventNeedsHistory,
  explainState,
  linesComprehension,
  needsHistory,
  replayEvents,
  splitWords,
  undoEvent,
  decayOf,
  explainStateAt,
  sweepAnswer,
  sweepCandidates,
  type KnowledgeEvent,
  type KnowledgeRecord,
} from '../src/index';
import { startEngine } from './helpers';

beforeAll(startEngine);

const DAY = 86_400_000;

/** Records events the way the extension does: one at a time, replaying the log for those that need it. */
function record(events: KnowledgeEvent[], rules?: Parameters<typeof applyEvent>[2]): KnowledgeRecord {
  let r: KnowledgeRecord | undefined;
  events.forEach((event, i) => {
    r = eventNeedsHistory(r, event, rules)
      ? replayEvents('de', 'gehen|verb', events.slice(0, i + 1), rules)
      : applyEvent(r ?? emptyRecord('de', 'gehen|verb', event.at), event, rules);
  });
  return r!;
}

describe('knowledge log', () => {
  const log: KnowledgeEvent[] = [
    { type: 'exposure', at: 1 },
    { type: 'exposure', at: 2 },
    { type: 'glance', at: 3 },
    { type: 'card', at: 4, mature: false },
    { type: 'card', at: 5 * DAY, mature: true },
    { type: 'lookup', at: 6 * DAY },
    { type: 'mark', at: 7 * DAY, state: 'ignored' },
  ];

  it('rebuilds the same record from the log as was recorded event by event', () => {
    const stored = log.map((e) => ({ lang: 'de', key: 'gehen|verb', ...e }));
    expect(replayEvents('de', 'gehen|verb', stored)).toEqual(record(log));
    expect(replayEvents('de', 'x', [])).toBeUndefined();
  });

  it('skips entries it does not know', () => {
    const r = replayEvents('de', 'x', [{ type: 'exposure', at: 1 }, { type: 'fromTheFuture', at: 2 }, { nonsense: true }]);
    expect(r).toMatchObject({ state: 'seen', exposures: 1 });
  });

  it('refuses to apply an undo or a card removal without the log', () => {
    expect(() => applyEvent(emptyRecord('de', 'x', 0), { type: 'cardRemoved', at: 1 })).toThrow(/replay/);
    expect(needsHistory({ type: 'undo', at: 1, of: 0 })).toBe(true);
    expect(needsHistory({ type: 'lookup', at: 1 })).toBe(false);
  });

  it('counts a listening miss (SUB-16) without moving the word', () => {
    const seen: KnowledgeEvent[] = [
      { type: 'exposure', at: 1 },
      { type: 'exposure', at: 2 },
    ];
    const missed = record([...seen, { type: 'listenMiss', at: 3 }, { type: 'listenMiss', at: 4 }]);
    const before = record(seen);
    expect(missed.listenMisses).toBe(2);
    expect({ ...missed, listenMisses: undefined, updated: before.updated }).toEqual({ ...before, listenMisses: undefined });
    expect(before.listenMisses).toBeUndefined();
    expect(needsHistory({ type: 'listenMiss', at: 1 })).toBe(false);
  });

  it('counts a glance then a click on the same word as one lookup (one visit)', () => {
    const visit: KnowledgeEvent[] = [
      { type: 'exposure', at: 0 },
      { type: 'glance', at: 10_000 },
      { type: 'lookup', at: 12_000 },
    ];
    const glanced = record(visit.slice(0, 2));
    // The lookup may take the glance's place, so it needs the log.
    expect(eventNeedsHistory(glanced, visit[2]!)).toBe(true);
    expect(() => applyEvent(glanced, visit[2]!)).toThrow(/replay/);
    expect(eventNeedsHistory(glanced, { type: 'lookup', at: 10_000 + 120_000 })).toBe(false);
    expect(eventNeedsHistory(undefined, { type: 'lookup', at: 1 })).toBe(false);
    const r = record(visit);
    expect(r).toMatchObject({ state: 'lookedUp', glances: 0, lookups: 1, change: { cause: 'lookup', at: 12_000, from: 'seen' } });
    expect(replayEvents('de', 'gehen|verb', visit)).toEqual(r);
    expect(explainState(r).text).toBe('Seen once, looked up once.');
    // One Undo takes the whole visit back.
    const undone = record([...visit, { type: 'undo', at: 20_000, of: 12_000 }]);
    expect(undone).toMatchObject({ state: 'seen', glances: 0, lookups: 0 });
    // Far apart, or with the rule off, both count.
    expect(record([visit[1]!, { type: 'lookup', at: 200_000 }])).toMatchObject({ glances: 1, lookups: 1 });
    expect(record(visit, { visitMs: 0 })).toMatchObject({ glances: 1, lookups: 1 });
  });

  it('takes back a mined card as if it had never been made (KNOW-25)', () => {
    const before: KnowledgeEvent[] = [{ type: 'exposure', at: 1 }, { type: 'lookup', at: 2 }];
    const mined: KnowledgeEvent[] = [...before, { type: 'card', at: 3, mature: false }];
    expect(record(mined).state).toBe('learning');
    const taken = record([...mined, { type: 'cardRemoved', at: 4 }]);
    const expected = record(before);
    expect(taken).toMatchObject({ state: expected.state, confirmed: false, card: 'none', change: expected.change, lookups: 1 });
    expect(record([{ type: 'card', at: 1, mature: false }, { type: 'cardRemoved', at: 2 }]).state).toBe('new');
  });

  it('applies rules passed in, such as assuming known after quiet exposures', () => {
    const quiet: KnowledgeEvent[] = Array.from({ length: 9 }, (_, i) => ({ type: 'exposure', at: Math.floor(i / 3) * DAY + i }));
    expect(record(quiet).state).toBe('seen');
    const assumed = record(quiet, { assumeKnown: true });
    expect(assumed).toMatchObject({ state: 'known', confirmed: false, change: { cause: 'seenOften' } });
    expect(assumed.pKnown).toBeGreaterThan(record([{ type: 'exposure', at: 1 }]).pKnown!);
  });

  it('finds the card events a card’s answers stand for that the log lacks (DATA-02)', () => {
    const card = {
      lang: 'de',
      key: 'gehen|verb',
      created: DAY,
      reviews: [
        { at: 2 * DAY, rating: 'good' as const, stability: 5 },
        { at: 9 * DAY, rating: 'again' as const, stability: 30 },
        { at: 40 * DAY, rating: 'easy' as const, stability: 60 },
      ],
    };
    const logged = [{ type: 'exposure', at: 0 }, { type: 'card', at: DAY, mature: false, lang: 'de', key: 'gehen|verb' }];
    expect(cardHistoryEvents(logged, [card])).toEqual([
      { type: 'card', at: 2 * DAY, mature: false },
      { type: 'card', at: 9 * DAY, mature: false },
      { type: 'card', at: 40 * DAY, mature: true },
    ]);
    const all = [...logged, ...cardHistoryEvents(logged, [card])] as KnowledgeEvent[];
    expect(replayEvents('de', 'gehen|verb', all)).toMatchObject({ state: 'known', card: 'mature' });
  });

  it('keeps a vocabulary-check assumption through glances, and drops it on a lookup', () => {
    const glances: KnowledgeEvent[] = [
      { type: 'assumeKnown', at: 0 },
      { type: 'exposure', at: DAY },
      { type: 'glance', at: DAY + 1 },
      { type: 'glance', at: 3 * DAY },
    ];
    expect(record(glances)).toMatchObject({ state: 'known', confirmed: false, glances: 2, change: { cause: 'assumedKnown' } });
    expect(record([...glances, { type: 'lookup', at: 4 * DAY }])).toMatchObject({ state: 'lookedUp', change: { cause: 'lookup' } });
    expect(record(glances, { glanceDropsAssumed: true }).state).toBe('lookedUp');
  });
});

describe('explaining a state (KNOW-14)', () => {
  it('says why in plain words and offers an undo that works', () => {
    const log: KnowledgeEvent[] = [{ type: 'exposure', at: 1 }, { type: 'glance', at: 2 }];
    const explained = explainState(record(log));
    expect(explained).toMatchObject({ state: 'lookedUp', cause: 'glance', text: 'Seen once, looked up once.', undoOf: 2 });
    const undo = undoEvent(explained, 3)!;
    expect(undo).toEqual({ type: 'undo', at: 3, of: 2 });
    const after = explainState(record([...log, undo]));
    expect(after).toMatchObject({ state: 'seen', text: 'Seen once, never looked up.' });
  });

  it('offers no undo for the learner’s own marks', () => {
    const marked = explainState(record([{ type: 'mark', at: 1, state: 'known' }]));
    expect(marked.text).toBe('You marked it known.');
    expect(undoEvent(marked)).toBeUndefined();
  });

  it('explains a word with no record and says when it is not counted', () => {
    expect(explainState(undefined).text).toBe('You have not met this word yet.');
    expect(explainState(undefined, 'number')).toMatchObject({ autoIgnore: 'number' });
  });
});

describe('ignore list (KNOW-18)', () => {
  const analysed = (line: string, unknown: string[] = []) =>
    splitWords([line]).map((tokens) =>
      tokens.map((t) => (t.isWord ? { ...t, itemKey: t.text.toLowerCase(), entryIds: unknown.includes(t.text) ? undefined : [1] } : t)),
    );

  it('classifies names, numbers and sounds', () => {
    const [classes] = classifyTokens(analysed('Hmmm, gestern war Kowalski 3D im Kino', ['Kowalski']));
    const [tokens] = analysed('Hmmm, gestern war Kowalski 3D im Kino', ['Kowalski']);
    const found = tokens!.flatMap((t, i) => (classes![i] ? [[t.text, classes![i]]] : []));
    expect(found).toEqual([['Hmmm', 'interjection'], ['Kowalski', 'name'], ['3D', 'number']]);
  });

  it('measures comprehension without names, numbers or ignored words', () => {
    const lines = analysed('Gestern war Kowalski im Kino', ['Kowalski']);
    const known = (key: string) => ({ ...replayEvents('de', key, [{ type: 'mark', at: 1, state: 'known' }])! });
    const records = new Map([['gestern', known('gestern')], ['war', known('war')], ['im', replayEvents('de', 'im', [{ type: 'mark', at: 1, state: 'ignored' }])!]]);
    expect(linesComprehension(lines, records)).toEqual({ known: 2, total: 3, ratio: 2 / 3, excluded: 2 });
    expect(linesComprehension(lines, {})).toMatchObject({ known: 0, total: 4, excluded: 1 });
  });
});

// W35: forgetting (KNOW-22) and the weekly sweep (KNOW-11).
describe('forgetting and the weekly sweep', () => {
  const rules = { assumeKnown: true };
  const quiet: KnowledgeEvent[] = Array.from({ length: 9 }, (_, i) => ({ type: 'exposure', at: Math.floor(i / 3) * DAY + i }));

  it('fades a word only taken as known, never one the learner marked', () => {
    const seeded = record([{ type: 'assumeKnown', at: 0 }]);
    const marked = record([{ type: 'mark', at: 0, state: 'known' }]);
    const [soon, late, own] = [...decayOf([seeded, seeded], 30 * DAY), ...decayOf([marked], 2000 * DAY)];
    expect(soon).toMatchObject({ idleDays: 30, fading: false });
    expect(late!.fading).toBe(false);
    expect(decayOf([seeded], 200 * DAY)[0]).toMatchObject({ idleDays: 200, fading: true });
    expect(own!.fading).toBe(false);
    expect(own!.pNow).toBeLessThan(marked.pKnown!);
    expect(decayOf([], 0)).toEqual([]);
  });

  it('says so in the explanation', () => {
    const seeded = record([{ type: 'assumeKnown', at: 0 }]);
    const ex = explainStateAt(seeded, null, 200 * DAY, rules);
    expect(ex).toMatchObject({ fading: true, idleDays: 200 });
    expect(ex.text).toMatch(/about 6 months, so it may be fading\.$/);
    expect(explainStateAt(seeded, null, DAY).fading).toBeUndefined();
  });

  it('offers words seen often and records an answer that replays', () => {
    const assumed = record(quiet, rules);
    const items = sweepCandidates([assumed, record([{ type: 'mark', at: 0, state: 'known' }])], 3 * DAY, rules);
    expect(items).toEqual([expect.objectContaining({ key: 'gehen|verb', reason: 'seenOften', streak: 9, streakSessions: 3 })]);
    const no = sweepAnswer(assumed, false, 4 * DAY)!;
    expect(no).toEqual({ type: 'undo', at: 4 * DAY, of: assumed.change!.at });
    expect(record([...quiet, no], rules)).toMatchObject({ state: 'seen', streak: 0 });
    const yes = sweepAnswer(assumed, true, 4 * DAY)!;
    expect(record([...quiet, yes], rules)).toMatchObject({ state: 'known', confirmed: true });
    expect(sweepAnswer(record([...quiet, yes], rules), true, 5 * DAY)).toBeUndefined();
  });
});
