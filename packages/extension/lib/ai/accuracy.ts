/**
 * W58 (AI-10): how often the learner corrects the meaning AI help chose for a word, measured from day
 * one, per language, service and model. Mining without a confirmation step only works if that choice
 * is right about 95 % of the time; this is how we find out.
 *
 * A card made with the AI's choice carries it (`Card.aiPick`). It counts as changed, once per card, when
 * the learner:
 * - picks another meaning with the meaning key before saving (N) or after saving (V): `key`;
 * - picks another meaning on the review page or in the inbox: `picker`;
 * - edits the card's meaning: `edit`.
 *
 * Kept in `storage.local` (`aiAccuracy`) as running counts, so deleting cards does not rewrite history.
 * Nothing leaves the computer: the settings show it and it can be saved as a file, and it travels with
 * backups.
 */
import { browser } from 'wxt/browser';
import type { AccuracyRow, AiPick, ProviderId } from './types.ts';

export const ACCURACY_KEY = 'aiAccuracy';
type Way = 'key' | 'picker' | 'edit';

interface AccuracyStore {
  /** By `${lang}\u0000${provider}\u0000${model}`. */
  rows: Record<string, AccuracyRow>;
}

async function load(): Promise<AccuracyStore> {
  const stored = (await browser.storage.local.get(ACCURACY_KEY))[ACCURACY_KEY] as Partial<AccuracyStore> | undefined;
  return { rows: stored?.rows && typeof stored.rows === 'object' ? stored.rows : {} };
}

let writing: Promise<unknown> = Promise.resolve();

function change(lang: string, pick: Pick<AiPick, 'provider' | 'model'>, edit: (row: AccuracyRow) => void, now = Date.now()): Promise<void> {
  const run = writing.then(async () => {
    const store = await load();
    const provider = pick.provider ?? 'unknown';
    const model = pick.model ?? 'unknown';
    const key = `${lang}\u0000${provider}\u0000${model}`;
    const row = (store.rows[key] ??= { lang, provider, model, cards: 0, changed: 0, ways: { key: 0, picker: 0, edit: 0 }, since: now });
    edit(row);
    await browser.storage.local.set({ [ACCURACY_KEY]: store });
  });
  writing = run.catch(() => {});
  return run;
}

/**
 * The AI's pick for a card about to be made: kept on the card, and marked changed when the learner
 * picked another meaning with the meaning key before saving. Undefined when there was no AI pick for
 * the saved entry.
 */
export function pickForCard(
  aiPick: { entryId: number; sense: number; provider?: ProviderId; model?: string } | undefined,
  saved: { entryId?: number; sense?: number },
): AiPick | undefined {
  if (!aiPick || !Number.isInteger(aiPick.entryId) || aiPick.entryId < 0 || !Number.isInteger(aiPick.sense) || aiPick.sense < 0) return undefined;
  const pick: AiPick = { entryId: aiPick.entryId, sense: aiPick.sense, ...(aiPick.provider && { provider: aiPick.provider }), ...(aiPick.model && { model: aiPick.model }) };
  if (saved.entryId !== aiPick.entryId || (saved.sense !== undefined && saved.sense !== aiPick.sense)) pick.changed = 'key';
  return pick;
}

/** Count a card made with the AI's pick (and, when the learner changed it before saving, the change). */
export function noteCardWithPick(lang: string, pick: AiPick, now = Date.now()): Promise<void> {
  return change(
    lang,
    pick,
    (row) => {
      row.cards++;
      if (pick.changed) {
        row.changed++;
        row.ways[pick.changed]++;
      }
    },
    now,
  );
}

/**
 * The card's pick after the learner chose meaning `sense` (or edited the meaning: `sense` undefined):
 * marked changed when it differs from the AI's and was not counted yet. Returns the fields to save, or
 * nothing to change.
 */
export function markChange(card: { aiPick?: AiPick }, sense: number | undefined, way: Way): { aiPick: AiPick } | Record<string, never> {
  const pick = card.aiPick;
  if (!pick || pick.changed) return {};
  if (sense !== undefined && sense === pick.sense) return {};
  return { aiPick: { ...pick, changed: way } };
}

/** Count a change of meaning, if the card's pick just became changed. */
export function noteChange(lang: string, before: { aiPick?: AiPick }, after: { aiPick?: AiPick }, now = Date.now()): Promise<void> {
  const way = after.aiPick?.changed;
  if (!way || before.aiPick?.changed || !after.aiPick) return Promise.resolve();
  return change(
    lang,
    after.aiPick,
    (row) => {
      row.changed++;
      row.ways[way]++;
    },
    now,
  );
}

export async function loadAccuracy(): Promise<AccuracyRow[]> {
  await writing;
  return Object.values((await load()).rows).sort((a, b) => a.lang.localeCompare(b.lang) || b.cards - a.cards || a.model.localeCompare(b.model));
}

const cell = (v: string | number) => {
  const s = String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** The counts as a CSV file (one row per language, service and model). */
export function accuracyCsv(rows: AccuracyRow[]): string {
  const head = ['language', 'service', 'model', 'cards_with_ai_meaning', 'changed', 'changed_share', 'by_meaning_key', 'by_review_picker', 'by_editing', 'counting_since'];
  const body = rows.map((r) =>
    [r.lang, r.provider, r.model, r.cards, r.changed, r.cards ? (r.changed / r.cards).toFixed(4) : '', r.ways.key, r.ways.picker, r.ways.edit, new Date(r.since).toISOString().slice(0, 10)].map(cell).join(','),
  );
  return [head.join(','), ...body].join('\n') + '\n';
}

// ----- backups (snapshot extras) -----

export async function dumpAccuracy(): Promise<AccuracyStore> {
  await writing;
  return load();
}

export async function restoreAccuracy(data: unknown): Promise<number> {
  const rows = (data as Partial<AccuracyStore> | undefined)?.rows;
  if (!rows || typeof rows !== 'object') return 0;
  await browser.storage.local.set({ [ACCURACY_KEY]: { rows } });
  return Object.keys(rows).length;
}
