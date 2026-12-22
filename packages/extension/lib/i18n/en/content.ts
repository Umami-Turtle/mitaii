/**
 * The areas shown inside web pages by the content scripts (the subtitle overlay, the word popup, the
 * page lookup), and by modules both content scripts and pages use. `core.ts` always bundles these;
 * the rest of English comes with `index.ts`. A content script gets another language's texts for
 * exactly these keys from the background (`lib/overlay/i18n.ts`).
 */
import { ai } from './ai.ts';
import { capture } from './capture.ts';
import { common } from './common.ts';
import { dictionary } from './dictionary.ts';
import { errors } from './errors.ts';
import { overlay } from './overlay.ts';
import { word } from './word.ts';
import { wordAudio } from './wordAudio.ts';
import { tts } from './tts.ts';
import { kanji } from './kanji.ts';
import { ocr } from './ocr.ts'; // W31
import { bilibili } from './bilibili.ts'; // W30 (SUB-43)
import { subs } from './subs.ts'; // W34
import { netflix } from './netflix.ts'; // W33 (SUB-41)
import { know } from './know.ts'; // W35
import { mined } from './mined.ts'; // W36 (MINE-24)
import { langDetails } from './langDetails.ts'; // W37
import { coach } from './coach.ts'; // W47 (ONB-09)
import { seedReasons } from './seedReasons.ts'; // W47 (ONB-08, ONB-11)
import { watchTools } from './watchTools.ts'; // W44
import { dictPanel } from './dictPanel.ts'; // W45
import { miningContent } from './miningContent.ts'; // W51
import { subTools } from './subTools.ts'; // W53
import { libraryPanel } from './libraryPanel.ts'; // W55 (DICT-08, DICT-11)
import { knowing } from './knowing.ts'; // W54
import { depth } from './depth.ts'; // W57
import { german } from './german.ts'; // W60
import { cjkWords } from './cjkWords.ts'; // W61
import { grammar } from './grammar.ts'; // W62
import { watchMore } from './watchMore.ts'; // W63
import { sites } from './sites.ts'; // W71
import { practiceContent } from './practiceContent.ts'; // W64 (DICT-13)
import { aiTools } from './aiTools.ts'; // W58 (AI-06, AI-07, AI-08, AI-14, AI-15)
import { comfort } from './comfort.ts'; // W70
import { grammarLens } from './grammarLens.ts'; // W73 (KNOW-17)

export const CONTENT_AREAS = { common, overlay, word, dictionary, ai, capture, errors, wordAudio, tts, kanji, ocr, bilibili, netflix, know, subs, mined, langDetails, watchTools, coach, seedReasons, dictPanel, miningContent, subTools, libraryPanel, depth, knowing, aiTools, watchMore, practiceContent, german, cjkWords, grammar, comfort, sites, grammarLens } as const;

export const content = { ...common, ...overlay, ...word, ...dictionary, ...ai, ...capture, ...errors, ...wordAudio, ...tts, ...kanji, ...ocr, ...bilibili, ...netflix, ...know, ...subs, ...mined, ...langDetails, ...watchTools, ...coach, ...seedReasons, ...dictPanel, ...miningContent, ...subTools, ...libraryPanel, ...depth, ...knowing, ...aiTools, ...watchMore, ...practiceContent, ...german, ...cjkWords, ...grammar, ...comfort, ...sites, ...grammarLens } as const;
