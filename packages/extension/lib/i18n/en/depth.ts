/**
 * W57: language details in depth, inside pages with a video and on extension pages: governed cases
 * (LANG-24), pitch accent (LANG-34), the reading chosen for a homograph (LANG-37), the way to a
 * character's page (LANG-35, LANG-55), known characters (LANG-36) and word spacing (LANG-54).
 */
export const depth = {
  'depth.case.acc': 'accusative',
  'depth.case.acc.short': 'acc.',
  'depth.case.dat': 'dative',
  'depth.case.dat.short': 'dat.',
  'depth.case.gen': 'genitive',
  'depth.case.gen.short': 'gen.',
  'depth.governsLabel': 'takes',
  'depth.governsHint': 'The case or preposition this meaning takes',
  'depth.accentLabel': 'pitch',
  'depth.openCharacter': 'Open the page for {char}',
  'depth.readingHere': 'read {reading} here',
  'depth.readingOthers': 'also read {readings}',
  'depth.readingFromSource': 'read {reading}, as the furigana shows',
  'depth.knownChars': { one: 'you know it from {count} word', other: 'you know it from {count} words' },
  'depth.newChar': 'new to you',
  'depth.allCharsKnown': 'you know all its characters',
  'depth.spacing': 'Spaces between words',
  'depth.spacingHint':
    'Thin gaps between Japanese or Chinese words make lines easier to read at first. On “Fade as you learn”, they get thinner as you know more of the words in what you watch or read, and go once you know nine words in ten. Japanese written only in kana keeps them.',
  'depth.spacing.auto': 'Fade as you learn',
  'depth.spacing.on': 'Always',
  'depth.spacing.off': 'Never',
  'depth.spacingSyn': 'spaces, gaps, word boundaries, segmentation, Japanese, Chinese, beginner',
} as const;
