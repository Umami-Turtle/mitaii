/**
 * Wave 10 (W53): the subtitle toolbox inside video pages: fixing a line (SUB-70) and saving the track
 * (SUB-71), the transcript with its notes (SUB-72), the bar over a video's own subtitles (SUB-14), the
 * map of hard parts (SUB-15), skipping quiet parts (SUB-24), lines top to bottom (SUB-26), fullscreen
 * with the line (SUB-74), copy-protected video (SUB-67) and lines a machine made (ACQ-08). The shortcut
 * labels keep the `overlay.shortcut.` prefix every shortcut label has.
 */
export const subTools = {
  'overlay.shortcut.fixLine': 'Fix the line showing: its words or its times',
  'overlay.shortcut.skipSilences': 'Skip the quiet parts between lines (again: stop)',
  'overlay.shortcut.coverBar': 'A bar over the video’s own subtitles (again: take it away)',
  'overlay.shortcut.verticalLine': 'Japanese and Chinese lines top to bottom, at the side',
  'overlay.shortcut.ownFullscreen': 'Fullscreen with mitaii’s line',

  // In the subtitle manager next to W34's clean-up switches, whose keys share the content area's `subs.` prefix.
  'subs.cleanup.joinBroken': 'Join a sentence split over two lines',
  'subs.cleanup.splitLong': 'Split very long lines at a comma or full stop (their times are estimated)',
  'subs.cleanup.cjkSpaces': 'Tidy the spaces in Japanese and Chinese lines',

  'subTools.cover.label': 'Bar over the video’s own subtitles',
  'subTools.cover.hint': 'Drag to move it, drag its corner to change its size. Arrow keys move it, Shift and arrows change its size, Delete takes it away.',
  'subTools.cover.on': 'Bar over the video’s subtitles ({key} takes it away)',
  'subTools.cover.off': 'Bar taken away',

  'subTools.map.label': 'Hard parts of this video',
  'subTools.map.hint': 'Orange: lines with many words you don’t know yet. Click to go there.',
  'subTools.map.spot': { one: '{time}: {count} word you don’t know yet', other: '{time}: {count} words you don’t know yet' },

  'subTools.silences.on': 'Skipping the quiet parts ({key} stops)',
  'subTools.silences.fastOn': 'Playing the quiet parts fast ({key} stops)',
  'subTools.silences.off': 'Quiet parts play as normal',
  'subTools.silences.skipped': { one: '{count} second without speech skipped', other: '{count} seconds without speech skipped' },
  'subTools.silences.back': 'Back',

  'subTools.vertical.on': 'Lines top to bottom',
  'subTools.vertical.off': 'Lines across',
  'subTools.vertical.notHere': 'Only Japanese and Chinese lines can go top to bottom',

  'subTools.fullscreen.bare': 'In the browser’s own fullscreen only the video shows, so mitaii’s line can’t appear there. {key} makes a fullscreen with the line.',
  'subTools.fullscreen.on': 'Fullscreen with mitaii’s line ({key} or Esc leaves it)',
  'subTools.fullscreen.refused': 'The browser didn’t allow fullscreen here',

  'subTools.drm.title': 'Copy-protected video',
  'subTools.drm.chromium': 'Lines, lookup and cards work as usual. Card pictures come from the page’s poster, and the picture can’t be read for subtitles. For card sound, choose “Record this tab’s sound for cards” in the mitaii toolbar button.',
  'subTools.drm.firefox': 'Lines, lookup and cards work as usual. Card pictures come from the page’s poster, the picture can’t be read for subtitles, and Firefox can’t record the sound of protected videos for cards.',

  'subTools.machine.speech': 'Auto',
  'subTools.machine.picture': 'Read',
  'subTools.machine.speechLong': 'Made by speech recognition: words may be misheard',
  'subTools.machine.pictureLong': 'Read from the picture: letters may be wrong',
  'subTools.doubtful': 'Speech recognition wasn’t sure of this word',

  'subTools.edit.button': 'Fix this line',
  'subTools.edit.title': 'Fix the line',
  'subTools.edit.text': 'Words',
  'subTools.edit.start': 'Starts',
  'subTools.edit.end': 'Ends',
  'subTools.edit.startNow': 'Starts now',
  'subTools.edit.endNow': 'Ends now',
  'subTools.edit.save': 'Save',
  'subTools.edit.split': 'Split at the cursor',
  'subTools.edit.merge': 'Join with the next line',
  'subTools.edit.cancel': 'Cancel',
  'subTools.edit.hint': 'Ctrl+Enter saves, Esc cancels. Times look like 1:02.5.',
  'subTools.edit.badTime': 'Write the time like 1:02.5',
  'subTools.edit.badOrder': 'The line must end after it starts',
  'subTools.edit.empty': 'A line needs some words',
  'subTools.edit.noSplit': 'Put the cursor between two words first',
  'subTools.edit.saved': 'Line fixed',
  'subTools.edit.split.done': 'Line split in two',
  'subTools.edit.merged': 'Lines joined',
  'subTools.edit.undone': 'Fix undone',
  'subTools.edit.missing': { one: '{count} fix no longer matches this track', other: '{count} fixes no longer match this track' },
  'subTools.fixedMark': 'Fixed by you',

  'subTools.export.srt': 'Save as SRT',
  'subTools.export.vtt': 'Save as VTT',
  'subTools.export.label': 'Save the lines as a file, with your fixes and timing',
  'subTools.export.done': 'Saved as {name}',
  'subTools.export.none': 'No subtitle lines are showing.',

  'subTools.notes.show': 'With notes',
  'subTools.notes.hint': 'The track as written, with the notes like [music] that the line leaves out',
} as const;
