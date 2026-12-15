/**
 * More than one computer voice for a language (W22): choosing a voice, and the use terms some voices
 * ask the learner to accept before they download (lib/tts/VoiceChoice.tsx, lib/tts/terms.ts).
 */
export const ttsVoices = {
  'voiceChoice.choose': 'Voice for {language}',
  'voiceChoice.recommended': '{name} (recommended)',
  'voiceChoice.size': '{size} download, licence {licence}.',
  'voiceChoice.installedHere': 'Downloaded.',
  'voiceChoice.replaces': 'Downloading this voice replaces the {language} voice you have now.',
  'voiceChoice.credit': 'Credit: {credit}',
  'voiceChoice.hint.kokoro': 'Natural and free to use for anything, but slow: a few seconds before each sentence.',
  'voiceChoice.hint.piperJapanese': 'Quick, with Tokyo pitch accent from a dictionary. For non-commercial use only.',
  'voiceChoice.hint.supertonic': 'Natural, but a very large download and slow: several seconds before each word.',

  'voiceTerms.title': 'Terms of the {name} voice',
  'voiceTerms.nonCommercial': 'Free for non-commercial use only (CC BY-NC-SA 4.0). You may use it to learn, but not to make money.',
  'voiceTerms.openrail': 'Free to use under the OpenRAIL-M licence, which does not allow using the voice:',
  'voiceTerms.openrail.law': 'for anything illegal;',
  'voiceTerms.openrail.minors': 'to exploit or harm children;',
  'voiceTerms.openrail.false': 'to spread false information meant to harm others;',
  'voiceTerms.openrail.personal': 'to spread personal information that could harm someone;',
  'voiceTerms.openrail.disclose': 'to publish what it says without saying clearly that it was made by a machine;',
  'voiceTerms.openrail.defame': 'to defame, belittle or harass anyone;',
  'voiceTerms.openrail.impersonate': 'to pretend to be someone else without their consent (deepfakes);',
  'voiceTerms.openrail.legal': 'for fully automatic decisions that affect someone’s legal rights;',
  'voiceTerms.openrail.discriminate': 'to discriminate against people or groups;',
  'voiceTerms.openrail.vulnerable': 'to manipulate vulnerable people in ways that harm them;',
  'voiceTerms.openrail.medical': 'to give medical advice or interpret medical results;',
  'voiceTerms.openrail.justice': 'for courts, the police, immigration or asylum decisions.',
  'voiceTerms.full': 'Read the full licence ({licence})',
  'voiceTerms.accept': 'I accept these terms',
  'voiceTerms.acceptLabel': 'I accept the terms of the {name} voice',
  'voiceTerms.needed': 'Accept the voice’s terms above to download it.',
  'voiceTerms.error': 'This voice has terms to accept first. Accept them in Settings → Dictionaries → Computer voices.',
} as const;
