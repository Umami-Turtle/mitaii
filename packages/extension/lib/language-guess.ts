/**
 * Rough language guess for text whose source did not say what it is (a subtitle file, a page, a pasted
 * list), and the language of what is on screen for the switch offer (LANG-12).
 *
 * Letters settle most scripts on their own: kana is Japanese, Hangul Korean, Thai, Lao, Khmer, Burmese,
 * Tibetan, Greek, Georgian, Armenian and Hebrew each have one main language. Inside a script shared by
 * several languages, letters only one of them uses decide (Persian پ چ ژ گ, Urdu ٹ ڈ ڑ ے, Ukrainian
 * і ї є ґ, Serbian ђ ћ џ); failing that, the commonest short words do (the Latin-script languages,
 * Russian against Bulgarian). Anything else is left unknown rather than guessed.
 */
const STOPWORDS: Record<string, string[]> = {
  de: ['der', 'die', 'das', 'und', 'ist', 'nicht', 'ich', 'du', 'ein', 'eine', 'zu', 'mit', 'sie', 'es', 'auf', 'was', 'wir', 'den', 'dem', 'auch'],
  en: ['the', 'and', 'is', 'you', 'to', 'of', 'it', 'that', 'what', 'this', 'in', 'not', 'i', 'we', 'are', 'have', 'be', 'do', 'he', 'she'],
  fr: ['le', 'la', 'les', 'et', 'est', 'je', 'tu', 'vous', 'pas', 'que', 'un', 'une', 'de', 'des', 'ce', 'il', 'elle', 'on', 'nous', 'qui'],
  es: ['el', 'la', 'los', 'las', 'y', 'es', 'que', 'no', 'de', 'un', 'una', 'yo', 'tú', 'por', 'qué', 'en', 'lo', 'se', 'con', 'para'],
  it: ['il', 'la', 'che', 'non', 'è', 'di', 'un', 'una', 'io', 'tu', 'per', 'sono', 'ma', 'mi', 'ti', 'lo', 'gli', 'con', 'questo', 'cosa'],
  pt: ['o', 'a', 'os', 'que', 'não', 'de', 'um', 'uma', 'eu', 'você', 'é', 'para', 'com', 'se', 'em', 'do', 'da', 'isso', 'mas', 'por'],
  nl: ['de', 'het', 'een', 'en', 'is', 'niet', 'ik', 'je', 'van', 'dat', 'wat', 'we', 'zijn', 'met', 'op', 'te', 'maar', 'hij', 'ze', 'er'],
  // W56: more Latin-script languages.
  tr: ['bir', 've', 'bu', 'ne', 'da', 'de', 'için', 'ben', 'sen', 'o', 'çok', 'var', 'yok', 'mi', 'ama', 'gibi', 'daha', 'evet', 'hayır', 'şey'],
  pl: ['nie', 'się', 'to', 'jest', 'że', 'w', 'na', 'i', 'z', 'co', 'jak', 'ale', 'tak', 'mnie', 'ja', 'ty', 'do', 'tylko', 'już', 'jestem'],
  sv: ['och', 'att', 'det', 'är', 'jag', 'du', 'inte', 'en', 'på', 'för', 'med', 'som', 'har', 'vi', 'den', 'av', 'till', 'om', 'men', 'var'],
  vi: ['không', 'là', 'và', 'của', 'có', 'tôi', 'một', 'này', 'được', 'cho', 'những', 'anh', 'em', 'với', 'đã', 'người', 'các', 'trong', 'thì', 'đi'],
  id: ['yang', 'dan', 'di', 'ini', 'itu', 'tidak', 'aku', 'kamu', 'ada', 'dengan', 'untuk', 'saya', 'apa', 'akan', 'ke', 'dari', 'kita', 'bisa', 'sudah', 'mau'],
};

/** Cyrillic-script languages told apart by their commonest words when no letter decides. */
const CYRILLIC_STOPWORDS: Record<string, string[]> = {
  ru: ['и', 'в', 'не', 'на', 'я', 'что', 'он', 'с', 'это', 'как', 'а', 'то', 'все', 'она', 'так', 'его', 'но', 'ты', 'мы', 'вы', 'был', 'нет', 'да', 'мне', 'тебя', 'есть'],
  bg: ['и', 'в', 'не', 'на', 'аз', 'че', 'той', 'с', 'това', 'как', 'а', 'да', 'се', 'тя', 'така', 'го', 'но', 'ти', 'ние', 'вие', 'беше', 'няма', 'е', 'ме', 'те', 'съм'],
};

const SCRIPTS: [RegExp, string][] = [
  [/[\p{Script=Hiragana}\p{Script=Katakana}]/u, 'kana'],
  [/\p{Script=Han}/u, 'han'],
  [/\p{Script=Hangul}/u, 'hangul'],
  [/\p{Script=Cyrillic}/u, 'cyrillic'],
  [/\p{Script=Arabic}/u, 'arabic'],
  [/\p{Script=Hebrew}/u, 'hebrew'],
  [/\p{Script=Thai}/u, 'thai'],
  [/\p{Script=Lao}/u, 'lao'],
  [/\p{Script=Khmer}/u, 'khmer'],
  [/\p{Script=Myanmar}/u, 'myanmar'],
  [/\p{Script=Tibetan}/u, 'tibetan'],
  [/\p{Script=Greek}/u, 'greek'],
  [/\p{Script=Georgian}/u, 'georgian'],
  [/\p{Script=Armenian}/u, 'armenian'],
  [/\p{Script=Devanagari}/u, 'devanagari'],
  [/\p{Script=Bengali}/u, 'bengali'],
  [/\p{Script=Tamil}/u, 'tamil'],
  [/\p{Script=Ethiopic}/u, 'ethiopic'],
  [/\p{Script=Latin}/u, 'latin'],
];

/** Scripts with one main language. */
const SCRIPT_LANGUAGE: Record<string, string> = {
  hangul: 'ko',
  thai: 'th',
  lao: 'lo',
  khmer: 'km',
  myanmar: 'my',
  tibetan: 'bo',
  greek: 'el',
  georgian: 'ka',
  armenian: 'hy',
  bengali: 'bn',
  tamil: 'ta',
  ethiopic: 'am',
};

function countScripts(sample: string): Map<string, number> {
  const counts = new Map<string, number>();
  for (const ch of sample) {
    if (!/\p{L}/u.test(ch)) continue;
    const script = SCRIPTS.find(([re]) => re.test(ch))?.[1] ?? 'other';
    counts.set(script, (counts.get(script) ?? 0) + 1);
  }
  return counts;
}

const count = (text: string, letters: RegExp) => text.match(letters)?.length ?? 0;

function bestByWords(words: string[], lists: Record<string, string[]>, minimum: number): string | undefined {
  const scores = Object.entries(lists).map(([lang, list]) => {
    const set = new Set(list);
    return [lang, words.reduce((n, w) => n + (set.has(w) ? 1 : 0), 0)] as const;
  });
  scores.sort((a, b) => b[1] - a[1]);
  const [best, second] = scores;
  if (!best || best[1] < minimum || best[1] < (second?.[1] ?? 0) * 1.3) return undefined;
  return best[0];
}

function arabicScript(text: string): string {
  // Urdu's own letters first: it also uses Persian's.
  if (count(text, /[ٹڈڑںےھ]/gu) >= 2) return 'ur';
  if (count(text, /[پچژگیک]/gu) >= 3 && count(text, /[ةىي]/gu) <= count(text, /[پچژگیک]/gu) / 4) return 'fa';
  return 'ar';
}

function cyrillicScript(text: string, words: string[]): string | undefined {
  if (count(text, /[іїєґ]/giu) >= 2 && count(text, /[ыэъё]/giu) === 0) return 'uk';
  if (count(text, /[ўі]/giu) >= 2 && count(text, /[ыэ]/giu) >= 1 && count(text, /[и]/giu) < count(text, /[і]/giu)) return 'be';
  if (count(text, /[ђћџ]/giu) >= 1 || (count(text, /[љњј]/giu) >= 2 && count(text, /[ѓќѕ]/giu) === 0)) return 'sr';
  if (count(text, /[ѓќѕ]/giu) >= 1) return 'mk';
  if (count(text, /[ыэё]/giu) >= 2) return 'ru';
  return bestByWords(words, CYRILLIC_STOPWORDS, 4);
}

export function guessLanguage(text: string): string | undefined {
  const sample = text.slice(0, 20000);
  const counts = countScripts(sample);
  const letters = [...counts.values()].reduce((a, b) => a + b, 0);
  if (letters < 20) return undefined;
  const share = (script: string) => (counts.get(script) ?? 0) / letters;
  if (share('kana') > 0.05) return 'ja';
  if (share('han') > 0.3) return 'zh';
  const [top] = [...counts.entries()].sort((a, b) => b[1] - a[1]);
  if (!top || top[1] / letters < 0.5) return undefined;
  const script = top[0];
  const words = sample.toLowerCase().match(/\p{L}+/gu) ?? [];
  if (SCRIPT_LANGUAGE[script]) return SCRIPT_LANGUAGE[script];
  if (script === 'arabic') return arabicScript(sample);
  if (script === 'hebrew') return count(sample, /[װױײ]/gu) >= 2 ? 'yi' : 'he';
  if (script === 'cyrillic') return cyrillicScript(sample, words);
  if (script === 'devanagari') return 'hi';
  if (script !== 'latin') return undefined;
  return bestByWords(words, STOPWORDS, 8);
}

/** `de-DE`, `ger`, `deu`, `german`, `zh-Hans`, `chs` … → a primary language tag. */
export function normalizeLanguage(code: string | undefined): string | undefined {
  if (!code) return undefined;
  const c = code.trim().toLowerCase().replace('_', '-');
  const named: Record<string, string> = {
    ger: 'de', deu: 'de', german: 'de', deutsch: 'de',
    jpn: 'ja', jap: 'ja', japanese: 'ja', jp: 'ja',
    chi: 'zh', zho: 'zh', chinese: 'zh', chs: 'zh', cht: 'zh', cmn: 'zh', yue: 'yue', cantonese: 'yue', 'zh-hans': 'zh', 'zh-hant': 'zh',
    eng: 'en', english: 'en', fre: 'fr', fra: 'fr', french: 'fr', spa: 'es', spanish: 'es', ita: 'it', italian: 'it',
    por: 'pt', portuguese: 'pt', kor: 'ko', korean: 'ko', rus: 'ru', russian: 'ru', dut: 'nl', nld: 'nl', dutch: 'nl',
    // W56: the other languages mitaii offers.
    ara: 'ar', arabic: 'ar', heb: 'he', hebrew: 'he', iw: 'he', per: 'fa', fas: 'fa', persian: 'fa', farsi: 'fa', urd: 'ur', urdu: 'ur',
    tha: 'th', thai: 'th', ukr: 'uk', ukrainian: 'uk', gre: 'el', ell: 'el', greek: 'el', tur: 'tr', turkish: 'tr', pol: 'pl', polish: 'pl',
    vie: 'vi', vietnamese: 'vi', swe: 'sv', swedish: 'sv', hin: 'hi', hindi: 'hi', ind: 'id', indonesian: 'id', in: 'id',
    'es-419': 'es', 'pt-br': 'pt',
  };
  if (named[c]) return named[c];
  const primary = c.split('-')[0]!;
  return /^[a-z]{2,3}$/.test(primary) ? (named[primary] ?? primary) : undefined;
}

export const sameLanguage = (code: string | undefined, lang: string) => normalizeLanguage(code) === normalizeLanguage(lang);

// ------------------------------------------------------------ LANG-12: what is on screen

/** Where a detected language came from, most trustworthy first. */
export type DetectedFrom = 'track' | 'page' | 'text';

export interface Detected {
  lang: string;
  from: DetectedFrom;
}

/**
 * The language of what is on screen: the subtitle track's language when the site says it, else the
 * text itself when there is enough of it, else the page's `lang` (which is often the site's
 * interface language rather than the video's, so it comes last).
 */
export function detectContentLanguage(input: { trackLang?: string; pageLang?: string; text?: string }): Detected | undefined {
  const track = normalizeLanguage(input.trackLang);
  if (track) return { lang: track, from: 'track' };
  const guessed = input.text ? guessLanguage(input.text) : undefined;
  if (guessed) return { lang: guessed, from: 'text' };
  const page = normalizeLanguage(input.pageLang);
  if (page && page !== 'und') return { lang: page, from: 'page' };
  return undefined;
}

/**
 * The language to offer switching to ("This looks like Spanish: switch?"), or undefined: only when it
 * differs from the active language, is not the learner's own language (a translation track), is one
 * mitaii offers, and was not declined for this page already.
 */
export function switchOffer(
  active: string,
  detected: Detected | undefined,
  options: { own?: string; offered: readonly string[]; declined?: readonly string[] },
): string | undefined {
  if (!detected) return undefined;
  const lang = detected.lang;
  if (sameLanguage(lang, active) || (options.own && sameLanguage(lang, options.own))) return undefined;
  if (!options.offered.some((l) => sameLanguage(l, lang))) return undefined;
  if (options.declined?.some((l) => sameLanguage(l, lang))) return undefined;
  return lang;
}
