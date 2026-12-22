/**
 * Chinese tones in the subtitle line (LANG-53): each character coloured by its tone when "Colour
 * Chinese tones" is on, and the reading over unknown words written as said (你好 ní hǎo) when "Show
 * tone changes" is on. The engine gives each Chinese token `tones` (as said, after the tone-change
 * rules) and `spoken`; the dictionary's reading stays in `reading`.
 *
 * Framework-free: this runs inside the overlay's shadow root on video pages.
 */
import { pinyinTones, type Token } from '@mitaii/engine/view';

/** A Mandarin tone that has a colour; the neutral tone (5) keeps the line's text colour. */
export type LineTone = 1 | 2 | 3 | 4;

/**
 * Text colours of the four tones: coral, yellow, green, periwinkle, close to the usual red, orange,
 * green and blue of Chinese dictionaries but light enough for the line's dark box. Each reaches WCAG
 * AA (≥ 4.5) on that box at its default opacity over a white picture, and they stay at least ΔE 20
 * apart (CIE Lab) from each other and from the white of neutral-tone text, for normal vision and
 * simulated protanopia, deuteranopia and tritanopia (Machado et al. 2009). Found by search over
 * light colours near those hues (checked in test/lang-details.test.ts). Four colours plus white
 * cannot all stay ΔE 40 apart for every kind of colour blindness, as the three gender colours do.
 */
export const LINE_TONE_COLOURS: Record<LineTone, string> = { 1: '#ffb4a5', 2: '#f0e13c', 3: '#69ff78', 4: '#b4c3ff' };

/** The class that colours a character of this tone, or undefined for the neutral tone and unknown tones. */
export function toneClass(tone: number | undefined): string | undefined {
  return tone === 1 || tone === 2 || tone === 3 || tone === 4 ? `tn${tone}` : undefined;
}

/**
 * Each character's tone: as said (the engine's `tones`) when `asSaid`, else the dictionary's (from
 * `reading`). Undefined when the word has no tones or they do not line up with its characters.
 */
export function tokenTones(token: Pick<Token, 'text' | 'reading' | 'tones'>, asSaid: boolean): number[] | undefined {
  const chars = [...token.text];
  const tones = asSaid && token.tones ? token.tones : token.reading ? pinyinTones(token.reading) : undefined;
  if (!tones || tones.length !== chars.length || !chars.every((c) => /\p{Script=Han}/u.test(c))) return undefined;
  return tones;
}

/** W62 (LANG-63): a Thai word's syllables with their tones; undefined when the engine is not sure of them. */
export function thaiSyllables(token: Pick<Token, 'text' | 'marked' | 'tones'>): { text: string; tone: number }[] | undefined {
  if (!token.tones || !/\p{Script=Thai}/u.test(token.text)) return undefined;
  const cuts = token.marked ? token.marked.split('·') : [token.text];
  if (cuts.length !== token.tones.length || cuts.join('') !== token.text) return undefined;
  return cuts.map((text, i) => ({ text, tone: token.tones![i]! }));
}

/** The word's characters, each in a span coloured by its tone; undefined when it has no tones. */
export function toneSpans(token: Pick<Token, 'text' | 'reading' | 'tones' | 'marked'>, asSaid: boolean): HTMLElement[] | undefined {
  const thai = thaiSyllables(token);
  const tones = thai ? thai.map((s) => s.tone) : tokenTones(token, asSaid);
  if (!tones) return undefined;
  return (thai ? thai.map((s) => s.text) : [...token.text]).map((c, i) => {
    const span = document.createElement('span');
    const cls = toneClass(tones[i]);
    span.className = cls ? `tn ${cls}` : 'tn';
    span.textContent = c;
    return span;
  });
}

/** The reading to show over a word: as said when the learner wants tone changes shown and one applies. */
export function lineReading(token: Pick<Token, 'reading' | 'spoken'>, asSaid: boolean): string | undefined {
  return asSaid && token.spoken ? token.spoken : token.reading;
}
