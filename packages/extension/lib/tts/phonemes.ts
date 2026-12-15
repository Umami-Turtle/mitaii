/**
 * Text to the symbols each built-in voice reads (pure functions, no I/O):
 *
 * - German (Piper, `phoneme_type: espeak`): eSpeak NG's IPA, split into code points after NFD and
 *   with the voice's vowel clusters merged, as Piper 1.5 does (`piper_tts/phonemize_espeak.py`).
 * - Chinese (Piper chaowen, `phoneme_type: pinyin`): numbered pinyin split into initial, final and
 *   tone, padded after each group (`piper_tts/phonemize_chinese.py`, Apache-2.0). Readings come from
 *   the language pack (CC-CEDICT), not from g2pW.
 * - Japanese (Kokoro): hiragana readings to misaki's phoneme alphabet, ported from misaki's cutlet
 *   table (`misaki/cutlet.py`, Apache-2.0, adapted from cutlet, MIT). Readings come from the language
 *   pack's tokeniser, not from MeCab/UniDic.
 */
import type { Token } from '@mitaii/engine/view';

// ------------------------------------------------------------------ sentences

/** Splits text into sentences, each into clauses with the punctuation that ends them. */
export function sentences(text: string): { clause: string; end: string; final: boolean }[][] {
  const out: { clause: string; end: string; final: boolean }[][] = [];
  let current: { clause: string; end: string; final: boolean }[] = [];
  const re = /([^.!?…。！？,;:、，；：]*)([.!?…。！？]+|[,;:、，；：]+|$)/gu;
  for (const m of text.matchAll(re)) {
    const clause = m[1]!.trim();
    const end = m[2] ?? '';
    if (!clause && !end) continue;
    const final = /[.!?…。！？]/u.test(end);
    if (clause) current.push({ clause, end, final });
    else if (current.length) current[current.length - 1]!.end += end;
    if (final && current.length) {
      out.push(current);
      current = [];
    }
    if (m[0] === '') break;
  }
  if (current.length) out.push(current);
  return out;
}

// --------------------------------------------------------------- Piper espeak

/** eSpeak NG's IPA (as the Emscripten build writes it, phonemes joined by `_`) to Piper's phonemes. */
export function espeakPhonemes(ipa: string, vowelClusters: string[][] = []): string[] {
  const cleaned = ipa
    .replace(/\([^)]*\)/g, '') // language switch flags, "(en)"
    .replace(/[_|]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .normalize('NFD');
  return mergeClusters([...cleaned], vowelClusters);
}

function mergeClusters(phones: string[], clusters: string[][]): string[] {
  if (!clusters.length) return phones;
  const max = Math.max(...clusters.map((c) => c.length));
  const known = new Set(clusters.map((c) => c.join('\u0000')));
  const out: string[] = [];
  for (let i = 0; i < phones.length; ) {
    let matched = 0;
    for (let n = Math.min(max, phones.length - i); n > 1; n--) {
      if (known.has(phones.slice(i, i + n).join('\u0000'))) {
        matched = n;
        break;
      }
    }
    if (matched) {
      out.push(phones.slice(i, i + matched).join(''));
      i += matched;
    } else out.push(phones[i++]!);
  }
  return out;
}

/** The phonemes of one sentence: each clause's phonemes, its punctuation, a space between clauses. */
export function espeakSentence(clauses: { phonemes: string[]; end: string; final: boolean }[]): string[] {
  const out: string[] = [];
  clauses.forEach((c, i) => {
    out.push(...c.phonemes);
    // Piper keeps the punctuation eSpeak reports as the clause's end; a comma also gets a space.
    const mark = c.end.replace(/[。！？、，；：…]/gu, (ch) => ({ '。': '.', '！': '!', '？': '?', '、': ',', '，': ',', '；': ';', '：': ':', '…': '.' })[ch] ?? ch).slice(0, 1);
    if (mark) out.push(mark);
    if (i < clauses.length - 1 && !c.final) out.push(' ');
  });
  return out;
}

export type IdMap = Record<string, number[]>;

const BOS = '^';
const EOS = '$';
const PAD = '_';

/** Piper's ids for eSpeak phonemes: start, pad, each phoneme followed by a pad, end. Unknown phonemes are skipped. */
export function piperIds(phonemes: string[], map: IdMap): number[] {
  const ids = [...(map[BOS] ?? [1]), ...(map[PAD] ?? [0])];
  for (const p of phonemes) {
    const id = map[p];
    if (!id) continue;
    ids.push(...id, ...(map[PAD] ?? [0]));
  }
  ids.push(...(map[EOS] ?? [2]));
  return ids;
}

// ---------------------------------------------------------------- Piper pinyin

const TONE_MARKS: Record<string, [string, number]> = {
  ā: ['a', 1], á: ['a', 2], ǎ: ['a', 3], à: ['a', 4],
  ē: ['e', 1], é: ['e', 2], ě: ['e', 3], è: ['e', 4],
  ī: ['i', 1], í: ['i', 2], ǐ: ['i', 3], ì: ['i', 4],
  ō: ['o', 1], ó: ['o', 2], ǒ: ['o', 3], ò: ['o', 4],
  ū: ['u', 1], ú: ['u', 2], ǔ: ['u', 3], ù: ['u', 4],
  ǖ: ['v', 1], ǘ: ['v', 2], ǚ: ['v', 3], ǜ: ['v', 4],
  ń: ['n', 2], ň: ['n', 3], ǹ: ['n', 4], ḿ: ['m', 2],
};

/**
 * Pinyin as the language pack writes it ("bù hǎo yì si", "hao3", "lu:4") to numbered syllables
 * ("bu4", "hao3", "lv4"); a syllable without a tone mark is neutral (5).
 */
export function numberedPinyin(reading: string): string[] {
  const out: string[] = [];
  for (const raw of reading.toLowerCase().normalize('NFC').split(/[\s'’·-]+/u)) {
    if (!raw) continue;
    let tone = 0;
    let base = '';
    for (const ch of raw.replace(/u:/g, 'v').replace(/ü/g, 'v')) {
      const mark = TONE_MARKS[ch];
      if (mark) {
        base += mark[0];
        tone = mark[1];
      } else if (/[1-5]/.test(ch)) tone = Number(ch);
      else if (/[a-z]/.test(ch)) base += ch;
    }
    if (!base) continue;
    // A written erhua "r" syllable (CC-CEDICT "r5") is the er final.
    if (base === 'r') base = 'er';
    out.push(`${base}${tone || 5}`);
  }
  return out;
}

/** Initials, longest first (Piper's `PINYIN_INITIALS`); y and w count as initials. */
const INITIALS = ['zh', 'ch', 'sh', 'b', 'p', 'm', 'f', 'd', 't', 'n', 'l', 'g', 'k', 'h', 'j', 'q', 'x', 'r', 'z', 'c', 's', 'y', 'w'];

/** Ends a pinyin group: Piper pads after it. */
const GROUP_END = new Set(['1', '2', '3', '4', '5', '。', '？', '！', '.', '?', '!', '—', '…', '、', '，', '：', '；', ',', ':', ';', ' ']);

/** A numbered syllable ("hang2") as initial, final and tone (["h", "ang", "2"]); a zero initial is "Ø". */
export function pinyinGroup(syllable: string): string[] | undefined {
  const m = /^([a-zv]+?)([1-5])$/.exec(syllable);
  if (!m) return undefined;
  const base = m[1]!;
  const initial = INITIALS.find((i) => base.startsWith(i) && base.length > i.length) ?? '';
  const final = base.slice(initial.length);
  return [initial || 'Ø', final, m[2]!];
}

/** Piper's ids for pinyin phonemes: start, each phoneme with a pad after each group, end. */
export function pinyinIds(phonemes: string[], map: IdMap): number[] {
  const ids = [...(map[BOS] ?? [1])];
  for (const p of phonemes) {
    const id = map[p];
    if (!id) continue;
    ids.push(...id);
    if (GROUP_END.has(p)) ids.push(...(map[PAD] ?? [0]));
  }
  ids.push(...(map[EOS] ?? [2]));
  return ids;
}

const ZH_PUNCT: Record<string, string> = { '.': '。', '?': '？', '!': '！', ',': '，', ':': '：', ';': '；' };

/** A Chinese line's analysed tokens to pinyin phonemes, one list per sentence. Words without a reading are left out. */
export function chinesePhonemes(tokens: Token[]): string[][] {
  const out: string[][] = [];
  let current: string[] = [];
  for (const token of tokens) {
    if (token.isWord && token.reading) {
      for (const s of numberedPinyin(token.reading)) current.push(...(pinyinGroup(s) ?? []));
      continue;
    }
    for (const ch of token.text) {
      const p = ZH_PUNCT[ch] ?? ch;
      if (!GROUP_END.has(p) || p === ' ' || /[1-5]/.test(p)) continue;
      if (current.length) current.push(p);
      if (/[。？！.?!…]/u.test(p) && current.length) {
        out.push(current);
        current = [];
      }
    }
  }
  if (current.length) out.push(current);
  return out;
}

// --------------------------------------------------------------------- Kokoro

/** misaki's cutlet table: hiragana (and a few katakana) to Kokoro's phonemes. */
const KANA: Record<string, string> = {
  ぁ: 'a', あ: 'a', ぃ: 'i', い: 'i', ぅ: 'ɯ', う: 'ɯ', ぇ: 'e', え: 'e', ぉ: 'o', お: 'o',
  か: 'ka', が: 'ɡa', き: 'kʲi', ぎ: 'ɡʲi', く: 'kɯ', ぐ: 'ɡɯ', け: 'ke', げ: 'ɡe', こ: 'ko', ご: 'ɡo',
  さ: 'sa', ざ: 'ʣa', し: 'ɕi', じ: 'ʥi', す: 'sɨ', ず: 'zɨ', せ: 'se', ぜ: 'ʣe', そ: 'so', ぞ: 'ʣo',
  た: 'ta', だ: 'da', ち: 'ʨi', ぢ: 'ʥi', つ: 'ʦɨ', づ: 'zɨ', て: 'te', で: 'de', と: 'to', ど: 'do',
  な: 'na', に: 'ɲi', ぬ: 'nɯ', ね: 'ne', の: 'no',
  は: 'ha', ば: 'ba', ぱ: 'pa', ひ: 'çi', び: 'bʲi', ぴ: 'pʲi', ふ: 'ɸɯ', ぶ: 'bɯ', ぷ: 'pɯ',
  へ: 'he', べ: 'be', ぺ: 'pe', ほ: 'ho', ぼ: 'bo', ぽ: 'po',
  ま: 'ma', み: 'mʲi', む: 'mɯ', め: 'me', も: 'mo',
  ゃ: 'ja', や: 'ja', ゅ: 'jɯ', ゆ: 'jɯ', ょ: 'jo', よ: 'jo',
  ら: 'ɾa', り: 'ɾʲi', る: 'ɾɯ', れ: 'ɾe', ろ: 'ɾo',
  ゎ: 'βa', わ: 'βa', ゐ: 'i', ゑ: 'e', を: 'o', ゔ: 'vɯ', ゕ: 'ka', ゖ: 'ke',
  ヷ: 'va', ヸ: 'vʲi', ヹ: 've', ヺ: 'vo',
  いぇ: 'je', うぃ: 'βi', うぇ: 'βe', うぉ: 'βo',
  きぇ: 'kʲe', きゃ: 'kʲa', きゅ: 'kʲɨ', きょ: 'kʲo', ぎゃ: 'ɡʲa', ぎゅ: 'ɡʲɨ', ぎょ: 'ɡʲo',
  くぁ: 'kᵝa', くぃ: 'kᵝi', くぇ: 'kᵝe', くぉ: 'kᵝo', ぐぁ: 'ɡᵝa', ぐぃ: 'ɡᵝi', ぐぇ: 'ɡᵝe', ぐぉ: 'ɡᵝo',
  しぇ: 'ɕe', しゃ: 'ɕa', しゅ: 'ɕɨ', しょ: 'ɕo', じぇ: 'ʥe', じゃ: 'ʥa', じゅ: 'ʥɨ', じょ: 'ʥo',
  ちぇ: 'ʨe', ちゃ: 'ʨa', ちゅ: 'ʨɨ', ちょ: 'ʨo', ぢゃ: 'ʥa', ぢゅ: 'ʥɨ', ぢょ: 'ʥo',
  つぁ: 'ʦa', つぃ: 'ʦʲi', つぇ: 'ʦe', つぉ: 'ʦo', てぃ: 'tʲi', てゅ: 'tʲɨ', でぃ: 'dʲi', でゅ: 'dʲɨ', とぅ: 'tɯ', どぅ: 'dɯ',
  にぇ: 'ɲe', にゃ: 'ɲa', にゅ: 'ɲɨ', にょ: 'ɲo',
  ひぇ: 'çe', ひゃ: 'ça', ひゅ: 'çɨ', ひょ: 'ço', びゃ: 'bʲa', びゅ: 'bʲɨ', びょ: 'bʲo', ぴゃ: 'pʲa', ぴゅ: 'pʲɨ', ぴょ: 'pʲo',
  ふぁ: 'ɸa', ふぃ: 'ɸʲi', ふぇ: 'ɸe', ふぉ: 'ɸo', ふゅ: 'ɸʲɨ', ふょ: 'ɸʲo',
  みゃ: 'mʲa', みゅ: 'mʲɨ', みょ: 'mʲo', りゃ: 'ɾʲa', りゅ: 'ɾʲɨ', りょ: 'ɾʲo',
  ゔぁ: 'va', ゔぃ: 'vʲi', ゔぇ: 've', ゔぉ: 'vo', ゔゅ: 'bʲɨ', ゔょ: 'bʲo',
};

const SUTEGANA = new Set('ゃゅょぁぃぅぇぉ');

/** Katakana to hiragana; the long-vowel mark stays. */
export function toHiragana(text: string): string {
  return text.replace(/[\u30a1-\u30f6]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));
}

/** One kana's phonemes, looking at its neighbours (digraphs, small kana, っ, ん) as cutlet does. */
function kanaPhonemes(prev: string | undefined, kana: string, next: string | undefined): string {
  if (prev && KANA[prev + kana]) return KANA[prev + kana]!;
  if (next && KANA[kana + next]) return '';
  if (next && SUTEGANA.has(next)) {
    if (kana === 'っ') return '';
    const base = KANA[kana];
    return base ? base.slice(0, -1) + KANA[next]! : '';
  }
  if (SUTEGANA.has(kana)) return '';
  if (kana === 'ー') return 'ː';
  if (kana === 'っ') return 'ʔ';
  if (kana === 'ん') {
    const after = next ? KANA[next] : undefined;
    if (after) {
      if ('mpb'.includes(after[0]!)) return 'm';
      if ('kɡ'.includes(after[0]!)) return 'ŋ';
      if (['ɲ', 'ʨ', 'ʥ'].some((p) => after.startsWith(p))) return 'ɲ';
      if ('ntdɾz'.includes(after[0]!)) return 'n';
    }
    return 'ɴ';
  }
  return KANA[kana] ?? '';
}

/** Hiragana (or katakana) to Kokoro's phonemes. */
export function kanaToKokoro(kana: string): string {
  const hira = [...toHiragana(kana)];
  return hira.map((k, i) => kanaPhonemes(hira[i - 1], k, hira[i + 1])).join('');
}

const O_ROW = new Set('おこごそぞとどのほぼぽもよょろを');
const E_ROW = new Set('えけげせぜてでねへべぺめれ');
const U_ROW = new Set('うくぐすずつづぬふぶぷむゆゅる');

/**
 * A reading as it is spelt to how it is said: long o, e and u (とうきょう → とーきょー, せんせい →
 * せんせー, くうき → くーき), as UniDic's pronunciations (which Kokoro was trained on) write them.
 * Verbs keep their final う (おもう).
 */
export function spokenReading(reading: string, isVerb = false): string {
  const chars = [...reading];
  return chars
    .map((c, i) => {
      const prev = chars[i - 1];
      if (!prev || (isVerb && i === chars.length - 1)) return c;
      if (c === 'う' && (O_ROW.has(prev) || U_ROW.has(prev))) return 'ー';
      if (c === 'い' && E_ROW.has(prev)) return 'ー';
      return c;
    })
    .join('');
}

const KANA_ONLY = /^[\u3041-\u309f\u30a0-\u30ffー]+$/u;

function commonPrefix(a: string, b: string): number {
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  return i;
}

/**
 * The reading of a token as written in the line. The pack gives the dictionary form's reading, so
 * an inflected word keeps the reading of its stem and takes its own ending (食べた: 食べる たべる → たべた).
 */
export function surfaceReading(token: Pick<Token, 'text' | 'lemma' | 'reading'>): string | undefined {
  const text = token.text;
  if (KANA_ONLY.test(text)) return toHiragana(text);
  const reading = token.reading && toHiragana(token.reading.replace(/\s+/g, ''));
  if (!reading) return undefined;
  const lemma = token.lemma ?? text;
  if (lemma === text) return reading;
  const shared = commonPrefix(text, lemma);
  const lemmaTail = toHiragana(lemma.slice(shared));
  const textTail = text.slice(shared);
  if (!KANA_ONLY.test(textTail || 'あ') || (lemmaTail && !KANA_ONLY.test(lemmaTail))) return undefined;
  // The pack sometimes gives the reading of the word as written (飲みます: のみます), not its lemma's.
  if (textTail && reading.endsWith(toHiragana(textTail)) && reading.length > textTail.length) return reading;
  // An adjective's stem (難し of 難しすぎる) may come with the stem's own reading (むずかし).
  if (!reading.endsWith(lemmaTail)) return textTail ? undefined : reading;
  return reading.slice(0, reading.length - lemmaTail.length) + toHiragana(textTail);
}

const JA_PUNCT: Record<string, string> = { '。': '.', '、': ',', '？': '?', '！': '!', '「': '“', '」': '”', '『': '“', '』': '”', '：': ':', '；': ';', '（': '(', '）': ')', '，': ',', '…': '…', '～': '—', '〜': '—', '.': '.', ',': ',', '?': '?', '!': '!' };
const STOPS = new Set('!),.:;?”…');

/** The particles は, へ and を are said わ, え and お. */
function particleReading(token: Token, reading: string): string {
  if (token.pos !== 'particle') return reading;
  return ({ は: 'わ', へ: 'え', を: 'お' } as Record<string, string>)[reading] ?? reading;
}

/** A Japanese line's analysed tokens to Kokoro phonemes, one string per sentence. Words without a known reading are left out. */
export function japanesePhonemes(tokens: Token[]): string[] {
  const out: string[] = [];
  let line = '';
  const flush = () => {
    const tidy = line.replace(/\s+/g, ' ').replace(/(?<![!",.:;?»—…”]) (?=ʔ)|(?<=ʔ) (?!["«“])/g, '').trim();
    if (tidy) out.push(tidy);
    line = '';
  };
  for (const token of tokens) {
    if (token.isWord) {
      const reading = surfaceReading(token);
      if (!reading) continue;
      const spoken = spokenReading(particleReading(token, reading), token.pos === 'verb' && (token.lemma ?? token.text) === token.text);
      line += `${kanaToKokoro(spoken)} `;
      continue;
    }
    for (const ch of token.text) {
      const mark = JA_PUNCT[ch];
      if (!mark) {
        if (/\s/.test(ch)) line += ' ';
        continue;
      }
      if (STOPS.has(mark)) line = `${line.trimEnd()}${mark} `;
      else line += mark;
      if (/[.?!]/.test(mark)) flush();
    }
  }
  flush();
  return out;
}

/** Kokoro's ids for a phoneme string: a 0 at each end, unknown symbols skipped. */
export function kokoroIds(phonemes: string, vocab: Record<string, number>): number[] {
  const ids = [0];
  for (const ch of phonemes) {
    const id = vocab[ch];
    if (id !== undefined) ids.push(id);
  }
  ids.push(0);
  return ids;
}

/** Splits a long phoneme string at spaces so each piece stays under Kokoro's 510 tokens. */
export function kokoroChunks(phonemes: string, max = 400): string[] {
  if ([...phonemes].length <= max) return [phonemes];
  const out: string[] = [];
  let current = '';
  for (const word of phonemes.split(' ')) {
    if ([...current].length + [...word].length + 1 > max && current) {
      out.push(current);
      current = '';
    }
    current = current ? `${current} ${word}` : word;
  }
  if (current) out.push(current);
  return out.flatMap((c) => ([...c].length > max ? [[...c].slice(0, max).join('')] : [c]));
}
