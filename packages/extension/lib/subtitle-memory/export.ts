/** W34: what "Your data" exports of the subtitle memory: every title and file remembered, without the subtitle text. */
import { listMemory, type RememberedTitle } from './store.ts';

export async function exportSubtitleMemory(): Promise<{ format: 'mitaii-subtitle-memory'; version: 1; titles: RememberedTitle[]; files: unknown[] }> {
  const { titles, files } = await listMemory();
  return { format: 'mitaii-subtitle-memory', version: 1, titles, files };
}
