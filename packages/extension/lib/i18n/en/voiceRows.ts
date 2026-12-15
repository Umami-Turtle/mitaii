/**
 * W28: Settings → Dictionaries → Computer voices as one list of voices per language
 * (lib/tts/VoicesSettings.tsx, lib/tts/VoiceChoice.tsx): each voice's state, its actions and the
 * space the downloaded voices take.
 */
export const voiceRows = {
  'voiceRow.recommended': 'Recommended',
  'voiceRow.state.notDownloaded': 'Not downloaded',
  'voiceRow.state.downloading': 'Downloading {percent}',
  'voiceRow.state.downloaded': 'Downloaded',
  'voiceRow.state.inUse': 'In use',
  'voiceRow.licence': 'Licence: {licence}',
  'voiceRow.list': '{language} voices',
  'voiceRow.download': 'Download',
  'voiceRow.downloadLabel': 'Download the {language} voice {name} ({size})',
  'voiceRow.use': 'Use',
  'voiceRow.useLabel': 'Use {name} as the {language} voice',
  'voiceRow.test': 'Test',
  'voiceRow.testLabel': 'Test the {language} voice ({name})',
  'voiceRow.remove': 'Remove',
  'voiceRow.removeLabel': 'Remove the {language} voice {name}',
  'voiceRow.about': 'About this voice',
  'voiceRow.aboutLabel': 'About this voice: {name}, {language}',
  'voiceRow.source': 'Published by {source}.',
  'voiceRow.creditLinks': 'Sources and licences',
  'voiceRow.termsPoints': 'What the licence does not allow ({count})',
  'voiceRow.termsPointsLabel': 'What the licence does not allow ({count}): {name}, {language}',
  'voiceRow.termsNeeded': 'Accept the terms below to download this voice.',
  'voiceRow.termsNeededUse': 'Accept the terms below to use this voice.',
  'voiceRow.storage': 'Downloaded voices take {size} on this device. Each one stays until you remove it.',
  'voiceRow.storageNone': 'No voice is downloaded yet. Each voice you download stays until you remove it.',
  'voiceRow.nowInUse': '{name} is now the {language} voice.',
  'voiceRow.removed': '{name} was removed.',
  'voiceRow.hint.piperEspeak': 'Quick and clear.',
  'voiceRow.hint.piperPinyin': 'Quick and clear, with tones.',
  'voiceRow.hint.kokoro': 'Natural; a few seconds before each sentence.',
  'voiceRow.hint.piperJapanese': 'Quick, with Tokyo pitch accent. Non-commercial use only.',
  'voiceRow.hint.supertonic': 'Natural, but large and slow: seconds before each word.',
} as const;
