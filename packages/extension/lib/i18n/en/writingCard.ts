/** W73 (SRS-34): writing a character from memory as a review card. */
export const writingCard = {
  'writingCard.kind': 'Writing',
  'writingCard.prompt': 'Write the missing character, here or on paper.',
  'writingCard.area': 'Write the character here, stroke by stroke',
  'writingCard.noStrokes': 'The strokes of this character are not at hand. Write it on paper, then show the answer.',
  'writingCard.add': 'Write it in my reviews',
  'writingCard.added': 'A card for writing it is in your reviews.',
  'writingCard.undo': 'Undo',
  'writingCard.failed': 'That did not work: {error}',
} as const;
