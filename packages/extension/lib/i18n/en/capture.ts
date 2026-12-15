/** What capturing pictures and sound for cards says (lib/capture/**); short enough for the overlay's toast. */
export const capture = {
  'capture.blackFrame': 'This site protects its video, so the browser shows extensions only black pictures. The card uses the title’s poster instead.',
  'capture.crossSiteFrame': 'This site does not let extensions copy pictures from its video. The card uses the video’s poster instead.',
  'capture.crossSiteNoFrame': 'This site does not let extensions copy pictures from its video, so the card has no picture.',
  'capture.noAudioYet': 'No sound saved: the line had not been heard yet. Play the line once and mine it again.',
  'capture.audioOff': 'Recording the sound of lines is turned off in the settings.',
  'capture.audioWaitingForClick': 'Sound recording starts after you click or press a key on the page.',
  'capture.audioUnavailable': 'This video does not let mitaii record its sound, so the card has no audio.',
  'capture.audioSilent': 'The recording was silent, so the card has no audio. Protected or cross-site videos often hide their sound.',
  // Copy-protected (DRM) videos, MINE-06 (W32): what each browser can do, and the one action that helps.
  'capture.protectedNeedsTab': 'This video is copy-protected, so the card has only the picture. To save its sound too, click the mitaii button in the browser’s toolbar (it shows ♪ on this tab), choose “Record this tab’s sound for cards”, then save the line again.',
  'capture.protectedFirefox': 'This video is copy-protected, and Firefox cannot record the sound of protected videos, so the card has only the picture. In Chrome or Edge, mitaii can record it from the tab.',
  /** The review inbox's "No audio" flag, for a card saved from a copy-protected video. */
  'capture.cardProtectedNeedsTab': 'The video was copy-protected and this tab’s sound was not being recorded. Next time, click the mitaii button in the toolbar and choose “Record this tab’s sound for cards” before saving lines.',
  'capture.cardProtectedFirefox': 'The video was copy-protected, and Firefox cannot record the sound of protected videos.',
  /** The toolbar button's tooltip on a tab playing a copy-protected video (Chromium). */
  'capture.badgeTitle': 'mitaii: click here to record this tab’s sound for cards (the video is copy-protected)',
  'capture.badgeTitleRecording': 'mitaii: recording this tab’s sound for cards',
  /** The toolbar popup, on a tab playing a copy-protected video. */
  'capture.popupProtected': 'This video is copy-protected: cards get its sound only while this tab’s sound is being recorded.',
  'capture.tabAudioUnsupported': 'This browser cannot record the sound of a tab.',
  'capture.tabAudioNotInvoked': 'Click the mitaii button on this tab first, then try again.',
  'capture.noTab': 'There is no tab to record.',
  'capture.fastPlayback': 'The sound was recorded at {rate}× speed.',
  'capture.saveFailed': 'Could not save the sound: {detail}',
  'capture.replaying': 'Replaying the line to record its sound…',
} as const;
