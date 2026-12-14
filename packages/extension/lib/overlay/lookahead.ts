/**
 * MINE-02: while a video plays, the dictionary entries a card from the next few minutes of lines would use
 * are fetched ahead, so pressing the card key finds everything ready. Fetching them also warms what the
 * background needs to save a card (the language, its meanings in the learner's language, and any
 * translated meanings AI help made), and gives the meaning key (MINE-23) the senses to cycle through at once.
 *
 * The lines' words are analysed ahead already (the overlay analyses the whole track, nearest first), the
 * AI's choice of meaning is prepared by `AiLookahead`, and the picture by `LineCapture.prepareLine`.
 */
import type { Cue, Entry, Token } from '@mitaii/engine/view';

/** How far ahead of the line showing entries are fetched. */
export const LOOKAHEAD_MS = 180_000;
/** Ids per request, so one reply stays small. */
const CHUNK = 200;

export class EntryLookahead {
  private readonly entries = new Map<number, Entry>();
  private readonly loading = new Map<number, Promise<Entry | undefined>>();
  private readonly prepared = new Set<number>();
  private busy = false;

  constructor(private readonly fetch: (ids: number[]) => Promise<Entry[]>) {}

  /** The track changed: line numbers mean something else now. */
  reset(): void {
    this.prepared.clear();
  }

  /** The entry, if fetched already. */
  get(id: number): Entry | undefined {
    return this.entries.get(id);
  }

  /** The entry, fetched now when it was not ahead of time. */
  load(id: number): Promise<Entry | undefined> {
    const known = this.entries.get(id);
    if (known) return Promise.resolve(known);
    let pending = this.loading.get(id);
    if (!pending) {
      pending = this.fetch([id]).then(
        ([entry]) => {
          this.loading.delete(id);
          if (entry) this.entries.set(id, entry);
          return entry;
        },
        (error: unknown) => {
          this.loading.delete(id);
          throw error;
        },
      );
      this.loading.set(id, pending);
    }
    return pending;
  }

  /**
   * A line is showing: fetch the entries of the words a card could be made from (`wanted`), in this line
   * and those starting within `LOOKAHEAD_MS` after it. Lines not analysed yet are taken on a later call.
   */
  async ahead(index: number, cues: readonly Cue[], tokens: readonly (Token[] | undefined)[], wanted: (line: number, token: number) => boolean): Promise<void> {
    const cue = cues[index];
    if (!cue || this.busy) return;
    const ids = new Set<number>();
    for (let i = index; i < cues.length && cues[i]!.startMs <= cue.startMs + LOOKAHEAD_MS; i++) {
      const line = tokens[i];
      if (!line || this.prepared.has(i)) continue;
      this.prepared.add(i);
      line.forEach((t, n) => {
        if (!t.isWord || !wanted(i, n)) return;
        for (const id of [t.entryIds?.[0], t.expression?.entryIds[0]]) if (id != null && !this.entries.has(id)) ids.add(id);
      });
    }
    if (!ids.size) return;
    this.busy = true;
    try {
      const list = [...ids];
      for (let at = 0; at < list.length; at += CHUNK) {
        for (const entry of await this.fetch(list.slice(at, at + CHUNK))) this.entries.set(entry.id, entry);
      }
    } catch {
      // Only a head start: the card key fetches what it needs itself.
    } finally {
      this.busy = false;
    }
  }
}
