/**
 * DISC-09 and DISC-02 (W55): every video, book and manga volume, newest first, each with how far the
 * learner got, the time spent, the words met and learned, the cards made, how hard it is for them, and
 * the way back in. Searchable and filtered by kind; an entry can be removed (hidden) and put back, which
 * changes nothing the learner knows.
 */
import { Button } from '@ui-sdk/react/button';
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from '@ui-sdk/react/collapsible';
import { Field, FieldDescription, FieldLabel } from '@ui-sdk/react/field';
import { Input } from '@ui-sdk/react/input';
import { Menu, MenuContent, MenuItem, MenuTrigger } from '@ui-sdk/react/menu';
import { Progress, ProgressIndicator, ProgressTrack } from '@ui-sdk/react/progress';
import { SegmentedControl, SegmentedControlIndicator, SegmentedControlItem } from '@ui-sdk/react/segmented-control';
import { Switch, SwitchThumb } from '@ui-sdk/react/switch';
import { useEffect, useMemo, useState } from 'react';
import { formatDate } from '../../lib/i18n/format.ts';
import { getLocale } from '../../lib/i18n/core.ts';
import { t } from '../../lib/i18n/index.ts';
import { useT } from '../../lib/i18n/react.tsx';
import type { EntryKind, LibraryEntry } from '../../lib/library/catalog.ts';
import { library } from '../../lib/library/client.ts';
import { fold } from '../../lib/library/corpus.ts';
import type { UnitView } from '../../lib/library/service.ts';
import { clock, DifficultyChip, formatTime, percent, rateText, roughPercent, SceneLine } from '../../lib/library/ui.tsx';

type Kind = 'all' | EntryKind;

/** Entries that match the text typed and the kind chosen. */
export function filterEntries(entries: readonly LibraryEntry[], text: string, kind: Kind, showRemoved: boolean): LibraryEntry[] {
  const needle = fold(text.trim());
  return entries.filter((e) => (showRemoved || !e.hidden) && (kind === 'all' || e.kind === kind) && (!needle || fold(`${e.title} ${e.seriesTitle} ${e.site ?? ''}`).includes(needle)));
}

/** DISC-15: titles not started yet with enough text to tell, fewest words missing first. */
export function notStarted(entries: readonly LibraryEntry[]): LibraryEntry[] {
  return entries.filter((e) => !e.hidden && e.toReady !== undefined).sort((a, b) => a.toReady! - b.toReady! || b.lastAt - a.lastAt);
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

const readyText = (words: number) => (words ? t('practice.ready.words', { count: words }) : t('practice.ready.now'));
const sentenceCase = (s: string) => s.charAt(0).toLocaleUpperCase(getLocale()) + s.slice(1);

/** DISC-11 (W64): a video watched again: the lines understood now and not the first time, read when opened. */
function Again({ lang, source, again }: { lang: string; source: string; again: NonNullable<LibraryEntry['again']> }) {
  const t = useT();
  const [lines, setLines] = useState<UnitView[]>();
  const load = (open: boolean) => {
    if (open && !lines) void library.againLines(lang, source, again.since).then(setLines, () => setLines([]));
  };
  return (
    <Collapsible className="lib-again" onOpenChange={load}>
      <CollapsibleTrigger data-variant="ghost">{t('practice.again.summary', { count: again.lines })}</CollapsibleTrigger>
      <CollapsiblePanel>
        <p className="muted lib-note">{t('practice.again.how')}</p>
        {!lines && <p className="muted" role="status">{t('library.loading')}</p>}
        <ul className="lib-hits">
          {lines?.map((v) => (
            <li key={v.unit}>
              <SceneLine view={v} lang={lang} />
            </li>
          ))}
        </ul>
      </CollapsiblePanel>
    </Collapsible>
  );
}

/** DISC-15 (W64): what is not started yet, the nearest first. One line until it is opened. */
function NotStarted({ entries, onWords }: { entries: readonly LibraryEntry[]; onWords: (series: string) => void }) {
  const t = useT();
  const waiting = notStarted(entries);
  const first = waiting[0];
  if (!first) return null;
  return (
    <Collapsible className="lib-waiting">
      <CollapsibleTrigger data-variant="ghost">
        <span>
          {t('practice.ready.title', { count: waiting.length })} <span className="muted">· {t('practice.ready.nearest', { title: first.title, when: readyText(first.toReady!) })}</span>
        </span>
      </CollapsibleTrigger>
      <CollapsiblePanel>
        <ul className="lib-waiting-list">
          {waiting.map((e) => (
            <li key={e.id}>
              <span className="lib-waiting-title" lang={e.lang}>
                {e.title}
              </span>
              <span className="muted">{readyText(e.toReady!)}</span>
              {e.toReady! > 0 && (
                <Button data-variant="ghost" onClick={() => onWords(e.series)} aria-label={t('practice.ready.learnName', { title: e.title })}>
                  {t('practice.ready.learn')}
                </Button>
              )}
            </li>
          ))}
        </ul>
        <p className="muted lib-note">{t('practice.ready.how')}</p>
      </CollapsiblePanel>
    </Collapsible>
  );
}

function EntryItem({ entry, onWords, onPrime, onHide }: { entry: LibraryEntry; onWords: (series: string) => void; onPrime: (source: string) => void; onHide: (entry: LibraryEntry, hidden: boolean) => void }) {
  const t = useT();
  const figures = [
    entry.timeMs > 0 && t('library.entry.time', { time: formatTime(entry.timeMs) }),
    entry.rate && rateText(entry.rate, entry.pace), // W64 (LISTEN-07)
    entry.wordsMet ? t('library.entry.wordsMet', { count: entry.wordsMet }) : '',
    entry.wordsLearned > 0 && t('library.entry.wordsLearned', { count: entry.wordsLearned }),
    entry.cards > 0 && t('library.entry.cards', { count: entry.cards }),
    t('library.entry.last', { date: formatDate(entry.lastAt, { dateStyle: 'medium' }) }),
  ].filter(Boolean);
  const title = entry.title;
  const canPrime = Boolean(entry.source) && entry.kind === 'video' && (entry.upcoming || (entry.progress ?? 0) < 0.1);
  // One thing to do next as a button; the rest behind "More" (W64).
  const more = entry.hidden
    ? []
    : [
        ...(canPrime && entry.open ? [{ value: 'prime', label: t('library.entry.prime'), run: () => onPrime(entry.source!) }] : []),
        ...(entry.kind === 'video' && entry.open?.includes('/player.html?') ? [{ value: 'listen', label: t('practice.listen.entry'), run: () => void window.open(`${entry.open}&sound=1`, '_blank', 'noopener') }] : []), // W64 (LISTEN-08)
        ...(entry.source ? [{ value: 'words', label: t('library.entry.wordList'), run: () => onWords(entry.series) }] : []),
        ...(entry.episodeId ? [{ value: 'after', label: t('library.entry.afterWatching'), run: () => location.assign(`episode.html#${encodeURIComponent(entry.episodeId!)}`) }] : []),
        { value: 'remove', label: t('library.entry.remove'), run: () => onHide(entry, true) },
      ];
  const known = entry.coverage?.total && entry.label ? percent(entry.coverage.known / entry.coverage.total) : undefined;
  return (
    <li className="lib-entry" data-kind={entry.kind} data-hidden={entry.hidden || undefined} data-id={entry.id}>
      <div className="lib-entry-head">
        <h3 className="lib-entry-title" lang={entry.lang}>
          {title}
        </h3>
        <DifficultyChip coverage={entry.coverage} label={entry.label} pace={entry.pace} />
      </div>
      <Where entry={entry} />
      <HowFar entry={entry} />
      {known && (
        <p className="lib-entry-shares">
          {entry.ear === undefined ? t('practice.ear.reading', { percent: known }) : `${t('practice.ear.reading', { percent: known })} · ${t('practice.ear.share', { percent: roughPercent(entry.ear) })}`}
        </p>
      )}
      {entry.toReady !== undefined && entry.label && <p className="lib-entry-shares">{sentenceCase(readyText(entry.toReady))}</p>}
      <p className="lib-entry-figures muted">{figures.join(' · ')}</p>
      {entry.again && entry.source && <Again lang={entry.lang} source={entry.source} again={entry.again} />}
      <div className="lib-entry-actions">
        {entry.open && !entry.hidden && (
          <Button data-variant="solid" render={<a href={entry.open} target="_blank" rel="noopener" />} aria-label={t('library.entry.continueName', { title })}>
            {t('library.entry.continue')}
          </Button>
        )}
        {canPrime && !entry.open && !entry.hidden && (
          <Button data-variant="solid" onClick={() => onPrime(entry.source!)} aria-label={t('library.entry.primeName', { title })}>
            {t('library.entry.prime')}
          </Button>
        )}
        {entry.hidden ? (
          <Button onClick={() => onHide(entry, false)} aria-label={t('library.entry.putBackName', { title })}>
            {t('library.entry.putBack')}
          </Button>
        ) : (
          <Menu onAction={(value) => void more.find((m) => m.value === value)?.run()}>
            <MenuTrigger data-variant="ghost" aria-label={t('practice.entry.moreName', { title })}>
              {t('practice.entry.more')}
            </MenuTrigger>
            <MenuContent align="start">
              {more.map((m) => (
                <MenuItem key={m.value} value={m.value}>
                  {m.label}
                </MenuItem>
              ))}
            </MenuContent>
          </Menu>
        )}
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
      {entries && !text && kind === 'all' && <NotStarted entries={entries} onWords={onWords} />}
      {shown.length > 0 && <p className="muted">{t('library.count', { count: shown.length })}</p>}
      <ul className="lib-list">
        {shown.map((e) => (
          <EntryItem key={e.id} entry={e} onWords={onWords} onPrime={onPrime} onHide={(entry, hidden) => void hide(entry, hidden)} />
        ))}
      </ul>
      {/* Only once something was removed, and below the list: it is seldom wanted (W64). */}
      {entries?.some((e) => e.hidden) && (
        <Field className="setting">
          <FieldLabel>{t('library.showRemoved')}</FieldLabel>
          <Switch checked={showRemoved} onCheckedChange={setShowRemoved}>
            <SwitchThumb />
          </Switch>
        </Field>
      )}
      <p className="muted lib-note">
        {t('library.label.note')} {shown.some((e) => e.ear !== undefined) && t('practice.ear.how')}
      </p>
    </section>
  );
}
