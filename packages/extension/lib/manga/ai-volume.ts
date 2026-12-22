/** W65 (AI-17): the requests that prepare a volume's bubbles with AI help, in reading order. */
import { analysed, type PreparedSenses } from '../ai/text-senses.ts';
import type { BatchJob } from '../ai/types.ts';
import { send } from '../protocol.ts';
import type { MangaVolume } from './library.ts';
import { textsOf } from './store.ts';
import { applyRubies, bubblesOf } from './volume-words.ts';

export async function volumeAiJobs(prepared: PreparedSenses, volume: Pick<MangaVolume, 'id' | 'lang' | 'direction'>, signal?: AbortSignal): Promise<BatchJob[]> {
  const bubbles = bubblesOf(await textsOf(volume.id), volume.lang, volume.direction);
  const lines = await analysed(volume.lang, bubbles.map((b) => b.text), signal);
  // (furigana choose the word, as on the page)
  const tokens = lines.map((l) => l.tokens);
  await applyRubies(tokens, bubbles, volume.lang, (lang, ids) => send({ type: 'entries', lang, ids }));
  return prepared.jobs(lines.map((l, i) => ({ text: l.text, tokens: tokens[i]! })));
}
