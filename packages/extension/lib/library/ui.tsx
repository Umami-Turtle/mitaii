/**
 * W55: small pieces the library page, the progress page and the toolbar popup share: the difficulty
 * label (DISC-02), times in words, a line with its word marked and the way back to it.
 */
import { Button } from '@ui-sdk/react/button';
import type { ReactNode } from 'react';
import './library.css';
import { formatNumber, formatPercent } from '../i18n/format.ts';
import { t } from '../i18n/index.ts';
import { labelFor, wordsToNextBand, type Coverage, type DifficultyLabel } from './difficulty.ts';
import { labelAtPace, type Pace, type Rate } from './pace.ts'; // W64
import type { PlaceLabel, UnitView } from './service.ts';

/** "2 h 5 min", "25 minutes", "less than a minute". */
export function formatTime(ms: number): string {
  const minutes = Math.round(ms / 60_000);
  if (ms > 0 && minutes === 0) return t('progress.time.underMinute');
  if (minutes < 60) return t('progress.time.minutes', { count: minutes });
  return t('progress.time.hours', { hours: formatNumber(Math.floor(minutes / 60)), minutes: formatNumber(minutes % 60) });
}

export const formatMinutes = (minutes: number) => formatTime(minutes * 60_000);

/** A video moment as 12:34 or 1:02:03. */
export function clock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
}

/** A share 0–1 as a whole percent, never 100 % while something is unknown. */
export function percent(ratio: number): string {
  const p = Math.floor(ratio * 1000) / 1000;
  return formatPercent(p >= 1 && ratio < 1 ? 0.999 : p);
}

/** W64 (LISTEN-02): an estimate, to the nearest 5 %, so it does not look measured. */
export const roughPercent = (ratio: number) => formatPercent(Math.round(ratio * 20) / 20);

/** W64 (LISTEN-07): "about 150 words a minute, faster than most of what you watch". */
export function rateText(rate: Rate, pace?: Pace): string {
  const about = t(`practice.pace.${rate.unit}`, { n: formatNumber(rate.perMinute) });
  return pace ? `${about}, ${t(`practice.pace.${pace}`)}` : about;
}

export const labelName = (label: DifficultyLabel) => t(`library.label.${label}`);

/** DISC-02: "A stretch", with the share known and how near the next band is as its description. */
export function DifficultyChip({ coverage, label, pace }: { coverage: Coverage | undefined; label?: DifficultyLabel; pace?: Pace }) {
  const byWords = labelFor(coverage);
  const shown = label ?? labelAtPace(byWords, pace);
  if (!shown || !coverage?.total) return null;
  const why = t('library.label.why', { percent: percent(coverage.known / coverage.total) });
  const next = wordsToNextBand(coverage);
  const words = next ? `${why}. ${t('library.label.next', { count: next.words, label: labelName(next.label) })}` : why;
  // W64 (LISTEN-07): fast speech moves a comfortable title one step.
  const title = pace === 'fast' && shown !== byWords ? `${words}. ${t('practice.pace.harder')}` : words;
  return (
    <span className="difficulty" data-label={shown} title={title}>
      {labelName(shown)}
      <span className="visually-hidden"> ({title})</span>
    </span>
  );
}

/** Where a line is, in words: "Episode 4 · 12:34", "Chapter 3", "Page 12". */
export function placeText(place: PlaceLabel): string {
  let where = place.title;
  if (place.chapter != null && place.kind === 'book') where = t('library.place.chapter', { chapter: place.chapter + 1 });
  else if (place.page != null && place.kind === 'manga') where = t('library.place.page', { page: place.page + 1 });
  else if (place.episode != null) where = t('library.place.episode', { episode: place.episode });
  return place.atMs != null ? t('library.place.at', { place: where, time: clock(place.atMs) }) : where;
}

/** A line with its marked words. */
export function Marked({ text, marks, lang }: { text: string; marks: readonly [number, number][]; lang: string }) {
  const parts: ReactNode[] = [];
  let at = 0;
  [...marks]
    .sort((a, b) => a[0] - b[0])
    .forEach(([start, end], i) => {
      if (start < at || end > text.length) return;
      if (start > at) parts.push(text.slice(at, start));
      parts.push(<mark key={i}>{text.slice(start, end)}</mark>);
      at = end;
    });
  parts.push(text.slice(at));
  return <span lang={lang}>{parts}</span>;
}

/** The way back to a line: the video at the moment, the book at the paragraph, the volume at the page. */
export function OpenPlace({ view }: { view: Pick<UnitView, 'open' | 'place'> }) {
  if (!view.open) return null;
  const video = view.place.kind === 'episode';
  const name = video ? t('library.place.playName', { title: view.place.title }) : t('library.place.openName', { title: view.place.title });
  return (
    <Button data-variant="ghost" render={<a href={view.open} target="_blank" rel="noopener" />} aria-label={name}>
      {video ? t('library.place.play') : t('library.place.open')}
    </Button>
  );
}

/** One found line with where it is and the way back. */
export function SceneLine({ view, lang }: { view: UnitView; lang: string }) {
  return (
    <div className="lib-scene">
      <p className="lib-scene-text">
        <Marked text={view.text} marks={view.marks} lang={lang} />
      </p>
      <p className="lib-scene-where muted">
        <span>{placeText(view.place)}</span> <OpenPlace view={view} />
      </p>
    </div>
  );
}
