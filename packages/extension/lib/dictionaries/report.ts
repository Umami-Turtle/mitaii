/**
 * W75 (DICT-25): a mistake in a dictionary entry, turned into a correction someone can apply: at the open
 * dictionary the entry comes from, and in mitaii's own list of corrections, which the pack builder reads
 * (`crates/mitaii-pack/data/fixes/<lang>.tsv`, format in `crates/mitaii-pack/src/fixes.rs`).
 *
 * Nothing is sent from here: the page offers a link that opens a filled-in GitHub issue, which the learner
 * sends there or not, and the text to copy. The report holds the entry and what the learner typed, never the
 * line or the video it was met in.
 */
import type { Entry, PackSource } from '@mitaii/engine/view';

export const REPORT_KINDS = ['meaning', 'missing', 'reading', 'remove', 'other'] as const;
export type ReportKind = (typeof REPORT_KINDS)[number];

export interface Report {
  lang: string;
  kind: ReportKind;
  headword: string;
  reading?: string;
  /** What the entry says now (the meaning or reading in question). */
  from: string;
  /** What it should say. */
  to: string;
  why: string;
  /** The dictionary the report is about: pack version and where the entry comes from. */
  version?: string;
}

const REPO = 'https://github.com/Umami-Turtle/mitaii';
/** GitHub refuses addresses much longer than this. */
const MAX_URL = 7500;

/** One line, no tabs: a field of the corrections file. */
const field = (text: string | undefined) => (text ?? '').replace(/\s+/g, ' ').trim();

/** The line for `data/fixes/<lang>.tsv`; undefined when a person has to decide what to change. */
export function fixLine(r: Report): string | undefined {
  if (r.kind === 'other') return undefined;
  const from = r.kind === 'missing' || r.kind === 'remove' ? '' : field(r.from);
  const to = r.kind === 'remove' ? '' : field(r.to);
  return [field(r.headword), field(r.reading), r.kind === 'missing' ? 'meaning' : r.kind, from, to].join('\t');
}

/** Whether there is enough to send: a removal says all, the others need what it should say. */
export function complete(r: Report): boolean {
  return Boolean(r.headword) && (r.kind === 'remove' || (Boolean(field(r.to)) && field(r.to) !== field(r.from)));
}

/** The report's text, in English whatever the interface language: maintainers read it. */
export function reportText(r: Report): string {
  const says: Record<ReportKind, string> = { meaning: 'A meaning is wrong', missing: 'A meaning is missing', reading: 'The reading is wrong', remove: 'This word does not exist', other: 'Something else' };
  const lines = [`Word: ${field(r.headword)}${r.reading ? ` (${field(r.reading)})` : ''}`, `Language: ${r.lang}`, `Problem: ${says[r.kind]}`];
  if (r.from && (r.kind === 'meaning' || r.kind === 'reading')) lines.push(`Now: ${field(r.from)}`);
  if (r.kind !== 'remove') lines.push(`Should be: ${field(r.to)}`);
  if (field(r.why)) lines.push(`Source: ${field(r.why)}`);
  if (r.version) lines.push(`Dictionary: ${r.version}`);
  const fix = fixLine(r);
  if (fix) lines.push('', `Line for crates/mitaii-pack/data/fixes/${r.lang}.tsv:`, '```', fix, '```');
  return lines.join('\n');
}

export function issueUrl(r: Report): string {
  const url = (body: string) => `${REPO}/issues/new?${new URLSearchParams({ title: `Dictionary (${r.lang}): ${field(r.headword)}`, body })}`;
  let body = reportText(r);
  while (url(body).length > MAX_URL && body.length > 200) body = body.slice(0, Math.floor(body.length * 0.8));
  return url(body);
}

export interface Upstream {
  name: string;
  url: string;
}

/**
 * Where an entry can be corrected at its source, from the pack's own list of sources. JMdict asks for a password
 * it shows on its own page; the person editing types it there.
 */
export function upstreamOf(lang: string, sources: readonly Pick<PackSource, 'name'>[], word: string): Upstream[] {
  const w = encodeURIComponent(word);
  const has = (name: string) => sources.some((s) => s.name.toLowerCase().includes(name.toLowerCase()));
  const out: Upstream[] = [];
  if (has('JMdict')) out.push({ name: 'JMdict', url: 'https://www.edrdg.org/jmwsgi/srchform.py?svc=jmdict' });
  if (lang === 'zh' && has('CC-CEDICT')) out.push({ name: 'CC-CEDICT', url: `https://cc-cedict.org/editor/editor.php?handler=QueryDictionary&querydictionary_search=${w}` });
  if (has('Wiktionary') && lang !== 'ja' && lang !== 'zh') out.push({ name: 'Wiktionary', url: `https://en.wiktionary.org/wiki/${w}` });
  return out;
}

/** The report page's address for an entry. */
export function reportPath(lang: string, id: number, word: string): string {
  return `/report.html?${new URLSearchParams({ lang, id: String(id), word: word.slice(0, 100) })}`;
}

/** An entry's meanings as the page lists them. */
export const meaningsOf = (entry: Pick<Entry, 'senses'>): string[] => entry.senses.map((s) => s.glosses.join('; '));
