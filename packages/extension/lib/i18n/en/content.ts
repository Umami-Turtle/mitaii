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
import { netflix } from './netflix.ts'; // W33 (SUB-41)

export const CONTENT_AREAS = { common, overlay, word, dictionary, ai, capture, errors, wordAudio, tts, kanji, ocr, bilibili, netflix } as const;

export const content = { ...common, ...overlay, ...word, ...dictionary, ...ai, ...capture, ...errors, ...wordAudio, ...tts, ...kanji, ...ocr, ...bilibili, ...netflix } as const;
