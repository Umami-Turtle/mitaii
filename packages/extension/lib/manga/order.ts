/**
 * Reading order of the text blocks on a page (MANGA-06): bubbles are read tier by tier from the top,
 * and within a tier from right to left on right-to-left pages (Japanese manga), left to right otherwise
 * (MANGA-13). Mokuro and the page reader give blocks in no particular order.
 *
 * A tier is a run of blocks that overlap vertically: a block joins the tier when at least half of the
 * shorter of the two lies within the tier's height. A tall bubble beside two short ones keeps them in
 * its tier, so it is read before (right-to-left) or after them, as a reader's eye goes.
 */
import type { MangaBlock } from './types.ts';

export type Direction = 'rtl' | 'ltr';

type Box = MangaBlock['box'];

const height = (b: Box) => Math.max(1, b[3] - b[1]);

/** Indices of `blocks` in reading order. */
export function readingOrder(blocks: readonly Pick<MangaBlock, 'box'>[], direction: Direction): number[] {
  const items = blocks.map((b, i) => ({ i, box: b.box })).sort((a, b) => a.box[1] - b.box[1] || a.box[0] - b.box[0]);
  const tiers: { top: number; bottom: number; items: typeof items }[] = [];
  for (const item of items) {
    const [, top, , bottom] = item.box;
    const tier = tiers.find((t) => {
      const overlap = Math.min(bottom, t.bottom) - Math.max(top, t.top);
      return overlap >= 0.5 * Math.min(height(item.box), Math.max(1, t.bottom - t.top));
    });
    if (tier) {
      tier.items.push(item);
      tier.top = Math.min(tier.top, top);
      tier.bottom = Math.max(tier.bottom, bottom);
    } else tiers.push({ top, bottom, items: [item] });
  }
  tiers.sort((a, b) => a.top - b.top);
  const out: number[] = [];
  for (const tier of tiers) {
    // Right-to-left: by the right edge, rightmost first; left-to-right: by the left edge. Ties top first.
    tier.items.sort((a, b) => (direction === 'rtl' ? b.box[2] - a.box[2] : a.box[0] - b.box[0]) || a.box[1] - b.box[1]);
    out.push(...tier.items.map((x) => x.i));
  }
  return out;
}
