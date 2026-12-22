/** W65 (DICT-06): StarDict and DSL dictionaries, whole through the importer. */
import 'fake-indexeddb/auto';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resetBrowser } from './helpers.ts';

vi.mock('wxt/browser', async () => ({ browser: (await import('./helpers.ts')).browserMock }));

const O = await import('../../lib/dictionaries/other-formats.ts');
const { importDictionary, importFiles } = await import('../../lib/dictionaries/importer.ts');
const { closeStore, DB_NAME, findTerms } = await import('../../lib/dictionaries/store.ts');

beforeEach(async () => {
  resetBrowser();
  closeStore();
  await new Promise<void>((resolve) => {
    const req = indexedDB.deleteDatabase(DB_NAME);
    req.onsuccess = req.onerror = req.onblocked = () => resolve();
  });
});

const bytes = (text: string) => new TextEncoder().encode(text);
const u32 = (n: number) => [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const join = (...parts: (ArrayLike<number>)[]) => Uint8Array.from(parts.flatMap((p) => Array.from(p)));

/** A StarDict dictionary of `[word, data]`, and other spellings `[word, number]`. */
function stardict(name: string, entries: [string, Uint8Array][], more: { types?: string; syn?: [string, number][]; wide?: boolean; zipped?: boolean; ifo?: string } = {}) {
  let at = 0;
  const idx = join(...entries.map(([w, d]) => { const r = join(bytes(w), [0], ...(more.wide ? [u32(0)] : []), u32(at), u32(d.length)); at += d.length; return r; }));
  const dict = join(...entries.map(([, d]) => d));
  const ifo = more.ifo ?? `StarDict's dict ifo file\nversion=${more.wide ? '3.0.0' : '2.4.2'}\nbookname=Kleines Wörterbuch\nwordcount=${entries.length}\nidxfilesize=${idx.length}\n${more.wide ? 'idxoffsetbits=64\n' : ''}${more.types ? `sametypesequence=${more.types}\n` : ''}author=A. Mann\ndate=2020.1.2\ndescription=Zeile eins<br>Zeile zwei\n`;
  const files: Record<string, Uint8Array> = { [`${name}.ifo`]: bytes(ifo), [`${name}.idx`]: idx, [more.zipped ? `${name}.dict.dz` : `${name}.dict`]: more.zipped ? gzipSync(dict) : dict };
  if (more.syn) files[`${name}.syn`] = join(...more.syn.map(([w, n]) => join(bytes(w), [0], u32(n))));
  return files;
}
const named = (files: Record<string, Uint8Array>) => Object.entries(files).map(([name, data]) => ({ name, read: () => data }));
const add = async (files: Record<string, Uint8Array>, options = {}) => importDictionary((await O.otherArchive(named(files)))!, { size: 1, fallbackLang: 'de', ...options });
const terms = async (dict: string, word: string) => (await findTerms([dict], [word])).map((r) => ({ term: r.term, reading: r.reading, glosses: r.glosses }));

describe('StarDict', () => {
  it('reads words, marked-up meanings, sound writing and other spellings, packed or not', async () => {
    const entry = (t: string, h: string) => join(bytes(t), [0], bytes(h));
    const info = await add(
      stardict('de/klein', [['Haus', entry('haʊ̯s', '<b>house</b><br>building &amp; home<script>x()</script>')], ['laufen', entry('ˈlaʊ̯fn̩', '<ol><li>to run</li><li>to walk</li></ol>')]], { types: 'th', syn: [['Häuser', 0]], zipped: true }),
    );
    expect(info).toMatchObject({ title: 'Kleines Wörterbuch', revision: '2020.1.2', author: 'A. Mann', description: 'Zeile eins\nZeile zwei', lang: 'de', status: 'ready', counts: { terms: 3 } });
    expect(await terms(info.id, 'Haus')).toEqual([{ term: 'Haus', reading: '', glosses: ['[haʊ̯s]', 'house', 'building & home'] }]);
    expect((await terms(info.id, 'Häuser'))[0]!.glosses).toContain('house');
    expect((await terms(info.id, 'laufen'))[0]!.glosses.slice(1)).toEqual(['to run', 'to walk']);
  });

  it('reads entries that name their own types, 64-bit places, kana readings, and leaves sounds out', async () => {
    const data = join(bytes('y'), bytes('たべる'), [0], bytes('W'), u32(3), [1, 2, 3], bytes('m'), bytes('to eat\nto live on'), [0]);
    const info = await add(stardict('ja', [['食べる', data], ['猫【ねこ】', join(bytes('mcat'), [0])]], { wide: true }));
    expect(await terms(info.id, '食べる')).toEqual([{ term: '食べる', reading: 'たべる', glosses: ['to eat', 'to live on'] }]);
    expect(await terms(info.id, '猫')).toEqual([{ term: '猫', reading: 'ねこ', glosses: ['cat'] }]);
  });

  it('says what is wrong: files missing, damaged, MDict; and is silent about others', async () => {
    const whole = stardict('x', [['a', bytes('b')]], { types: 'm' });
    const { 'x.dict': _dict, ...noDict } = whole;
    const { 'x.ifo': _ifo, ...noIfo } = whole;
    await expect(O.otherArchive(named(noDict))).rejects.toThrow(/\.dict\.dz/);
    await expect(O.otherArchive(named(noIfo))).rejects.toThrow(/\.ifo/);
    await expect(O.otherArchive(named({ ...whole, 'x.idx': whole['x.idx']!.subarray(0, 5) }))).rejects.toThrow(/x\.idx/);
    await expect(O.otherArchive(named({ ...whole, 'x.dict': new Uint8Array() }))).rejects.toThrow(/x\.dict/);
    await expect(O.otherArchive(named({ ...whole, 'x.ifo': bytes('nothing') }))).rejects.toThrow(/x\.ifo/);
    await expect(O.otherArchive(named({ 'a.mdx': bytes('x') }))).rejects.toThrow(/MDict/);
    expect(await O.otherArchive(named({ 'readme.txt': bytes('x') }))).toBeUndefined();
  });
});

const dsl = `#NAME "Deutsch-Englisch"
#INDEX_LANGUAGE "GermanNewSpelling"
#CONTENTS_LANGUAGE "English"
{{a comment
over lines}}
Haus
Heim
\t[m1][b]1.[/b] [trn]house[/trn] [s]haus.wav[/s][/m]
\t[m2][ex][*]im ~ [c gray]sein[/c][/*] — to be in the <<house>>[/ex][/m]
{sich }freuen (sehr)
\t[p]v[/p] to be glad \\[about sth\\]
auf\\(leben
\tto revive
`;

describe('DSL', () => {
  it.each([
    ['UTF-8', bytes(dsl)],
    ['UTF-16 as Lingvo writes it', join([0xff, 0xfe], Uint8Array.from(Buffer.from(dsl, 'utf16le')))],
    ['packed', new Uint8Array(gzipSync(Buffer.from(dsl)))],
  ])('reads cards, %s', async (_, data) => {
    const info = await add({ 'w_abrv.dsl': bytes('#NAME "Abk"\nv\n\tverb\n'), 'w.dsl': data }, { fallbackLang: 'ja' });
    expect(info).toMatchObject({ title: 'Deutsch-Englisch', lang: 'de', counts: { terms: 5 } });
    const house = ['1. house', 'im Haus sein — to be in the house'];
    expect((await terms(info.id, 'Haus'))[0]!.glosses).toEqual(house);
    expect((await terms(info.id, 'Heim'))[0]!.glosses[1]).toContain('im Heim sein');
    expect((await terms(info.id, 'freuen'))[0]!.glosses).toEqual(['v to be glad [about sth]']);
    expect(await terms(info.id, 'freuen sehr')).toHaveLength(1);
    expect(await terms(info.id, 'auf(leben')).toHaveLength(1);
  });
});

describe('what the learner picks', () => {
  it('takes the loose files of a StarDict dictionary together', async () => {
    const files = Object.entries(stardict('klein', [['Baum', bytes('tree')]], { types: 'm' })).map(([name, data]) => new File([data as Uint8Array<ArrayBuffer>], name));
    const info = await importFiles(files, { fallbackLang: 'de' });
    expect(info.size).toBe(files.reduce((n, f) => n + f.size, 0));
    expect((await terms(info.id, 'Baum'))[0]!.glosses).toEqual(['tree']);
  });
});

/** A real dictionary: STARDICT_DIR=<folder with .ifo, .idx, .dict.dz>, STARDICT_WORDS=Haus,laufen. */
describe.skipIf(!process.env.STARDICT_DIR)('a real StarDict dictionary', () => {
  it('is read whole', async () => {
    const dir = process.env.STARDICT_DIR!;
    const started = performance.now();
    const archive = (await O.otherArchive(readdirSync(dir).map((name) => ({ name, read: () => new Uint8Array(readFileSync(`${dir}/${name}`)) }))))!;
    const opened = performance.now();
    const out: Record<string, unknown> = { index: JSON.parse(new TextDecoder().decode(archive.read('index.json'))) };
    const wanted = new Map((process.env.STARDICT_WORDS ?? '').split(',').map((w) => [w, [] as unknown[]]));
    let rows = 0;
    let empty = 0;
    let slowest = 0;
    for (const { name } of archive.list().slice(1)) {
      const at = performance.now();
      const bank = JSON.parse(new TextDecoder().decode(archive.read(name))) as [string, string, string, string, number, string[]][];
      slowest = Math.max(slowest, performance.now() - at);
      rows += bank.length;
      for (const r of bank) {
        if (!r[5].length) empty++;
        wanted.get(r[0])?.push([r[1], r[5]]);
      }
    }
    Object.assign(out, { rows, empty, openMs: Math.round(opened - started), allMs: Math.round(performance.now() - opened), slowestBankMs: Math.round(slowest), words: Object.fromEntries(wanted) });
    if (process.env.STARDICT_OUT) writeFileSync(process.env.STARDICT_OUT, JSON.stringify(out, null, 1));
    expect(empty / rows).toBeLessThan(0.01);
  }, 120_000);
});
