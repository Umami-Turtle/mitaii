/**
 * W47 (ONB-08, ONB-11): why a word is taken as known when a level or a pasted text said so, in the
 * word popup (lib/onboarding/reasons.ts). A content-script area (see content.ts). The English must
 * stay equal to `SOURCE_TEXT` in lib/onboarding/seed.ts (a test checks it).
 */
export const seedReasons = {
  'seed.why.level': 'Taken as known from the level you chose. Look it up and it stops counting as known.',
  'seed.why.pasted': 'Taken as known from a text you pasted. Look it up and it stops counting as known.',
} as const;
