import 'fake-indexeddb/auto';
import { readFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { createScheduler, initEngine, type Token } from '@mitaii/engine';
import { IDBFactory } from 'fake-indexeddb';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Card, ReviewLogEntry } from '../../lib/cards.ts';
import type { SceneMedia } from '../../lib/capture/store.ts';
import { closeMain, knowledgeFor, main, result } from '../../lib/db.ts';
import { frameDataUrl } from '../../lib/frames.ts';
import { readApkg, type AnkiCollection } from '../../lib/portability/apkg-read.ts';
import { writeImport } from '../../lib/portability/anki-import.ts';
import { deckCounts, guessMapping, noteValues, planImport, ratingOf, wordsToResolve, type NotetypeMapping } from '../../lib/portability/anki-map.ts';
import { fieldText, furiganaReading } from '../../lib/portability/anki-text.ts';
import { resolveKeys, type Analyzer } from '../../lib/portability/words.ts';

vi.mock('wxt/browser', () => ({ browser: { runtime: { getURL: (path: string) => path } } }));

const NOW = Date.UTC(2026, 11, 14, 12);
const fixture = (name: string) => new Uint8Array(readFileSync(new URL(`../fixtures/anki/${name}`, import.meta.url)));

/** Stands in for the language engine: each line is one word, keyed `word|reading`. */
const analyze: Analyzer = async (_lang, lines) =>
  lines.map((line): Token[] => [{ text: line, start: 0, end: line.length, isWord: true, lemma: line, itemKey: `${line}|x` }]);

beforeAll(async () => {
  await initEngine(await readFile(new URL('../../../engine/pkg/mitaii_wasm_bg.wasm', import.meta.url)));
});
beforeEach(() => {
  closeMain();
  globalThis.indexedDB = new IDBFactory();
});

function mappingsFor(col: AnkiCollection) {
  return new Map<number, NotetypeMapping>([...col.notetypes.values()].map((nt) => [nt.id, guessMapping(nt, col.notes)]));
}

describe('mapping Anki fields', () => {
  it('guesses roles from field names', async () => {
    const col = await readApkg(fixture('latest.apkg'));
    const byName = (name: string) => guessMapping([...col.notetypes.values()].find((n) => n.name === name)!, col.notes);
    expect(byName('Japanese vocab')).toEqual({ kind: 'word', fields: { word: 0, reading: 1, meaning: 2, sentence: 3, image: 4, audio: 5 } });
    expect(byName('Basic')).toEqual({ kind: 'word', fields: { word: 0, meaning: 1 } });
    expect(byName('Cloze').kind).toBe('sentence');
    expect(guessMapping({ id: 1, name: 'Mining', fields: ['Sentence', 'Sentence Translation', 'Target Word', 'Definition', 'Screenshot', 'Sentence Audio'] })).toEqual({
      kind: 'word',
      fields: { translation: 1, audio: 5, image: 4, sentence: 0, word: 2, meaning: 3 },
    });
    expect(guessMapping({ id: 2, name: 'Odd', fields: ['A', 'B', 'C'] })).toEqual({ kind: 'word', fields: { word: 0, meaning: 1 } });
  });

  it('turns field HTML into text, keeping emphasis and furigana readings', () => {
    expect(fieldText('<b>毎日</b>ご飯を&nbsp;食べる。<br>[sound:x.mp3]')).toEqual({ text: '毎日ご飯を 食べる。', marks: [[0, 2]] });
    expect(fieldText('私は{{c1::学生::noun}}です。')).toEqual({ text: '私は学生です。', marks: [[2, 4]] });
    expect(fieldText(' 勉強[べんきょう]する')).toEqual({ text: '勉強する', marks: [] });
    expect(fieldText('der Hund [dog]').text).toBe('der Hund [dog]');
    expect(furiganaReading('勉強[べんきょう]')).toBe('べんきょう');
    expect(furiganaReading('食べる')).toBeUndefined();
  });

  it('reads answers from the review log, including the old scheduler\'s three buttons', () => {
    expect(ratingOf({ ease: 2, type: 1 }, 2)).toBe('hard');
    expect(ratingOf({ ease: 2, type: 0 }, 1)).toBe('good');
    expect(ratingOf({ ease: 0, type: 4 }, 2)).toBeUndefined();
  });
});

describe('importing an Anki deck', () => {
  for (const file of ['latest.apkg', 'legacy.apkg']) {
    it(`brings in cards, history, media and knowledge from ${file}`, async () => {
      const col = await readApkg(fixture(file));
      const mappings = mappingsFor(col);
      const japanese = deckCounts(col).find((d) => d.name === 'Japanese::Core')!;
      expect(japanese.notes).toBe(6);
      const decks = new Set([japanese.id]);
      const keys = await resolveKeys('ja', wordsToResolve(col, mappings, decks), analyze);
      const plan = planImport(col, { lang: 'ja', mappings, keys, replay: createScheduler(), now: NOW, decks });
      expect(plan.cards).toHaveLength(6);
      expect(plan.skipped).toEqual([expect.objectContaining({ reason: 'deckSkipped' })]);

      const outcome = await writeImport(plan, col, { lang: 'ja', at: NOW, soundLength: async () => 900 });
      expect(outcome).toMatchObject({ added: 6, existing: 0, pictures: 1, sounds: 1 });
      expect(outcome.knowledge.changed).toEqual({ known: 1, learning: 2, ignored: 0 });

      const db = await main();
      const cards = await result(db.transaction('cards').objectStore('cards').getAll() as IDBRequest<Card[]>);
      const card = (word: string) => cards.find((c) => c.headword === word)!;
      const nomu = card('飲む');
      const nomuAnki = col.cards.find((c) => c.ivl === 45)!;
      expect(nomu).toMatchObject({ kind: 'word', itemKey: '飲む|x', reading: 'のむ', gloss: 'to drink', status: 'review' });
      expect(nomu.due).toBe((col.created + nomuAnki.due * 86_400) * 1000);
      // The card says 4 reviews, its log holds 6 (the fixture edits the card by hand): the larger count wins.
      expect(nomu.memory).toMatchObject({ reps: 6, lapses: 1, due: nomu.due });
      expect(nomu.memory!.stability).toBeGreaterThan(1);
      expect(card('新しい').status).toBe('suspended');
      expect(card('勉強')).toMatchObject({ reading: 'べんきょう', status: 'new' });
      expect(card('猫').scenes[0]).toMatchObject({ sentence: '猫が好きです。', marks: [[0, 1]] });
      const taberu = card('食べる');
      expect(taberu.scenes[0]).toMatchObject({ sentence: '毎日ご飯を食べる。', marks: [[0, 2]], hasFrame: true, hasAudio: true, source: { title: 'Anki: Japanese::Core' } });
      const cloze = cards.find((c) => c.kind === 'sentence')!;
      expect(cloze).toMatchObject({ headword: '私は学生です。', scenes: [{ marks: [[2, 4]] }] });

      const log = await result(db.transaction('reviews').objectStore('reviews').getAll() as IDBRequest<ReviewLogEntry[]>);
      expect(log.filter((r) => r.cardId === nomu.id).map((r) => r.rating)).toEqual(['good', 'good', 'again', 'good', 'easy', 'easy']);
      const media = await result(db.transaction('media').objectStore('media').get(taberu.scenes[0]!.id) as IDBRequest<SceneMedia>);
      // MINE-25: the picture may already have been moved into a file.
      expect(await frameDataUrl(media)).toMatch(/^data:image\/png;base64,/);
      expect(media.audio).toMatchObject({ mime: 'audio/mpeg', durationMs: 900, clipEndMs: 900 });

      const known = await knowledgeFor('ja', ['飲む|x', '食べる|x', '新しい|x']);
      expect(known.get('飲む|x')?.state).toBe('known');
      expect(known.get('食べる|x')?.state).toBe('learning');
      expect(known.has('新しい|x')).toBe(false);

      // Importing again adds nothing and records no new knowledge.
      const again = await writeImport(planImport(col, { lang: 'ja', mappings, keys, replay: createScheduler(), now: NOW, decks }), col, { lang: 'ja', at: NOW + 1 });
      expect(again).toMatchObject({ added: 0, existing: 6, knowledge: { changed: { known: 0, learning: 0, ignored: 0 }, unchanged: 3 } });
    });
  }

  it('keeps notes without a dictionary word out, and says so', async () => {
    const col = await readApkg(fixture('latest.apkg'));
    const mappings = mappingsFor(col);
    const plan = planImport(col, { lang: 'ja', mappings, keys: new Map(), replay: createScheduler(), now: NOW });
    expect(plan.cards.map((p) => p.card.kind)).toEqual(['sentence']);
    expect(plan.skipped.filter((s) => s.reason === 'noKey')).toHaveLength(6);
  });

  it('shows what a note holds under a mapping', async () => {
    const col = await readApkg(fixture('latest.apkg'));
    const vocab = [...col.notetypes.values()].find((n) => n.name === 'Japanese vocab')!;
    expect(noteValues(col.notes[2]!, guessMapping(vocab))).toMatchObject({ word: '猫', reading: 'ねこ', meaning: 'cat; feline', sentence: '猫が好きです。' });
  });
});
