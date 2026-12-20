/**
 * W53 (SUB-26): Japanese and Chinese lines set top to bottom in a column at the side of the picture, as
 * Japanese films and many Chinese ones show them. The words keep their colours and lookup, furigana
 * sits to the right of the characters, and the word panel opens beside the column (W46's placement).
 * The translation stays across, beside the column. Per language, remembered; one key switches it.
 *
 * Pure: which languages may, whether a line is set so, and where the column goes.
 */

/** Languages whose script is set top to bottom (Korean is written across today). */
export const VERTICAL_LANGS = ['ja', 'zh'] as const;

const base = (lang: string) => lang.toLowerCase().split(/[-_]/)[0]!;

/** Whether lines in `lang` can be set top to bottom. */
export const mayBeVertical = (lang: string) => (VERTICAL_LANGS as readonly string[]).includes(base(lang));

/** Whether lines in `lang` are set top to bottom with this setting (a list of languages). */
export const verticalFor = (lang: string, list: readonly string[]) => mayBeVertical(lang) && list.includes(base(lang));

/** The setting with `lang` switched; unchanged for a language that is written across. */
export function toggleVertical(list: readonly string[], lang: string): string[] {
  if (!mayBeVertical(lang)) return [...list];
  const l = base(lang);
  return list.includes(l) ? list.filter((x) => x !== l) : [...list, l];
}

export interface ColumnPlace {
  /** Distance of the column from the right edge of the picture, from its top, and its longest length, in px. */
  right: number;
  top: number;
  maxHeight: number;
}

/**
 * Where the column goes in a picture `width` × `height`: at the right, as Japanese subtitles are, clear of
 * the pinned word panel when that is docked inside the picture (it takes `min(360px, 34%)` at the right),
 * and of a cover bar over the picture's own subtitles when that sits at the right.
 */
export function columnPlace(width: number, height: number, opts: { drawerInside?: boolean; cover?: { left: number; width: number } | null } = {}): ColumnPlace {
  let right = Math.round(width * 0.03);
  if (opts.drawerInside) right += Math.min(360, width * 0.34) + Math.round(width * 0.015);
  const cover = opts.cover;
  // A cover bar reaching into the right tenth (a site's own vertical subtitles): the column goes left of it.
  if (cover && cover.left + cover.width > 90) right = Math.max(right, Math.round(width * (1 - cover.left / 100)) + 8);
  const top = Math.round(height * 0.06);
  return { right, top, maxHeight: Math.max(0, Math.round(height * 0.84)) };
}
