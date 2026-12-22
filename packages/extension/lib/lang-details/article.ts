/**
 * W62 (LANG-68): the article a noun is learned with, for the popup, review cards and Anki: "der Hund", "la casa",
 * "el agua", "une école". Undefined for languages without articles. Pure, no strings of the interface.
 */

const GERMAN: Record<string, string> = { m: 'der', f: 'die', n: 'das' };

/** Spanish feminine nouns that start with a stressed a take *el*: el agua, el hambre, el águila. */
function stressedA(noun: string): boolean {
  const word = noun.toLowerCase();
  if (/^h?á/.test(word)) return true;
  if (!/^h?a/.test(word) || /[áéíóú]/.test(word)) return false;
  // Without a written accent, two syllables that end in a vowel, n or s are stressed on the first.
  const syllables = word.replace(/^h/, '').match(/[iu]?[aeo][iuy]?|[iu]+/g) ?? [];
  return syllables.length === 2 && /[aeiouns]$/.test(word);
}

/**
 * `aspirated`: a French h that keeps the article whole (le héros). Before a vowel the French article would hide
 * the gender (l’école), so those nouns are shown with *un* or *une*.
 */
export function articleFor(lang: string, gender: string | undefined, noun: string, aspirated = false): string | undefined {
  if (!gender) return undefined;
  switch (lang.slice(0, 2)) {
    case 'de':
      return GERMAN[gender];
    case 'es':
      if (gender === 'mf') return 'el/la';
      if (gender === 'f') return stressedA(noun) ? 'el' : 'la';
      return gender === 'm' ? 'el' : undefined;
    case 'fr': {
      const hidden = /^[aeiouyàâäæéèêëîïôöœùûü]/i.test(noun) || (/^h/i.test(noun) && !aspirated);
      if (gender === 'mf') return hidden ? 'un/une' : 'le/la';
      if (gender === 'f') return hidden ? 'une' : 'la';
      return gender === 'm' ? (hidden ? 'un' : 'le') : undefined;
    }
    // W75 (LANG-62). Italian l’ hides the gender, so those nouns are shown with un, un’.
    case 'it': {
      if (gender === 'mf') return /^[aeiouàèéìòù]/i.test(noun) ? 'un/un’' : 'il/la';
      if (gender === 'f') return /^h?[aeiouàèéìòù]/i.test(noun) ? 'un’' : 'la';
      if (gender !== 'm') return undefined;
      if (/^(s[^aeiouàèéìòù]|z|gn|ps|pn|x|y|i[aeou])/i.test(noun)) return 'lo';
      return /^h?[aeiouàèéìòù]/i.test(noun) ? 'un' : 'il';
    }
    case 'pt':
      return { m: 'o', f: 'a', mf: 'o/a' }[gender];
    case 'el':
      return { m: 'ο', f: 'η', n: 'το', mf: 'ο/η' }[gender];
    case 'nl':
      return { c: 'de', m: 'de', f: 'de', mf: 'de', n: 'het', cn: 'de/het' }[gender];
    case 'sv':
      return { c: 'en', n: 'ett', cn: 'en/ett' }[gender];
    default:
      return undefined;
  }
}
