/**
 * W73 (ONB-12): the word lists of the level presets, as knowledge item keys of our own packs:
 * `packages/extension/public/levels/{zh,ja}.json`, `{ source, levels: { name, keys }[] }`, each level with only
 * the words it adds. Run after the packs were built, and again when a list changes:
 *
 *   bun scripts/levels.ts <folder with the lists>
 *
 * The folder holds the lists as downloaded (they are not in the repository):
 * - `hsk30-expanded.csv` from https://github.com/ivankra/hsk30 (MIT, © 2023 Ivan Krasilnikov, © 2021 Shawky,
 *   © 2021 Pleco Inc.): the words of the standard GF 0025-2021, levels 1 to 6 and 7–9.
 * - `n1_vocab_cleaned.csv` … `n5_vocab_cleaned.csv` from https://github.com/Bluskyo/JLPT_Vocabulary: the lists of
 *   http://www.tanos.co.uk/jlpt/ by Jonathan Waller, "licenced under Creative Commons 'BY'" (the site's page
 *   /jlpt/sharing/, read in the Internet Archive's copy of 22 January 2021; the site itself was gone).
 *
 * A word our dictionary does not have is left out; how many is printed.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { initEngine, loadLanguage, type Entry } from '../packages/engine/src/index.ts';
import { entryKey } from '../packages/extension/lib/onboarding/wordlist.ts';

const extension = fileURLToPath(new URL('../packages/extension/', import.meta.url));
const lists = process.argv[2];
if (!lists) throw new Error('usage: bun scripts/levels.ts <folder with the lists>');
const rows = (name: string) => readFileSync(`${lists}/${name}`, 'utf8').split(/\r?\n/).slice(1).filter(Boolean).map((l) => l.split(','));

const KANA = /^[\u3041-\u309f\u30a0-\u30ff]+$/;

await initEngine(readFileSync(new URL('../packages/engine/pkg/mitaii_wasm_bg.wasm', import.meta.url)));

interface Dictionary {
  /** The keys under which the analyser meets a listed word; none when the dictionary lacks it. */
  find(word: string, reading?: string): string[];
  /** Words the lists leave out because a textbook teaches them as grammar: は, です, だけ. With their rank. */
  grammar: { key: string; rank: number }[];
  /** Chinese only: `TWO_WORDS` the pack has as one. */
  pairs: string[];
}

const GRAMMAR = new Set(['particle', 'aux', 'conj', 'prefix', 'suffix', 'counter']);

/**
 * The analyser keys a word by how it is written and read ("行く|いく", "わかる|わかる"), Chinese by how it is written.
 * A Japanese word usually written in kana gets both keys.
 */
function dictionary(lang: string): Dictionary {
  const language = loadLanguage(new Uint8Array(readFileSync(`${extension}public/packs/${lang}/dictionary.pack`)));
  const keys = new Map<string, Set<string>>();
  const grammar: Dictionary['grammar'] = [];
  const pairs = new Set<string>();
  const add = (at: string, ...found: string[]) => keys.set(at, new Set([...(keys.get(at) ?? []), ...found]));
  for (let at = 1; at <= language.manifest.entryCount; at += 4000) {
    for (const e of language.entries(Array.from({ length: Math.min(4000, language.manifest.entryCount - at + 1) }, (_, i) => at + i)) as Entry[]) {
      if (lang !== 'ja') {
        add(e.headword, entryKey(lang, e));
        if (e.freq && e.freq <= 3000 && TWO_WORDS.test(e.headword)) pairs.add(e.headword);
        continue;
      }
      const written = [e.headword, ...(e.forms ?? [])];
      const readings = new Set([e.reading ?? e.headword, ...written.filter((w) => KANA.test(w))]);
      const kana = e.info?.usuallyKana === 'true';
      for (const r of readings) for (const w of [...written, r]) add(`${w}|${r}`, `${w}|${r}`, ...(kana && w !== r && r === e.reading ? [`${r}|${r}`] : []));
      if (e.freq && (e.common || ['particle', 'aux'].includes(e.pos[0]!)) && KANA.test(e.headword) && e.pos.some((p) => GRAMMAR.has(p))) grammar.push({ key: entryKey(lang, e), rank: e.freq });
    }
  }
  const byReading = new Map<string, string[]>();
  if (lang === 'ja') for (const k of keys.keys()) byReading.set(k.split('|')[1]!, [...(byReading.get(k.split('|')[1]!) ?? []), k]);
  const kanji = (w: string) => w.replace(/[^\p{Script=Han}]/gu, '');
  const at = (word: string, reading?: string) => [...(keys.get(lang === 'ja' ? `${word}|${reading ?? word}` : word) ?? [])];
  return {
    grammar,
    pairs: [...pairs],
    find: (word, reading) => {
      const found = at(word, reading);
      // Some verbs are listed as "散歩, さんぽする"; the dictionary has the noun. 玩儿 is written 玩 as well.
      if (lang === 'ja' && !found.length && reading?.endsWith('する')) return at(word.replace(/する$/, ''), reading.slice(0, -2));
      // The list cuts some words short, "明い, あかるい": the word with this reading and these characters.
      if (lang === 'ja' && !found.length && reading && kanji(word)) return (byReading.get(reading) ?? []).filter((k) => kanji(k) === kanji(word)).flatMap((k) => [...keys.get(k)!]);
      if (lang === 'zh' && word.length > 1 && word.endsWith('儿')) return [...found, ...at(word.slice(0, -1))];
      return found;
    },
  };
}

/** Chinese words the standard counts as two: 这个, 一次, 不会. They go with the level their parts are known at. */
const TWO_WORDS = /^[一两几这那哪每不](.+)$/u;

function write(lang: string, source: string, levels: { name: string; words: { word: string; reading?: string }[] }[]): void {
  const words = dictionary(lang);
  const seen = new Set<string>();
  const missing = new Set<string>();
  let listed = 0;
  const out = levels.map(({ name, words: list }) => {
    const keys: string[] = [];
    const take = (key: string) => void (seen.has(key) || (seen.add(key), keys.push(key)));
    for (const { word, reading } of list) {
      const found = words.find(word, reading);
      if (!found.length) missing.add(word);
      else if (!seen.has(found[0]!)) listed++;
      found.forEach(take);
    }
    for (const g of words.grammar) if (g.rank <= listed) take(g.key);
    console.log(`${lang} ${name}: ${list.length} listed; ${listed} words, ${seen.size} keys up to here`);
    return { name, keys };
  });
  if (lang === 'zh') {
    const pairs = words.pairs;
    for (const level of out) {
      const known = new Set(out.slice(0, out.indexOf(level) + 1).flatMap((l) => l.keys));
      const add = pairs.filter((p) => !seen.has(p) && known.has(p[0]!) && known.has(p.slice(1)));
      for (const p of add) seen.add(p), level.keys.push(p);
      console.log(`${lang} ${level.name}: ${add.length} pairs, e.g. ${add.slice(0, 12).join(' ')}`);
    }
  }
  console.log(`${lang}: ${missing.size} not in the dictionary, e.g. ${[...missing].slice(0, 80).join(' ')}`);
  mkdirSync(`${extension}public/levels`, { recursive: true });
  writeFileSync(`${extension}public/levels/${lang}.json`, `${JSON.stringify({ source, levels: out })}\n`);
}

const hsk = rows('hsk30-expanded.csv').map((r) => ({ word: r[1]!, level: r[5]! }));
write('zh', 'hsk30', ['1', '2', '3', '4', '5', '6', '7-9'].map((level) => ({ name: `HSK ${level.replace('-', '–')}`, words: hsk.filter((w) => w.level === level) })));

const NOTE = /[()（）。・～~]/;
/** A cell may hold two spellings, "見る 観る", or mark a prefix that can be left out, "お・金持ち". */
const forms = (cell: string | undefined) => (cell ?? '').replace(/^お・/, '').split(/\s+/).filter((w) => w && !NOTE.test(w));
write('ja', 'tanos', [5, 4, 3, 2, 1].map((n) => ({
  name: `N${n}`,
  words: rows(`n${n}_vocab_cleaned.csv`).flatMap(([written, read]) => forms(written).flatMap((word) => {
    const readings = forms(read);
    return readings.length ? readings.map((reading) => ({ word, reading })) : [{ word }];
  })),
})));
