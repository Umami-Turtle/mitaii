/** W47 (ONB-09): the coach marks over the video (lib/coach). A content-script area (see content.ts). */
export const coach = {
  'coach.label': 'Tip',
  'coach.announce': 'Tip: {text}',
  'coach.hover': 'Point at a word to see what it means. Click it to keep it open.',
  'coach.save': 'Press {key} to save this word as a flashcard, with the line it came from.',
  'coach.lines': '{play} plays and pauses. {prev} and {next} go to the previous and next line.',
  'coach.hide': 'Press {key} to hide the line and listen first. Press it again to see it.',
  'coach.keys': 'Press {key} to see all the keys.',
  'coach.gotIt': 'Got it',
  'coach.noMore': 'No more tips',
} as const;
