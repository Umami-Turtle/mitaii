/** Background handler for the `ai:*` messages (see `types.ts` for each one). */
import { setGlossTranslator } from '../gloss-language.ts';
import type { ModuleHandler } from '../modules/types.ts';
import { cachedGlossTranslator } from './gloss-translator.ts';
import { clearCache, explain, senses, status, test, translateGloss } from './service.ts';
import type { AiRequest } from './types.ts';

// Meanings the learner had AI translate (LANG-04) are shown translated wherever entries are read.
setGlossTranslator(cachedGlossTranslator);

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
    default:
      return undefined;
  }
};
