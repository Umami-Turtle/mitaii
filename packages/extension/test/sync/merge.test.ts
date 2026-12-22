/** DATA-11: the merge rules hold whatever the order, however often, and no answer is ever lost. */
import { describe, expect, it } from 'vitest';
import { combineBatches, comparePart, counterTotal, FOLDS, foldId, isLive, join, laterFold, mergeItem, observe, ownShare, rowAfter, sameState, visibleParts, visibleSeen, type Batch, type Fold, type ItemState, type Part } from '../../lib/sync/merge.ts';

/** A small seeded generator, so a failure can be run again. */
function random(seed: number) {
  let s = seed >>> 0;
  const next = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { next, int: (n: number) => Math.floor(next() * n), pick: <T>(xs: readonly T[]) => xs[Math.floor(next() * xs.length)]! };
}
type R = ReturnType<typeof random>;

const shuffle = <T>(r: R, xs: readonly T[]): T[] => {
  const out = [...xs];
  for (let i = out.length - 1; i > 0; i--) {
    const j = r.int(i + 1);
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
};

const DEVICES = ['aa', 'bb', 'cc'];
const PARTS = ['', 'notes', 's:1', 's:2'];

/** Any state at all, with many equal times. A value belongs to its hash, as in real data. */
function anyState(r: R): ItemState {
  const p: Record<string, Part> = {};
  for (const name of PARTS) {
    if (r.next() < 0.4) continue;
    const h = r.next() < 0.75 ? r.pick(['x', 'y', 'z']) : undefined;
    p[name] = { t: r.int(6), d: r.pick(DEVICES), ...(h && { h, v: `value ${h}` }) };
  }
  return { c: 'cards', i: 'one', ...(r.next() < 0.4 && { del: { t: r.int(6), d: r.pick(DEVICES) } }), p };
}

const norm = (s: ItemState) => JSON.stringify([s.del ?? null, Object.entries(s.p).sort(([a], [b]) => (a < b ? -1 : 1)).map(([n, x]) => [n, x.t, x.d, x.h ?? null, x.v ?? null])]);

describe('merging two states of an item', () => {
  it('gives the same whatever the order, and merging again changes nothing', () => {
    for (let seed = 0; seed < 5000; seed++) {
      const r = random(seed);
      const [a, b, c] = [anyState(r), anyState(r), anyState(r)];
      expect(norm(mergeItem(a, b)), `commutes, seed ${seed}`).toBe(norm(mergeItem(b, a)));
      expect(norm(mergeItem(mergeItem(a, b), c)), `associates, seed ${seed}`).toBe(norm(mergeItem(a, mergeItem(b, c))));
      expect(norm(mergeItem(a, a))).toBe(norm(a));
      const ab = mergeItem(a, b);
      expect(norm(mergeItem(ab, b)), `absorbs, seed ${seed}`).toBe(norm(ab));
      expect(sameState(mergeItem(ab, a), ab)).toBe(true);
    }
  });

  it('keeps the data when a change and a deletion have the same time', () => {
    const live: ItemState = { c: 'n', i: '1', p: { '': { t: 5, d: 'aa', h: 'x' } } };
    expect(isLive(mergeItem(live, { c: 'n', i: '1', del: { t: 5, d: 'bb' }, p: {} }))).toBe(true);
    expect(isLive(mergeItem(live, { c: 'n', i: '1', del: { t: 6, d: 'bb' }, p: {} }))).toBe(false);
    expect(comparePart({ t: 5, d: 'aa', h: 'x' }, { t: 5, d: 'zz' })).toBeGreaterThan(0);
  });

  it('keeps both devices’ changes to different parts of a card, and scenes of both', () => {
    const base: ItemState = { c: 'cards', i: '1', p: { '': { t: 1, d: 'aa', h: 'x' }, notes: { t: 1, d: 'aa', h: 'n' }, 's:1': { t: 1, d: 'aa', h: 's1' } } };
    const a = observe(base, 'cards', '1', { parts: { '': 'x', notes: 'N', 's:1': 's1' } }, 10, 'aa')!;
    const b = observe(base, 'cards', '1', { parts: { '': 'X', notes: 'n', 's:1': 's1', 's:2': 's2' } }, 9, 'bb')!;
    expect(Object.fromEntries(Object.entries(visibleParts(mergeItem(a, b))!).map(([n, p]) => [n, p.h]))).toEqual({ '': 'X', notes: 'N', 's:1': 's1', 's:2': 's2' });
  });

  it('brings a deleted card back with the scene mined for it elsewhere since, not with its old ones', () => {
    const base: ItemState = { c: 'cards', i: '1', p: { '': { t: 1, d: 'aa', h: 'x', v: 1 }, 's:1': { t: 1, d: 'aa', h: 's1' } } };
    const gone = observe(base, 'cards', '1', undefined, 5, 'aa')!;
    const more = observe(base, 'cards', '1', { parts: { '': 'x', 's:1': 's1', 's:2': 's2' } }, 6, 'bb')!;
    expect(Object.keys(visibleParts(mergeItem(gone, more))!)).toEqual(['', 's:2']);
    // Mined again from scratch on the same device: a new card, its old scenes stay gone.
    const again = observe(gone, 'cards', '1', { parts: { '': 'x', 's:3': 's3' } }, 5, 'aa')!;
    expect(Object.keys(visibleParts(again)!).sort()).toEqual(['', 's:3']);
  });
});

describe('noticing changes', () => {
  it('dates a change after what it replaces, even with a clock that runs behind', () => {
    const s: ItemState = { c: 'n', i: '1', p: { '': { t: 1000, d: 'bb', h: 'x' } } };
    const next = observe(s, 'n', '1', { parts: { '': 'y' } }, 400, 'aa')!;
    expect(next.p['']!.t).toBe(1001);
    expect(mergeItem(s, next).p['']!.h).toBe('y');
    expect(observe(next, 'n', '1', { parts: { '': 'y' } }, 9999, 'aa')).toBe(next);
    expect(observe(next, 'n', '1', undefined, 3, 'aa')!.del!.t).toBe(1002);
  });

  it('dates an answer by when it was given, a nudge right after it, and taking it back now', () => {
    const s: ItemState = { c: 'cards', i: '1', p: { memory: { t: 1000, d: 'aa', h: 'm1' } } };
    const answered = observe(s, 'cards', '1', { parts: { memory: 'm2' }, when: { memory: 50_000 } }, 90_000, 'aa')!;
    expect(answered.p.memory!.t).toBe(50_000);
    expect(observe(answered, 'cards', '1', { parts: { memory: 'nudged' }, when: { memory: 50_000 } }, 90_000, 'aa')!.p.memory!.t).toBe(50_001);
    expect(observe(answered, 'cards', '1', { parts: { memory: 'm1' }, when: { memory: 1000 } }, 90_000, 'aa')!.p.memory!.t).toBe(90_000);
  });

  it('a device that joins never overrules what is dated, and deletes nothing', () => {
    const shared: ItemState = { c: 'notes', i: '1', p: { '': { t: 500, d: 'aa', h: 'new' } } };
    expect(join(shared, 'notes', '1', { parts: { '': 'old' } }, 9000, 'bb')).toBe(shared);
    expect(join(shared, 'notes', '1', { parts: { '': 'newer' }, when: { '': 800 } }, 9000, 'bb').p['']).toEqual({ t: 800, d: 'bb', h: 'newer' });
    expect(join(undefined, 'notes', '2', { parts: { '': 'mine' } }, 9000, 'bb').p['']).toEqual({ t: 1, d: 'bb', h: 'mine' });
    const deleted: ItemState = { c: 'notes', i: '1', del: { t: 600, d: 'aa' }, p: {} };
    expect(isLive(join(deleted, 'notes', '1', { parts: { '': 'old' } }, 9000, 'bb'))).toBe(false);
  });
});

describe('several devices over a long time', () => {
  /** A device as sync sees it: its data (hash per part), and the states it knows. */
  interface Device {
    id: string;
    data: Map<string, Record<string, string>>;
    known: Map<string, ItemState>;
    sent: Batch[];
    read: Record<string, number>;
  }

  function look(d: Device, now: number) {
    const items: ItemState[] = [];
    for (const i of new Set([...d.data.keys(), ...d.known.keys()])) {
      const before = d.known.get(i);
      const parts = d.data.get(i);
      const after = observe(before, i.split(':')[0]!, i, parts && { parts }, now, d.id);
      if (after && after !== before) {
        d.known.set(i, after);
        items.push(after);
      }
    }
    if (items.length) d.sent.push({ items, seen: {} });
  }

  function take(d: Device, batch: Batch) {
    for (const item of batch.items) {
      const before = d.known.get(item.i);
      const after = before ? mergeItem(before, item) : item;
      d.known.set(item.i, after);
      const parts = visibleParts(after);
      if (parts) d.data.set(item.i, Object.fromEntries(Object.entries(parts).map(([n, p]) => [n, p.h!])));
      else d.data.delete(item.i);
    }
  }

  it('ends with the same data everywhere and every answer nobody took back', () => {
    for (let seed = 0; seed < 400; seed++) {
      const r = random(seed);
      const devices: Device[] = DEVICES.map((id) => ({ id, data: new Map(), known: new Map(), sent: [], read: {} }));
      const answers = new Set<string>();
      let n = 0;
      let now = 1000;
      for (let step = 0; step < 60; step++) {
        const d = r.pick(devices);
        // Clocks up to a minute apart.
        const clock = (now += r.int(5000)) + DEVICES.indexOf(d.id) * 30_000;
        const roll = r.next();
        if (roll < 0.35) {
          const id = `review:${n++}`;
          d.data.set(id, { '': 'answer' });
          answers.add(id);
        } else if (roll < 0.6) d.data.set(`card:${r.int(4)}`, { '': `v${r.int(100)}`, notes: `n${r.int(100)}`, [`s:${r.int(5)}`]: 'scene' });
        else if (roll < 0.68) {
          const id = r.pick([...d.data.keys()]);
          if (id) {
            d.data.delete(id);
            answers.delete(id);
          }
        } else if (roll < 0.85) look(d, clock);
        else {
          // Reading another device's files: from any point it had not read, or again.
          const from = r.pick(devices);
          look(d, clock);
          for (const batch of from.sent.slice(r.int(from.sent.length + 1))) take(d, batch);
        }
      }
      for (const d of devices) look(d, (now += 100_000));
      for (const d of devices) {
        const others = shuffle(r, devices.filter((o) => o !== d));
        // One device's files come one by one in any order, another's folded into one file, some twice.
        for (const o of others) {
          if (r.next() < 0.5) take(d, combineBatches(o.id, o.sent));
          else for (const batch of shuffle(r, [...o.sent, ...o.sent.slice(0, 2)])) take(d, batch);
        }
      }
      const view = (d: Device) => JSON.stringify([...d.data].map(([i, p]) => [i, Object.entries(p).sort()]).sort());
      expect(view(devices[1]!), `seed ${seed}`).toBe(view(devices[0]!));
      expect(view(devices[2]!), `seed ${seed}`).toBe(view(devices[0]!));
      expect([...devices[0]!.data.keys()].filter((i) => i.startsWith('review:')).sort(), `no answer lost, seed ${seed}`).toEqual([...answers].sort());
      // Nothing is left to say: every device already knows what it has.
      const sent = devices.map((d) => d.sent.length);
      for (const d of devices) look(d, now + 1);
      expect(devices.map((d) => d.sent.length)).toEqual(sent);
    }
  });
});

describe('counters', () => {
  it('add every device’s own share', () => {
    let state: ItemState = { c: 'minutes', i: 'de|2026-12-22|read', p: {} };
    const add = (d: string, total: number, t: number, joining?: 'own' | 'shared') => {
      state = mergeItem(state, { ...state, p: { [d]: { t, d, h: String(t), v: ownShare(state, d, total, joining) } } });
    };
    add('aa', 100, 1);
    add('bb', 100, 2, 'shared'); // a restored copy of aa's
    expect(counterTotal(state)).toBe(100);
    add('cc', 40, 3, 'own'); // read elsewhere, on its own
    expect(counterTotal(state)).toBe(140);
    add('bb', 150, 4); // bb showed 140 and read 10 more
    add('aa', 160, 5);
    expect(counterTotal(state)).toBe(160);
    add('aa', 0, 6); // the log was emptied here: never below nothing
    expect(counterTotal(state)).toBe(50);
  });
});

describe('exposures', () => {
  it('are counted once, by themselves or in their owner’s summary', () => {
    const fold: Fold = { upto: 30, rows: [{ type: 'exposures', at: 10, last: 30, count: 3, sessions: 1 }] };
    expect(visibleSeen([10, 20, 30, 40, 40, 50], fold)).toEqual([...fold.rows, { type: 'exposure', at: 40 }, { type: 'exposure', at: 50 }]);
    expect(visibleSeen([20, 10])).toEqual([{ type: 'exposure', at: 10 }, { type: 'exposure', at: 20 }]);
    const further: Fold = { upto: 40, rows: [{ type: 'exposures', at: 10, last: 40, count: 4 }] };
    expect(laterFold(fold, further)).toBe(further);
    expect(laterFold(further, fold)).toBe(further);
    expect(laterFold(undefined, fold)).toBe(fold);
  });

  it('come out the same whether files are merged or not', () => {
    const count = (batch: Batch) => visibleSeen(batch.seen.de?.gehen ?? [], batch.items.find((i) => i.c === FOLDS)?.p['']?.v as Fold | undefined);
    for (let seed = 0; seed < 300; seed++) {
      const r = random(seed);
      const batches: Batch[] = Array.from({ length: 6 }, () => ({ items: [], seen: { de: { gehen: Array.from({ length: r.int(6) }, () => r.int(100)) } } }));
      for (const b of batches) {
        if (r.next() < 0.6) continue;
        const upto = r.int(100);
        b.items.push({ c: FOLDS, i: foldId('aa', 'de', 'gehen'), p: { '': { t: upto, d: 'aa', h: String(upto), v: { upto, rows: [{ type: 'exposures', at: 0, last: upto, count: upto }] } satisfies Fold } } });
      }
      const all = combineBatches('aa', batches);
      const cut = r.int(6);
      expect(count(combineBatches('aa', [combineBatches('aa', shuffle(r, batches.slice(cut))), combineBatches('aa', batches.slice(0, cut)), batches[0]!]))).toEqual(count(all));
    }
  });

  it('that a copied log and its original both hold are not counted twice', () => {
    expect(rowAfter({ type: 'exposure', at: 5 }, 10)).toBeUndefined();
    expect(rowAfter({ type: 'exposure', at: 11 }, 10)).toEqual({ type: 'exposure', at: 11 });
    expect(rowAfter({ type: 'exposures', at: 0, last: 100, count: 10, sessions: 4 }, 50)).toEqual({ type: 'exposures', at: 51, last: 100, count: 5, sessions: 2 });
  });
});
