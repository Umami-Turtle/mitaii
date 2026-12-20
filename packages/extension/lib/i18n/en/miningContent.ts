/** W51: what the overlay says about clips, saved lines and the end of an episode (inside video pages). */
export const miningContent = {
  'miningContent.clip.protected': 'This video is copy-protected, so the card keeps a picture instead of a clip.',
  'miningContent.clip.crossOrigin': 'This video comes from another site that does not allow copying it, so the card keeps a picture instead of a clip.',
  'miningContent.clip.unsupported': 'This browser cannot record a clip here, so the card keeps a picture.',
  'miningContent.clip.tooLarge': 'The clip was too large to keep, so the card keeps a picture.',
  'miningContent.clip.notHeard': 'A clip needs the line played from its start, so this card keeps a picture.',
  'miningContent.clip.storageFull': 'Clips have used all the space you allowed, so the card keeps a picture. You can free space in Settings → Cards and Anki.',
  'miningContent.autoMined': { one: 'Made a card for the word you looked up', other: 'Made cards for the {count} words you looked up' },
  'miningContent.autoUndone': { one: 'Took the card back', other: 'Took the {count} cards back' },
  'miningContent.endWords': 'Words to learn from this video',
} as const;
