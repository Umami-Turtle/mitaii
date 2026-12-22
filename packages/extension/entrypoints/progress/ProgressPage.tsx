/**
 * The progress page (W35): the weekly known-word sweep (KNOW-11), progress over time as words
 * known and time watched (DISC-10), and what happened in recent video sessions (DISC-04). W55: how much
 * of each show and book is understood week by week, hours listened and pages read (DISC-10), the
 * immersion time log with manual entries (DISC-13) and the learner's goals (DISC-14). Opened
 * from the toolbar popup, and from the end card of a video at that session's summary
 * (`#session-<id>`).
 */
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from '@ui-sdk/react/collapsible';
import { useCallback, useEffect, useState } from 'react';
import { estimateLevel } from '../../lib/library/level.ts'; // W64 (DISC-16)
import { formatDate, formatList, formatNumber, languageName } from '../../lib/i18n/format.ts';
import { t } from '../../lib/i18n/index.ts';
import { useT } from '../../lib/i18n/react.tsx';
import { loadProgress } from '../../lib/knowledge/messages.ts';
import type { Progress, ProgressWeek } from '../../lib/knowledge/progress.ts';
import { wordOf, type WatchSummary } from '../../lib/knowledge/watch.ts';
import { loadSettings } from '../../lib/protocol.ts';
import { SweepSection } from './SweepSection.tsx';
import { EpisodeLink } from '../../lib/mining/EpisodeLink.tsx'; // W51 (MINE-13)
import { GoalsSection, ShowsSection, TimeSection } from './LibrarySections.tsx'; // W55
import { EarSection } from './EarSection.tsx'; // W64 (KNOW-27)
import { ListeningCheck } from './ListeningCheck.tsx'; // W73 (DISC-12)
import { GrammarSection } from './GrammarSection.tsx'; // W73 (KNOW-17)
import { KnownCharsLine } from '../../lib/lang-details/KnownCharsLine.tsx'; // W57 (LANG-36)

/** "2 h 5 min", or "25 minutes" under an hour. */
export function formatWatched(ms: number): string {
  const minutes = Math.round(ms / 60_000);
  if (ms > 0 && minutes === 0) return t('progress.time.underMinute');
  if (minutes < 60) return t('progress.time.minutes', { count: minutes });
  return t('progress.time.hours', { hours: formatNumber(Math.floor(minutes / 60)), minutes: formatNumber(minutes % 60) });
}

/** DISC-16 (W64): about which level this many words goes with, and how that was reckoned. */
export function LevelLine({ lang, known }: { lang: string; known: number }) {
  const estimate = estimateLevel(lang, known);
  if (!estimate) return null;
  const { level, next, scale } = estimate;
  return (
    <div className="level-estimate">
      <p>{level ? t('practice.level.reached', { level: level.name }) : t('practice.level.below', { level: next!.name })}</p>
      <Collapsible>
        <CollapsibleTrigger data-variant="ghost">{t('practice.level.how')}</CollapsibleTrigger>
        <CollapsiblePanel>
          <p className="muted">
            {t('practice.level.explain', { scale: SCALE_NAMES[scale] })} {next && t('practice.level.next', { count: next.missing, level: next.name })}
          </p>
        </CollapsiblePanel>
      </Collapsible>
    </div>
  );
}
const SCALE_NAMES = { cefr: 'CEFR', jlpt: 'JLPT', hsk: 'HSK', topik: 'TOPIK' } as const;

function Totals({ progress, lang }: { progress: Progress; lang: string }) {
  return (
    <section className="totals" aria-labelledby="totals-title">
      <h2 id="totals-title">{t('progress.totals.title')}</h2>
      <p className="totals-known">{t('progress.totals.known', { count: progress.known })}</p>
      <LevelLine lang={lang} known={progress.known} />
      <ul className="totals-detail muted">
        <li>{t('progress.totals.confirmed', { count: progress.confirmed })}</li>
        {progress.seenOften > 0 && <li>{t('progress.totals.seenOften', { count: progress.seenOften })}</li>}
        {progress.fading > 0 && <li>{t('progress.totals.fading', { count: progress.fading })}</li>}
      </ul>
      <p>{t('progress.totals.watched', { time: formatWatched(progress.watchedMs) })}</p>
    </section>
  );
}

/** Bars for one figure by week; each week is a list item that says its figures in words. */
function Bars({ weeks, value, label }: { weeks: ProgressWeek[]; value: (w: ProgressWeek) => number; label: string }) {
  const top = Math.max(1, ...weeks.map(value));
  return (
    <figure className="bars">
      <figcaption>{label}</figcaption>
      <ol className="bars-list">
        {weeks.map((w) => {
          const text = t('progress.chart.week', {
            date: formatDate(w.start, { day: 'numeric', month: 'short' }),
            known: t('progress.totals.known', { count: w.known }),
            time: formatWatched(w.watchedMs),
          });
          return (
            <li key={w.start} aria-label={text} title={text}>
              <span className="bar" style={{ height: `${Math.round((100 * value(w)) / top)}%` }} />
            </li>
          );
        })}
      </ol>
    </figure>
  );
}

function Chart({ weeks }: { weeks: ProgressWeek[] }) {
  return (
    <section className="chart" aria-labelledby="chart-title">
      <h2 id="chart-title">{t('progress.chart.title')}</h2>
      <div className="chart-row">
        <Bars weeks={weeks} value={(w) => w.known} label={t('progress.chart.known')} />
        <Bars weeks={weeks} value={(w) => w.watchedMs} label={t('progress.chart.watched')} />
      </div>
      <p className="muted">{t('progress.chart.note')}</p>
    </section>
  );
}

function SessionItem({ session, open }: { session: WatchSummary; open: boolean }) {
  const words = (keys: string[]) => formatList(keys.slice(0, 30).map(wordOf));
  const figures = [
    formatWatched(session.watchedMs),
    t('progress.sessions.new', { count: session.newCount }),
    session.mined.length > 0 && t('progress.sessions.mined', { count: session.mined.length }),
    session.nowKnown.length > 0 && t('progress.sessions.nowKnown', { count: session.nowKnown.length }),
  ].filter((x): x is string => Boolean(x));
  return (
    <li id={`session-${session.id}`} className="session">
      <Collapsible defaultOpen={open} data-variant="card">
        <CollapsibleTrigger>
          <span className="session-head">
            <span className="session-title">{session.title || t('progress.sessions.untitled', { host: session.host })}</span>
            <span className="muted">
              {formatDate(session.startedAt)} · {figures.join(' · ')}
            </span>
          </span>
        </CollapsibleTrigger>
        <CollapsiblePanel>
          <div className="session-body">
            <EpisodeLink id={session.id} />
            {session.newWords.length > 0 && <p lang={session.lang}>{t('progress.sessions.newWords', { words: words(session.newWords) })}</p>}
            {session.nowKnown.length > 0 && <p lang={session.lang}>{t('progress.sessions.nowKnownWords', { words: words(session.nowKnown) })}</p>}
            {session.mined.length > 0 && <p lang={session.lang}>{t('progress.sessions.minedWords', { words: formatList(session.mined.slice(0, 30)) })}</p>}
            {session.hardLines.length > 0 && (
              <>
                <h3>{t('progress.sessions.hard')}</h3>
                <ul className="hard-lines">
                  {session.hardLines.map((line) => (
                    <li key={`${line.atMs}-${line.text}`}>
                      <span lang={session.lang}>{line.text}</span>{' '}
                      <span className="muted">
                        {[line.lookups > 0 && t('progress.sessions.lookups', { count: line.lookups }), line.replays > 0 && t('progress.sessions.replays', { count: line.replays })].filter(Boolean).join(', ')}
                      </span>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>
        </CollapsiblePanel>
      </Collapsible>
    </li>
  );
}

/** Sessions on the first screen. */
const FIRST_SESSIONS = 5;

function Sessions({ sessions, focus }: { sessions: WatchSummary[]; focus?: string }) {
  useEffect(() => {
    if (focus) document.getElementById(`session-${focus}`)?.scrollIntoView({ block: 'center' });
  }, [focus]);
  const older = sessions.slice(FIRST_SESSIONS);
  const item = (s: WatchSummary, i = -1) => <SessionItem key={s.id} session={s} open={focus ? s.id === focus : i === 0} />;
  return (
    <section className="sessions" aria-labelledby="sessions-title">
      <h2 id="sessions-title">{t('progress.sessions.title')}</h2>
      {!sessions.length && <p className="muted">{t('progress.sessions.none')}</p>}
      <ul className="session-list">{sessions.slice(0, FIRST_SESSIONS).map(item)}</ul>
      {/* W64: older sessions are a second level; opened when the address names one of them. */}
      {older.length > 0 && (
        <Collapsible defaultOpen={older.some((s) => s.id === focus)}>
          <CollapsibleTrigger>{t('practice.progress.older', { count: older.length })}</CollapsibleTrigger>
          <CollapsiblePanel>
            <ul className="session-list">{older.map((s) => item(s))}</ul>
          </CollapsiblePanel>
        </Collapsible>
      )}
    </section>
  );
}

/** The session named in the address (`#session-<id>`), if any. */
function focusedSession(): string | undefined {
  const m = /^#session-(.+)$/.exec(location.hash);
  return m ? decodeURIComponent(m[1]!) : undefined;
}

export function ProgressPage() {
  useT();
  const [lang, setLang] = useState<string>();
  const [progress, setProgress] = useState<Progress>();
  const [problem, setProblem] = useState('');
  const [timeChanged, setTimeChanged] = useState(0);

  useEffect(() => {
    void loadSettings().then((s) => setLang(s.targetLang));
  }, []);

  const refresh = useCallback(() => {
    if (!lang) return;
    loadProgress(lang).then(setProgress, (e: unknown) => setProblem(t('progress.error', { error: e instanceof Error ? e.message : String(e) })));
  }, [lang]);
  useEffect(refresh, [refresh]);

  return (
    <main className="progress-page">
      <header>
        <h1>{t('progress.title')}</h1>
        {lang && <p className="muted">{t('progress.learning', { language: languageName(lang) })}</p>}
      </header>
      {lang && <SweepSection lang={lang} onAnswered={refresh} />}
      {problem && <p role="alert">{problem}</p>}
      {!progress && !problem && <p className="muted">{t('progress.loading')}</p>}
      {progress && (
        <>
          <Totals progress={progress} lang={lang ?? ''} />
          {lang && <KnownCharsLine lang={lang} />}
          <Chart weeks={progress.weeks} />
          {/* W55: shows and books over time (DISC-10), the time log (DISC-13) and goals (DISC-14). */}
          {lang && <ShowsSection lang={lang} refresh={timeChanged} />}
          {lang && <EarSection lang={lang} />}
          {lang && <ListeningCheck lang={lang} />}
          {lang && <GrammarSection lang={lang} />}
          {lang && <TimeSection lang={lang} onChange={() => setTimeChanged((n) => n + 1)} />}
          {lang && <GoalsSection lang={lang} refresh={timeChanged} />}
          <Sessions sessions={progress.sessions} focus={focusedSession()} />
        </>
      )}
    </main>
  );
}
