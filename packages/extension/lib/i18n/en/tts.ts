/**
 * Built-in computer voices (DICT-09, DICT-10): the voices section of Settings → Dictionaries
 * (lib/tts/VoicesSettings.tsx), what the play buttons say about them (lib/dictionaries/speak.ts) and
 * the download errors (lib/tts/download.ts).
 */
export const tts = {
  'tts.label.builtIn': 'Computer voice (built-in, {name}), not a recording',
  'tts.label.builtInCredit': 'Computer voice (built-in, {name}), not a recording · {credit}',
  'tts.label.preparing': 'Getting the built-in voice ready…',
  'tts.label.none': 'No computer voice for this language on this device. You can download one in Settings → Dictionaries → Computer voices.',
  'tts.label.failed': 'The built-in voice could not speak: {reason}',

  'tts.settings.title': 'Computer voices',
  'tts.settings.note':
    'When your device has no voice for a language, mitaii can speak words and sentences with a voice of its own. Each voice is downloaded once, from the site that publishes it, and then works offline.',
  'tts.settings.prefer': 'Prefer the built-in voice',
  'tts.settings.preferNote': 'Use the downloaded voice even when your device has one for the language.',
  'tts.settings.language': '{language}: {name}',
  'tts.settings.details': '{size} · {source}',
  'tts.settings.licence': 'Licence: {licence}',
  'tts.settings.download': 'Download ({size})',
  'tts.settings.downloadLabel': 'Download the {language} voice ({size})',
  'tts.settings.downloading': 'Downloading… {percent}',
  'tts.settings.installed': 'Downloaded',
  'tts.settings.remove': 'Remove',
  'tts.settings.removeLabel': 'Remove the {language} voice',
  'tts.settings.test': 'Test',
  'tts.settings.testLabel': 'Test the {language} voice',
  'tts.settings.testing': 'Speaking…',
  'tts.settings.sample.de': 'Guten Tag! Wie geht es dir?',
  'tts.settings.sample.ja': 'こんにちは。今日はいい天気ですね。',
  'tts.settings.sample.zh': '你好！我们一起去看电影吧。',
  'tts.settings.plays': 'Plays: {what}',
  'tts.settings.playsSystem': 'your device’s voice ({name})',
  'tts.settings.playsBuiltIn': 'the built-in voice ({name})',
  'tts.settings.playsNothing': 'nothing yet: this device has no voice for the language',
  'tts.settings.denied': 'Without permission to reach Hugging Face, the voice cannot be downloaded.',
  'tts.settings.removed': 'Removed.',

  'tts.error.http': 'The download failed (HTTP {status}).',
  'tts.error.offline': 'The voice could not be downloaded. Check your connection and try again.',
  'tts.error.checksum': 'The downloaded file was damaged ({file}). Please try again.',
  'tts.error.noAccess': 'mitaii needs permission to reach Hugging Face to download the voice.',
  'tts.error.unknownLanguage': 'There is no built-in voice for this language yet.',
  'tts.error.notDownloaded': 'This voice is not downloaded yet.',
  'tts.error.storage': 'The voice was downloaded but could not be saved: your disk may be full. Free some space and try again.',

  'tts.primer.builtIn': 'Heard through mitaii’s built-in computer voice: synthesised, not a recording.',
  'tts.primer.download': 'This device has no voice for the language. Download mitaii’s built-in voice in Settings → Dictionaries to hear the examples.',
} as const;
