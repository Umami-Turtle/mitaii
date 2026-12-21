/**
 * DISC-09 and DISC-02 (W55): every video, book and manga volume, newest first, each with how far the
 * learner got, the time spent, the words met and learned, the cards made, how hard it is for them, and
 * the way back in. Searchable and filtered by kind; an entry can be removed (hidden) and put back, which
 * changes nothing the learner knows.
 */
import { Button } from '@ui-sdk/react/button';
import { Field, FieldDescription, FieldLabel } from '@ui-sdk/react/field';
import { Input } from '@ui-sdk/react/input';
import { Progress, ProgressIndicator, ProgressTrack } from '@ui-sdk/react/progress';
import { SegmentedControl, SegmentedControlIndicator, SegmentedControlItem } from '@ui-sdk/react/segmented-control';
import { Switch, SwitchThumb } from '@ui-sdk/react/switch';
import { useEffect, useMemo, useState } from 'react';
import { formatDate } from '../../lib/i18n/format.ts';
import { useT } from '../../lib/i18n/react.tsx';
import type { EntryKind, LibraryEntry } from '../../lib/library/catalog.ts';
import { library } from '../../lib/library/client.ts';
import { fold } from '../../lib/library/corpus.ts';
import { clock, DifficultyChip, formatTime, percent } from '../../lib/library/ui.tsx';

type Kind = 'all' | EntryKind;

/** Entries that match the text typed and the kind chosen. */
export function filterEntries(entries: readonly LibraryEntry[], text: string, kind: Kind, showRemoved: boolean): LibraryEntry[] {
  const needle = fold(text.trim());
  return entries.filter((e) => (showRemoved || !e.hidden) && (kind === 'all' || e.kind === kind) && (!needle || fold(`${e.title} ${e.seriesTitle} ${e.site ?? ''}`).includes(needle)));
}

function Where({ entry }: { entry: LibraryEntry }) {
  const t = useT();
  const parts = [
    entry.upcoming ? t('library.entry.upcoming') : t(`library.entry.${entry.kind}`),
    entry.seriesTitle && entry.seriesTitle !== entry.title ? entry.seriesTitle : '',
    entry.season != null && entry.episode != null ? t('library.entry.seasonEpisode', { season: entry.season, episode: entry.episode }) : entry.episode != null ? t('library.entry.episode', { episode: entry.episode }) : '',
    entry.volume != null ? t('library.entry.volume', { volume: entry.volume }) : '',
    entry.site ?? '',
  ].filter(Boolean);
  return <p className="lib-entry-where muted">{parts.join(' · ')}</p>;
}

function HowFar({ entry }: { entry: LibraryEntry }) {
  const t = useT();
  if (entry.upcoming || entry.progress === undefined) return null;
  let text: string;
  if (entry.kind === 'video') text = entry.progress >= 1 ? t('library.entry.finished') : entry.atMs !== undefined && entry.durationMs ? t('library.entry.leftAt', { at: clock(entry.atMs), length: clock(entry.durationMs) }) : t('library.entry.read', { percent: percent(entry.progress) });
  else if (entry.kind === 'manga' && entry.pages) text = t('library.entry.pages', { page: entry.atPage ?? Math.min(entry.pages, Math.max(1, Math.round(entry.progress * entry.pages))), pages: entry.pages });
  else text = t('library.entry.read', { percent: percent(entry.progress) });
  return (
    <div className="lib-entry-progress">
      <Progress value={Math.round(entry.progress * 100)} max={100} aria-label={t('library.entry.progress', { title: entry.title })} getValueLabel={() => text}>
        <ProgressTrack>
          <ProgressIndicator />
        </ProgressTrack>
      </Progress>
      <span className="muted">{text}</span>
    </div>
  );
}

function EntryItem({ entry, onWords, onPrime, onHide }: { entry: LibraryEntry; onWords: (series: string) => void; onPrime: (source: string) => void; onHide: (entry: LibraryEntry, hidden: boolean) => void }) {
  const t = useT();
  const figures = [
    entry.timeMs > 0 && t('library.entry.time', { time: formatTime(entry.timeMs) }),
    entry.wordsMet ? t('library.entry.wordsMet', { count: entry.wordsMet }) : '',
    entry.wordsLearned > 0 && t('library.entry.wordsLearned', { count: entry.wordsLearned }),
    entry.cards > 0 && t('library.entry.cards', { count: entry.cards }),
    t('library.entry.last', { date: formatDate(entry.lastAt, { dateStyle: 'medium' }) }),
  ].filter(Boolean);
  const title = entry.title;
  return (
    <li className="lib-entry" data-kind={entry.kind} data-hidden={entry.hidden || undefined} data-id={entry.id}>
      <div className="lib-entry-head">
        <h3 className="lib-entry-title" lang={entry.lang}>
          {title}
        </h3>
        <DifficultyChip coverage={entry.coverage} label={entry.label} />
      </div>
      <Where entry={entry} />
      <HowFar entry={entry} />
      <p className="lib-entry-figures muted">{figures.join(' · ')}</p>
      <div className="lib-entry-actions">
        {entry.open && !entry.hidden && (
          <Button data-variant="solid" render={<a href={entry.open} target="_blank" rel="noopener" />} aria-label={t('library.entry.continueName', { title })}>
            {t('library.entry.continue')}
          </Button>
        )}
        {entry.source && !entry.hidden && (
          <Button onClick={() => onWords(entry.series)} aria-label={t('library.entry.wordListName', { title: entry.seriesTitle || title })}>
            {t('library.entry.wordList')}
          </Button>
        )}
        {entry.source && entry.kind === 'video' && (entry.upcoming || (entry.progress ?? 0) < 0.1) && !entry.hidden && (
          <Button onClick={() => onPrime(entry.source!)} aria-label={t('library.entry.primeName', { title })}>
            {t('library.entry.prime')}
          </Button>
        )}
        {entry.episodeId && !entry.hidden && (
          <Button data-variant="ghost" render={<a href={`episode.html#${encodeURIComponent(entry.episodeId)}`} />}>
            {t('library.entry.afterWatching')}
          </Button>
        )}
        <Button data-variant="ghost" onClick={() => onHide(entry, !entry.hidden)} aria-label={entry.hidden ? t('library.entry.putBackName', { title }) : t('library.entry.removeName', { title })}>
          {entry.hidden ? t('library.entry.putBack') : t('library.entry.remove')}
        </Button>
      </div>
    </li>
  );
}

export function Entries({ lang, refresh, onWords, onPrime }: { lang: string; refresh: number; onWords: (series: string) => void; onPrime: (source: string) => void }) {
  const t = useT();
  const [entries, setEntries] = useState<LibraryEntry[]>();
  const [problem, setProblem] = useState('');
  const [text, setText] = useState('');
  const [kind, setKind] = useState<Kind>('all');
  const [showRemoved, setShowRemoved] = useState(false);
  const [removed, setRemoved] = useState<LibraryEntry>();

  const load = () =>
    void library.entries(lang).then(
      (e) => {
        setEntries(e);
        setProblem('');
      },
      (e: unknown) => setProblem(t('library.error', { error: e instanceof Error ? e.message : String(e) })),
    );
  useEffect(load, [lang, refresh]);

  const shown = useMemo(() => filterEntries(entries ?? [], text, kind, showRemoved), [entries, text, kind, showRemoved]);

  const hide = async (entry: LibraryEntry, hidden: boolean) => {
    await library.hide(entry.id, hidden);
    setRemoved(hidden ? entry : undefined);
    setEntries((all) => all?.map((e) => (e.id === entry.id ? { ...e, hidden: hidden || undefined } : e)));
  };

  return (
    <section className="lib-entries" aria-label={t('library.tab.all')}>
      <div className="lib-filters">
        <Field className="lib-filter">
          <FieldLabel>{t('library.filter')}</FieldLabel>
          <Input value={text} onValueChange={(v: string) => setText(v)} type="search" autoComplete="off" />
          <FieldDescription>{t('library.filterHint')}</FieldDescription>
        </Field>
        <Field>
          <FieldLabel>{t('library.kind')}</FieldLabel>
          <SegmentedControl value={kind} onValueChange={(v) => v && setKind(v as Kind)} aria-label={t('library.kind')}>
            <SegmentedControlIndicator />
            <SegmentedControlItem value="all">{t('library.kind.all')}</SegmentedControlItem>
            <SegmentedControlItem value="video">{t('library.kind.video')}</SegmentedControlItem>
            <SegmentedControlItem value="book">{t('library.kind.book')}</SegmentedControlItem>
            <SegmentedControlItem value="manga">{t('library.kind.manga')}</SegmentedControlItem>
          </SegmentedControl>
        </Field>
        <Field className="setting">
          <FieldLabel>{t('library.showRemoved')}</FieldLabel>
          <Switch checked={showRemoved} onCheckedChange={setShowRemoved}>
            <SwitchThumb />
          </Switch>
        </Field>
      </div>
      <div role="status" className="lib-status">
        {removed && (
          <p>
            {t('library.entry.removed', { title: removed.title })}{' '}
            <Button data-variant="ghost" onClick={() => void hide(removed, false)}>
              {t('library.entry.undo')}
            </Button>
          </p>
        )}
      </div>
      {problem && <p role="alert">{problem}</p>}
      {!entries && !problem && <p className="muted">{t('library.loading')}</p>}
      {entries && !entries.length && <p className="muted">{t('library.empty')}</p>}
      {entries && entries.length > 0 && !shown.length && text && <p className="muted">{t('library.noMatch', { text })}</p>}
      {shown.length > 0 && <p className="muted">{t('library.count', { count: shown.length })}</p>}
      <ul className="lib-list">
        {shown.map((e) => (
          <EntryItem key={e.id} entry={e} onWords={onWords} onPrime={onPrime} onHide={(entry, hidden) => void hide(entry, hidden)} />
        ))}
      </ul>
      <p className="muted lib-note">{t('library.label.note')}</p>
    </section>
  );
}
