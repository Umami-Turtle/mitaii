// DATA-10: wrote test/fixtures/db-snapshots/v{1,2,3}.json, the learner's database as each version stored it.
// The files are frozen: never regenerate an existing version's file. When the database version goes up,
// add the new version's snapshot as a new file (by hand or with a script like this one).
// Run: node test/fixtures/db-snapshots/make.mjs test/fixtures/db-snapshots
import { writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

const out = process.argv[2];
const DAY = 86_400_000;
const T0 = Date.UTC(2026, 5, 1);

function crc32(buf) { let c, crc = 0xffffffff; for (const b of buf) { c = (crc ^ b) & 0xff; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crc = (crc >>> 8) ^ c; } return (crc ^ 0xffffffff) >>> 0; }
function chunk(type, data) { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td)); return Buffer.concat([len, td, crc]); }
/** A real 4x3 PNG in one colour. */
function png(r, g, b) {
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(4, 0); ihdr.writeUInt32BE(3, 4); ihdr[8] = 8; ihdr[9] = 2;
  const rows = []; for (let y = 0; y < 3; y++) { rows.push(0); for (let x = 0; x < 4; x++) rows.push(r, g, b); }
  const bytes = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(Buffer.from(rows))), chunk('IEND', Buffer.alloc(0))]);
  return `data:image/png;base64,${bytes.toString('base64')}`;
}

const knowledge = [
  { lang: 'de', key: 'gehen|verb', state: 'known', confirmed: true, exposures: 31, glances: 2, lookups: 1, lapses: 0, firstSeen: T0, lastSeen: T0 + 9 * DAY, updated: T0 + 9 * DAY },
  { lang: 'de', key: 'Morgen|noun', state: 'learning', confirmed: false, exposures: 4, glances: 0, lookups: 2, lapses: 0, firstSeen: T0, lastSeen: T0 + DAY, updated: T0 + DAY },
  { lang: 'ja', key: '食べる|たべる', state: 'seen', confirmed: false, exposures: 1, glances: 0, lookups: 0, lapses: 0, firstSeen: T0, lastSeen: T0, updated: T0 },
  { lang: 'zh', key: '问题', state: 'ignored', confirmed: true, exposures: 0, glances: 0, lookups: 0, lapses: 0, firstSeen: T0, lastSeen: T0, updated: T0 },
];
const events = [
  { lang: 'de', key: 'gehen|verb', type: 'exposure', at: T0 },
  { lang: 'de', key: 'Morgen|noun', type: 'lookup', at: T0 + DAY },
  { lang: 'de', key: 'gehen|verb', type: 'mark', state: 'known', at: T0 + 9 * DAY },
  { lang: 'ja', key: '食べる|たべる', type: 'exposure', at: T0 },
  { lang: 'de', key: 'Morgen|noun', type: 'card', mature: false, at: T0 + DAY },
];
const yt = (id, startMs) => ({ site: 'youtube', id, title: 'Ein Video', url: `https://www.youtube.com/watch?v=${id}`, startMs, endMs: startMs + 2500 });
const memory = (stability, lastReview, reps, lapses) => ({ stability, difficulty: 5.1, stabilityFast: stability / 4, lastReview, due: Math.round(lastReview + stability * DAY), reps, lapses });

// Version 2 cards: the fields cards had when the store was added.
const cardsV2 = [
  {
    id: 'w:de:Morgen|noun', lang: 'de', kind: 'word', itemKey: 'Morgen|noun', headword: 'Morgen', pos: 'noun', gloss: 'morning',
    scenes: [
      { id: 'w:de:Morgen|noun#a', sentence: 'Guten Morgen!', marks: [[6, 12]], translation: 'Good morning!', source: yt('abc', 12000), hasFrame: true, at: T0 + DAY },
      { id: 'w:de:Morgen|noun#b', sentence: 'Bis morgen früh.', marks: [[4, 10]], source: yt('def', 3000), hasFrame: true, at: T0 + 2 * DAY },
    ],
    created: T0 + DAY, status: 'review', due: memory(3.2, T0 + 2 * DAY, 2, 0).due, memory: memory(3.2, T0 + 2 * DAY, 2, 0), introduced: T0 + DAY,
  },
  {
    id: 's:de:1x2y3z', lang: 'de', kind: 'sentence', headword: 'Wir sehen uns morgen.',
    scenes: [{ id: 's:de:1x2y3z#c', sentence: 'Wir sehen uns morgen.', marks: [], source: yt('abc', 40000), hasFrame: false, at: T0 + DAY }],
    created: T0 + DAY, status: 'new', due: T0 + DAY,
  },
  {
    id: 'w:ja:食べる|たべる', lang: 'ja', kind: 'word', itemKey: '食べる|たべる', headword: '食べる', reading: 'たべる', gloss: 'to eat',
    scenes: [{ id: 'w:ja:食べる|たべる#d', sentence: 'ご飯を食べる。', marks: [[3, 6]], source: yt('jp1', 5000), hasFrame: true, at: T0 + 3 * DAY }],
    created: T0 + 3 * DAY, status: 'suspended', due: T0 + 3 * DAY,
  },
];
// Version 3 era: fields added by later waves, still in the same stores.
const cardsV3 = [
  ...cardsV2.map((c) => (c.id === 'w:de:Morgen|noun'
    ? { ...c, entry: { senses: ['morning', 'tomorrow'], gender: 'm' }, entryId: 4711, sense: 0, senseConfirmed: true, common: true, rank: 312, notes: 'der Morgen, morgen = tomorrow', scenes: c.scenes.map((s, i) => (i === 0 ? { ...s, hasAudio: true } : { ...s, hasAudio: false, audioMissing: 'protectedFirefox' })), flags: ['audio'] }
    : c)),
  {
    id: 'w:de:Bank|noun', lang: 'de', kind: 'word', itemKey: 'Bank|noun', headword: 'Bank', gloss: 'bank',
    entry: { senses: ['bank (money)', 'bench'], gender: 'f' }, sense: 0, flags: ['sense', 'speakers'], dismissed: ['duplicate'],
    scenes: [{ id: 'w:de:Bank|noun#e', sentence: '– Auf der Bank? – Ja.', marks: [[9, 13]], source: { site: 'web', id: 'https://example.org/v', title: 'Example', url: 'https://example.org/v', startMs: 0, endMs: 1500 }, hasFrame: true, overlapping: true, at: T0 + 4 * DAY }],
    created: T0 + 4 * DAY, status: 'review', due: memory(1.5, T0 + 5 * DAY, 3, 1).due, memory: memory(1.5, T0 + 5 * DAY, 3, 1), introduced: T0 + 4 * DAY, buriedUntil: T0 + 6 * DAY,
  },
  {
    id: 'w:de:Haus', lang: 'de', kind: 'word', headword: 'Haus', gloss: 'house',
    scenes: [{ id: 'anki:991', sentence: 'Das Haus ist alt.', marks: [[4, 8]], source: { site: 'web', id: '', title: 'Anki', url: '', startMs: 0, endMs: 0 }, hasFrame: true, hasAudio: true, at: T0 }],
    created: T0, status: 'new', due: T0,
  },
];
const audio = (ms) => ({ data: 'data:audio/ogg;base64,T2dnUwACAAAAAAAAAAA=', mime: 'audio/ogg', durationMs: ms, clipStartMs: 250, clipEndMs: ms - 250, lineStartMs: 300, lineEndMs: ms - 300, speech: true, gainDb: -2.5, loudness: -17.5, playbackRate: 1, origin: 'element' });
const mediaV2 = [
  { id: 'w:de:Morgen|noun#a', cardId: 'w:de:Morgen|noun', data: png(200, 40, 40) },
  { id: 'w:de:Morgen|noun#b', cardId: 'w:de:Morgen|noun', data: png(40, 200, 40) },
  { id: 'w:ja:食べる|たべる#d', cardId: 'w:ja:食べる|たべる', data: png(40, 40, 200) },
];
const mediaV3 = [
  { ...mediaV2[0], audio: audio(3000) },
  mediaV2[1],
  { ...mediaV2[2], frameSource: 'poster' },
  { id: 'w:de:Bank|noun#e', cardId: 'w:de:Bank|noun', data: png(120, 120, 0) },
  { id: 'anki:991', cardId: 'w:de:Haus', data: png(10, 10, 10), audio: audio(2000) },
];
const after = (c) => c.memory;
const reviewsV2 = [
  { cardId: 'w:de:Morgen|noun', lang: 'de', at: T0 + DAY, rating: 'good', before: { status: 'new', due: T0 + DAY }, after: memory(1.2, T0 + DAY, 1, 0) },
  { cardId: 'w:de:Morgen|noun', lang: 'de', at: T0 + 2 * DAY, rating: 'good', before: { status: 'review', due: memory(1.2, T0 + DAY, 1, 0).due, memory: memory(1.2, T0 + DAY, 1, 0), introduced: T0 + DAY }, after: after(cardsV2[0]) },
];
const reviewsV3 = [
  ...reviewsV2.map((r, i) => (i === 1 ? { ...r, ms: 4200 } : r)),
  { cardId: 'w:de:Bank|noun', lang: 'de', at: T0 + 5 * DAY, rating: 'again', ms: 9000, before: { status: 'review', due: T0 + 5 * DAY, memory: memory(4, T0 + DAY, 2, 0), introduced: T0 + 4 * DAY }, after: cardsV3[3].memory },
];
const notes = [{ lang: 'de', key: 'gehen|verb', word: 'gehen', text: 'irregular: ging, gegangen', tags: ['verbs', 'A1'], created: T0, updated: T0 + DAY }];

const keyed = (rows, from = 1) => ({ rows, keys: rows.map((_, i) => i + from) });
const snap = (dbVersion, stores) => ({ format: 'mitaii-backup', version: 1, dbVersion, created: T0 + 10 * DAY, stores });
const v1 = snap(1, { knowledge: { rows: knowledge }, events: keyed(events.slice(0, 4)) });
const v2 = snap(2, { knowledge: { rows: knowledge }, events: keyed(events), cards: { rows: cardsV2 }, media: { rows: mediaV2 }, reviews: keyed(reviewsV2) });
const v3 = snap(3, { knowledge: { rows: knowledge }, events: keyed(events), cards: { rows: cardsV3 }, media: { rows: mediaV3 }, reviews: keyed(reviewsV3, 1), notes: { rows: notes } });
for (const [name, s] of Object.entries({ v1, v2, v3 })) writeFileSync(`${out}/${name}.json`, JSON.stringify(s, null, 1) + '\n');
