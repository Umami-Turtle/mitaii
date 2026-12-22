/**
 * DICT-16: the words looked up, newest first, each with its sentence, where it was and when, and a link
 * back to that moment. The list lives in this extension's IndexedDB (lib/dictionaries/history.ts), so
 * the page reads it directly.
 */
import { AlertDialog, AlertDialogBackdrop, AlertDialogClose, AlertDialogContent, AlertDialogDescription, AlertDialogTitle } from '@ui-sdk/react/alert-dialog';
import { Button } from '@ui-sdk/react/button';
import { Checkbox, CheckboxIndicator } from '@ui-sdk/react/checkbox';
import { Field, FieldLabel } from '@ui-sdk/react/field';
import { Input } from '@ui-sdk/react/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@ui-sdk/react/select';
import { Fragment, useEffect, useMemo, useState } from 'react';
import { browser } from 'wxt/browser';
import { bilibiliMomentUrl } from '../../lib/adapters/bilibili-urls.ts';
import { clearLookups, deleteLookup, filterLookups, listLookups, momentUrl, wordRanges, type LookupRecord } from '../../lib/dictionaries/history.ts';
import { lookupsCsv, lookupsToCards, onePerWord } from '../../lib/dictionaries/history-out.ts';
import type { DictionarySearch } from '../../lib/dictionaries/search.ts';
import { formatDate, languageName } from '../../lib/i18n/format.ts';
import { useT } from '../../lib/i18n/react.tsx';
import { localMomentUrl } from '../../lib/local-video/source.ts';
import { callModule } from '../../lib/modules/types.ts';
import { download } from '../../lib/portability/ui/common.tsx';
import { send, type MineUndo } from '../../lib/protocol.ts';

const ALL = 'all';

/** "1:05:09" or "4:07": a moment in a video. */
export function clock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const pad = (n: number) => String(n).padStart(2, '0');
  return h ? `${h}:${pad(m)}:${pad(s % 60)}` : `${m}:${pad(s % 60)}`;
}

const getURL = (path: string) => (browser.runtime.getURL as (p: string) => string)(path);

/** The sentence with the word in it marked. */
function Sentence({ record }: { record: LookupRecord }) {
  const ranges = wordRanges(record);
  const parts: React.ReactNode[] = [];
  let at = 0;
  for (const [s, e] of ranges) {
    parts.push(record.sentence.slice(at, s), <mark key={s}>{record.sentence.slice(s, e)}</mark>);
    at = e;
  }
  parts.push(record.sentence.slice(at));
  return (
    <p className="lookup-sentence" lang={record.lang}>
      {parts.map((p, i) => (
        <Fragment key={i}>{p}</Fragment>
      ))}
    </p>
  );
}

export function HistoryView({ lang, onLookUp }: { lang: string; onLookUp: (lang: string, word: string) => void }) {
  const t = useT();
  const [records, setRecords] = useState<LookupRecord[]>();
  const [filter, setFilter] = useState('');
  const [langFilter, setLangFilter] = useState<string>(lang);
  const [confirming, setConfirming] = useState(false);
  const [status, setStatus] = useState('');
  // DICT-33: choosing several lookups; undefined while the list is only read.
  const [chosen, setChosen] = useState<ReadonlySet<number>>();
  const [busy, setBusy] = useState(false);
  const [made, setMade] = useState<{ text: string; undo: unknown[] }>();

  const load = () =>
    listLookups().then(
      (all) => setRecords(all),
      () => setRecords([]),
    );
  useEffect(() => {
    void load();
  }, []);

  const langs = useMemo(() => [...new Set((records ?? []).map((r) => r.lang))].sort(), [records]);
  const shown = useMemo(() => filterLookups(records ?? [], filter, langFilter === ALL ? '' : langFilter), [records, filter, langFilter]);
  const inScope = langFilter === ALL ? (records ?? []).length : (records ?? []).filter((r) => r.lang === langFilter).length;

  const remove = async (record: LookupRecord) => {
    if (record.id === undefined) return;
    await deleteLookup(record.id);
    setStatus(t('dictPage.history.deleted', { word: record.word }));
    await load();
  };
  const clear = async () => {
    await clearLookups(langFilter === ALL ? undefined : langFilter);
    setStatus(t('dictPage.history.cleared'));
    await load();
  };

  const picked = shown.filter((r) => r.id !== undefined && chosen?.has(r.id));
  const words = onePerWord(picked).length;
  const save = () => {
    const col = (name: string) => t(`readMore.lookups.col.${name}` as 'readMore.lookups.col.word');
    const csv = lookupsCsv(shown, [col('word'), col('form'), col('reading'), col('sentence'), col('title'), col('address'), col('moment'), col('language'), col('date')]);
    download(csv, `mitaii-${t('readMore.lookups.file')}-${new Date().toISOString().slice(0, 10)}.csv`, 'text/csv;charset=utf-8');
  };
  const makeCards = async () => {
    setBusy(true);
    try {
      const result = await lookupsToCards(picked, {
        search: (l, word) => callModule<DictionarySearch>({ type: 'dict:search', lang: l, query: word, limit: 20 }).then((r) => r.hits),
        mine: (card) => send({ type: 'mine', card }),
      });
      const there = result.there ? ` ${t('readMore.lookups.cardsThere', { count: result.there })}` : '';
      setMade({ text: t('readMore.lookups.cardsMade', { count: result.made }) + there, undo: result.undo });
      setChosen(undefined);
    } catch (e) {
      setMade({ text: t('dictPage.actionFailed', { error: e instanceof Error ? e.message : String(e) }), undo: [] });
    } finally {
      setBusy(false);
    }
  };
  const takeBack = async () => {
    for (const undo of made?.undo ?? []) await send({ type: 'unmine', undo: undo as MineUndo });
    setMade({ text: t('readMore.lookups.cardsUndone'), undo: [] });
  };

  if (!records) return null;
  return (
    <section className="history-view">
      {records.length === 0 ? (
        <p className="muted">{t('dictPage.history.none')}</p>
      ) : (
        <>
          <div className="history-tools">
            <Field className="history-filter">
              <FieldLabel>{t('dictPage.history.filter')}</FieldLabel>
              <Input type="search" value={filter} onValueChange={(value: string) => setFilter(value)} autoComplete="off" />
            </Field>
            <Select value={langFilter} onValueChange={(v) => v && setLangFilter(String(v))}>
              <SelectTrigger aria-label={t('dictPage.history.lang')}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>{t('dictPage.history.all')}</SelectItem>
                {[...new Set([lang, ...langs])].map((code) => (
                  <SelectItem key={code} value={code}>
                    {languageName(code)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button className="history-clear" disabled={inScope === 0} onClick={() => setConfirming(true)}>
              {t('dictPage.history.clear')}
            </Button>
          </div>
          <div className="history-line">
            <p className="muted history-count">
              {t('dictPage.history.count', { count: shown.length })} · {t('dictPage.history.since')}
            </p>
            {shown.length > 0 && !chosen && (
              <span className="history-out">
                <Button data-variant="ghost" onClick={() => (setMade(undefined), setChosen(new Set()))}>
                  {t('readMore.lookups.choose')}
                </Button>
                <Button data-variant="ghost" onClick={save}>
                  {t('readMore.lookups.csv')}
                </Button>
              </span>
            )}
          </div>
          {chosen && shown.length > 0 && (
            <div className="history-choosing" role="group" aria-label={t('readMore.lookups.choose')}>
              <Button data-variant="solid" disabled={busy || words === 0} focusableWhenDisabled onClick={() => void makeCards()}>
                {t('readMore.lookups.cards', { count: words })}
              </Button>
              <Button disabled={busy} onClick={() => setChosen(picked.length === shown.length ? new Set() : new Set(shown.flatMap((r) => (r.id === undefined ? [] : [r.id]))))}>
                {picked.length === shown.length ? t('readMore.lookups.none') : t('readMore.lookups.all', { count: shown.length })}
              </Button>
              <Button data-variant="ghost" disabled={busy} onClick={() => setChosen(undefined)}>
                {t('readMore.lookups.cancel')}
              </Button>
            </div>
          )}
          {made && (
            <p className="history-made" role="status">
              {made.text}
              {made.undo.length > 0 && (
                <Button data-variant="ghost" onClick={() => void takeBack()}>
                  {t('readMore.lookups.undo')}
                </Button>
              )}
            </p>
          )}
          {shown.length === 0 ? (
            <p className="muted">{t('dictPage.history.noMatch')}</p>
          ) : (
            <ol className="lookup-list" aria-label={t('dictPage.history.list')}>
              {shown.map((r) => (
                <LookupItem
                  key={r.id}
                  record={r}
                  {...(chosen &&
                    r.id !== undefined && {
                      chosen: chosen.has(r.id),
                      onChoose: (on: boolean) => {
                        const next = new Set(chosen);
                        if (on) next.add(r.id!);
                        else next.delete(r.id!);
                        setChosen(next);
                      },
                    })}
                  onLookUp={() => onLookUp(r.lang, r.word)} onDelete={() => void remove(r)} />
              ))}
            </ol>
          )}
        </>
      )}
      <p className="visually-hidden" role="status" aria-live="polite">
        {status}
      </p>
      <AlertDialog
        open={confirming}
        onOpenChange={(next, details) => {
          setConfirming(next);
          if (!next && details.returnValue === 'confirm') void clear();
        }}
      >
        <AlertDialogBackdrop />
        <AlertDialogContent className="history-confirm">
          <AlertDialogTitle>{t('dictPage.history.clearTitle')}</AlertDialogTitle>
          <AlertDialogDescription>
            {langFilter === ALL ? t('dictPage.history.clearAll', { count: inScope }) : t('dictPage.history.clearLang', { count: inScope, language: languageName(langFilter) })}
          </AlertDialogDescription>
          <div className="confirm-actions">
            <AlertDialogClose>{t('dictPage.history.cancel')}</AlertDialogClose>
            <AlertDialogClose data-variant="solid" value="confirm">
              {t('dictPage.history.clearConfirm')}
            </AlertDialogClose>
          </div>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}

function LookupItem({ record, chosen, onChoose, onLookUp, onDelete }: { record: LookupRecord; chosen?: boolean; onChoose?: (on: boolean) => void; onLookUp: () => void; onDelete: () => void }) {
  const t = useT();
  const host = (() => {
    try {
      return new URL(record.url).host;
    } catch {
      return '';
    }
  })();
  const title = record.title || t('dictPage.history.untitled', { host });
  const href = momentUrl(record, getURL, bilibiliMomentUrl, localMomentUrl);
  const video = record.startMs !== undefined;
  const linkText = video ? `${t('dictPage.history.moment')} · ${clock(record.startMs!)}` : t('dictPage.history.page');
  return (
    <li className="lookup" data-lang={record.lang}>
      <div className="lookup-head">
        {onChoose && (
          <Checkbox checked={!!chosen} onCheckedChange={(on) => onChoose(on === true)} aria-label={t('readMore.lookups.chooseWord', { word: record.word })}>
            <CheckboxIndicator />
          </Checkbox>
        )}
        <span className="lookup-word" lang={record.lang}>
          {record.word}
        </span>
        {record.reading && record.reading !== record.word && (
          <span className="lookup-reading" lang={record.lang}>
            {record.reading}
          </span>
        )}
        <span className="muted lookup-when">
          {languageName(record.lang)} · {formatDate(record.at)}
        </span>
      </div>
      {record.sentence && <Sentence record={record} />}
      <div className="lookup-foot">
        {href ? (
          // The name starts with the words shown, then says where the link goes.
          <a className="lookup-moment" href={href} target="_blank" rel="noopener noreferrer" aria-label={video ? t('dictPage.history.momentLabel', { text: linkText, title }) : t('dictPage.history.pageLabel', { text: linkText, title })}>
            {linkText}
          </a>
        ) : null}
        <span className="muted lookup-title">{title}</span>
        <span className="lookup-actions">
          <Button data-variant="ghost" onClick={onLookUp} aria-label={t('dictPage.history.lookUpLabel', { word: record.word })}>
            {t('dictPage.history.lookUp')}
          </Button>
          <Button data-variant="ghost" onClick={onDelete} aria-label={t('dictPage.history.deleteLabel', { word: record.word })}>
            {t('dictPage.history.delete')}
          </Button>
        </span>
      </div>
    </li>
  );
}
