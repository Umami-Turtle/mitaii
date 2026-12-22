/**
 * Readings a subtitle file gives for its own words (LANG-64): ruby in TTML and WebVTT, and `漢字(かんじ)`.
 * The engine keeps them beside the line as text (`Cue.ruby`); here they get their places in the line as it
 * is shown, which cleaning up, splitting and joining may have changed since. Lines the browser parsed itself
 * (`VTTCue.text`, a page's own player) never pass the engine's parser: `cueLine` does the same for them.
 */
import type { Cue, ReadingHint } from '@mitaii/engine';
import { cueText } from '../page-tracks.ts';

/** The line's readings with their places. One whose characters are no longer in the line is left out. */
export function readingHints(cue: Pick<Cue, 'text' | 'ruby'>): ReadingHint[] {
  const out: ReadingHint[] = [];
  let from = 0;
  for (const { base, reading } of cue.ruby ?? []) {
    const start = cue.text.indexOf(base, from);
    if (start < 0) continue;
    from = start + base.length;
    out.push({ start, end: from, reading });
  }
  return out;
}

/** The readings of several lines for an `analyze` message; undefined when none of them has any. */
export function hintsOf(cues: readonly Pick<Cue, 'text' | 'ruby'>[]): { readings?: ReadingHint[][] } {
  if (!cues.some((c) => c.ruby?.length)) return {};
  return { readings: cues.map(readingHints) };
}

type Line = Pick<Cue, 'text' | 'ruby'>;

/** Kanji, then hiragana in brackets: `美咲（みさき）`. A noise (`（ガチャッ）`) or a speaker's name is something else. */
const BRACKETED = /([\p{Script=Han}々〆ヶ]+)[(（]([ぁ-ゖ]+)[)）]/gu;

function takeBracketed(text: string): Line {
  const ruby: NonNullable<Cue['ruby']> = [];
  const out = text.replace(BRACKETED, (all, kanji: string, reading: string) => {
    const chars = [...kanji];
    // The engine's rules (`subtitles/ruby.rs`): at most five kana a character, and more than a gasp (っ, ん).
    if (reading.length > chars.length * 5 || !/[^ぁっん]/.test(reading)) return all;
    // 東京都知事田中（たなか）: more characters than the kana can cover.
    const base = chars.length > reading.length ? chars.slice(-Math.ceil(reading.length / 2)) : chars;
    ruby.push({ base: base.join(''), reading });
    return kanji;
  });
  return ruby.length ? { text: out, ruby } : { text };
}

/** A cue's raw text as a line: tags gone, and the readings it gives (ruby, or kana in brackets) beside it instead of in it. */
export function cueLine(raw: string): Line {
  if (!/<rt[\s.>]/i.test(raw)) return takeBracketed(cueText(raw).trim());
  const ruby: NonNullable<Cue['ruby']> = [];
  const text = raw.replace(/<rp[^>]*>[^<]*(<\/rp>)?/gi, '').replace(/<ruby[^>]*>(.*?)(?:<\/ruby>|$)/gis, (_, inner: string) =>
    inner.replace(/(.*?)<rt[^>]*>(.*?)(?:<\/rt>|(?=<rt)|$)/gis, (_pair, base: string, reading: string) => {
      const [b, r] = [cueText(base).trim(), cueText(reading).replace(/\s+/g, '')];
      if (b && r) ruby.push({ base: b, reading: r });
      return base;
    }),
  );
  const line = takeBracketed(cueText(text).trim());
  return ruby.length ? { text: line.text, ruby: [...ruby, ...(line.ruby ?? [])] } : line;
}
