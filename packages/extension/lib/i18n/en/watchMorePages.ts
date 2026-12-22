/**
 * Wave 12 (W63): the watching tools in the subtitle manager and the settings: signs and songs (SUB-23),
 * the word being said (ACQ-09), listen-first per kind of line (SUB-79).
 */
export const watchMorePages = {
  'watchMorePages.signs': 'Show signs and songs where the file puts them',
  'watchMorePages.signsNote': 'For styled subtitles (ASS): writing in the picture and song texts. They never mix with the spoken line. Off: they are left out.',
  'watchMorePages.saying': 'Mark the word being said',
  'watchMorePages.sayingNote': 'Where the subtitles time each word, such as YouTube’s automatic ones.',

  'watchMorePages.ready': 'Offer two minutes of getting ready before a video',
  'watchMorePages.readyNote': 'At its start, for videos over four minutes with new words. Never stops the video.',
  'watchMorePages.readyHere': 'Offer it for this series',
  'watchMorePages.ready.back': 'Back to the video',

  // SUB-79
  'watchMorePages.listen.songs': 'Listen-first: show songs at once',
  'watchMorePages.listen.songsNote': 'Only speech waits until it has been said. Notes about sounds never wait.',
  'watchMorePages.listen.holdTranslation': 'Listen-first: hold the translation too',
  'watchMorePages.listen.holdTranslationNote': 'Off: the translation shows while you listen, the line once it has been said.',

  // ACQ-25
  'watchMorePages.os.heading': 'Your OpenSubtitles account',
  'watchMorePages.os.why': 'Optional. Without one OpenSubtitles allows about 5 downloads a day, with a free account up to 20.',
  'watchMorePages.os.password': 'Your password goes to OpenSubtitles once and is not kept. They end a sign-in after about a day.',
  'watchMorePages.os.name': 'User name',
  'watchMorePages.os.passwordLabel': 'Password',
  'watchMorePages.os.signIn': 'Sign in',
  'watchMorePages.os.signingIn': 'Signing in…',
  'watchMorePages.os.signOut': 'Sign out',
  'watchMorePages.os.create': 'Create a free account',
  'watchMorePages.os.signedIn': { one: 'Signed in as {name}: {count} download a day.', other: 'Signed in as {name}: {count} downloads a day.' },
  'watchMorePages.os.expired': 'OpenSubtitles ended your sign-in. Sign in again for your own downloads.',
  'watchMorePages.os.wrong': 'OpenSubtitles does not know this name and password.',
  'watchMorePages.os.noKey': 'OpenSubtitles needs a key first (see its line above).',
  'watchMorePages.os.notAllowed': 'Signing in needs your permission to reach OpenSubtitles.',
  'watchMorePages.os.left': { one: '{count} OpenSubtitles download left today.', other: '{count} OpenSubtitles downloads left today.' },
  'watchMorePages.os.leftUntil': { one: '{count} OpenSubtitles download left; new ones: {time}.', other: '{count} OpenSubtitles downloads left; new ones: {time}.' },
  'watchMorePages.os.usedUp': 'Today’s OpenSubtitles downloads are used up.',
  'watchMorePages.os.usedUpUntil': 'Today’s OpenSubtitles downloads are used up. New ones: {time}.',
  'watchMorePages.os.moreWithAccount': 'A free account gives more (Subtitle sources and keys).',
  'watchMorePages.os.wantsAccount': 'OpenSubtitles wants you to sign in before it gives files (Subtitle sources and keys).',
} as const;
