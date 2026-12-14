/** What capturing pictures and sound for cards says (lib/capture/**); short enough for the overlay's toast. */
export const capture = {
  'capture.blackFrame': 'This site only shows black pictures to extensions, so the card uses the title’s poster. Turning off “Use hardware acceleration” in the browser’s settings often lets mitaii see the video.',
  'capture.noAudioYet': 'No sound saved: the line had not been heard yet. Play the line once and mine it again.',
  'capture.audioOff': 'Recording the sound of lines is turned off in the settings.',
  'capture.audioWaitingForClick': 'Sound recording starts after you click or press a key on the page.',
  'capture.audioUnavailable': 'This video does not let mitaii record its sound, so the card has no audio.',
  'capture.audioSilent': 'The recording was silent, so the card has no audio. Protected or cross-site videos often hide their sound.',
  'capture.protectedNeedsTab': 'Protected video: click the mitaii button and choose “Record this tab’s sound for cards” to save audio here.',
  'capture.protectedFirefox': 'Firefox cannot record the sound of protected videos (like Netflix), so the card has no audio.',
  'capture.tabAudioUnsupported': 'This browser cannot record the sound of a tab.',
  'capture.tabAudioNotInvoked': 'Click the mitaii button on this tab first, then try again.',
  'capture.noTab': 'There is no tab to record.',
  'capture.fastPlayback': 'The sound was recorded at {rate}× speed.',
  'capture.saveFailed': 'Could not save the sound: {detail}',
  'capture.replaying': 'Replaying the line to record its sound…',
} as const;
