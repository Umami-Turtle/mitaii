/** W39 (SUB-44): reading the picture ahead of playback, in Settings → Reading from the picture (lib/ocr/ahead). */
export const ocrAhead = {
  'ocrAhead.switch': 'Read ahead of playback',
  'ocrAhead.hint': 'Reads the next minutes of the video before they play, so each line appears the moment it is shown. It decodes the video a second time while there is something left to read, which uses more computer power for a while. Videos that can’t be read ahead are read as they play.',
  'ocrAhead.battery': 'Also on battery power',
  'ocrAhead.batteryHint': 'Off: a laptop on its battery reads only as the video plays.',
} as const;
