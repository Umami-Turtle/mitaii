/** Background handler for the `ai:*` messages (see `types.ts` for each one). */
import { setGlossTranslator } from '../gloss-language.ts';
import { recordsOf } from '../knowledge/progress.ts';
import type { ModuleHandler } from '../modules/types.ts';
import { cachedGlossTranslator } from './gloss-translator.ts';
import { accuracy, checkSentence, clearCache, estimate, explain, followUp, literal, senses, setKnownWordCounter, spend, status, test, thread, translateGloss, translateLines } from './service.ts';
import type { AiRequest } from './types.ts';
import { handleWriting, setLearningWords } from './writing-service.ts'; // W72
import { learningWords } from './learning-words.ts'; // W72

// Meanings the learner had AI translate (LANG-04) are shown translated wherever entries are read.
setGlossTranslator(cachedGlossTranslator);
// W58 (AI-09): "match my level" counts the words of the language the learner knows.
setKnownWordCounter(async (lang) => (await recordsOf(lang, (r) => r.state === 'known')).length);

// W72: the words the tutor slips in and the journal offers.
setLearningWords(learningWords);

export const aiHandler: ModuleHandler = (message) => {
  const request = message as unknown as AiRequest;
  switch (request.type) {
    case 'ai:senses':
      return senses(request);
    case 'ai:explain':
      return explain(request);
    case 'ai:translateGloss':
      return translateGloss(request);
    case 'ai:status':
      return status();
    case 'ai:test':
      return test();
    case 'ai:clearCache':
      return clearCache();
    // W58
    case 'ai:ask':
      return followUp(request);
    case 'ai:thread':
      return thread(request);
    case 'ai:translateLines':
      return translateLines(request);
    case 'ai:literal':
      return literal(request);
    case 'ai:estimate':
      return estimate(request);
    case 'ai:spend':
      return spend();
    case 'ai:accuracy':
      return accuracy();
    // W64 (OUT-01)
    case 'ai:checkSentence':
      return checkSentence(request);
    default:
      return handleWriting(request); // W72
  }
};
