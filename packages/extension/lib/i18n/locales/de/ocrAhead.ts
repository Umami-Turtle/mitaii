/** W39 (SUB-44): reading the picture ahead of playback. */
import type { ocrAhead as en } from '../../en/ocrAhead.ts';
import type { Translation } from '../../types.ts';

export const ocrAhead: Translation<typeof en> = {
  'ocrAhead.switch': 'Vorauslesen',
  'ocrAhead.hint': 'Liest die nächsten Minuten des Videos, bevor sie laufen, damit jede Zeile genau dann erscheint, wenn sie gezeigt wird. Dafür wird das Video ein zweites Mal entschlüsselt, solange es etwas zu lesen gibt; das braucht eine Weile mehr Rechenleistung. Videos, die sich nicht vorauslesen lassen, werden beim Abspielen gelesen.',
  'ocrAhead.battery': 'Auch im Akkubetrieb',
  'ocrAhead.batteryHint': 'Aus: Ein Laptop im Akkubetrieb liest nur beim Abspielen.',
};
