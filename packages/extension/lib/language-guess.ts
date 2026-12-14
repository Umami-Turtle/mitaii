/**
 * Rough language guess for a subtitle file whose source did not say what it is.
 * Script counts settle Japanese, Chinese and Korean; common short words settle the
 * main Latin-script languages. Anything else is left unknown.
 */
const STOPWORDS: Record<string, string[]> = {
  de: ['der', 'die', 'das', 'und', 'ist', 'nicht', 'ich', 'du', 'ein', 'eine', 'zu', 'mit', 'sie', 'es', 'auf', 'was', 'wir', 'den', 'dem', 'auch'],
  en: ['the', 'and', 'is', 'you', 'to', 'of', 'it', 'that', 'what', 'this', 'in', 'not', 'i', 'we', 'are', 'have', 'be', 'do', 'he', 'she'],
  fr: ['le', 'la', 'les', 'et', 'est', 'je', 'tu', 'vous', 'pas', 'que', 'un', 'une', 'de', 'des', 'ce', 'il', 'elle', 'on', 'nous', 'qui'],
  es: ['el', 'la', 'los', 'las', 'y', 'es', 'que', 'no', 'de', 'un', 'una', 'yo', 'tú', 'por', 'qué', 'en', 'lo', 'se', 'con', 'para'],
  it: ['il', 'la', 'che', 'non', 'è', 'di', 'un', 'una', 'io', 'tu', 'per', 'sono', 'ma', 'mi', 'ti', 'lo', 'gli', 'con', 'questo', 'cosa'],
  pt: ['o', 'a', 'os', 'que', 'não', 'de', 'um', 'uma', 'eu', 'você', 'é', 'para', 'com', 'se', 'em', 'do', 'da', 'isso', 'mas', 'por'],
  nl: ['de', 'het', 'een', 'en', 'is', 'niet', 'ik', 'je', 'van', 'dat', 'wat', 'we', 'zijn', 'met', 'op', 'te', 'maar', 'hij', 'ze', 'er'],
};

export function guessLanguage(text: string): string | undefined {
  const sample = text.slice(0, 20000);
  let kana = 0;
  let han = 0;
  let hangul = 0;
  let cyrillic = 0;
  let latin = 0;
  for (const ch of sample) {
    if (/[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(ch)) kana++;
    else if (/\p{Script=Han}/u.test(ch)) han++;
    else if (/\p{Script=Hangul}/u.test(ch)) hangul++;
    else if (/\p{Script=Cyrillic}/u.test(ch)) cyrillic++;
    else if (/\p{Script=Latin}/u.test(ch)) latin++;
  }
  const letters = kana + han + hangul + cyrillic + latin;
  if (letters < 20) return undefined;
  if (kana / letters > 0.05) return 'ja';
  if (han / letters > 0.3) return 'zh';
  if (hangul / letters > 0.3) return 'ko';
  if (cyrillic / letters > 0.5) return undefined; // several languages; no way to tell here
  if (latin / letters < 0.5) return undefined;

  const words = sample.toLowerCase().match(/\p{L}+/gu) ?? [];
  const scores = Object.entries(STOPWORDS).map(([lang, list]) => {
    const set = new Set(list);
    return [lang, words.reduce((n, w) => n + (set.has(w) ? 1 : 0), 0)] as const;
  });
  scores.sort((a, b) => b[1] - a[1]);
  const [best, second] = scores;
  if (!best || best[1] < 8 || best[1] < (second?.[1] ?? 0) * 1.3) return undefined;
  return best[0];
}

/** `de-DE`, `ger`, `deu`, `german`, `zh-Hans`, `chs` … → a primary language tag. */
export function normalizeLanguage(code: string | undefined): string | undefined {
  if (!code) return undefined;
  const c = code.trim().toLowerCase().replace('_', '-');
  const named: Record<string, string> = {
    ger: 'de', deu: 'de', german: 'de', deutsch: 'de',
    jpn: 'ja', jap: 'ja', japanese: 'ja', jp: 'ja',
    chi: 'zh', zho: 'zh', chinese: 'zh', chs: 'zh', cht: 'zh', cmn: 'zh', yue: 'zh', 'zh-hans': 'zh', 'zh-hant': 'zh',
    eng: 'en', english: 'en', fre: 'fr', fra: 'fr', french: 'fr', spa: 'es', spanish: 'es', ita: 'it', italian: 'it',
    por: 'pt', portuguese: 'pt', kor: 'ko', korean: 'ko', rus: 'ru', russian: 'ru', dut: 'nl', nld: 'nl', dutch: 'nl',
  };
  if (named[c]) return named[c];
  const primary = c.split('-')[0]!;
  return /^[a-z]{2,3}$/.test(primary) ? (named[primary] ?? primary) : undefined;
}

export const sameLanguage = (code: string | undefined, lang: string) => normalizeLanguage(code) === normalizeLanguage(lang);
