/**
 * For pages and content scripts: send an `ai:*` message and get its typed answer.
 *
 *   const answer = await callAi({ type: 'ai:explain', lang, lines, line: index });
 *   if (answer.state === 'ok') show(answer.explanation);
 */
import { callModule } from '../modules/types.ts';
import type { AiRequest, AiResponses } from './types.ts';

export function callAi<R extends AiRequest>(request: R): Promise<AiResponses[R['type']]> {
  return callModule<AiResponses[R['type']]>(request as unknown as Parameters<typeof callModule>[0]);
}

/**
 * Label shown next to anything AI produced, so it is never mistaken for the dictionary. The shown
 * label is `t('ai.label')`; this English one stays for code that needs a fixed value.
 */
export const AI_LABEL = 'AI';
/**
 * Stored as a tag on meanings AI translated (gloss-translator.ts), so it is data and never
 * translated; the label shown for it is `t('ai.translationLabel')`.
 */
export const AI_TRANSLATION_LABEL = 'AI translation';
