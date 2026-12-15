/**
 * The card browser's list (SRS-25): one small row per card, and the search and filters, as pure
 * functions so thousands of cards filter in the page without asking the background again.
 */
import { MATURE_DAYS, type Card } from '../cards.ts';
import { isOpenLeech } from './leech.ts';

/** Where a card is in its life, as the browser filters it. */
export type CardState = 'new' | 'learning' | 'young' | 'mature' | 'suspended' | 'parked' | 'buried';
export const CARD_STATES: CardState[] = ['new', 'learning', 'young', 'mature', 'suspended', 'parked', 'buried'];

/** From this stability (days) a card is past learning. */
const YOUNG_DAYS = 1;

export interface CardRow {
  id: string;
  lang: string;
  kind: Card['kind'];
  headword: string;
  reading?: string;
  gloss?: string;
  /** The first scene's line. */
  sentence: string;
  /** Titles of the videos the scenes come from, without repeats. */
  sources: string[];
  state: CardState;
  /** Became a leech at some point (SRS-13); `openLeech` while the learner has not decided what to do. */
  leech: boolean;
  openLeech: boolean;
  /** Open inbox flags. */
  flags: number;
  tags: string[];
  due: number;
  created: number;
  reps: number;
  lapses: number;
  /** Days, or 0 before the first answer. */
  stability: number;
  /** Everything searched, lower-cased. */
  text: string;
}

export function cardState(card: Pick<Card, 'status' | 'memory' | 'parkedUntil' | 'buriedUntil'>, now: number): CardState {
  if (card.status === 'suspended') return card.parkedUntil != null ? 'parked' : 'suspended';
  if ((card.buriedUntil ?? 0) > now) return 'buried';
  if (card.status === 'new' || !card.memory) return 'new';
  if (card.memory.stability >= MATURE_DAYS) return 'mature';
  return card.memory.stability >= YOUNG_DAYS ? 'young' : 'learning';
}

const fold = (text: string) => text.normalize('NFKC').toLowerCase();

export function cardRow(card: Card, now: number): CardRow {
  const sources = [...new Set(card.scenes.map((s) => s.source.title).filter(Boolean))];
  const tags = card.tags ?? [];
  const text = fold(
    [card.headword, card.reading, card.gloss, card.notes, card.mnemonic, ...card.scenes.flatMap((s) => [s.sentence, s.translation]), ...sources, ...tags.map((t) => `#${t}`)]
      .filter(Boolean)
      .join('\n'),
  );
  return {
    id: card.id,
    lang: card.lang,
    kind: card.kind,
    headword: card.headword,
    ...(card.reading && { reading: card.reading }),
    ...(card.gloss && { gloss: card.gloss }),
    sentence: card.scenes[0]?.sentence ?? '',
    sources,
    state: cardState(card, now),
    leech: Boolean(card.leech),
    openLeech: isOpenLeech(card),
    flags: card.status === 'suspended' ? 0 : (card.flags?.length ?? 0),
    tags,
    due: card.due,
    created: card.created,
    reps: card.memory?.reps ?? 0,
    lapses: card.memory?.lapses ?? 0,
    stability: card.memory?.stability ?? 0,
    text,
  };
}

export type SortKey = 'due' | 'created' | 'word' | 'lapses';

export interface BrowseQuery {
  /** Words to find, all of them, in any field; `#tag` finds a tag. */
  search?: string;
  states?: CardState[];
  /** A video title, exactly. */
  source?: string;
  tag?: string;
  /** Only leeches, or only cards with inbox flags. */
  leeches?: boolean;
  flagged?: boolean;
  sort?: SortKey;
  /** Newest first, most lapses first, and so on. */
  descending?: boolean;
}

export function filterRows(rows: CardRow[], q: BrowseQuery): CardRow[] {
  const words = fold(q.search ?? '').split(/\s+/).filter(Boolean);
  const states = q.states?.length ? new Set(q.states) : undefined;
  const out = rows.filter(
    (r) =>
      (!states || states.has(r.state)) &&
      (!q.source || r.sources.includes(q.source)) &&
      (!q.tag || r.tags.includes(q.tag)) &&
      (!q.leeches || r.leech) &&
      (!q.flagged || r.flags > 0) &&
      words.every((w) => r.text.includes(w)),
  );
  const sort = q.sort ?? 'due';
  const collator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });
  const compare: (a: CardRow, b: CardRow) => number =
    sort === 'word' ? (a, b) => collator.compare(a.headword, b.headword) : sort === 'created' ? (a, b) => a.created - b.created : sort === 'lapses' ? (a, b) => a.lapses - b.lapses || a.due - b.due : (a, b) => a.due - b.due;
  const sign = q.descending ? -1 : 1;
  return out.sort((a, b) => sign * compare(a, b) || a.id.localeCompare(b.id));
}

/** The values the filters offer, from the rows: every source and tag, most used first. */
export function facets(rows: CardRow[]): { sources: string[]; tags: string[] } {
  const count = (values: string[]) => {
    const n = new Map<string, number>();
    for (const v of values) n.set(v, (n.get(v) ?? 0) + 1);
    return [...n].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([v]) => v);
  };
  return { sources: count(rows.flatMap((r) => r.sources)), tags: count(rows.flatMap((r) => r.tags)) };
}

/** A tag as typed, made tidy: trimmed, inner spaces as hyphens (Anki tags have no spaces), no leading #. */
export function cleanTag(text: string): string {
  return text.trim().replace(/^#+/, '').replace(/\s+/g, '-').slice(0, 60);
}
