/**
 * The script primer of the beginner path (ONB-03): what a complete beginner needs before
 * subtitles make sense. Data and small pure helpers; the page draws it (`entrypoints/onboarding`).
 *
 * - Japanese: hiragana and katakana tables (the basic 46 of each) and a self-check.
 * - Chinese: pinyin and the four tones (plus the neutral tone), heard through the browser's
 *   speech synthesis, labelled as a synthesised voice, and a tone self-check.
 * - German: the sounds that differ from English, each with a word to hear.
 *
 * Kana, pinyin, characters and example words are data; the explanations around them are keys into
 * the interface catalogue (`lib/i18n/en/primer.ts`), so they are translated.
 */
import type { Catalogue, Key as AnyKey } from '../i18n/index.ts';
import type { ParamsOf } from '../i18n/types.ts';
import { shuffled } from './vocab-test.ts';
import { speak as speakWithBuiltIn } from '../dictionaries/speak.ts';
import { loadTtsSettings } from '../tts/settings.ts';

/** A catalogue key of the primer whose text takes no parameters. */
type Key = { [K in AnyKey]: K extends `primer.${string}` ? ([ParamsOf<Catalogue[K]>] extends [never] ? K : never) : never }[AnyKey];

/** One row of the kana table: romaji and the character in each script; `null` for a gap. */
export type KanaCell = { romaji: string; hiragana: string; katakana: string } | null;

const ROWS: [string[], string, string][] = [
  [['a', 'i', 'u', 'e', 'o'], 'あいうえお', 'アイウエオ'],
  [['ka', 'ki', 'ku', 'ke', 'ko'], 'かきくけこ', 'カキクケコ'],
  [['sa', 'shi', 'su', 'se', 'so'], 'さしすせそ', 'サシスセソ'],
  [['ta', 'chi', 'tsu', 'te', 'to'], 'たちつてと', 'タチツテト'],
  [['na', 'ni', 'nu', 'ne', 'no'], 'なにぬねの', 'ナニヌネノ'],
  [['ha', 'hi', 'fu', 'he', 'ho'], 'はひふへほ', 'ハヒフヘホ'],
  [['ma', 'mi', 'mu', 'me', 'mo'], 'まみむめも', 'マミムメモ'],
  [['ya', '', 'yu', '', 'yo'], 'や　ゆ　よ', 'ヤ　ユ　ヨ'],
  [['ra', 'ri', 'ru', 're', 'ro'], 'らりるれろ', 'ラリルレロ'],
  [['wa', '', '', '', 'wo'], 'わ　　　を', 'ワ　　　ヲ'],
  [['n', '', '', '', ''], 'ん　　　　', 'ン　　　　'],
];

export const KANA_TABLE: KanaCell[][] = ROWS.map(([romaji, hira, kata]) =>
  romaji.map((r, i) => (r ? { romaji: r, hiragana: [...hira][i]!, katakana: [...kata][i]! } : null)),
);

export const KANA: { romaji: string; hiragana: string; katakana: string }[] = KANA_TABLE.flat().filter((c): c is NonNullable<KanaCell> => c !== null);

export const KANA_NOTES: Key[] = ['primer.ja.note1', 'primer.ja.note2', 'primer.ja.note3'];

/** A question of the kana self-check: which romaji is this character? */
export interface KanaQuestion {
  char: string;
  answer: string;
  choices: string[];
}

export function kanaQuestion(script: 'hiragana' | 'katakana', random: () => number): KanaQuestion {
  const target = KANA[Math.floor(random() * KANA.length)]!;
  const choices = new Set([target.romaji]);
  while (choices.size < 4) choices.add(KANA[Math.floor(random() * KANA.length)]!.romaji);
  const list = shuffled([...choices], random);
  return { char: target[script], answer: target.romaji, choices: list };
}

// ------------------------------------------------------------------ Chinese

export interface ToneExample {
  tone: number;
  /** Pinyin with its mark, and the character. */
  pinyin: string;
  hanzi: string;
  /** Catalogue keys: the tone's name, the example's meaning, how the tone sounds. */
  name: Key;
  meaning: Key;
  how: Key;
}

export const TONES: ToneExample[] = [
  { tone: 1, pinyin: 'mā', hanzi: '妈', name: 'primer.zh.tone1.name', meaning: 'primer.zh.tone1.meaning', how: 'primer.zh.tone1.how' },
  { tone: 2, pinyin: 'má', hanzi: '麻', name: 'primer.zh.tone2.name', meaning: 'primer.zh.tone2.meaning', how: 'primer.zh.tone2.how' },
  { tone: 3, pinyin: 'mǎ', hanzi: '马', name: 'primer.zh.tone3.name', meaning: 'primer.zh.tone3.meaning', how: 'primer.zh.tone3.how' },
  { tone: 4, pinyin: 'mà', hanzi: '骂', name: 'primer.zh.tone4.name', meaning: 'primer.zh.tone4.meaning', how: 'primer.zh.tone4.how' },
  { tone: 5, pinyin: 'ma', hanzi: '吗', name: 'primer.zh.tone5.name', meaning: 'primer.zh.tone5.meaning', how: 'primer.zh.tone5.how' },
];

export const PINYIN_NOTES: Key[] = ['primer.zh.note1', 'primer.zh.note2', 'primer.zh.note3'];

/** Words for the tone self-check: the same idea as above with other syllables. */
export const TONE_DRILL: { hanzi: string; pinyin: string; tone: number }[] = [
  { hanzi: '书', pinyin: 'shū', tone: 1 },
  { hanzi: '茶', pinyin: 'chá', tone: 2 },
  { hanzi: '好', pinyin: 'hǎo', tone: 3 },
  { hanzi: '去', pinyin: 'qù', tone: 4 },
  { hanzi: '天', pinyin: 'tiān', tone: 1 },
  { hanzi: '人', pinyin: 'rén', tone: 2 },
  { hanzi: '水', pinyin: 'shuǐ', tone: 3 },
  { hanzi: '大', pinyin: 'dà', tone: 4 },
  { hanzi: '飞', pinyin: 'fēi', tone: 1 },
  { hanzi: '来', pinyin: 'lái', tone: 2 },
  { hanzi: '你', pinyin: 'nǐ', tone: 3 },
  { hanzi: '是', pinyin: 'shì', tone: 4 },
];

// ------------------------------------------------------------------- German

export interface GermanSound {
  /** The letters, as written; or a catalogue key when they need words ("b d g at the end"). */
  letters: string | { key: Key };
  example: string;
  /** Catalogue keys: how it sounds, what the example means. */
  sound: Key;
  meaning: Key;
}

export const GERMAN_SOUNDS: GermanSound[] = [
  { letters: 'ä', example: 'Käse', sound: 'primer.de.ae.sound', meaning: 'primer.de.ae.meaning' },
  { letters: 'ö', example: 'schön', sound: 'primer.de.oe.sound', meaning: 'primer.de.oe.meaning' },
  { letters: 'ü', example: 'über', sound: 'primer.de.ue.sound', meaning: 'primer.de.ue.meaning' },
  { letters: 'ß', example: 'Straße', sound: 'primer.de.ss.sound', meaning: 'primer.de.ss.meaning' },
  { letters: 'ch', example: 'ich · Buch', sound: 'primer.de.ch.sound', meaning: 'primer.de.ch.meaning' },
  { letters: 'ei / ie', example: 'mein · Liebe', sound: 'primer.de.ei.sound', meaning: 'primer.de.ei.meaning' },
  { letters: 'z', example: 'Zeit', sound: 'primer.de.z.sound', meaning: 'primer.de.z.meaning' },
  { letters: 'w', example: 'Wasser', sound: 'primer.de.w.sound', meaning: 'primer.de.w.meaning' },
  { letters: 'v', example: 'Vater', sound: 'primer.de.v.sound', meaning: 'primer.de.v.meaning' },
  { letters: 's', example: 'Sonne · Stadt', sound: 'primer.de.s.sound', meaning: 'primer.de.s.meaning' },
  { letters: { key: 'primer.de.final.letters' }, example: 'Hund · Tag', sound: 'primer.de.final.sound', meaning: 'primer.de.final.meaning' },
  { letters: 'r', example: 'rot · Vater', sound: 'primer.de.r.sound', meaning: 'primer.de.r.meaning' },
];

export const GERMAN_NOTES: Key[] = ['primer.de.note1', 'primer.de.note2'];

// ------------------------------------------------------------------- speech

/** BCP 47 tags for speech synthesis. */
export const SPEECH_LANG: Record<string, string> = { de: 'de-DE', ja: 'ja-JP', zh: 'zh-CN' };

/** Whether the browser has a synthesised voice for the language. Voices may load late. */
export function hasVoice(lang: string, synth: SpeechSynthesis | undefined = globalThis.speechSynthesis): boolean {
  const tag = (SPEECH_LANG[lang] ?? lang).toLowerCase().split('-')[0]!;
  return Boolean(synth?.getVoices().some((v) => v.lang.toLowerCase().replace('_', '-').startsWith(tag)));
}

/** "Prefer the built-in voice" (lib/tts/settings.ts), read once when the primer first speaks or loads. */
let preferBuiltIn = false;
void loadTtsSettings()
  .then((s) => (preferBuiltIn = s.preferBuiltIn))
  .catch(() => {});

/**
 * Speaks text in the language with the browser's synthesised voice. Without one (or when the learner
 * prefers it), mitaii's built-in voice speaks instead if it is downloaded (lib/dictionaries/speak.ts);
 * `reading` (pinyin, kana) spares it analysing the text.
 */
export function speak(lang: string, text: string, synth: SpeechSynthesis | undefined = globalThis.speechSynthesis, reading?: string): boolean {
  if (preferBuiltIn || !synth || typeof SpeechSynthesisUtterance === 'undefined' || !hasVoice(lang, synth)) {
    void speakWithBuiltIn(lang, text, reading ? { reading } : {});
    return true;
  }
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = SPEECH_LANG[lang] ?? lang;
  utterance.rate = 0.8;
  synth.cancel();
  synth.speak(utterance);
  return true;
}
