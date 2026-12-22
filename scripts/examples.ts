#!/usr/bin/env bun
/**
 * SRS-32: picks short example sentences for a language's most common words from Tatoeba, for the
 * starter deck, and writes them beside the pack.
 *
 *   bun scripts/examples.ts --tatoeba <dir> [--out <dir>] [--recordings <dir>] <lang>...
 *
 * `<dir>` holds Tatoeba's per-language exports as downloaded (`deu_sentences_detailed.tsv.bz2`,
 * `deu_sentences_CC0…`, `deu_sentences_with_audio…`, `deu-eng_links…`, `user_languages.tar.bz2`;
 * https://tatoeba.org/downloads). Output, in `packages/extension/public/packs/<lang>/`:
 *
 * - `examples.json`: the sentences with their author and English translation (lib/review/examples.ts reads it)
 * - `examples-<gl>.json`: translations into another language the packs have meanings in
 * - `examples.audio`: recordings whose own licence is CC BY, CC BY-SA or CC0 (others are never taken),
 *   cut into Ogg/Opus, one after the other. Only recordings already in `--recordings` are packed;
 *   `wanted-audio.txt` there lists the ones chosen, for a slow download that respects the site.
 *
 * `mitaii-pack release` then lists these files as a pack's `extras`, downloaded only when a starter
 * deck is made. The packs must be built first: the sentences are read with the same analyser the
 * extension uses, so a word is found in its inflected forms, and marked where it stands.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { classifyTokens, initEngine, loadLanguage, type Language, type PackManifest, type Token } from '../packages/engine/src/index.ts';
import { distinctTestWords, rankedWords, type RankedWord } from '../packages/extension/lib/onboarding/wordlist.ts';
import { cleanSentence, isUnkind, pickExamples, type Candidate } from './examples-pick.ts';

const ROOT = resolve(import.meta.dir, '..');
/** Our codes and Tatoeba's (ISO 639-3). */
export const TATOEBA: Record<string, string> = { ar: 'ara', de: 'deu', es: 'spa', fr: 'fra', ja: 'jpn', ko: 'kor', ru: 'rus', th: 'tha', zh: 'cmn' };
/** Languages translations are kept in: English in the main file, the packs' other meaning languages in files of their own. */
const GLOSSES: Record<string, string> = { cs: 'ces', de: 'deu', es: 'spa', fr: 'fra', hu: 'hun', it: 'ita', nl: 'nld', pl: 'pol', pt: 'por', ru: 'rus', sl: 'slv', sv: 'swe', tr: 'tur', uk: 'ukr' };
/** Recording licences that may be passed on with an AGPL program. Non-commercial and no-derivatives ones may not. */
const AUDIO_LICENCES: Record<string, string> = { 'CC BY 4.0': 'https://creativecommons.org/licenses/by/4.0/', 'CC BY-SA 4.0': 'https://creativecommons.org/licenses/by-sa/4.0/', 'CC0 1.0': 'https://creativecommons.org/publicdomain/zero/1.0/' };
/** Words covered: every level's deck and then some. */
const MAX_WORD_RANK = 3000;
const PER_WORD = 2;
/** Recordings kept, for the most common words: the file stays small. */
const MAX_RECORDINGS = 200;
/** A translation file with fewer than this is not worth a download. */
const MIN_TRANSLATIONS = 150;

interface Args { tatoeba: string; out: string; recordings?: string; langs: string[] }
function parse(argv: string[]): Args {
  const a: Args = { tatoeba: '', out: join(ROOT, 'packages/extension/public/packs'), langs: [] };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--tatoeba') a.tatoeba = resolve(argv[++i]!);
    else if (argv[i] === '--out') a.out = resolve(argv[++i]!);
    else if (argv[i] === '--recordings') a.recordings = resolve(argv[++i]!);
    else if (TATOEBA[argv[i]!]) a.langs.push(argv[i]!);
    else throw new Error(`unknown argument: ${argv[i]}`);
  }
  if (!a.tatoeba) throw new Error('--tatoeba <dir> is needed');
  if (!a.langs.length) a.langs = Object.keys(TATOEBA);
  return a;
}

/** The rows of a bzip2-compressed TSV; none when the export has no such file. `only`: skip rows whose first field is not in it, before reading the rest. */
function* rows(file: string, only?: ReadonlySet<string>): Generator<string[]> {
  if (!existsSync(file)) return;
  const out = spawnSync('bzcat', [file], { maxBuffer: 1 << 30 });
  if (out.status !== 0) throw new Error(`${file}: ${out.stderr}`);
  const bytes = out.stdout;
  for (let at = 0; at < bytes.length; ) {
    let end = bytes.indexOf(10, at);
    if (end < 0) end = bytes.length;
    const tab = only ? bytes.indexOf(9, at) : -1;
    if (!only || (tab > at && only.has(bytes.latin1Slice(at, tab)))) yield bytes.utf8Slice(at, end).split('\t');
    at = end + 1;
  }
}

async function load(dir: string): Promise<Language> {
  const manifest = JSON.parse(readFileSync(join(dir, 'dictionary.json'), 'utf8')) as PackManifest;
  const pack = new Uint8Array(readFileSync(join(dir, 'dictionary.pack')));
  const spec = manifest.tokenizer;
  if (!spec) return loadLanguage(pack);
  return loadLanguage(pack, Object.fromEntries(spec.files.map((f) => [f, new Uint8Array(readFileSync(join(dir, spec.dir, f)))])));
}

function wordsOf(lang: string, language: Language): { test: RankedWord[]; rank: Map<string, number> } {
  function* entries() {
    const n = language.manifest.entryCount;
    for (let at = 1; at <= n; at += 4000) yield* language.entries(Array.from({ length: Math.min(4000, n + 1 - at) }, (_, i) => at + i));
  }
  const ranked = rankedWords(lang, entries());
  const rank = new Map<string, number>();
  for (const w of ranked) if (!rank.has(w.key)) rank.set(w.key, w.rank);
  return { test: distinctTestWords(lang, ranked).filter((w) => w.rank <= MAX_WORD_RANK), rank };
}

/** People who say the language is their first one (level 5): their sentences are taken before others'. */
function natives(dir: string): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  const run = spawnSync('tar', ['-xjOf', join(dir, 'user_languages.tar.bz2')], { maxBuffer: 1 << 28 });
  for (const line of run.stdout.toString('utf8').split('\n')) {
    const [lang, level, user] = line.split('\t');
    if (level !== '5' || !user) continue;
    let set = out.get(lang!);
    if (!set) out.set(lang!, (set = new Set()));
    set.add(user);
  }
  return out;
}

const args = parse(process.argv.slice(2));
const T = (name: string) => join(args.tatoeba, `${name}.tsv.bz2`);
await initEngine(readFileSync(join(ROOT, 'packages/engine/pkg/mitaii_wasm_bg.wasm')));
const nativeOf = natives(args.tatoeba);

/** Texts and owners of the wanted sentences of a language. */
function texts(iso: string, wanted: ReadonlySet<string>): Map<string, [text: string, owner: string]> {
  const out = new Map<string, [string, string]>();
  for (const [id, , text, owner] of rows(T(`${iso}_sentences_detailed`), wanted)) {
    if ( owner && owner !== '\\N') out.set(id!, [cleanSentence(text!), owner]);
  }
  return out;
}

/** The best translation of each sentence: a first-language speaker's, then the shortest. */
function translations(lang: string, iso: string, ids: ReadonlySet<string>): Map<string, [id: number, text: string, owner: string]> {
  const links = new Map<string, string[]>();
  const targets = new Set<string>();
  for (const [from, to] of rows(T(`${TATOEBA[lang]}-${iso}_links`), ids)) {
    const list = links.get(from!);
    if (list) list.push(to!);
    else links.set(from!, [to!]);
    targets.add(to!);
  }
  const found = texts(iso, targets);
  const native = nativeOf.get(iso) ?? new Set();
  const out = new Map<string, [number, string, string]>();
  for (const [from, to] of links) {
    const best = to
      .flatMap((id) => { const t = found.get(id); return t && !isUnkind(iso, t[0]) ? [{ id, text: t[0], owner: t[1] }] : []; })
      .sort((a, b) => Number(native.has(b.owner)) - Number(native.has(a.owner)) || a.text.length - b.text.length || Number(a.id) - Number(b.id))[0];
    if (best) out.set(from, [Number(best.id), best.text, best.owner]);
  }
  return out;
}

for (const lang of args.langs) {
  const started = Date.now();
  const step = (what: string) => console.error(`  ${lang} ${((Date.now() - started) / 1000).toFixed(0)} s: ${what}`);
  const iso = TATOEBA[lang]!;
  const dir = join(args.out, lang);
  const language = await load(dir);
  const { test, rank } = wordsOf(lang, language);
  const wantedWords = new Map(test.map((w) => [w.key, w]));

  const linked = new Set<string>();
  for (const [from] of rows(T(`${iso}-eng_links`))) linked.add(from!);
  const audio = new Map<string, { id: string; owner: string; licence: string }>();
  for (const [id, audioId, owner, licence] of rows(T(`${iso}_sentences_with_audio`))) if (AUDIO_LICENCES[licence!]) audio.set(id!, { id: audioId!, owner: owner!, licence: licence! });
  const cc0 = new Set<string>();
  for (const [id] of rows(T(`${iso}_sentences_CC0`))) cc0.add(id!);

  const native = nativeOf.get(iso) ?? new Set<string>();
  const raw: { id: string; text: string; owner: string }[] = [];
  const seen = new Set<string>();
  for (const [id, , said, owner] of rows(T(`${iso}_sentences_detailed`), linked)) {
    if (!owner || owner === '\\N') continue;
    const text = cleanSentence(said!);
    if (!readable(lang, text) || seen.has(text)) continue;
    seen.add(text);
    raw.push({ id: id!, text, owner });
  }
  // Read with the analyser, then rank: words the pack has no rank for (Thai has none yet, Korean verbs) take one
  // from how often the sentences themselves say them, so they count as rare only when they are.
  const said = new Map<string, number>();
  const analysed: ({ key: string; start: number; end: number }[] | undefined)[] = [];
  for (let at = 0; at < raw.length; at += 2000) {
    const lines = language.analyze(raw.slice(at, at + 2000).map((r) => r.text));
    const auto = classifyTokens(lines);
    lines.forEach((tokens, i) => {
      const words = readTokens(tokens, auto[i]!);
      analysed.push(words);
      for (const w of words ?? []) said.set(w.key, (said.get(w.key) ?? 0) + 1);
    });
  }
  const bySaid = [...said].filter(([, n]) => n >= 2).sort((x, y) => y[1] - x[1] || (x[0] < y[0] ? -1 : 1));
  bySaid.forEach(([key], i) => { if (!rank.has(key)) rank.set(key, (i + 1) * 2); });
  if (!wantedWords.size) for (const [key] of bySaid.slice(0, 1500)) wantedWords.set(key, { key, rank: rank.get(key)! } as RankedWord);
  const candidates: Candidate[] = raw.flatMap((r, i) => {
    const words = analysed[i];
    if (!words || !words.every((w) => rank.has(w.key))) return [];
    return [{ ...r, words: words.map((w) => ({ ...w, rank: rank.get(w.key)! })), native: native.has(r.owner), audio: audio.has(r.id), ...(lang === 'zh' && words.some((w) => !r.text.slice(w.start, w.end).includes(w.key)) && { traditional: true }) }];
  });
  language.free();
  step(`${raw.length} read, ${candidates.length} usable`);

  // English first, so that a sentence whose only translation is unusable is not picked.
  const english = translations(lang, 'eng', new Set(candidates.map((c) => c.id)));
  const chosen = pickExamples(lang, [...wantedWords.values()], candidates.filter((c) => english.has(c.id)), PER_WORD);
  const ids = [...new Set([...chosen.values()].flat().map((e) => e.id))].sort((a, b) => Number(a) - Number(b));
  const index = new Map(ids.map((id, i) => [id, i]));
  const byId = new Map(raw.map((r) => [r.id, r]));

  // Recordings: the first of each word's sentences that has one, most common words first.
  const recorded: string[] = [];
  for (const list of chosen.values()) for (const e of list) if (audio.has(e.id) && recorded.length < MAX_RECORDINGS && !recorded.includes(e.id)) recorded.push(e.id);
  const clips: Record<string, [at: number, length: number, ms: number, author: string, licence: string]> = {};
  if (args.recordings) {
    const folder = join(args.recordings, lang);
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, 'wanted-audio.txt'), recorded.map((id) => `${audio.get(id)!.id}\n`).join(''));
    const parts: Buffer[] = [];
    let at = 0;
    for (const id of recorded) {
      const a = audio.get(id)!;
      const mp3 = join(folder, `${a.id}.mp3`);
      if (!existsSync(mp3)) continue;
      const opus = spawnSync('ffmpeg', ['-v', 'error', '-i', mp3, '-map_metadata', '-1', '-af', 'loudnorm=I=-20:TP=-2:LRA=11', '-ac', '1', '-ar', '48000', '-c:a', 'libopus', '-b:a', '28k', '-f', 'ogg', '-fflags', '+bitexact', '-'], { maxBuffer: 1 << 26 });
      const length = Number(spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', mp3]).stdout.toString());
      if (opus.status !== 0 || !(length > 0.3 && length < 15)) { console.warn(`  ${lang}: recording ${a.id} cannot be used`); continue; }
      clips[index.get(id)!] = [at, opus.stdout.length, Math.round(length * 1000), a.owner, a.licence];
      parts.push(opus.stdout);
      at += opus.stdout.length;
    }
    if (parts.length) writeFileSync(join(dir, 'examples.audio'), Buffer.concat(parts));
  }

  const main = {
    format: 1,
    lang,
    source: { name: 'Tatoeba', url: 'https://tatoeba.org', license: 'CC BY 2.0 FR', licenseUrl: 'https://creativecommons.org/licenses/by/2.0/fr/' },
    /** [Tatoeba's number, text, author, 1 when CC0]. */
    sentences: ids.map((id) => { const r = byId.get(id)!; return cc0.has(id) ? [Number(id), r.text, r.owner, 1] : [Number(id), r.text, r.owner]; }),
    /** Item key → [sentence, start, end, …more marks]. */
    words: Object.fromEntries([...chosen].map(([key, list]) => [key, list.map((e) => [index.get(e.id)!, ...e.marks.flat()])])),
    ...(Object.keys(clips).length && { audio: clips }),
  };
  const packed = (map: ReturnType<typeof translations>) => Object.fromEntries([...map].map(([id, t]) => [index.get(id)!, t]));
  const used = new Set(ids);
  const en = new Map([...english].filter(([id]) => used.has(id)));
  writeFileSync(join(dir, 'examples.json'), JSON.stringify({ ...main, translations: packed(en) }));
  const others: string[] = [];
  for (const [gl, other] of Object.entries(GLOSSES)) {
    if (gl === lang) continue;
    const found = translations(lang, other, used);
    if (found.size < MIN_TRANSLATIONS) continue;
    writeFileSync(join(dir, `examples-${gl}.json`), JSON.stringify({ format: 1, lang, glossLang: gl, translations: packed(found) }));
    others.push(`${gl} ${found.size}`);
  }
  const n = [...chosen.values()];
  const kb = (JSON.stringify({ ...main, translations: packed(en) }).length / 1000).toFixed(0);
  console.log(`${lang}: ${raw.length} short sentences read, ${candidates.length} usable; ${chosen.size} of ${test.length} words have one (first 500: ${test.slice(0, 500).filter((w) => chosen.has(w.key)).length}), ${ids.length} sentences, ${n.filter((l) => l.length > 1).length} words with two; recordings chosen ${recorded.length}, packed ${Object.keys(clips).length}; ${kb} KB; ${others.join(', ') || 'English only'}; ${((Date.now() - started) / 1000).toFixed(0)} s`);
}

/** Length and characters of a sentence worth reading with the analyser. */
function readable(lang: string, text: string): boolean {
  if (/[\d"“”„«»「」『』()…:;/]/.test(text) || !/[.!?。！？]$/.test(text) && lang !== 'th') return false;
  if (/[.!?。！？].*[.!?。！？]$/.test(text) || isUnkind(TATOEBA[lang]!, text)) return false;
  const chars = [...text].length;
  if (lang === 'ja') return chars >= 6 && chars <= 24;
  if (lang === 'zh') return chars >= 5 && chars <= 18;
  if (lang === 'th') return chars >= 6 && chars <= 40;
  const n = text.split(' ').length;
  return lang === 'ko' ? n >= 2 && n <= 8 && chars <= 36 : n >= 3 && n <= 9 && chars <= 60;
}

/** The words of an analysed sentence; nothing when it has a name or a word the dictionary lacks. */
function readTokens(tokens: Token[], auto: (string | null)[]): { key: string; start: number; end: number }[] | undefined {
  const words = [];
  for (const [i, t] of tokens.entries()) {
    if (!t.isWord) continue;
    const entry = t.partOf !== undefined ? tokens[t.partOf]! : t;
    if (auto[i] === 'name' || !t.itemKey || !entry.itemKey || !(entry.entryIds?.length || t.entryIds?.length)) return undefined;
    // A separated verb's prefix is marked with its verb.
    words.push({ key: entry.itemKey, start: t.start, end: t.end });
  }
  return words.length >= 2 ? words : undefined;
}
