/**
 * SRS-26 (W73): the few layouts a card's answer can have. Not an editor: each is a whole that was looked at,
 * in light and dark, wide and narrow. The question side is the same in all of them, since a picture shown early
 * can give the answer away. A card without a picture looks the same in `meaning`, `picture` and `beside`.
 *
 * - `meaning`: the word and its meaning first, the picture small at the end (the default).
 * - `picture`: the picture large on top, then the line and the meaning.
 * - `beside`: the picture on one side, the words on the other; below each other where the window is narrow.
 * - `short`: the word, its meaning, the translation and the learner's own notes; the rest behind one button.
 */
export const CARD_LAYOUTS = ['meaning', 'picture', 'beside', 'short'] as const;
export type CardLayout = (typeof CARD_LAYOUTS)[number];
