/**
 * The vocabulary check's words on the real German, Japanese and Chinese packs (ONB-02): enough
 * test words in every band, pseudo-words that no dictionary lists, and item keys that match what
 * the analyser gives the same word in a subtitle (so seeding marks the words subtitles show).
 */
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { initEngine, loadLanguage, type Language, type PackManifest } from '@mitaii/engine';
import { beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('../../lib/languages.ts', () => ({ engineReady: async () => {} }));
const { dictionaryCheck, packWordsOf } = await import('../../lib/onboarding/packs.ts');
const { BANDS, bandOf } = await import('../../lib/onboarding/vocab-test.ts');
const { looksReal } = await import('../../lib/onboarding/pseudo.ts');

const packDir = (lang: string) => new URL(`../../public/packs/${lang}/`, import.meta.url);

async function load(lang: string, withTokenizer = false): Promise<Language> {
  const dir = packDir(lang);
  const manifest = JSON.parse(await readFile(new URL('dictionary.json', dir), 'utf8')) as PackManifest;
  const pack = new Uint8Array(await readFile(new URL('dictionary.pack', dir)));
  const spec = manifest.tokenizer;
  if (!withTokenizer || !spec) return loadLanguage(pack);
  const files = Object.fromEntries(await Promise.all(spec.files.map(async (f) => [f, new Uint8Array(await readFile(new URL(`${spec.dir}/${f}`, dir)))] as const)));
  return loadLanguage(pack, files);
}

beforeAll(async () => {
  await initEngine(await readFile(new URL('../../../engine/pkg/mitaii_wasm_bg.wasm', import.meta.url)));
});

// W62: and the languages with rules of their own, where their packs are built.
const MORE = ['es', 'fr', 'ru', 'ko', 'ar', 'th'].filter((lang) => existsSync(new URL('dictionary.pack', packDir(lang))));

describe.each(['de', 'ja', 'zh', ...MORE])('the %s pack', (lang) => {
  let words: ReturnType<typeof packWordsOf>;
  let language: Language;
  beforeAll(async () => {
    language = await load(lang);
    words = packWordsOf(lang, 'test', language, 42);
  });

  it('has plenty of fair test words in every band, most common first', () => {
    for (let b = 0; b < BANDS.length; b++) expect(words.testWords.filter((w) => bandOf(w.rank) === b).length, `band ${b}`).toBeGreaterThanOrEqual(40);
    const ranks = words.words.map((w) => w.rank);
    expect(ranks).toEqual([...ranks].sort((a, b) => a - b));
    // Russian ranks count written forms, of which its words have many.
    expect(words.words.length).toBeGreaterThan(MORE.includes(lang) ? 3000 : 5000);
  });

  it('makes pseudo-words none of which the dictionary lists', () => {
    expect(words.pseudo.length).toBeGreaterThanOrEqual(30);
    const dict = dictionaryCheck(language);
    for (const p of words.pseudo) {
      expect(language.has(p), p).toBe(false);
      expect(looksReal(lang, p, dict), p).toBe(false);
      // Not one of the real test words either.
      expect(words.testWords.some((w) => w.headword === p), p).toBe(false);
    }
  });

  it('filters real words out of pseudo-word candidates', () => {
    const dict = dictionaryCheck(language);
    for (const w of words.testWords.slice(0, 200)) expect(looksReal(lang, w.headword, dict), w.headword).toBe(true);
  });

  it('keys words the way the analyser keys them in subtitles', async () => {
    const analysed = await load(lang, true);
    try {
      const sample = words.testWords.filter((_, i) => i % 50 === 0);
      const tokens = analysed.analyze(sample.map((w) => w.headword));
      let same = 0;
      const different: string[] = [];
      sample.forEach((w, i) => {
        const keys = tokens[i]!.filter((t) => t.isWord && t.itemKey).map((t) => t.itemKey);
        if (keys.length === 1 && keys[0] === w.key) same++;
        else different.push(`${w.key} → ${keys.join(' + ')}`);
      });
      // A word written alone can be analysed differently from its dictionary entry (a Chinese
      // compound split by the tokeniser, a German adjective read as an adverb); most must agree.
      // Measured 2026-12-14: German 104/110, Japanese 111/114, Chinese 168/174.
      expect(same / sample.length, different.slice(0, 12).join('; ')).toBeGreaterThan(0.9);
    } finally {
      analysed.free();
    }
  });
});
