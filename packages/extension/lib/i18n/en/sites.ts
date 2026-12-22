/** Wave 13 (W71): sites and players, inside video pages. */
export const sites = {
  // SUB-65: the list of keys
  'sites.sharedKeys': '* This site uses the key too. While subtitles show, mitaii’s comes first; you can turn it off for this site in the settings.',
  // ACQ-31: a card made while the video plays in another language
  'sites.sound.left': 'Card saved without sound: the video is playing in {language}. Switch its sound to the language you are learning to keep the voice too.',
  'sites.sound.card': 'The video was playing in another language when you made this card, so its sound was left out. Switch the video’s sound track and mine the line again to add the voice.',
  // SUB-21
  'overlay.shortcut.couchMode': 'Couch mode: larger text, for a remote or a controller',
  'sites.couch.on': 'Couch mode. ← → lines, ↓ words, ↑ translation, OK plays or opens the word. {key} (Start on a controller) ends it.',
  'sites.couch.off': 'Couch mode is off.',
  // ACQ-28: RAR and 7-Zip archives
  'sites.archive.locked': 'This archive is locked with a password, so mitaii cannot read it.',
  'sites.archive.parts': 'This is one part of an archive split into several files. Unpack it yourself and load the subtitle file.',
  'sites.archive.broken': 'This archive is damaged and cannot be unpacked.',
  'sites.archive.tooBig': 'This archive is too big for subtitles. Unpack it yourself and load the subtitle file.',
} as const;
