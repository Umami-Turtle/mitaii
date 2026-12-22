/**
 * The English interface texts: the source every other language translates. One file per area,
 * keys prefixed with the area, so areas can be converted and translated independently.
 */
import { whatNext } from './whatNext.ts'; // W73
import { grammarLens, grammarLensPages } from './grammarLens.ts'; // W73
import { listeningCheck } from './listeningCheck.ts'; // W73
import { cardLayout } from './cardLayout.ts'; // W73
import { handsFree } from './handsFree.ts'; // W73
import { levelLists } from './levelLists.ts'; // W73
import { writingCard } from './writingCard.ts'; // W73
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
import { player } from './player.ts'; // W24 (MINE-07)
import { clipAdjust } from './clipAdjust.ts';
import { removals } from './removals.ts';
import { kanji } from './kanji.ts'; // W25 (DICT-04)
import { voiceRows } from './voiceRows.ts'; // W28
import { netflix } from './netflix.ts'; // W33 (SUB-41)
import { ocr } from './ocr.ts'; // W31
import { ocrSettings } from './ocrSettings.ts'; // W31
import { bilibili } from './bilibili.ts'; // W30 (SUB-43)
import { subs } from './subs.ts'; // W34
import { know } from './know.ts'; // W35
import { progress } from './progress.ts'; // W35
import { cards } from './cards.ts'; // W36
import { mined } from './mined.ts'; // W36
import { langDetails } from './langDetails.ts'; // W37
import { ocrAhead } from './ocrAhead.ts'; // W39
import { setup } from './setup.ts'; // W47
import { coach } from './coach.ts'; // W47
import { seedReasons } from './seedReasons.ts'; // W47
import { watchTools } from './watchTools.ts'; // W44
import { watchToolsPages } from './watchToolsPages.ts'; // W44
import { reader } from './reader.ts'; // W46
import { dictPanel } from './dictPanel.ts'; // W45
import { dictPage } from './dictPage.ts'; // W45
import { mining } from './mining.ts'; // W51
import { miningContent } from './miningContent.ts'; // W51
import { practiceContent } from './practiceContent.ts'; // W64
import { subTools } from './subTools.ts'; // W53
import { subToolsPages } from './subToolsPages.ts'; // W53
import { moment } from './moment.ts'; // W53 (PLAT-24)
import { scheduling } from './scheduling.ts'; // W50
import { manga } from './manga.ts'; // W48
import { readerTools } from './readerTools.ts'; // W52
import { mangaOcr } from './mangaOcr.ts'; // W49
import { mangaMore } from './mangaMore.ts'; // W59
import { aiTools } from './aiTools.ts'; // W58
import { aiToolsPages } from './aiToolsPages.ts'; // W58
import { library } from './library.ts'; // W55
import { libraryPanel } from './libraryPanel.ts'; // W55
import { depth } from './depth.ts'; // W57
import { cjk } from './cjk.ts'; // W61
import { cjkWords } from './cjkWords.ts'; // W61
import { german } from './german.ts'; // W60
import { grammar } from './grammar.ts'; // W62
import { character } from './character.ts'; // W57
import { knowing } from './knowing.ts'; // W54
import { knowingPages } from './knowingPages.ts'; // W54
import { langs } from './langs.ts'; // W56
import { watchMore } from './watchMore.ts'; // W63
import { watchMorePages } from './watchMorePages.ts'; // W63
import { practice } from './practice.ts'; // W64
import { readMore } from './readMore.ts'; // W65
import { aiWriting } from './aiWriting.ts'; // W72
import { report } from './report.ts'; // W75
import { desktop } from './desktop.ts'; // W84
import { comfort } from './comfort.ts'; // W70
import { comfortPages } from './comfortPages.ts'; // W70
import { sites } from './sites.ts'; // W71
import { sitesPages } from './sitesPages.ts'; // W71
import { dataSync } from './dataSync.ts'; // W74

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
  player,
  clipAdjust,
  removals,
  kanji,
  voiceRows,
  netflix,
  ocr,
  ocrSettings,
  bilibili,
  subs, // W34
  know,
  progress,
  cards, // W36
  mined, // W36
  langDetails, // W37
  ocrAhead, // W39
  setup, // W47
  coach, // W47
  seedReasons, // W47
  watchTools, // W44
  watchToolsPages, // W44
  reader, // W46
  dictPanel, // W45
  dictPage, // W45
  mining, // W51
  miningContent, // W51
  practiceContent, // W64
  subTools, // W53
  subToolsPages, // W53
  moment, // W53
  scheduling, // W50
  manga, // W48
  readerTools, // W52
  mangaOcr, // W49
  mangaMore, // W59
  aiTools, // W58
  aiToolsPages, // W58
  library, // W55
  libraryPanel, // W55
  depth, // W57
  cjk, // W61
  cjkWords, // W61
  german, // W60
  grammar, // W62
  character, // W57
  knowing, // W54
  knowingPages, // W54
  langs, // W56
  watchMore, // W63
  watchMorePages, // W63
  practice, // W64
  readMore, // W65
  aiWriting, // W72
  report, // W75
  desktop, // W84
  whatNext, // W73
  grammarLens, // W73
  grammarLensPages, // W73
  listeningCheck, // W73
  cardLayout, // W73
  handsFree, // W73
  levelLists, // W73
  writingCard, // W73
  comfort, // W70
  comfortPages, // W70
  sites, // W71
  sitesPages, // W71
  dataSync, // W74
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
  ...player,
  ...clipAdjust,
  ...removals,
  ...kanji,
  ...voiceRows,
  ...netflix,
  ...ocr,
  ...ocrSettings,
  ...bilibili,
  ...subs, // W34
  ...know,
  ...progress,
  ...cards, // W36
  ...mined, // W36
  ...langDetails, // W37
  ...ocrAhead, // W39
  ...setup, // W47
  ...coach, // W47
  ...seedReasons, // W47
  ...watchTools, // W44
  ...watchToolsPages, // W44
  ...reader, // W46
  ...dictPanel, // W45
  ...dictPage, // W45
  ...mining, // W51
  ...miningContent, // W51
  ...practiceContent, // W64
  ...subTools, // W53
  ...subToolsPages, // W53
  ...moment, // W53
  ...scheduling, // W50
  ...manga, // W48
  ...readerTools, // W52
  ...mangaOcr, // W49
  ...mangaMore, // W59
  ...aiTools, // W58
  ...aiToolsPages, // W58
  ...library, // W55
  ...libraryPanel, // W55
  ...depth, // W57
  ...cjk, // W61
  ...cjkWords, // W61
  ...german, // W60
  ...grammar, // W62
  ...character, // W57
  ...knowing, // W54
  ...knowingPages, // W54
  ...langs, // W56
  ...watchMore, // W63
  ...watchMorePages, // W63
  ...practice, // W64
  ...readMore, // W65
  ...aiWriting, // W72
  ...report, // W75
  ...desktop, // W84
  ...whatNext, // W73
  ...grammarLens, // W73
  ...grammarLensPages, // W73
  ...listeningCheck, // W73
  ...cardLayout, // W73
  ...handsFree, // W73
  ...levelLists, // W73
  ...writingCard, // W73
  ...comfort, // W70
  ...comfortPages, // W70
  ...sites, // W71
  ...sitesPages, // W71
  ...dataSync, // W74
} as const;

