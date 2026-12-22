/** UX-10: the settings of Settings → Watching, for the settings search (see search/registry.ts). */
import { defineSettings } from '../search/registry.ts';

export const GENERAL_SETTINGS = defineSettings('general', [
  { id: 'watching.mode', label: 'watching.mode', hint: 'setup.hint.mode', synonyms: 'setup.syn.mode' },
  { id: 'watching.autoPause', label: 'watching.autoPause', hint: 'watching.autoPauseHint', synonyms: 'setup.syn.autoPause' },
  { id: 'watching.hoverPause', label: 'watching.hoverPause', hint: 'setup.hint.hoverPause', synonyms: 'setup.syn.hoverPause' },
  { id: 'watching.sweep', label: 'watching.sweep', hint: 'watching.sweepHint', synonyms: 'setup.syn.sweep' },
  { id: 'watching.hoverDelay', label: 'watching.hoverDelay', hint: 'setup.hint.hoverDelay', synonyms: 'setup.syn.hoverDelay' },
  { id: 'watchTools.clickOnly', label: 'watchToolsPages.clickOnly', hint: 'watchToolsPages.clickOnlyHint', synonyms: 'watchToolsPages.syn.clickOnly' }, // W44 (UX-05)
  { id: 'watchTools.listenFirst', label: 'watchToolsPages.listenFirst', hint: 'watchToolsPages.listenFirstShort', synonyms: 'watchToolsPages.syn.listenFirst' }, // W44 (SUB-08)
  { id: 'practice.guessWatching', label: 'practice.settings.guessWatching', hint: 'practice.settings.guessWatchingShort', synonyms: 'practice.syn.guess' }, // W64 (DICT-13)
  { id: 'comfort.slowDense', label: 'comfortPages.slowDense', hint: 'comfortPages.slowDenseHint', synonyms: 'comfortPages.syn.slowDense' }, // W70 (SUB-19)
  { id: 'comfort.hideKnown', label: 'comfortPages.hideKnown', hint: 'comfortPages.hideKnownShort', synonyms: 'comfortPages.syn.hideKnown' }, // W70 (SUB-09)
  { id: 'watching.rewindAfter', label: 'watching.rewindAfter', hint: 'setup.hint.rewindAfter', synonyms: 'setup.syn.rewindAfter' },
  { id: 'watching.slowRate', label: 'watching.slowRate', hint: 'setup.hint.slowRate', synonyms: 'setup.syn.slowRate' },
  { id: 'perLang.scope', label: 'setup.perLang.scope', hint: 'setup.perLang.scopeHint', synonyms: 'setup.syn.perLang' },
  { id: 'watching.readings', label: 'watching.readings', hint: 'watching.readingsHint', synonyms: 'setup.syn.readings' },
  { id: 'watching.chineseReading', label: 'watching.chineseReading', hint: 'watching.chineseReadingHint', synonyms: 'setup.syn.chineseReading', parent: 'watching.readings' },
  { id: 'watching.blurTranslation', label: 'watching.blurTranslation', hint: 'setup.hint.blurTranslation', synonyms: 'setup.syn.blurTranslation' },
  { id: 'watching.gender', label: 'watching.gender', hint: 'watching.genderHint', synonyms: 'setup.syn.gender' },
  { id: 'langDetails.toneColours', label: 'langDetails.toneColours', hint: 'langDetails.toneColoursHint', synonyms: 'setup.syn.tones' },
  { id: 'langDetails.toneChanges', label: 'langDetails.toneChanges', hint: 'langDetails.toneChangesHint', synonyms: 'setup.syn.tones' },
  { id: 'grammar.marks', label: 'grammar.marks', hint: 'grammar.marksHint', synonyms: 'grammar.marksSyn' }, // W62 (LANG-09, LANG-69)
  { id: 'depth.spacing', label: 'depth.spacing', hint: 'depth.spacingHint', synonyms: 'depth.spacingSyn' }, // W57 (LANG-54)
  { id: 'watching.panels', label: 'watching.panels', hint: 'setup.hint.panels', synonyms: 'setup.syn.panels' },
  { id: 'comfort.panelText', label: 'comfortPages.panelText', hint: 'comfortPages.panelTextHint', synonyms: 'comfortPages.syn.panelText' }, // W70 (UX-04)
  { id: 'watching.font', label: 'watching.font', hint: 'setup.hint.font', synonyms: 'setup.syn.font' },
  // W70 (UX-13): shown once a language is chosen
  { id: 'comfort.lang.font', label: 'comfortPages.lang.font', hint: 'comfortPages.lang.fontHint', synonyms: 'comfortPages.syn.language', parent: 'perLang.scope' },
  { id: 'comfort.lang.fontName', label: 'comfortPages.lang.fontName', hint: 'comfortPages.lang.fontNameHint', synonyms: 'comfortPages.syn.language', parent: 'perLang.scope' },
  { id: 'comfort.lang.size', label: 'comfortPages.lang.size', hint: 'comfortPages.lang.sizeHint', synonyms: 'comfortPages.syn.language', parent: 'perLang.scope' },
  { id: 'comfort.lang.autoPause', label: 'comfortPages.lang.autoPause', hint: 'watching.autoPauseHint', synonyms: 'setup.syn.autoPause', parent: 'perLang.scope' },
  { id: 'comfort.lang.hoverDelay', label: 'comfortPages.lang.hoverDelay', hint: 'setup.hint.hoverDelay', synonyms: 'setup.syn.hoverDelay', parent: 'perLang.scope' },
  { id: 'watching.outline', label: 'watching.outline', hint: 'setup.hint.outline', synonyms: 'setup.syn.outline' },
  { id: 'watching.translationScale', label: 'watching.translationScale', hint: 'setup.hint.translationScale', synonyms: 'setup.syn.translationScale' },
  { id: 'watching.monochrome', label: 'watching.monochrome', hint: 'watching.monochromeHint', synonyms: 'setup.syn.monochrome' },
  { id: 'watching.colour.fresh', label: 'watching.colour.fresh', hint: 'setup.hint.colourFresh', synonyms: 'setup.syn.colours', parent: 'watching.monochrome' },
  { id: 'watching.colour.learning', label: 'watching.colour.learning', hint: 'setup.hint.colourLearning', synonyms: 'setup.syn.colours', parent: 'watching.monochrome' },
  { id: 'i18n.language', label: 'i18n.setting.label', hint: 'i18n.setting.description', synonyms: 'setup.syn.interfaceLanguage' },
  { id: 'gloss.language', label: 'gloss.label', hint: 'gloss.description', synonyms: 'setup.syn.glossLanguage' },
  { id: 'gloss.monolingual', label: 'gloss.monolingualLabel', hint: 'gloss.monolingualDescription', synonyms: 'setup.syn.monolingual' },
  { id: 'watching.audio', label: 'watching.audio', hint: 'watching.audioHint', synonyms: 'setup.syn.cardAudio' },
  { id: 'watching.normalise', label: 'watching.normalise', hint: 'setup.hint.normalise', synonyms: 'setup.syn.normalise', parent: 'watching.audio' },
  { id: 'watching.tap', label: 'watching.tap', hint: 'watching.tapHint', synonyms: 'setup.syn.tap', parent: 'watching.audio' },
  { id: 'watching.shortcuts', label: 'watching.shortcuts', hint: 'watching.shortcutsNote', synonyms: 'setup.syn.shortcuts' },
  { id: 'watching.siteSwitches', label: 'watching.siteSwitches', hint: 'watching.siteSwitchesNote', synonyms: 'setup.syn.siteSwitches' },
  { id: 'coach.again', label: 'setup.tips.again', hint: 'setup.tips.againHint', synonyms: 'setup.syn.tips' },
]);
