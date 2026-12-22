import { Button } from '@ui-sdk/react/button';
import { Field, FieldLabel } from '@ui-sdk/react/field';
import { Input } from '@ui-sdk/react/input';
import { Listbox, ListboxItem } from '@ui-sdk/react/listbox';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@ui-sdk/react/select';
import { Toggle } from '@ui-sdk/react/toggle';
import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { formatDate } from '../../lib/i18n/format.ts';
import { useT } from '../../lib/i18n/react.tsx';
import { ConfirmDialog } from '../../lib/portability/ui/common.tsx';
import { CARD_STATES, cleanTag, facets, filterRows, type BrowseQuery, type CardRow, type CardState, type SortKey } from '../../lib/review/browse.ts';
import { callReviews, type BulkAction } from '../../lib/review/messages.ts';
import { CardDetail } from './CardDetail.tsx';

/** Height of one row of the list, in pixels (the list draws only the rows in view). */
export const ROW_HEIGHT = 58;
/** Rows drawn above and below the visible ones. */
const OVERSCAN = 8;
const ANY = '*';
const SORTS: SortKey[] = ['due', 'created', 'word', 'lapses'];

interface Status {
  text: string;
  /** A delete that can be undone. */
  token?: number;
}

/**
 * Every card of a language (SRS-25): search, filters, a list that stays fast with thousands of
 * cards (only the rows in view are drawn), and actions on the selected cards.
 */
export function Browser({ lang }: { lang: string }) {
  const t = useT();
  const [data, setData] = useState<{ rows: CardRow[]; now: number }>();
  /** Goes up with each reload, so the card shown beside the list is read again. */
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const deferredSearch = useDeferredValue(search);
  const [query, setQuery] = useState<Omit<BrowseQuery, 'search'>>({ sort: 'due' });
  const [selected, setSelected] = useState<string[]>([]);
  const [current, setCurrent] = useState<string>();
  const [status, setStatus] = useState<Status>();
  const [confirming, setConfirming] = useState(false);
  const [tag, setTag] = useState('');
  const [busy, setBusy] = useState(false);
  const [scrollTop, setScrollTop] = useState(0);
  const [height, setHeight] = useState(480);
  const scroller = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    try {
      setData(await callReviews({ type: 'reviews:browse', lang }));
      setRevision((r) => r + 1);
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [lang]);

  useEffect(() => {
    setData(undefined);
    setSelected([]);
    setCurrent(undefined);
    setStatus(undefined);
    void load();
  }, [load]);

  const shown = useMemo(() => (data ? filterRows(data.rows, { ...query, search: deferredSearch }) : []), [data, query, deferredSearch]);
  const items = useMemo(() => shown.map((r) => ({ value: r.id, label: r.headword })), [shown]);
  const index = useMemo(() => new Map(shown.map((r, i) => [r.id, i])), [shown]);
  const options = useMemo(() => facets(data?.rows ?? []), [data]);

  // Cards a filter hides are no longer selected, so an action only touches what can be seen.
  useEffect(() => {
    setSelected((sel) => {
      const next = sel.filter((id) => index.has(id));
      return next.length === sel.length ? sel : next;
    });
  }, [index]);

  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const measure = () => setHeight(el.clientHeight || 480);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [data !== undefined]);

  const start = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN);
  const end = Math.min(shown.length, Math.ceil((scrollTop + height) / ROW_HEIGHT) + OVERSCAN);

  /** Keys moved the highlight: bring that row into view. */
  const reveal = (i: number) => {
    const el = scroller.current;
    if (!el || i < 0) return;
    const top = i * ROW_HEIGHT;
    if (top < el.scrollTop) el.scrollTop = top;
    else if (top + ROW_HEIGHT > el.scrollTop + el.clientHeight) el.scrollTop = top + ROW_HEIGHT - el.clientHeight;
    setScrollTop(el.scrollTop);
  };

  const run = async (action: BulkAction, ids = selected, tagName?: string) => {
    if (!ids.length) return;
    setBusy(true);
    try {
      const result = await callReviews({ type: 'reviews:bulk', ids, action, ...(tagName && { tag: tagName }) });
      const count = result.changed;
      const text =
        action === 'tag' || action === 'untag'
          ? t(action === 'tag' ? 'cards.done.tag' : 'cards.done.untag', { count, tag: cleanTag(tagName ?? '') })
          : t(`cards.done.${action}`, { count });
      setStatus({ text, token: result.token });
      if (action === 'delete') {
        setSelected([]);
        setCurrent(undefined);
      }
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const undoDelete = async (token: number) => {
    setBusy(true);
    try {
      const { restored } = await callReviews({ type: 'reviews:undoDelete', token });
      setStatus({ text: t('cards.done.restored', { count: restored }) });
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const filtered = Boolean(deferredSearch || query.states?.length || query.source || query.tag || query.leeches || query.flagged);
  const setFilter = (patch: Partial<BrowseQuery>) => setQuery((q) => ({ ...q, ...patch }));
  const label = (state: CardState) => t(`cards.state.${state}`);
  const sortLabel = (sort: SortKey) => t(`cards.sort.${sort}`);

  if (!data) return <p className="muted">{error || t('common.loading')}</p>;

  return (
    <section className="browser" aria-label={t('cards.tab.browse')}>
      <div className="filters">
        <Field className="search">
          <FieldLabel>{t('cards.search')}</FieldLabel>
          <Input type="search" value={search} onValueChange={(value: string) => setSearch(value)} placeholder={t('cards.searchPlaceholder')} autoComplete="off" />
        </Field>
        <Select value={query.states?.[0] ?? ANY} onValueChange={(v) => setFilter({ states: v && v !== ANY ? [v as CardState] : undefined })}>
          <SelectTrigger aria-label={t('cards.filter.state')}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ANY}>{t('cards.filter.anyState')}</SelectItem>
            {CARD_STATES.map((s) => (
              <SelectItem key={s} value={s}>
                {label(s)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {options.sources.length > 0 && (
          <Select value={query.source ?? ANY} onValueChange={(v) => setFilter({ source: v && v !== ANY ? v : undefined })}>
            <SelectTrigger aria-label={t('cards.filter.source')}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ANY}>{t('cards.filter.anySource')}</SelectItem>
              {options.sources.map((s) => (
                <SelectItem key={s} value={s}>
                  {s}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        {options.tags.length > 0 && (
          <Select value={query.tag ?? ANY} onValueChange={(v) => setFilter({ tag: v && v !== ANY ? v : undefined })}>
            <SelectTrigger aria-label={t('cards.filter.tag')}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ANY}>{t('cards.filter.anyTag')}</SelectItem>
              {options.tags.map((s) => (
                <SelectItem key={s} value={s}>
                  #{s}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        <Toggle pressed={Boolean(query.leeches)} onPressedChange={(p) => setFilter({ leeches: p || undefined })}>
          {t('cards.filter.leeches')}
        </Toggle>
        <Toggle pressed={Boolean(query.flagged)} onPressedChange={(p) => setFilter({ flagged: p || undefined })}>
          {t('cards.filter.flagged')}
        </Toggle>
        <Select value={query.sort ?? 'due'} onValueChange={(v) => v && setFilter({ sort: v as SortKey })}>
          <SelectTrigger aria-label={t('cards.sort')}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {SORTS.map((s) => (
              <SelectItem key={s} value={s}>
                {sortLabel(s)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Toggle pressed={Boolean(query.descending)} onPressedChange={(p) => setFilter({ descending: p || undefined })}>
          {t('cards.sort.reverse')}
        </Toggle>
        {filtered && (
          <Button
            data-variant="ghost"
            onClick={() => {
              setSearch('');
              setQuery({ sort: query.sort, descending: query.descending });
            }}
          >
            {t('cards.clearFilters')}
          </Button>
        )}
      </div>

      <div className="bulk" role="group" aria-label={t('cards.bulk')}>
        <span className="muted counts" aria-live="polite">
          {t('cards.shownOf', { shown: shown.length, total: data.rows.length })}
          {selected.length > 0 && `${t('common.separator')}${t('cards.selected', { count: selected.length })}`}
        </span>
        <Button disabled={!shown.length || busy} onClick={() => setSelected(shown.map((r) => r.id))}>
          {t('cards.selectAll')}
        </Button>
        <Button disabled={!selected.length || busy} onClick={() => setSelected([])}>
          {t('cards.selectNone')}
        </Button>
        <Button disabled={!selected.length || busy} onClick={() => void run('suspend')}>
          {t('cards.bulk.suspend')}
        </Button>
        <Button disabled={!selected.length || busy} onClick={() => void run('unsuspend')}>
          {t('cards.bulk.unsuspend')}
        </Button>
        <Button disabled={!selected.length || busy} onClick={() => void run('inbox')}>
          {t('cards.bulk.inbox')}
        </Button>
        <form
          className="tag-form"
          onSubmit={(event) => {
            event.preventDefault();
            if (cleanTag(tag)) void run('tag', selected, tag);
          }}
        >
          <Input value={tag} onValueChange={(value: string) => setTag(value)} aria-label={t('cards.bulk.tagLabel')} placeholder={t('cards.bulk.tagLabel')} list="card-tags" autoComplete="off" />
          <datalist id="card-tags">
            {options.tags.map((s) => (
              <option key={s} value={s} />
            ))}
          </datalist>
          <Button type="submit" disabled={!selected.length || !cleanTag(tag) || busy}>
            {t('cards.bulk.tag')}
          </Button>
          <Button disabled={!selected.length || !cleanTag(tag) || busy} onClick={() => void run('untag', selected, tag)}>
            {t('cards.bulk.untag')}
          </Button>
        </form>
        <Button disabled={!selected.length || busy} onClick={() => setConfirming(true)}>
          {t('cards.bulk.delete')}
        </Button>
      </div>

      {(status || error) && (
        <div className="note browser-status" role={error ? 'alert' : 'status'}>
          <span>{error || status?.text}</span>
          {!error && status?.token != null && (
            <Button disabled={busy} onClick={() => void undoDelete(status.token!)}>
              {t('cards.undo')}
            </Button>
          )}
        </div>
      )}

      {data.rows.length === 0 ? (
        <div className="state">
          <h2>{t('cards.emptyTitle')}</h2>
          <p className="muted">{t('cards.emptyBody')}</p>
        </div>
      ) : (
        <div className="browser-body">
          <div className="list-column">
            <p className="muted keys-hint" id="cards-keys">
              {t('cards.keys')}
            </p>
            {shown.length === 0 && <p className="muted no-match">{t('cards.noMatch')}</p>}
            <div
              className="card-scroller"
              ref={scroller}
              onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)}
              hidden={shown.length === 0}
            >
              <Listbox
                className="card-list"
                multiple
                virtualFocus
                keepInView={false}
                aria-label={t('cards.list')}
                aria-describedby="cards-keys"
                items={items}
                value={selected}
                onValueChange={(value) => setSelected(value as string[])}
                onHighlight={(value, details) => {
                  if (value) setCurrent(value as string);
                  reveal(details.index);
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Delete' && selected.length) {
                    event.preventDefault();
                    setConfirming(true);
                  }
                }}
                style={{ height: shown.length * ROW_HEIGHT }}
              >
                {shown.slice(start, end).map((row, offset) => (
                  <ListboxItem key={row.id} value={row.id} label={row.headword} index={start + offset} className="card-row" data-state={row.state} style={{ top: (start + offset) * ROW_HEIGHT, height: ROW_HEIGHT }} onClick={() => setCurrent(row.id)}>
                    <RowContent row={row} now={data.now} />
                  </ListboxItem>
                ))}
              </Listbox>
            </div>
          </div>
          <CardDetail key={`${current ?? 'none'}:${revision}`} id={current && index.has(current) ? current : undefined} onChanged={load} onUntag={(id, name) => void run('untag', [id], name)} />
        </div>
      )}

      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={t('cards.deleteTitle', { count: selected.length })}
        body={t('cards.deleteBody')}
        confirmLabel={t('cards.bulk.delete')}
        onConfirm={() => void run('delete')}
      />
    </section>
  );
}

function RowContent({ row, now }: { row: CardRow; now: number }) {
  const t = useT();
  return (
    <>
      <span className="row-main">
        <span className="row-word" lang={row.lang}>
          {row.kind === 'word' || row.kind === 'writing' ? row.headword : row.sentence}
          {row.kind === 'word' && row.reading && row.reading !== row.headword && <span className="row-reading"> {row.reading}</span>}
        </span>
        <span className="row-gloss muted">{row.kind === 'writing' ? [t('writingCard.kind'), row.gloss].filter(Boolean).join(t('common.separator')) : row.kind === 'word' ? (row.gloss ?? row.sentence) : (row.sources[0] ?? '')}</span>
      </span>
      <span className="row-side">
        <span className="state-badge" data-state={row.state}>
          {t(`cards.state.${row.state}`)}
        </span>
        {row.leech && <span className="leech-mark">{t('cards.leechMark')}</span>}
        {row.tags.slice(0, 3).map((tag) => (
          <span key={tag} className="tag">
            #{tag}
          </span>
        ))}
        {row.state !== 'new' && row.state !== 'suspended' && row.state !== 'parked' && <span className="muted row-due">{formatDate(Math.max(row.due, now), { dateStyle: 'short' })}</span>}
      </span>
    </>
  );
}
