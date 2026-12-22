/**
 * W70: background messages of the comfort settings (`comfort:*`), listed in lib/modules/index.ts.
 * - `comfort:font` (UX-12): the bundled easy-to-read font's files, for pages that may not load them.
 * - `comfort:ear` (SUB-09): how likely the learner is to catch each of these words by ear, 0–1.
 */
import { knowledgeFor } from '../db.ts';
import { easyFontBytes } from '../easy-font.ts';
import { earEstimate } from '../knowledge/listening.ts';
import { engineReady } from '../languages.ts';
import type { ModuleHandler } from '../modules/types.ts';

export type ComfortMessage = { type: 'comfort:font' } | { type: 'comfort:ear'; lang: string; keys: string[] };

async function ear(lang: string, keys: string[]): Promise<Record<string, number>> {
  const [records] = await Promise.all([knowledgeFor(lang, keys), engineReady()]);
  return Object.fromEntries(keys.map((k) => { const r = records.get(k); return [k, r ? earEstimate(r) : 0]; }));
}

export const comfortHandler: ModuleHandler = (raw) => {
  const message = raw as ComfortMessage;
  if (message.type === 'comfort:font') return easyFontBytes();
  if (message.type === 'comfort:ear') return ear(message.lang, message.keys);
  return undefined;
};
