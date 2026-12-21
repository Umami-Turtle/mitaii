/**
 * W57: the facts behind governed cases (LANG-24) and pitch accent (LANG-34), without any drawing, so the
 * background (cards are made there) can use them. `depth.ts` draws them in the word popup.
 */
import type { Entry } from '@mitaii/engine/view';
import { t } from '../i18n/core.ts';

/** The prefix of a governed-case tag in a sense's tags. */
export const GOV_PREFIX = 'gov:';

/** Facts this module shows, so the panel's list of other facts leaves them out. */
export const DEPTH_FACTS = ['accent'] as const;

type Case = 'acc' | 'dat' | 'gen';
const CASES: readonly string[] = ['acc', 'dat', 'gen'];

/** The governed-case codes among a sense's tags, in the order given. */
export function governs(tags: readonly string[] | undefined): string[] {
  return (tags ?? []).filter((x) => x.startsWith(GOV_PREFIX)).map((x) => x.slice(GOV_PREFIX.length));
}

/** A sense's tags without the governed-case codes (they are shown on their own). */
export function withoutGoverns(tags: readonly string[]): string[] {
  return tags.filter((x) => !x.startsWith(GOV_PREFIX));
}

const caseName = (c: Case, long: boolean) => t(long ? `depth.case.${c}` : `depth.case.${c}.short`);

/**
 * One code in the learner's language: "+ acc." (short) or "+ accusative" (long), "auf + acc.",
 * "sich", "sich (dat.)", "auf". Returns the German part apart, so it can carry `lang="de"`.
 */
export function governsParts(code: string, long = false): { de?: string; text: string } {
  if (code === 'refl') return { de: 'sich', text: '' };
  if (code === 'refl-dat') return { de: 'sich', text: ` (${caseName('dat', long)})` };
  if (CASES.includes(code)) return { text: `+ ${caseName(code as Case, long)}` };
  const [prep, c] = code.split('+');
  if (prep && c && CASES.includes(c)) return { de: prep, text: ` + ${caseName(c as Case, long)}` };
  return { de: code, text: '' };
}

/** The codes as plain text: "auf + acc. · + dat.". */
export function governsText(codes: readonly string[], long = false): string {
  return codes.map((c) => {
    const p = governsParts(c, long);
    return `${p.de ?? ''}${p.text}`.trim();
  }).join(' · ');
}

/** The pack's pitch accents for an entry: [2], [1, 0]; empty when the pack has none. */
export function packAccents(entry: Entry | undefined): number[] {
  const raw = entry?.info?.accent;
  if (raw === undefined) return [];
  return (Array.isArray(raw) ? raw : [raw]).map((x) => Number(x)).filter((n) => Number.isInteger(n) && n >= 0);
}

/** The facts a card keeps from the entry (W57): governed cases per sense, and the pitch accents. */
export function cardDepth(entry: Entry): { governs?: string[][]; accent?: number[] } {
  const out: { governs?: string[][]; accent?: number[] } = {};
  const gov = entry.senses.map((s) => governs(s.tags));
  if (gov.some((g) => g.length)) out.governs = gov;
  const accent = packAccents(entry);
  if (accent.length) out.accent = accent;
  return out;
}


// ------------------------------------------------------------ homographs by reading (LANG-37)

/**
 * W57 (LANG-37): the other readings of the word shown, among the entries loaded for it: entries with
 * the same headword and another reading (生 read なま here; せい, しょう are the others). Empty when the
 * word has one reading.
 */
export function otherReadings(best: Entry | undefined, entries: readonly Entry[]): string[] {
  if (!best?.reading) return [];
  const out: string[] = [];
  for (const e of entries) {
    if (e.headword !== best.headword || !e.reading || e.reading === best.reading || out.includes(e.reading)) continue;
    out.push(e.reading);
  }
  return out;
}

/**
 * The step the sense key takes (MINE-23, with LANG-37): the next meaning of the entry in use, and after
 * its last meaning the first meaning of the next entry that reads the word differently, so the key
 * also changes the reading of a homograph. `ids` are the word's entries in order.
 */
export function nextSenseStep(ids: readonly number[], entryId: number, sense: number, senses: number, readingOf: (id: number) => string | undefined): { entryId: number; sense: number } {
  if (sense + 1 < senses) return { entryId, sense: sense + 1 };
  const at = ids.indexOf(entryId);
  const own = readingOf(entryId);
  for (let step = 1; step < ids.length; step++) {
    const id = ids[(at + step + ids.length) % ids.length]!;
    const r = readingOf(id);
    if (id !== entryId && r && r !== own) return { entryId: id, sense: 0 };
  }
  return { entryId, sense: 0 };
}
