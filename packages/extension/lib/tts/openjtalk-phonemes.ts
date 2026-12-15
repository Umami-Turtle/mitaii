/**
 * Japanese text to the phonemes of Piper's Japanese voices (`phoneme_type: japanese`, Piper 1.7+,
 * e.g. `ja_JP-hi_fi_captain-medium`). Pure functions, no I/O.
 *
 * Upstream (piper1-gpl `piper_tts/phonemize_japanese.py`) runs OpenJTalk and turns its full-context
 * labels into IPA plus three prosody marks: `↑` (pitch rises), `↓` (accent nucleus: pitch falls after
 * it) and `#` (accent phrase boundary), with `,` for a pause and `.`/`?` at the end of a sentence.
 * OpenJTalk and its 100 MB dictionary cannot run in the extension, so this module rebuilds the same
 * symbols from what the ja language pack gives: each word's kana reading and part of speech.
 *
 * - Sounds: kana → OpenJTalk phones → IPA, with Piper's own table (`OPENJTALK_TO_IPA`). Long vowels
 *   stay two vowels (とうきょう → t o o kʲ o o), devoiced vowels are plain, ん is ɴ and っ is ʔ.
 * - Accent phrases: a content word with the particles and auxiliaries after it.
 * - Pitch accent: the pack has no accent data. A phrase gets its word's accent type from `accent()`
 *   when the caller knows it, otherwise the commonest pattern, flat (heiban: low then high, no
 *   fall); polite endings get their fixed nucleus (飲みま↓す, しれませ↓ん). See docs/offline-speech.md
 *   for how much this costs against OpenJTalk's own accents.
 */
import type { Token } from '@mitaii/engine/view';
import { spokenReading, surfaceReading, toHiragana } from './phonemes.ts';

export const ACCENT_RISE = '↑';
export const ACCENT_FALL = '↓';
export const PHRASE_BOUNDARY = '#';
export const PAUSE = ',';

/** Piper's OpenJTalk phone → IPA table (piper1-gpl `phonemize_japanese.py`, `OPENJTALK_TO_IPA`). */
const OPENJTALK_TO_IPA: Record<string, string> = {
  a: 'a', i: 'i', u: 'ɯ', e: 'e', o: 'o',
  k: 'k', ky: 'kʲ', kw: 'kʷ', g: 'ɡ', gy: 'ɡʲ', gw: 'ɡʷ',
  s: 's', sh: 'ɕ', z: 'z', j: 'dʑ',
  t: 't', ts: 'ts', ty: 'tʲ', ch: 'tɕ', d: 'd', dy: 'dʲ',
  n: 'n', ny: 'nʲ', h: 'h', hy: 'hʲ', f: 'ɸ',
  b: 'b', by: 'bʲ', p: 'p', py: 'pʲ', m: 'm', my: 'mʲ',
  y: 'j', r: 'ɾ', ry: 'ɾʲ', w: 'w', v: 'v',
  N: 'ɴ', cl: 'ʔ',
};

/** One mora as OpenJTalk phones: a consonant (maybe none) and a vowel, or N / cl alone. */
type Mora = string[];

const VOWELS = new Set(['a', 'i', 'u', 'e', 'o']);

/** Hiragana (one or two characters) to OpenJTalk phones. */
const KANA: Record<string, Mora> = {};
const row = (consonant: string, kana: string, vowels = 'aiueo') => {
  [...kana].forEach((k, i) => {
    if (k !== '・') KANA[k] = consonant ? [consonant, vowels[i]!] : [vowels[i]!];
  });
};
row('', 'あいうえお');
row('', 'ぁぃぅぇぉ');
row('k', 'かきくけこ');
row('g', 'がぎぐげご');
row('s', 'さ・すせそ');
row('z', 'ざ・ずぜぞ');
row('t', 'た・・てと');
row('d', 'だ・・でど');
row('n', 'なにぬねの');
row('h', 'は・・へほ');
row('b', 'ばびぶべぼ');
row('p', 'ぱぴぷぺぽ');
row('m', 'まみむめも');
row('y', 'や・ゆ・よ');
row('y', 'ゃ・ゅ・ょ');
row('r', 'らりるれろ');
Object.assign(KANA, {
  し: ['sh', 'i'], じ: ['j', 'i'], ち: ['ch', 'i'], ぢ: ['j', 'i'], つ: ['ts', 'u'], づ: ['z', 'u'],
  ひ: ['h', 'i'], ふ: ['f', 'u'], わ: ['w', 'a'], ゎ: ['w', 'a'], を: ['o'], ゐ: ['i'], ゑ: ['e'], ゔ: ['v', 'u'],
  ん: ['N'], っ: ['cl'], ゕ: ['k', 'a'], ゖ: ['k', 'e'],
});

/** Consonants that take a small ゃ/ゅ/ょ as a palatalised consonant (きゃ → ky a). */
const PALATAL: Record<string, string> = { k: 'ky', g: 'gy', n: 'ny', h: 'hy', b: 'by', p: 'py', m: 'my', r: 'ry', sh: 'sh', j: 'j', ch: 'ch', d: 'dy', t: 'ty', f: 'hy', v: 'by' };

/** Two-kana sounds not built from the rules above (OpenJTalk's own readings). */
const DIGRAPHS: Record<string, Mora> = {
  てぃ: ['t', 'i'], でぃ: ['d', 'i'], とぅ: ['t', 'u'], どぅ: ['d', 'u'],
  うぃ: ['w', 'i'], うぇ: ['w', 'e'], うぉ: ['w', 'o'], いぇ: ['y', 'e'],
  しぇ: ['sh', 'e'], じぇ: ['j', 'e'], ちぇ: ['ch', 'e'], ぢぇ: ['j', 'e'],
  つぁ: ['ts', 'a'], つぃ: ['ts', 'i'], つぇ: ['ts', 'e'], つぉ: ['ts', 'o'],
  ふぁ: ['f', 'a'], ふぃ: ['f', 'i'], ふぇ: ['f', 'e'], ふぉ: ['f', 'o'],
  ゔぁ: ['v', 'a'], ゔぃ: ['v', 'i'], ゔぇ: ['v', 'e'], ゔぉ: ['v', 'o'],
  くぁ: ['kw', 'a'], ぐぁ: ['gw', 'a'],
};

const SMALL_Y = new Set('ゃゅょ');
const SMALL_VOWEL = new Set('ぁぃぅぇぉ');

/**
 * A reading (hiragana or katakana, long vowels already as ー or written out) as morae of OpenJTalk
 * phones. ー repeats the vowel before it; characters that are not kana are skipped.
 */
export function kanaMorae(reading: string): Mora[] {
  const kana = [...toHiragana(reading)];
  const out: Mora[] = [];
  for (let i = 0; i < kana.length; i++) {
    const k = kana[i]!;
    const next = kana[i + 1];
    if (next && DIGRAPHS[k + next]) {
      out.push([...DIGRAPHS[k + next]!]);
      i++;
      continue;
    }
    if (next && SMALL_Y.has(next) && KANA[k] && KANA[k]!.length === 2) {
      const consonant = PALATAL[KANA[k]![0]!];
      if (consonant) {
        out.push([consonant, KANA[next]![1]!]);
        i++;
        continue;
      }
    }
    if (next && SMALL_VOWEL.has(next) && KANA[k] && KANA[k]!.length === 2 && k !== 'っ') {
      out.push([KANA[k]![0]!, KANA[next]![0]!]);
      i++;
      continue;
    }
    if (k === 'ー') {
      const last = out[out.length - 1];
      const vowel = last?.[last.length - 1];
      if (vowel && VOWELS.has(vowel)) out.push([vowel]);
      continue;
    }
    const mora = KANA[k];
    if (mora) out.push([...mora]);
  }
  return out;
}

/** OpenJTalk phones (and prosody marks) to Piper's IPA phonemes, one code point each. */
export function openJtalkToIpa(phones: readonly string[]): string[] {
  const out: string[] = [];
  for (const phone of phones) {
    const ipa = OPENJTALK_TO_IPA[phone];
    if (ipa) out.push(...ipa);
    else if ([ACCENT_RISE, ACCENT_FALL, PHRASE_BOUNDARY, PAUSE, '.', '?'].includes(phone)) out.push(phone);
  }
  return out;
}

/**
 * An accent phrase's morae with its pitch marks, as Piper derives them from OpenJTalk's labels.
 * `accent` is the phrase's accent type: 0 flat (heiban), n the mora after which pitch falls.
 */
export function accentPhrase(morae: readonly Mora[], accent: number): string[] {
  const out: string[] = [];
  const count = morae.length;
  morae.forEach((mora, index) => {
    out.push(...mora);
    const position = index + 1;
    if (position >= count) return;
    if (accent === position) out.push(ACCENT_FALL);
    else if (position === 1) out.push(ACCENT_RISE);
  });
  return out;
}

/** The accent nucleus that polite verb endings carry (飲みま↓す, 行きま↓した, しれませ↓ん, 行きま↓しょう). */
export function politeAccent(morae: readonly Mora[]): number | undefined {
  const said = morae.map((m) => m.join(''));
  /** The 1-based position of the ending's nucleus, when the phrase ends with `ending`. */
  const find = (ending: string[], nucleus: number): number | undefined => {
    const start = said.length - ending.length;
    if (start < 1 || ending.some((m, i) => said[start + i] !== m)) return undefined;
    return start + nucleus;
  };
  return (
    find(['ma', 'se', 'N', 'de', 'shi', 'ta'], 2) ?? // ませんでした
    find(['ma', 'se', 'N'], 2) ?? // ません
    find(['ma', 'shi', 'ta'], 1) ?? // ました
    find(['ma', 'sho', 'o'], 1) ?? // ましょう (OpenJTalk: a↑ima↓shoo)
    find(['ma', 'su'], 1) // ます
  );
}

/** Words that join the phrase before them (particles and auxiliaries: 雨が, 食べたい). */
const ATTACHES = new Set(['particle', 'aux']);

/** Accent type of a word (its dictionary form and that form's reading in hiragana); undefined when unknown. */
export type AccentLookup = (lemma: string, reading: string) => number | undefined;

/**
 * Reads the accent list (lib/tts/vendor/ja-accent.txt: "<written form>\t<reading>\t<accent type>"
 * per line, `#` comments). Words not in it are flat (0), the commonest type.
 */
export function parseAccentList(text: string): AccentLookup {
  const accents = new Map<string, number>();
  for (const line of text.split('\n')) {
    if (!line || line.startsWith('#')) continue;
    const [form, reading, type] = line.split('\t');
    const accent = Number(type);
    if (form && reading && Number.isInteger(accent)) accents.set(`${form}\t${reading}`, accent);
  }
  return (lemma, reading) => accents.get(`${lemma}\t${reading}`) ?? 0;
}

interface Phrase {
  morae: Mora[];
  accent?: number;
}

/** One reading (a single word, as the word panel says it) as Piper phonemes. */
export function japaneseWordPhonemes(reading: string, accent?: number): string[] {
  const morae = kanaMorae(spokenReading(toHiragana(reading.replace(/\s+/g, ''))));
  if (!morae.length) return [];
  return openJtalkToIpa([...accentPhrase(morae, politeAccent(morae) ?? accent ?? 0), '.']);
}

/** The reading of a token's dictionary form (飲みます のみます → のむ), to look its accent up. */
export function lemmaReading(token: Pick<Token, 'text' | 'lemma'>, surface: string): string {
  const lemma = token.lemma ?? token.text;
  if (lemma === token.text) return surface;
  let shared = 0;
  while (shared < lemma.length && lemma[shared] === token.text[shared]) shared++;
  const textTail = toHiragana(token.text.slice(shared));
  if (!surface.endsWith(textTail)) return surface;
  return surface.slice(0, surface.length - textTail.length) + toHiragana(lemma.slice(shared));
}

/** The accent of a phrase's head word: a polite ending's own nucleus, else the word's type, kept inside the word. */
function headAccent(token: Token, surface: string, morae: Mora[], accent: AccentLookup | undefined): number | undefined {
  const polite = politeAccent(morae);
  if (polite !== undefined) return polite;
  const type = accent?.(token.lemma ?? token.text, lemmaReading(token, surface));
  if (!type) return type;
  // An inflected form keeps its dictionary form's nucleus where that still falls inside it.
  return type <= morae.length ? type : undefined;
}

const SENTENCE_END = /[。．！？!?]/u;
const PAUSES = /[、，,：；:;…「」『』（）()]/u;

/**
 * A Japanese line's analysed tokens (the ja pack's `analyzeLines`) to Piper phonemes, one list per
 * sentence. Words without a known reading are left out, as for Kokoro.
 */
export function japanesePiperPhonemes(tokens: readonly Token[], accent?: AccentLookup): string[][] {
  const out: string[][] = [];
  let phrases: Phrase[] = [];
  let line: string[] = [];

  const closePhrases = () => {
    phrases.forEach((p, i) => {
      line.push(...accentPhrase(p.morae, p.accent ?? 0));
      if (i < phrases.length - 1) line.push(PHRASE_BOUNDARY);
    });
    phrases = [];
  };
  const endSentence = (mark: string) => {
    closePhrases();
    while (line[line.length - 1] === PAUSE) line.pop();
    if (line.length) out.push(openJtalkToIpa([...line, mark]));
    line = [];
  };

  for (const token of tokens) {
    if (token.isWord) {
      const reading = surfaceReading(token);
      if (!reading) continue;
      const said = token.pos === 'particle' ? ({ は: 'わ', へ: 'え', を: 'お' } as Record<string, string>)[reading] ?? reading : reading;
      // A verb keeps its final う only in its dictionary form (思う); 行こう and ましょう are long.
      const morae = kanaMorae(spokenReading(said, token.pos === 'verb' && (token.lemma ?? token.text) === token.text));
      if (!morae.length) continue;
      const last = phrases[phrases.length - 1];
      if (last && token.pos && ATTACHES.has(token.pos)) {
        last.morae.push(...morae);
      } else {
        const type = headAccent(token, reading, morae, accent);
        phrases.push({ morae, ...(type !== undefined ? { accent: type } : {}) });
      }
      continue;
    }
    for (const ch of token.text) {
      if (SENTENCE_END.test(ch)) {
        if (phrases.length || line.length) endSentence(ch === '？' || ch === '?' ? '?' : '.');
      } else if (PAUSES.test(ch) && phrases.length) {
        closePhrases();
        line.push(PAUSE);
      }
    }
  }
  if (phrases.length || line.length) endSentence('.');
  return out;
}
