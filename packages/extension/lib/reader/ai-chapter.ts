/** W65 (AI-17): the requests that prepare one chapter with AI help. */
import type { PreparedSenses } from '../ai/text-senses.ts';
import { analysed } from '../ai/text-senses.ts';
import type { BatchJob } from '../ai/types.ts';
import { chapterTexts } from './analysis.ts';
import { getChapter } from './store.ts';

export async function chapterJobs(prepared: PreparedSenses, lang: string, doc: string, chapter: number, signal?: AbortSignal): Promise<BatchJob[]> {
  const texts = chapterTexts((await getChapter(doc, chapter)) ?? '').filter((t) => t.trim());
  return prepared.jobs(await analysed(lang, texts, signal));
}
