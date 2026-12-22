/** DATA-04, DATA-05, DATA-11 (W74): whole browsers syncing through one place, with everything that can go wrong. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { answer, clock, crash, frame, makeDevice, MemoryPlace, mine, T0, type Device } from './devices.ts';

const MIN = 60_000;
const DAY = 86_400_000;
const tick = (ms = MIN) => (clock.now += ms);

async function settle(place: MemoryPlace, ...devices: Device[]) {
  for (let n = 0; n < 3; n++) for (const d of devices) {
    tick();
    const report = await d.sync(place);
    expect(report.hold).toBeUndefined();
  }
}
async function same(...devices: Device[]) {
  const [first, ...rest] = await Promise.all(devices.map((d) => d.everything()));
  for (const other of rest) expect(other).toEqual(first);
  return first!;
}
async function timeLog(d: Device, day: string, minutes: number) {
  const log = (d.storage.get('immersionLog') ?? { days: {}, sources: {}, manual: [] }) as { days: Record<string, Record<string, Record<string, number>>> };
  ((log.days.de ??= {})[day] ??= {}).read = (log.days.de[day]!.read ?? 0) + minutes * MIN;
  await d.area.set({ immersionLog: log });
}
const watched = (d: Device, day = '2026-12-01') => (d.storage.get('immersionLog') as { days: { de: Record<string, { read: number }> } }).days.de[day]!.read / MIN;

const doc = (id: string, title: string) => ({ id, kind: 'text' as const, title, lang: 'de', created: T0, opened: T0, chapters: [{ title: '', chars: 10 }], toc: [], chars: 10 });

/** A learner's first weeks on one browser. */
async function fill(d: Device, tag: string, from = T0) {
  await mine(d, `${tag}haus`, from, `picture ${tag}`);
  await mine(d, `${tag}baum`, from + MIN);
  await answer(d, `${tag}haus`, from + 2 * MIN);
  await answer(d, `${tag}haus`, from + DAY);
  for (let n = 0; n < 5; n++) await d.see('laufen', from + n * MIN + tag.length);
  await d.db.recordEvents('de', [`${tag}wort`], { type: 'mark', at: from, state: 'known' });
  await d.notes.setNote({ lang: 'de', key: `${tag}haus`, text: `note ${tag}`, tags: [] } as never);
  await d.bookmarks.changeBookmarks('lineBookmarks:de', (l) => [...l, { id: `line-${tag}`, lang: 'de', text: `Zeile ${tag}`, source: { site: 't', url: '', title: 'F' }, at: from } as never]);
  await d.reader.saveDoc(doc(`doc-${tag}`, tag) as never, [`<p>Text ${tag}</p>`], [{ path: 'a.png', blob: new Blob([new Uint8Array([1, 2, tag.length])], { type: 'image/png' }) }]);
  await timeLog(d, '2026-12-01', 10);
}

beforeEach(() => {
  clock.now = T0 + 2 * DAY;
  crash.disarm();
});

describe('two browsers', () => {
  it('bring data of their own together, then keep each other up to date', async () => {
    const place = new MemoryPlace();
    const [a, b] = [await makeDevice('A'), await makeDevice('B')];
    await fill(a, 'a');
    await fill(b, 'bb');
    await settle(place, a, b);
    const all = await same(a, b);
    expect(all.cards).toHaveLength(4);
    expect(all.reviews).toHaveLength(4);
    expect(all.docs).toHaveLength(2);
    expect(all.media).toHaveLength(2);
    expect(all.lines).toHaveLength(2);
    expect(await a.seen('laufen')).toBe(10);
    expect(await b.seen('laufen')).toBe(10);
    expect(watched(a)).toBe(20);
    expect(a.backups()).toBe(1);

    // Changes in different parts of one card, an answer, a removal, more minutes.
    tick();
    await a.cards.updateCard((await a.cards.cardsOf('de')).find((c) => c.headword === 'ahaus')!.id, (c) => ({ ...c, gloss: 'house' }));
    await answer(b, 'ahaus', clock.now);
    await b.cards.deleteRecords(await b.cards.cardRecords((await b.cards.cardsOf('de')).filter((c) => c.headword === 'bbbaum').map((c) => c.id)));
    await a.see('laufen', clock.now);
    await timeLog(a, '2026-12-01', 5);
    await timeLog(b, '2026-12-01', 7);
    await settle(place, a, b);
    const later = await same(a, b);
    expect(later.cards).toHaveLength(3);
    expect(later.reviews).toHaveLength(5);
    const card = (await b.cards.cardsOf('de')).find((c) => c.headword === 'ahaus')!;
    expect(card.gloss).toBe('house');
    expect(card.memory?.lastReview).toBeGreaterThan(T0 + DAY);
    expect(await b.seen('laufen')).toBe(11);
    expect(watched(b)).toBe(32);
  });

  it('say nothing more once they agree', async () => {
    const place = new MemoryPlace();
    const [a, b] = [await makeDevice('A'), await makeDevice('B')];
    await fill(a, 'a');
    await settle(place, a, b);
    await settle(place, a, b);
    const files = [...place.files.keys()].filter((n) => n.startsWith('ops/')).sort();
    for (let n = 0; n < 4; n++) for (const d of [a, b]) {
      tick();
      expect((await d.sync(place)).sent).toBe(0);
    }
    expect([...place.files.keys()].filter((n) => n.startsWith('ops/')).sort()).toEqual(files);
  });

  it('syncing at the very same time loses nothing', async () => {
    const place = new MemoryPlace();
    const [a, b, c] = [await makeDevice('A'), await makeDevice('B'), await makeDevice('C')];
    await fill(a, 'a');
    await fill(b, 'bb');
    await fill(c, 'ccc');
    for (let n = 0; n < 4; n++) {
      tick();
      await Promise.all([a, b, c].map(async (d) => {
        await answer(d, d === a ? 'ahaus' : d === b ? 'bbhaus' : 'ccchaus', clock.now + d.name.charCodeAt(0));
        await d.sync(place);
      }));
    }
    await settle(place, a, b, c);
    const all = await same(a, b, c);
    expect(all.reviews).toHaveLength(6 + 12);
    expect(await c.seen('laufen')).toBe(15);
    expect(watched(c)).toBe(30);
  });

  it('a copy of the same data (a restored backup) is not counted twice', async () => {
    const place = new MemoryPlace();
    const a = await makeDevice('A');
    await fill(a, 'a');
    const copy = await a.snapshot.dumpMain();
    const b = await makeDevice('B');
    await b.snapshot.restoreMain(structuredClone(copy));
    await a.see('laufen', T0 + DAY);
    await b.see('laufen', T0 + DAY + 1);
    await b.see('laufen', T0 + DAY + 2);
    await timeLog(b, '2026-12-01', 3);
    await settle(place, a, b);
    const all = await same(a, b);
    expect(all.cards).toHaveLength(2);
    expect(all.reviews).toHaveLength(2);
    expect(await a.seen('laufen')).toBe(8);
    expect(watched(a)).toBe(13);
  });

  it('two copies that join at the same moment are not counted twice either', async () => {
    const place = new MemoryPlace();
    const a = await makeDevice('A');
    await fill(a, 'a');
    const copy = await a.snapshot.dumpMain();
    const b = await makeDevice('B');
    await b.snapshot.restoreMain(structuredClone(copy));
    await b.see('laufen', T0 + DAY);
    await Promise.all([a.sync(place), b.sync(place)]);
    await settle(place, a, b);
    await same(a, b);
    expect(await a.seen('laufen')).toBe(6);
  });
});

describe('interruptions', () => {
  it('a connection lost at any request, before or after it was done, or in the middle of a file', async () => {
    for (const how of ['before', 'after', 'cut'] as const) {
      const place = new MemoryPlace();
      const [a, b] = [await makeDevice('A'), await makeDevice('B')];
      await fill(a, 'a');
      await fill(b, 'bb');
      for (let n = 1; n < 26; n++) {
        for (const d of [a, b]) {
          tick();
          place.fail(n, how);
          await d.sync(place).catch(() => undefined);
          place.heal();
        }
      }
      await settle(place, a, b);
      const all = await same(a, b);
      expect(all.cards, how).toHaveLength(4);
      expect(all.reviews, how).toHaveLength(4);
      expect(all.media, how).toHaveLength(2);
      expect(await a.seen('laufen'), how).toBe(10);
      expect(watched(b), how).toBe(20);
    }
  });

  it('the browser closed at any write, while joining and later', async () => {
    const place = new MemoryPlace();
    const [a, b] = [await makeDevice('A'), await makeDevice('B')];
    await fill(a, 'a');
    await fill(b, 'bb');
    await a.sync(place);
    for (let n = 1; n < 45; n++) {
      for (const d of [b, a]) {
        tick();
        crash.arm(n);
        await d.sync(place).catch(() => undefined);
        crash.disarm();
      }
      if (n % 9 === 0) {
        await answer(b, 'bbhaus', clock.now);
        await a.see('laufen', clock.now);
        await timeLog(b, '2026-12-01', 1);
      }
    }
    await settle(place, a, b);
    const all = await same(a, b);
    expect(all.reviews).toHaveLength(4 + 4);
    expect(await b.seen('laufen')).toBe(14);
    expect(watched(a)).toBe(24);
  });
});

/** Numbers that look random and are the same every time. */
function random(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// A test that fails between arming and disarming must not close the browsers of the next one.
afterEach(() => crash.disarm());

describe('three browsers in daily use, with failures', () => {
  it.each([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12])('end with the same data and every answer (%i)', { timeout: 90_000 }, async (seed) => {
    const rnd = random(seed);
    const pick = <T>(list: readonly T[]) => list[Math.floor(rnd() * list.length)]!;
    const place = new MemoryPlace();
    const devices = [await makeDevice('A'), await makeDevice('B'), await makeDevice('C')];
    // The passphrase is typed until a browser has joined; after that it uses the keys it kept.
    const joined = new Set<Device>();
    const sync = async (d: Device) => {
      const report = await d.sync(place, seed % 2 || joined.has(d) ? {} : { passphrase: 'correct horse' });
      joined.add(d);
      return report;
    };
    const words = ['haus', 'baum', 'zeit', 'tag'];
    let answers = 0;
    let minutes = 0;
    const seen = new Map(words.map((w) => [w, 0]));
    for (let n = 0; n < 120; n++) {
      const d = pick(devices);
      const word = pick(words);
      tick(1000 + Math.floor(rnd() * DAY * 0.7));
      const what = rnd();
      const cards = await d.cards.cardsOf('de');
      if (what < 0.12) await mine(d, word, clock.now, rnd() < 0.5 ? `picture ${n}` : undefined);
      else if (what < 0.28) {
        if (!cards.length) continue;
        await answer(d, pick(cards).headword, clock.now);
        answers++;
      } else if (what < 0.42) {
        await d.see(word, clock.now);
        seen.set(word, seen.get(word)! + 1);
      } else if (what < 0.47) {
        await timeLog(d, '2026-12-01', 1);
        minutes++;
      } else if (what < 0.5) await d.compact.compactLog({ now: clock.now });
      else if (what < 0.53) await d.db.recordEvents('de', [word], { type: 'mark', at: clock.now, state: pick(['known', 'ignored', 'new'] as const) });
      else if (what < 0.56 && cards.length) await d.cards.updateCard(pick(cards).id, (c) => ({ ...c, gloss: `meaning ${n}` }));
      else if (what < 0.58 && cards.length) await d.cards.removeScene(cards[0]!.id, cards[0]!.scenes.at(-1)!.id);
      else {
        const wrong = rnd();
        if (wrong < 0.25) place.fail(1 + Math.floor(rnd() * 14), pick(['before', 'after', 'cut'] as const));
        else if (wrong < 0.5) crash.arm(1 + Math.floor(rnd() * 20));
        const others = rnd() < 0.3 ? [d, pick(devices.filter((x) => x !== d))] : [d];
        await Promise.all(others.map((x) => sync(x).catch(() => undefined)));
        place.heal();
        crash.disarm();
      }
    }
    for (let n = 0; n < 4; n++) for (const d of devices) {
      tick();
      expect((await sync(d)).hold).toBeUndefined();
    }
    const all = await same(...devices);
    for (const card of await devices[0]!.cards.cardsOf('de')) expect(card.scenes.length, card.id).toBeGreaterThan(0);
    expect(all.reviews).toHaveLength(answers);
    for (const d of devices) for (const [word, count] of seen) expect(await d.seen(word), `${d.name} ${word}`).toBe(count);
    if (minutes) for (const d of devices) expect(watched(d)).toBe(minutes);
    // And they are at rest.
    for (const d of devices) expect((await sync(d)).sent).toBe(0);
  });
});

describe('a card’s lines', () => {
  it('stay when one device takes the card back and another has answered it', async () => {
    const place = new MemoryPlace();
    const [a, b] = [await makeDevice('A'), await makeDevice('B')];
    await mine(a, 'haus', clock.now, 'picture');
    await settle(place, a, b);
    const card = (await a.cards.cardsOf('de'))[0]!;
    tick();
    await a.cards.removeScene(card.id, card.scenes[0]!.id);
    expect(await a.cards.cardsOf('de')).toEqual([]);
    await a.sync(place);
    tick();
    await answer(b, 'haus', clock.now);
    await settle(place, a, b);
    const all = await same(a, b);
    expect((await a.cards.cardsOf('de'))[0]!.scenes).toHaveLength(1);
    expect(all.media).toHaveLength(1);
  });

  it('do not all go when each device removes another one', async () => {
    const place = new MemoryPlace();
    const [a, b] = [await makeDevice('A'), await makeDevice('B')];
    await mine(a, 'haus', clock.now, 'one');
    await mine(a, 'haus', tick(), 'two');
    await answer(a, 'haus', tick());
    await settle(place, a, b);
    const card = (await a.cards.cardsOf('de'))[0]!;
    expect(card.scenes).toHaveLength(2);
    tick();
    await a.cards.removeScene(card.id, card.scenes[0]!.id);
    await b.cards.removeScene(card.id, card.scenes[1]!.id);
    await settle(place, a, b);
    await same(a, b);
    expect((await b.cards.cardsOf('de'))[0]!.scenes.length).toBeGreaterThan(0);
  });

  it('keep a new one from a browser whose clock runs behind', async () => {
    const place = new MemoryPlace();
    const [a, b] = [await makeDevice('A'), await makeDevice('B')];
    await mine(a, 'haus', clock.now);
    await settle(place, a, b);
    const card = (await a.cards.cardsOf('de'))[0]!;
    tick(DAY);
    await a.cards.removeScene(card.id, card.scenes[0]!.id);
    await a.sync(place);
    clock.now -= DAY / 2;
    await b.sync(place);
    await mine(b, 'haus', clock.now, 'new');
    await b.sync(place);
    await a.sync(place);
    await b.sync(place);
    expect((await a.cards.cardsOf('de'))[0]!.scenes).toHaveLength(1);
    await same(a, b);
  });
});

describe('what it asks about', () => {
  it('most cards gone at once is not told to the others', async () => {
    const place = new MemoryPlace();
    const [a, b] = [await makeDevice('A'), await makeDevice('B')];
    for (let n = 0; n < 30; n++) await mine(a, `wort${n}`, T0 + n);
    await settle(place, a, b);
    const db = await a.db.main();
    const tx = db.transaction('cards', 'readwrite');
    tx.objectStore('cards').clear();
    await a.db.done(tx);
    tick();
    expect((await a.sync(place)).hold).toMatchObject({ why: 'missing', gone: 30, of: 30 });
    tick();
    await b.sync(place);
    expect(await b.cards.cardsOf('de')).toHaveLength(30);
    // The learner takes the synced copy.
    await a.engine.rejoin('merge');
    await settle(place, a, b);
    expect(await a.cards.cardsOf('de')).toHaveLength(30);
    await same(a, b);
  });

  it('a restored backup waits, and can become everyone’s data', async () => {
    const place = new MemoryPlace();
    const [a, b] = [await makeDevice('A'), await makeDevice('B')];
    await fill(a, 'a');
    await settle(place, a, b);
    const old = await a.snapshot.dumpMain();
    tick();
    await mine(b, 'neu', clock.now);
    await answer(b, 'neu', clock.now + 1);
    await settle(place, b, a);
    expect(await a.cards.cardsOf('de')).toHaveLength(3);
    await a.snapshot.restoreMain(structuredClone(old));
    tick();
    expect((await a.sync(place)).hold?.why).toBe('restored');
    await a.engine.rejoin('replace');
    await settle(place, a, b);
    const all = await same(a, b);
    expect(all.cards).toHaveLength(2);
    // Answers are history: none is taken back.
    expect(all.reviews).toHaveLength(3);
    expect(await b.seen('laufen')).toBe(5);
  });
});

describe('files', () => {
  it('the same picture is stored once, and a limit stops sending without taking anything away', async () => {
    const place = new MemoryPlace();
    const [a, b] = [await makeDevice('A'), await makeDevice('B')];
    await mine(a, 'eins', T0, 'same picture');
    await mine(a, 'zwei', T0 + 1, 'same picture');
    await a.sync(place);
    expect([...place.files.keys()].filter((n) => n.startsWith('media/'))).toHaveLength(1);
    await mine(a, 'drei', T0 + 2, 'another one, longer');
    tick();
    expect((await a.sync(place, { mediaLimit: 20 })).files.full).toBe(true);
    await settle(place, b);
    expect(await b.all('media')).toHaveLength(2);
    await settle(place, a, b);
    await same(a, b);
    expect(await b.cards.framesFor((await b.cards.cardsOf('de')).find((c) => c.headword === 'drei')!)).toEqual(expect.objectContaining({ [`${(await a.cards.cardsOf('de')).find((c) => c.headword === 'drei')!.scenes[0]!.id}`]: frame('another one, longer') }));
  });

  it('files nothing needs are removed after a month', async () => {
    const place = new MemoryPlace();
    const [a, b] = [await makeDevice('A'), await makeDevice('B')];
    await fill(a, 'a');
    await settle(place, a, b);
    const count = () => [...place.files.keys()].filter((n) => n.startsWith('media/')).length;
    expect(count()).toBe(2);
    const { id } = (await a.cards.cardsOf('de')).find((c) => c.headword === 'ahaus')!;
    await a.cards.deleteRecords(await a.cards.cardRecords([id]));
    await settle(place, a, b);
    expect(count()).toBe(2);
    expect(await b.all('media')).toHaveLength(0);
    tick(31 * DAY);
    await settle(place, a, b);
    tick(2 * DAY);
    await settle(place, a, b);
    expect(count()).toBe(1);
  });
});

describe('the place', () => {
  it('encrypted: nothing readable in it, the wrong passphrase is refused', async () => {
    const place = new MemoryPlace();
    const [a, b] = [await makeDevice('A'), await makeDevice('B')];
    await fill(a, 'geheim');
    await a.sync(place, { passphrase: 'correct horse' });
    for (const [name, bytes] of place.files) if (name !== 'mitaii-sync.json') expect(String(bytes[4]! & 2), name).toBe('2');
    await expect(b.sync(place, { passphrase: 'wrong horse!' })).rejects.toMatchObject({ kind: 'passphrase' });
    await expect(b.sync(place)).rejects.toMatchObject({ kind: 'passphrase' });
    await b.sync(place, { passphrase: 'correct horse' });
    await settle(place, a, b);
    expect((await same(a, b)).cards).toHaveLength(2);
  });

  it('that is suddenly empty is not filled again by itself', async () => {
    const place = new MemoryPlace();
    const a = await makeDevice('A');
    await fill(a, 'a');
    await a.sync(place);
    place.files.clear();
    await expect(a.sync(place)).rejects.toMatchObject({ kind: 'missing' });
    expect(place.files.size).toBe(0);
  });

  it('stays a few files however often it is synced', async () => {
    const place = new MemoryPlace();
    const [a, b] = [await makeDevice('A'), await makeDevice('B')];
    await mine(a, 'haus', T0);
    for (let n = 0; n < 70; n++) {
      tick();
      await a.see(n % 3 ? 'laufen' : 'gehen', clock.now);
      await a.sync(place);
      if (n === 30) await b.sync(place);
    }
    expect([...place.files.keys()].filter((n) => n.startsWith('ops/')).length).toBeLessThan(18);
    await settle(place, a, b);
    await same(a, b);
    expect((await b.seen('laufen')) + (await b.seen('gehen'))).toBe(70);
  });

  it('old exposures folded on one browser stay counted once on the other', async () => {
    const place = new MemoryPlace();
    const [a, b] = [await makeDevice('A'), await makeDevice('B')];
    for (let n = 0; n < 40; n++) await a.see('laufen', T0 - 90 * DAY + n * 7 * 3_600_000);
    await b.see('laufen', T0 - 80 * DAY);
    await settle(place, a, b);
    expect(await b.seen('laufen')).toBe(41);
    await a.compact.compactLog({ now: clock.now });
    await settle(place, a, b);
    expect(await a.seen('laufen')).toBe(41);
    expect(await b.seen('laufen')).toBe(41);
    await same(a, b);
    await b.compact.compactLog({ now: clock.now });
    await settle(place, b, a);
    expect(await a.seen('laufen')).toBe(41);
    await same(a, b);
  });
});
