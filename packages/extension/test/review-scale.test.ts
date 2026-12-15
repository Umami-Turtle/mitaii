/**
 * Reviews at scale, the pure parts: leeches (SRS-13), sibling control (SRS-21), the card browser's
 * list (SRS-25), the workload forecast's arithmetic (SRS-23) and the icon's due count (SRS-31).
 */
import type { CardMemory } from '@mitaii/engine';
import { describe, expect, it, vi } from 'vitest';
import type { Card, Scene } from '../lib/cards.ts';

vi.mock('wxt/browser', () => ({ browser: {} }));

const { LEECH_EVERY, LEECH_LAPSES, PARK_DAYS, afterAnswer, becomesLeech, handleLeech, isOpenLeech, markLeech, sceneToShow, unpark, withNewScene } = await import('../lib/review/leech.ts');
const { siblingKeys, spreadSiblings } = await import('../lib/review/siblings.ts');
const { cardRow, cardState, cleanTag, facets, filterRows } = await import('../lib/review/browse.ts');
const { recentPace, simulateGood, summarize, PACE_DAYS } = await import('../lib/review/workload.ts');
const { badgeText } = await import('../lib/review/badge.ts');
const { computeFlags } = await import('../lib/review/flags.ts');

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 15, 12);

function memory(over: Partial<CardMemory> = {}): CardMemory {
  return { stability: 5, difficulty: 5, stabilityFast: 5, lastReview: NOW - DAY, due: NOW, reps: 3, lapses: 0, ...over };
}

function scene(id: string, sentence: string, title = 'A video'): Scene {
  return { id, sentence, marks: [[0, 1]], source: { site: 'youtube', id: 'v', title, url: 'u', startMs: 0, endMs: 1000 }, hasFrame: false, at: 0 };
}

function card(id: string, over: Partial<Card> = {}): Card {
  return { id, lang: 'de', kind: 'word', itemKey: id, headword: id, gloss: 'x', scenes: [scene(`${id}#1`, `${id} hier.`)], created: 0, status: 'review', due: NOW, memory: memory(), ...over };
}

describe('leeches (SRS-13)', () => {
  it('becomes a leech at the sixth lapse and every fourth after, only when a lapse happens', () => {
    const at = (lapses: number) => becomesLeech(memory({ lapses: lapses - 1 }), memory({ lapses }));
    expect(at(LEECH_LAPSES - 1)).toBe(false);
    expect(at(LEECH_LAPSES)).toBe(true);
    expect(at(LEECH_LAPSES + 1)).toBe(false);
    expect(at(LEECH_LAPSES + LEECH_EVERY)).toBe(true);
    // A good answer on a card with many lapses is no new leech.
    expect(becomesLeech(memory({ lapses: LEECH_LAPSES }), memory({ lapses: LEECH_LAPSES }))).toBe(false);
    expect(becomesLeech(undefined, memory({ lapses: LEECH_LAPSES }))).toBe(false);
  });

  it('marks the card, and the mark raises the inbox flag until dealt with', () => {
    const before = memory({ lapses: 5 });
    const marked = markLeech(card('a', { memory: memory({ lapses: 6 }) }), before, NOW);
    expect(marked.leech).toEqual({ at: NOW, lapses: 6 });
    expect(isOpenLeech(marked)).toBe(true);
    expect(computeFlags(marked)).toContain('leech');
    const kept = handleLeech(marked, 'keep', NOW);
    expect(isOpenLeech(kept)).toBe(false);
    expect(computeFlags(kept)).not.toContain('leech');
    expect(markLeech(card('b'), memory(), NOW).leech).toBeUndefined();
  });

  it('shows another scene, or waits for the next one mined', () => {
    const two = card('a', { scenes: [scene('a#1', 'Eins.'), scene('a#2', 'Zwei.')], memory: memory({ reps: 4 }), leech: { at: 1, lapses: 6 } });
    expect(sceneToShow(two).id).toBe('a#1');
    const other = handleLeech(two, 'scene', NOW);
    expect(other.pinnedScene).toBe('a#2');
    expect(sceneToShow(other).id).toBe('a#2');
    // Once answered, the rotation goes on as before.
    expect(afterAnswer(other).pinnedScene).toBeUndefined();

    const one = handleLeech(card('b', { leech: { at: 1, lapses: 6 } }), 'scene', NOW);
    expect(one.wantsScene).toBe(true);
    const mined = withNewScene({ ...one, scenes: [...one.scenes, scene('b#2', 'Neu.')] }, 'b#2');
    expect(mined.pinnedScene).toBe('b#2');
    expect(mined.wantsScene).toBeUndefined();
    expect(withNewScene(card('c'), 'c#2').pinnedScene).toBeUndefined();
  });

  it('keeps a memory aid, and clears it when emptied', () => {
    const aid = handleLeech(card('a'), 'mnemonic', NOW, '  Bank = bench  ');
    expect(aid).toMatchObject({ mnemonic: 'Bank = bench', leech: { handled: 'mnemonic' } });
    expect(handleLeech(aid, 'mnemonic', NOW, ' ').mnemonic).toBeUndefined();
  });

  it('parks a card for a month and brings it back due', () => {
    const parked = handleLeech(card('a', { due: NOW + 3 * DAY }), 'park', NOW);
    expect(parked).toMatchObject({ status: 'suspended', parkedUntil: NOW + PARK_DAYS * DAY });
    expect(cardState(parked, NOW)).toBe('parked');
    expect(unpark(parked, NOW + DAY)).toBeUndefined();
    const back = unpark(parked, NOW + PARK_DAYS * DAY)!;
    expect(back.status).toBe('review');
    expect(back.parkedUntil).toBeUndefined();
    expect(back.due).toBe(NOW + 3 * DAY);
    expect(unpark({ ...parked, due: NOW + 90 * DAY }, NOW + 40 * DAY)!.due).toBe(NOW + 40 * DAY);
    expect(unpark(card('b'), NOW)).toBeUndefined();
  });
});

describe('sibling control (SRS-21)', () => {
  const fresh = (c: Card) => ({ id: c.id, card: c, fresh: true });
  const due = (c: Card) => ({ id: c.id, card: c, fresh: false });

  it('keeps one card per line, whatever the spacing and case', () => {
    const a = card('a', { scenes: [scene('a#1', 'Ich sitze auf der Bank.')] });
    const b = card('b', { scenes: [scene('b#1', 'ich  sitze auf der bank.')] });
    const c = card('c', { kind: 'sentence', scenes: [scene('c#1', 'Ich sitze auf der Bank.')] });
    const d = card('d', { scenes: [scene('d#1', 'Etwas anderes.')] });
    const { kept, held } = spreadSiblings([due(a), fresh(b), fresh(c), due(d)]);
    expect(kept.map((x) => x.id)).toEqual(['a', 'd']);
    expect(held.map((x) => x.id)).toEqual(['b', 'c']);
  });

  it('counts cards answered earlier today, but not the card itself', () => {
    const a = card('a', { scenes: [scene('a#1', 'Gleich.')] });
    const b = card('b', { scenes: [scene('b#1', 'Gleich.')] });
    expect(spreadSiblings([due(b)], [due(a)]).held.map((x) => x.id)).toEqual(['b']);
    // Answered "again" earlier today, the card itself comes back.
    expect(spreadSiblings([due(a)], [due(a)]).kept.map((x) => x.id)).toEqual(['a']);
  });

  it('holds a new kanji word sharing a character, but not two reviews', () => {
    const ja = (id: string, headword: string, line: string) => card(id, { lang: 'ja', headword, scenes: [scene(`${id}#1`, line)] });
    expect(siblingKeys(ja('x', '電車', 'a')).characters).toEqual(['ja\t電', 'ja\t車']);
    expect(siblingKeys(card('y', { headword: 'Bank' })).characters).toEqual([]);
    const train = ja('t', '電車', '電車が来た。');
    const phone = ja('p', '電話', '電話して。');
    const car = ja('c', '車', '車がある。');
    // Two reviews sharing 電: both shown.
    expect(spreadSiblings([due(train), due(phone)]).held).toEqual([]);
    // A new word after a review with the same character: held.
    expect(spreadSiblings([due(train), fresh(phone)]).held.map((x) => x.id)).toEqual(['p']);
    // A review after a new word with the same character: held too.
    expect(spreadSiblings([fresh(car), due(train)]).held.map((x) => x.id)).toEqual(['t']);
    // A sentence card's characters do not count.
    const line = card('s', { lang: 'ja', kind: 'sentence', headword: '電車が来た', scenes: [scene('s#1', '別の文。')] });
    expect(spreadSiblings([fresh(line), fresh(phone)]).held).toEqual([]);
  });
});

describe('the card browser (SRS-25)', () => {
  const rows = [
    card('apfel', { headword: 'Apfel', gloss: 'apple', tags: ['food'], created: 3, scenes: [scene('1', 'Der Apfel ist rot.', 'Kochen')], memory: memory({ stability: 40, lapses: 1 }), due: NOW + 9 * DAY }),
    card('birne', { headword: 'Birne', gloss: 'pear', tags: ['food', 'fruit'], created: 1, scenes: [scene('2', 'Eine Birne.', 'Markt')], status: 'new', memory: undefined }),
    card('bank', { headword: 'Bank', gloss: 'bench', created: 2, scenes: [scene('3', 'Auf der Bank.', 'Kochen')], memory: memory({ stability: 0.2, lapses: 7 }), leech: { at: 1, lapses: 7 } }),
    card('tisch', { headword: 'Tisch', gloss: 'table', created: 4, status: 'suspended', flags: ['sense'] }),
    card('stuhl', { headword: 'Stuhl', gloss: 'chair', created: 5, buriedUntil: NOW + DAY, flags: ['sense'] }),
  ].map((c) => cardRow(c, NOW));

  it('tells the states apart', () => {
    expect(Object.fromEntries(rows.map((r) => [r.id, r.state]))).toEqual({ apfel: 'mature', birne: 'new', bank: 'learning', tisch: 'suspended', stuhl: 'buried' });
    expect(cardState({ status: 'review', memory: memory({ stability: 3 }) }, NOW)).toBe('young');
    expect(rows.find((r) => r.id === 'bank')).toMatchObject({ leech: true, openLeech: true, lapses: 7 });
    // A suspended card's flags do not count.
    expect(rows.find((r) => r.id === 'tisch')!.flags).toBe(0);
  });

  it('searches every field, all words, and #tags', () => {
    const ids = (q: Parameters<typeof filterRows>[1]) => filterRows(rows, q).map((r) => r.id);
    expect(ids({ search: 'APPLE' })).toEqual(['apfel']);
    expect(ids({ search: 'der rot' })).toEqual(['apfel']);
    expect(ids({ search: 'kochen' }).sort()).toEqual(['apfel', 'bank']);
    expect(ids({ search: '#fruit' })).toEqual(['birne']);
    expect(ids({ search: 'nichts' })).toEqual([]);
  });

  it('filters by state, source, tag, leeches and flags, and sorts', () => {
    const ids = (q: Parameters<typeof filterRows>[1]) => filterRows(rows, q).map((r) => r.id);
    expect(ids({ states: ['new', 'mature'], sort: 'word' })).toEqual(['apfel', 'birne']);
    expect(ids({ source: 'Kochen', sort: 'created' })).toEqual(['bank', 'apfel']);
    expect(ids({ tag: 'food', sort: 'created', descending: true })).toEqual(['apfel', 'birne']);
    expect(ids({ leeches: true })).toEqual(['bank']);
    expect(ids({ flagged: true })).toEqual(['stuhl']);
    expect(ids({ sort: 'lapses', descending: true })[0]).toBe('bank');
    expect(ids({ sort: 'word' })).toEqual(['apfel', 'bank', 'birne', 'stuhl', 'tisch']);
  });

  it('offers sources and tags most used first, and tidies a typed tag', () => {
    expect(facets(rows)).toEqual({ sources: ['A video', 'Kochen', 'Markt'], tags: ['food', 'fruit'] });
    expect(cleanTag('  #my new tag ')).toBe('my-new-tag');
    expect(cleanTag('###')).toBe('');
  });

  it('filters five thousand rows quickly', () => {
    const many = Array.from({ length: 5000 }, (_, i) => cardRow(card(`c${i}`, { headword: `Wort${i}`, tags: i % 3 ? [] : ['drei'] }), NOW));
    const start = performance.now();
    const found = filterRows(many, { search: 'wort4', tag: 'drei', sort: 'word' });
    expect(performance.now() - start).toBeLessThan(200);
    expect(found.length).toBeGreaterThan(100);
  });
});

describe('workload forecast (SRS-23)', () => {
  // The same stand-in as the review tests: "good" multiplies the interval by 2.5.
  const review = (m: CardMemory | undefined, at: number): CardMemory => {
    const stability = m ? m.stability * 2.5 : 2;
    return { stability, difficulty: 5, stabilityFast: stability, lastReview: at, due: at + stability * DAY, reps: (m?.reps ?? 0) + 1, lapses: m?.lapses ?? 0 };
  };
  const today = Date.UTC(2026, 11, 15, 4);

  it('reviews each card on its day, and new cards as the pace allows', () => {
    const cards = [memory({ due: today + 2 * 3_600_000, stability: 1 }), memory({ due: today + 3 * DAY })];
    const days = simulateGood({ cards, todayStart: today, days: 10, newPerDay: 0.5, newAvailable: 3, freshAgain: 0, seed: 1 }, review);
    expect(days).toHaveLength(10);
    expect(days[0]!.reviews).toBe(1);
    expect(days[3]!.reviews).toBeGreaterThanOrEqual(1);
    // Half a card a day, three waiting: days 2, 4 and 6 bring one each, then none are left.
    expect(days.map((d) => d.fresh)).toEqual([0, 1, 0, 1, 0, 1, 0, 0, 0, 0]);
    expect(days.every((d) => d.lapses === 0)).toBe(true);
  });

  it('turns answers into minutes and weekly means', () => {
    const days = Array.from({ length: 14 }, (_, i) => ({ reviews: i < 7 ? 6 : 12, fresh: 1, lapses: 0 }));
    const out = summarize(days, today, { review: 10, fresh: 30, freshAgain: 0.3 });
    expect(out.days[0]).toMatchObject({ day: today, minutes: 1.5 });
    expect(out.days[13]!.day).toBe(today + 13 * DAY);
    expect(out.firstWeek).toBe(1.5);
    expect(out.lastWeek).toBe(2.5);
  });

  it('works out the pace from the last two weeks of first answers', () => {
    const answers = [...Array.from({ length: 14 }, (_, i) => today - i * DAY + 1000), today - 30 * DAY];
    expect(recentPace(answers, today)).toBe(1);
    expect(recentPace([], today)).toBe(0);
    expect(PACE_DAYS).toBe(14);
  });
});

describe('due count on the icon (SRS-31)', () => {
  it('is empty with nothing due and never wider than the icon', () => {
    expect(badgeText(0)).toBe('');
    expect(badgeText(Number.NaN)).toBe('');
    expect(badgeText(7)).toBe('7');
    expect(badgeText(999)).toBe('999');
    expect(badgeText(1000)).toBe('999+');
  });
});
