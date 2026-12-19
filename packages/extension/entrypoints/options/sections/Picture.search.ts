/** UX-10: the settings of Settings → Reading from the picture, for the settings search (see search/registry.ts). */
import { defineSettings } from '../search/registry.ts';

export const PICTURE_SETTINGS = defineSettings('picture', [
  { id: 'ocr.switch', label: 'ocrSettings.switch', hint: 'setup.hint.ocr', synonyms: 'setup.syn.ocr' },
  { id: 'ocr.auto', label: 'ocrSettings.auto', hint: 'ocrSettings.autoHint', synonyms: 'setup.syn.ocr', parent: 'ocr.switch' },
  { id: 'ocr.band', label: 'ocrSettings.band', hint: 'setup.hint.ocrBand', synonyms: 'setup.syn.ocr', parent: 'ocr.switch' },
  { id: 'ocr.ahead', label: 'ocrAhead.switch', hint: 'setup.hint.ocrAhead', synonyms: 'setup.syn.ocr', parent: 'ocr.switch' },
  { id: 'ocr.battery', label: 'ocrAhead.battery', hint: 'ocrAhead.batteryHint', synonyms: 'setup.syn.battery', parent: 'ocr.ahead' },
]);
