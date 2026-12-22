// @vitest-environment jsdom
/** W65 (READ-14): a translation matched to a text paragraph by paragraph, and kept with it. */
import 'fake-indexeddb/auto';
import { Blob as NodeBlob } from 'node:buffer';
import { describe, expect, it, vi } from 'vitest';
// (jsdom's Blob does not come back out of fake-indexeddb)
vi.stubGlobal('Blob', NodeBlob);
vi.mock('wxt/browser', () => ({ browser: { storage: { local: { get: async () => ({}), set: async () => {} } } } }));
const { loadParallel, machineRows, matchTexts, paragraphsOfChapter, removeParallel, saveParallel, sentencesOf } = await import('../lib/reader/parallel.ts');
const { getDoc, saveDoc } = await import('../lib/reader/store.ts');
const { fromText } = await import('../lib/reader/import.ts');

const p = (...texts: string[]) => texts.map((text) => (text.startsWith('# ') ? { text: text.slice(2), heading: true } : { text }));

const german = p(
  '# Kapitel 1',
  'Am Rand des kleinen Dorfes stand seit vielen Jahren ein alter Leuchtturm. Niemand wusste mehr, wer ihn gebaut hatte.',
  '„Warum brennt dort Licht?“, fragte Anna.',
  '„Ich weiß es nicht.“',
  'Im Jahr 1923 hatte ein Sturm das Dach abgedeckt, und seitdem regnete es hinein. Der alte Fischer erzählte davon jeden Abend, wenn die Boote zurück waren und das Netz zum Trocknen hing.',
  'Anna ging hinunter.',
  'Die Tür war offen. Dahinter führte eine schmale Treppe nach oben, und auf der untersten Stufe lag ein Schlüssel.',
  'Sie hob ihn auf.',
);
const english = p(
  'Translated for this edition by a friend of the house.',
  '# Chapter 1',
  'On the edge of the small village an old lighthouse had been standing for many years. Nobody knew any longer who had built it.',
  '“Why is there a light burning?” asked Anna.',
  '“I do not know.”',
  'In 1923 a storm had torn off the roof, and it had been raining in ever since.',
  'The old fisherman told the story every evening when the boats were back and the net was hung up to dry.',
  'Anna went down. The door was open. Behind it a narrow staircase led upwards, and on the lowest step there lay a key.',
  'She picked it up.',
);

describe('matching a translation (READ-14)', () => {
  it('pairs paragraphs through a foreword, a paragraph cut in two and two made one', () => {
    const [rows] = matchTexts([german], [english]);
    const of = (i: number) => rows!.find((r) => r.first <= i && r.last >= i)?.text;
    expect(of(0)).toBe('Chapter 1');
    expect(of(1)).toMatch(/^On the edge/);
    expect(of(2)).toMatch(/^“Why/);
    expect(of(3)).toBe('“I do not know.”');
    expect(of(4)).toMatch(/^In 1923[\s\S]*\nThe old fisherman/);
    expect(rows!.find((r) => r.first === 5)).toMatchObject({ last: 6 });
    expect(of(7)).toBe('She picked it up.');
  });

  it('matches chapters first, when one has a foreword chapter and pictures stand between', () => {
    const source = [[{ text: '' }], german, p('# Kapitel 2', ...Array.from({ length: 5 }, (_, i) => `Der ${i + 2}. Tag war ruhig, und auf dem Wasser lag Nebel, so dicht, dass man das Ufer nicht sah.`))];
    const target = [p('# Foreword', 'A few words about the author, who lived by the sea all his life and wrote this book there in a single winter, as his letters tell.'), english.slice(1), p('# Chapter 2', ...Array.from({ length: 5 }, (_, i) => `Day ${i + 2} was quiet, and a mist lay on the water, so thick that the shore could not be seen.`))];
    const rows = matchTexts(source, target);
    expect(rows[0]).toEqual([]);
    expect(rows[2]!.map((r) => [r.first, r.text.slice(0, 9)])).toEqual([[0, 'Chapter 2'], [1, 'Day 2 was'], [2, 'Day 3 was'], [3, 'Day 4 was'], [4, 'Day 5 was'], [5, 'Day 6 was']]);
  });

  it('is quick on a long book in one piece', () => {
    const many = Array.from({ length: 2000 }, (_, i) => ({ text: `${'Wort '.repeat(5 + ((i * 7) % 60))}${i}.` }));
    const other = many.filter((_, i) => i % 97 !== 5).map((x) => ({ text: x.text.replaceAll('Wort', 'word') }));
    const at = performance.now();
    const [rows] = matchTexts([many], [other]);
    expect(performance.now() - at).toBeLessThan(10_000);
    const right = rows!.filter((r) => r.first === r.last && r.text.match(/\d+/)?.[0] === many[r.first]!.text.match(/\d+/)?.[0]).length;
    expect(right / other.length).toBeGreaterThan(0.97);
  }, 30_000);

  it('cuts paragraphs into sentences for a machine and puts them together', () => {
    const text = 'Er kam um 8.30 Uhr, z. B. mit Dr. Berg. „Schon da?“ Ja!';
    const parts = sentencesOf(text);
    expect(parts).toEqual(['Er kam um 8.30 Uhr, z. B. mit Dr. Berg.', '„Schon da?“', 'Ja!']);
    expect(sentencesOf('船が来た。「誰だ？」と彼は言った。')).toEqual(['船が来た。', '「誰だ？」', 'と彼は言った。']);
    const answers = ['He came.', 'Already?', 'Yes!', undefined, 'Last.'];
    expect(machineRows([{ text }, { text: '' }, { text: 'Fehlt.' }, { text: 'Ende.' }], (i) => answers[i], 'en')).toEqual([
      { first: 0, last: 0, text: 'He came. Already? Yes!' },
      { first: 3, last: 3, text: 'Last.' },
    ]);
  });

  it('is kept with the text, chapter by chapter, and removed whole', async () => {
    const opened = fromText('Eins.\n\nZwei.', 'de', 'Test');
    await saveDoc(opened.doc, opened.chapters);
    const id = opened.doc.id;
    await saveParallel(id, { lang: 'en', from: 'file', title: 'Test (en)' }, [{ chapter: 0, rows: [{ first: 0, last: 0, text: 'One.' }] }, { chapter: 10, rows: [] }], true);
    expect(await loadParallel(id, 0)).toEqual([{ first: 0, last: 0, text: 'One.' }]);
    expect(await loadParallel(id, 1)).toEqual([]);
    expect(await getDoc(id)).toMatchObject({ parallel: { lang: 'en', from: 'file' } });
    expect((await getDoc(id))!.edited).toBeGreaterThan(0);
    await removeParallel(id);
    expect(await loadParallel(id, 0)).toEqual([]);
    expect((await getDoc(id))!.parallel).toBeUndefined();
    expect(paragraphsOfChapter('<h2>A</h2><p>b <ruby>字<rt>じ</rt></ruby></p>')).toEqual([{ text: 'A', heading: true }, { text: 'b 字' }]);
  });
});
