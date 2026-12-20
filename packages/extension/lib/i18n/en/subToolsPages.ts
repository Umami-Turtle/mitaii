/**
 * Wave 10 (W53): the subtitle toolbox in the subtitle manager: the learner's fixes and the saved track
 * (SUB-70, SUB-71), tidying lines (SUB-73, next to W34's clean-up switches), skipping quiet parts
 * (SUB-24), the map of hard parts (SUB-15), lines top to bottom (SUB-26) and machine-made lines (ACQ-08).
 */
export const subToolsPages = {
  'subToolsPages.heading': 'Your fixes and watching tools',
  'subToolsPages.fixes': { one: 'You fixed {count} line of this video.', other: 'You fixed {count} lines of this video.' },
  'subToolsPages.noFixes': 'No lines fixed in this video. Fix one from the transcript (✎) or with {key} while it shows.',
  'subToolsPages.missing': { one: '{count} fix no longer matches the track showing.', other: '{count} fixes no longer match the track showing.' },
  'subToolsPages.undo': 'Undo the last fix',
  'subToolsPages.clear': 'Remove all fixes',
  'subToolsPages.save': 'Save the lines',
  'subToolsPages.saveNote': 'With your fixes, and moved by the timing set here, so the file plays in step with this video.',
  'subToolsPages.srt': 'SRT',
  'subToolsPages.vtt': 'WebVTT',
  'subToolsPages.saved': 'Saved as {name}',
  'subToolsPages.machine': 'Machine-made',

  'subToolsPages.silences': 'Skip quiet parts between lines',
  'subToolsPages.silences.off': 'Only with the key',
  'subToolsPages.silences.rewatch': 'When watching again',
  'subToolsPages.silences.always': 'Always',
  'subToolsPages.silences.how': 'How',
  'subToolsPages.silences.skip': 'Jump to the next line',
  'subToolsPages.silences.fast': 'Play fast',
  'subToolsPages.silences.gap': 'Quiet for at least',
  'subToolsPages.silences.note': 'Music and lines that are only a sound count as quiet. {key} switches it for the video playing.',
  'subToolsPages.seconds': 'seconds',
  'subToolsPages.silences.shorter': 'A second less',
  'subToolsPages.silences.longer': 'A second more',
  'subToolsPages.map': 'Show where the hard parts are (a thin strip above the line and in the transcript)',
  'subToolsPages.doubtful': 'Shade words speech recognition wasn’t sure of',
  'subToolsPages.notes': 'Transcript can show the notes the line leaves out',
  'subToolsPages.vertical': 'Japanese and Chinese lines top to bottom',
  'subToolsPages.verticalNote': '{key} switches it while watching.',
} as const;
