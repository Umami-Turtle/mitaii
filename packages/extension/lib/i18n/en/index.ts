/**
 * The English interface texts: the source every other language translates. One file per area,
 * keys prefixed with the area, so areas can be converted and translated independently.
 */
import { common } from './common.ts';
import { data } from './data.ts';
import { review } from './review.ts';
import { settings } from './settings.ts';
import { subtitles } from './subtitles.ts';
// W12 (pages)
import { popup } from './popup.ts';
import { onboarding } from './onboarding.ts';
import { primer } from './primer.ts';
import { watching } from './watching.ts';
import { dictionariesSettings } from './dictionariesSettings.ts';
import { glossLanguage } from './glossLanguage.ts';
import { tiers } from './tiers.ts';
// W13 (inside video pages)
import { overlay } from './overlay.ts';
import { word } from './word.ts';
import { dictionary } from './dictionary.ts';
import { ai } from './ai.ts';
import { capture } from './capture.ts';
import { errors } from './errors.ts';
import { wordAudio } from './wordAudio.ts';
import { tts } from './tts.ts';
import { ttsVoices } from './ttsVoices.ts';

/** Each area on its own (the translation files mirror these). One line per area. */
export const EN_AREAS = {
  common,
  review,
  subtitles,
  data,
  settings,
  popup,
  onboarding,
  primer,
  watching,
  dictionariesSettings,
  glossLanguage,
  tiers,
  overlay,
  word,
  dictionary,
  ai,
  capture,
  errors,
  wordAudio,
  tts,
  ttsVoices,
} as const;

export const en = {
  ...common,
  ...review,
  ...subtitles,
  ...data,
  ...settings,
  ...popup,
  ...onboarding,
  ...primer,
  ...watching,
  ...dictionariesSettings,
  ...glossLanguage,
  ...tiers,
  ...overlay,
  ...word,
  ...dictionary,
  ...ai,
  ...capture,
  ...errors,
  ...wordAudio,
  ...tts,
  ...ttsVoices,
} as const;

