import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { Card, ReviewLogEntry } from '../../lib/cards.ts';
import { readApkg } from '../../lib/portability/apkg-read.ts';
import { buildApkg, SCHEMA_11, stableGuid } from '../../lib/portability/apkg-write.ts';
import { ankiClip } from '../../lib/portability/anki-import.ts';
import { dataUrl } from '../../lib/portability/anki-text.ts';
import { rows, sqlite } from '../../lib/portability/sqlite.ts';
import { unzipSync } from 'fflate';

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 14, 12);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const source = { site: 'youtube' as const, id: 'abc', title: 'Ein Video', url: 'https://www.youtube.com/watch?v=abc', startMs: 1000, endMs: 3000 };

const cards: Card[] = [
  {
    id: 'w:de:Morgen|noun',
    lang: 'de',
    kind: 'word',
    itemKey: 'Morgen|noun',
    headword: 'Morgen',
    gloss: 'morning',
    entry: { senses: ['morning', 'tomorrow'] },
    scenes: [{ id: 'w:de:Morgen|noun#a', sentence: 'Guten Morgen, <Welt>!', marks: [[6, 12]], translation: 'Good morning!', source, hasFrame: true, hasAudio: true, at: NOW - 40 * DAY }],
    created: NOW - 40 * DAY,
    status: 'review',
    due: NOW + 30 * DAY,
    memory: { stability: 50, difficulty: 4, stabilityFast: 1, lastReview: NOW - 10 * DAY, due: NOW + 30 * DAY, reps: 3, lapses: 1 },
    introduced: NOW - 40 * DAY,
  },
  {
    id: 'w:ja:食べる|たべる',
    lang: 'ja',
    kind: 'word',
    itemKey: '食べる|たべる',
    headword: '食べる',
    reading: 'たべる',
    gloss: 'to eat',
    scenes: [],
    created: NOW - 2 * DAY,
    status: 'suspended',
    due: NOW,
  },
  {
    id: 's:de:x1',
    lang: 'de',
    kind: 'sentence',
    headword: 'Wir sehen uns morgen.',
    scenes: [{ id: 's:de:x1#b', sentence: 'Wir sehen uns morgen.', marks: [], source, hasFrame: false, at: NOW - DAY }],
    created: NOW - DAY,
    status: 'new',
    due: NOW - DAY,
  },
];
const m = cards[0]!.memory!;
const reviews: ReviewLogEntry[] = [
  { cardId: cards[0]!.id, lang: 'de', at: NOW - 40 * DAY, rating: 'good', before: { status: 'new', due: NOW - 40 * DAY }, after: { ...m, stability: 3, due: NOW - 37 * DAY, lastReview: NOW - 40 * DAY, reps: 1, lapses: 0 } },
  { cardId: cards[0]!.id, lang: 'de', at: NOW - 37 * DAY, rating: 'again', before: { status: 'review', due: NOW - 37 * DAY, memory: { ...m, due: NOW - 37 * DAY, lastReview: NOW - 40 * DAY } }, after: { ...m, stability: 1, due: NOW - 36 * DAY } },
  { cardId: cards[0]!.id, lang: 'de', at: NOW - 10 * DAY, rating: 'easy', before: { status: 'review', due: NOW - 10 * DAY, memory: { ...m, due: NOW - 10 * DAY, lastReview: NOW - 36 * DAY } }, after: m },
];
const media = new Map([[cards[0]!.scenes[0]!.id, { id: cards[0]!.scenes[0]!.id, cardId: cards[0]!.id, data: dataUrl(PNG, 'image/png'), audio: ankiClip(new Uint8Array([1, 2, 3, 4]), 'audio/ogg', 1200) }]]);
const notes = new Map([['de\tMorgen|noun', { lang: 'de', key: 'Morgen|noun', text: 'der Morgen, die Morgen', tags: ['time words'], created: NOW, updated: NOW }]]);

describe('writing Anki packages', () => {
  it('uses Anki\'s schema 11 exactly', async () => {
    const { bytes } = await buildApkg({ cards, reviews, media, notes, now: NOW });
    const files = unzipSync(bytes);
    expect(Object.keys(files).sort()).toEqual(['0', '1', 'collection.anki2', 'collection.anki21', 'media', 'meta']);
    const SQL = await sqlite();
    const ours = new SQL.Database(files['collection.anki21']);
    const reference = new SQL.Database();
    reference.run(SCHEMA_11);
    const schema = (db: InstanceType<typeof SQL.Database>) => rows<{ type: string; name: string; tbl_name: string }>(db, 'SELECT type, name, tbl_name FROM sqlite_master ORDER BY name');
    expect(schema(ours)).toEqual(schema(reference));
    expect(rows(ours, 'PRAGMA integrity_check')).toEqual([{ integrity_check: 'ok' }]);
    const col = rows<{ ver: number; models: string }>(ours, 'SELECT ver, models FROM col')[0]!;
    expect(col.ver).toBe(11);
    expect(Object.values(JSON.parse(col.models) as Record<string, { name: string }>).map((nt) => nt.name).sort()).toEqual(['mitaii sentence', 'mitaii word']);
  });

  it('reads back with the importer: notes, scheduling, history and media', async () => {
    const { bytes, notes: count, reviews: logged, mediaFiles } = await buildApkg({ cards, reviews, media, notes, now: NOW });
    expect([count, logged, mediaFiles]).toEqual([3, 3, 2]);
    const col = await readApkg(bytes);
    expect(col.packageVersion).toBe(2);
    expect([...col.decks.values()].sort()).toEqual(['Default', 'mitaii::German', 'mitaii::Japanese']);
    const word = col.notes.find((n) => n.fields[0] === 'Morgen')!;
    expect(word.fields.slice(0, 5)).toEqual(['Morgen', '', 'morning; tomorrow', 'Guten <b>Morgen</b>, &lt;Welt&gt;!', 'Good morning!']);
    expect(word.fields[7]).toBe('der Morgen, die Morgen');
    expect(word.tags).toEqual(['mitaii', 'de', 'time_words']);
    const card = col.cards.find((c) => c.noteId === word.id)!;
    expect(card).toMatchObject({ type: 2, queue: 2, ivl: 40, reps: 3, lapses: 1 });
    expect((col.created + card.due * 86_400) * 1000).toBeLessThanOrEqual(NOW + 30 * DAY);
    expect((col.created + (card.due + 1) * 86_400) * 1000).toBeGreaterThan(NOW + 30 * DAY);
    expect(col.revlog.filter((r) => r.cardId === card.id).map((r) => [r.ease, r.type])).toEqual([[3, 0], [1, 1], [4, 1]]);
    const suspended = col.cards.find((c) => c.noteId === col.notes.find((n) => n.fields[0] === '食べる')!.id)!;
    expect([suspended.type, suspended.queue]).toEqual([0, -1]);
    const files = col.readMedia(col.mediaNames);
    expect(files.size).toBe(2);
    expect([...files.values()].some((b) => b.length === PNG.length)).toBe(true);
  });

  it('gives a card the same note guid every time', () => {
    expect(stableGuid('w:de:Morgen|noun')).toBe(stableGuid('w:de:Morgen|noun'));
    expect(stableGuid('w:de:Morgen|noun')).not.toBe(stableGuid('w:de:Abend|noun'));
  });

  const ankiInstalled = spawnSync('python3', ['-c', 'import anki'], { stdio: 'ignore' }).status === 0;
  it.skipIf(!ankiInstalled)('imports into real Anki with scheduling, history and media', async () => {
    const { bytes } = await buildApkg({ cards, reviews, media, notes, now: NOW });
    const file = join(mkdtempSync(join(tmpdir(), 'mitaii-apkg-')), 'export.apkg');
    writeFileSync(file, bytes);
    const script = fileURLToPath(new URL('../fixtures/anki/anki_check.py', import.meta.url));
    const report = JSON.parse(execFileSync('python3', [script, file], { encoding: 'utf8' })) as {
      new: number;
      notes: { notetype: string; fields: Record<string, string>; tags: string[] }[];
      cards: { type: number; queue: number; ivl: number; reps: number; lapses: number }[];
      revlog: number;
      media: string[];
      decks: string[];
      check: string;
    };
    expect(report.new).toBe(3);
    expect(report.notes.map((n) => n.notetype).sort()).toEqual(['mitaii sentence', 'mitaii word', 'mitaii word']);
    expect(report.notes.find((n) => n.fields.Word === 'Morgen')?.fields.Meaning).toBe('morning; tomorrow');
    expect(report.cards.filter((c) => c.type === 2 && c.queue === 2 && c.ivl === 40 && c.reps === 3)).toHaveLength(1);
    expect(report.cards.filter((c) => c.queue === -1)).toHaveLength(1);
    expect(report.revlog).toBe(3);
    expect(report.media).toHaveLength(2);
    expect(report.decks).toEqual(expect.arrayContaining(['mitaii::German', 'mitaii::Japanese']));
    // Anki's "Check Database" lists every problem it fixed; this is its message when there were none.
    expect(report.check).toBe('Database rebuilt and optimized.');
  }, 30_000);
});
