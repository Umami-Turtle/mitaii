/**
 * W55 on the progress page:
 *
 * - DISC-10: "you now understand X % of this show", week by week, per series and book; hours listened;
 *   pages read.
 * - DISC-13: the immersion time log: minutes a day from watching, reading and manga, by kind, and time
 *   done outside the app added by hand (one Undo for a removal).
 * - DISC-14: goals the learner chooses, counted by the week and forgiving: no streak to lose, no
 *   message about a missed day.
 */
import { Button } from '@ui-sdk/react/button';
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from '@ui-sdk/react/collapsible';
import { Field, FieldDescription, FieldLabel } from '@ui-sdk/react/field';
import { Input } from '@ui-sdk/react/input';
import { NumberInput, NumberInputControl, NumberInputDecrement, NumberInputGroup, NumberInputIncrement } from '@ui-sdk/react/number-input';
import { Progress, ProgressIndicator, ProgressTrack } from '@ui-sdk/react/progress';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@ui-sdk/react/select';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { formatDate, formatNumber } from '../../lib/i18n/format.ts';
import { getLocale } from '../../lib/i18n/core.ts';
import { useT } from '../../lib/i18n/react.tsx';
import { dayOf } from '../../lib/knowledge/history.ts';
import type { LibraryEntry } from '../../lib/library/catalog.ts';
import { library } from '../../lib/library/client.ts';
import type { GoalKind, GoalProgress } from '../../lib/library/goals.ts';
import type { LibraryProgress, TimeView } from '../../lib/library/service.ts';
import { dayMinutes, TIME_KINDS, type ManualEntry, type TimeKind } from '../../lib/library/timelog.ts';
import { DifficultyChip, formatMinutes, percent, roughPercent } from '../../lib/library/ui.tsx';

const libraryUrl = 'library.html';
const dayDate = (day: string) => {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y!, m! - 1, d!, 12).getTime();
};
const kindName = (t: ReturnType<typeof useT>, kind: TimeKind) => t(`library.time.kind.${kind}`);

/** Small week-by-week bars of one share; each bar is a list item that says its figure. */
function ShareBars({ weeks, label }: { weeks: LibraryProgress['series'][number]['weeks']; label: string }) {
  const t = useT();
  return (
    <figure className="bars share-bars">
      <figcaption className="visually-hidden">{label}</figcaption>
      <ol className="bars-list">
        {weeks.map((w) => {
          const text = t('library.progress.week', { date: formatDate(w.start, { day: 'numeric', month: 'short' }), percent: percent(w.ratio) });
          return (
            <li key={w.start} aria-label={text} title={text}>
              <span className="bar" style={{ height: `${Math.max(2, Math.round(Math.max(0, w.ratio - 0.5) * 200))}%` }} />
            </li>
          );
        })}
      </ol>
    </figure>
  );
}

/** Shows and books on the first screen; the others open below. */
const FIRST_SHOWS = 4;

/** W64: what is not used every time, behind one line that opens it. */
function Second({ label, children, open, onOpenChange }: { label: string; children: ReactNode; open?: boolean; onOpenChange?: (open: boolean) => void }) {
  return (
    <Collapsible className="second-level" {...(open !== undefined && { open, onOpenChange })}>
      <CollapsibleTrigger>{label}</CollapsibleTrigger>
      <CollapsiblePanel>{children}</CollapsiblePanel>
    </Collapsible>
  );
}

export function ShowsSection({ lang, refresh = 0 }: { lang: string; refresh?: number }) {
  const t = useT();
  const [progress, setProgress] = useState<LibraryProgress>();
  useEffect(() => {
    void library.progress(lang).then(setProgress, () => setProgress({ series: [], listenedMinutes: 0, readMinutes: 0, pagesRead: 0, mangaPages: 0 }));
  }, [lang, refresh]);
  if (!progress) return null;
  const more = progress.series.slice(FIRST_SHOWS);
  const show = (s: LibraryProgress['series'][number]) => (
    <li key={s.series} className="show">
      <p>
        <span lang={lang}>{t('library.progress.now', { percent: percent(s.now.total ? s.now.known / s.now.total : 0), title: s.title })}</span> <DifficultyChip coverage={s.now} pace={s.pace} />
        {s.ear !== undefined && <span className="muted show-ear"> {t('practice.ear.share', { percent: roughPercent(s.ear) })}</span>}
      </p>
      <ShareBars weeks={s.weeks} label={t('library.progress.chart', { title: s.title })} />
    </li>
  );
  return (
    <section className="shows" aria-labelledby="shows-title">
      <h2 id="shows-title">{t('library.progress.title')}</h2>
      <ul className="totals-detail">
        <li>{t('library.progress.listened', { time: formatMinutes(progress.listenedMinutes) })}</li>
        <li>{t('library.progress.pages', { books: formatNumber(progress.pagesRead), manga: formatNumber(progress.mangaPages) })}</li>
      </ul>
      {!progress.series.length && <p className="muted">{t('library.progress.none')}</p>}
      <ul className="show-list">{progress.series.slice(0, FIRST_SHOWS).map(show)}</ul>
      {more.length > 0 && (
        <Second label={t('practice.progress.moreShows', { count: more.length })}>
          <ul className="show-list">{more.map(show)}</ul>
        </Second>
      )}
      {progress.series.some((s) => s.ear !== undefined) && <p className="muted lib-note">{t('practice.ear.how')}</p>}
      <p>
        <Button data-variant="ghost" render={<a href={libraryUrl} />}>
          {t('library.progress.openLibrary')}
        </Button>
      </p>
    </section>
  );
}

function ManualForm({ lang, onAdded }: { lang: string; onAdded: (entry: ManualEntry) => void }) {
  const t = useT();
  const [day, setDay] = useState(() => dayOf(Date.now()));
  const [minutes, setMinutes] = useState<number | null>(30);
  const [kind, setKind] = useState<TimeKind>('listen');
  const [note, setNote] = useState('');
  const [problem, setProblem] = useState('');
  return (
    <form
      className="time-form"
      aria-label={t('library.time.add')}
      onSubmit={(e) => {
        e.preventDefault();
        if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !minutes || minutes <= 0) return setProblem(t('library.time.bad'));
        setProblem('');
        void library.addTime({ lang, day, minutes, kind, ...(note.trim() && { note: note.trim() }) }).then((entry) => {
          if (!entry) return setProblem(t('library.time.bad'));
          setNote('');
          onAdded(entry);
        });
      }}
    >
      <p className="muted">{t('library.time.addHint')}</p>
      <div className="time-fields">
        <Field>
          <FieldLabel>{t('library.time.date')}</FieldLabel>
          <Input type="date" value={day} max={dayOf(Date.now())} onValueChange={(v: string) => setDay(v)} />
        </Field>
        <Field>
          <FieldLabel>{t('library.time.minutes')}</FieldLabel>
          <NumberInput locale={getLocale()} value={minutes} min={1} max={1440} step={5} onValueChange={(v) => setMinutes(v)}>
            <NumberInputGroup>
              <NumberInputDecrement aria-label={t('settings.review.less', { label: t('library.time.minutes') })} />
              <NumberInputControl />
              <NumberInputIncrement aria-label={t('settings.review.more', { label: t('library.time.minutes') })} />
            </NumberInputGroup>
          </NumberInput>
        </Field>
        <Field>
          <FieldLabel>{t('library.time.kind')}</FieldLabel>
          <Select value={kind} onValueChange={(v) => v && setKind(v as TimeKind)}>
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {TIME_KINDS.map((k) => (
                <SelectItem key={k} value={k}>
                  {kindName(t, k)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Field className="time-note">
          <FieldLabel>{t('library.time.note')}</FieldLabel>
          <Input value={note} onValueChange={(v: string) => setNote(v)} autoComplete="off" />
        </Field>
      </div>
      {problem && <p role="alert">{problem}</p>}
      <Button type="submit" data-variant="solid">
        {t('library.time.save')}
      </Button>
    </form>
  );
}

export function TimeSection({ lang, onChange }: { lang: string; onChange?: () => void }) {
  const t = useT();
  const [view, setView] = useState<TimeView>();
  const [status, setStatus] = useState<{ text: string; undo?: ManualEntry }>();
  const load = useCallback(() => void library.time(lang).then(setView, () => {}), [lang]);
  useEffect(load, [load]);
  if (!view) return null;
  const entryText = (e: ManualEntry) => t('library.time.entry', { date: formatDate(dayDate(e.day), { dateStyle: 'medium' }), kind: kindName(t, e.kind), time: formatMinutes(e.minutes) });
  const top = Math.max(1, ...view.days.map((d) => dayMinutes(d.totals)));
  const changed = () => {
    load();
    onChange?.();
  };
  const kinds = (totals: Partial<Record<TimeKind, number>>) =>
    TIME_KINDS.filter((k) => (totals[k] ?? 0) >= 1)
      .map((k) => `${kindName(t, k)} ${formatMinutes(totals[k]!)}`)
      .join(' · ');
  return (
    <section className="time" aria-labelledby="time-title">
      <h2 id="time-title">{t('library.time.title')}</h2>
      <ul className="totals-detail">
        <li>
          {t('library.time.week', { time: formatMinutes(view.week.minutes) })}
          {view.week.minutes >= 1 && <span className="muted"> ({kinds(view.week.kinds)})</span>}
        </li>
        <li>{t('library.time.month', { time: formatMinutes(view.month.minutes) })}</li>
        <li>{t('library.time.all', { time: formatMinutes(view.all.minutes) })}</li>
      </ul>
      <figure className="bars time-bars">
        <figcaption>{t('library.time.chart')}</figcaption>
        <ol className="bars-list">
          {view.days.map((d) => {
            const minutes = dayMinutes(d.totals);
            const text = t('library.time.day', { date: formatDate(dayDate(d.day), { weekday: 'short', day: 'numeric', month: 'short' }), time: formatMinutes(minutes) });
            return (
              <li key={d.day} aria-label={text} title={text}>
                <span className="bar" style={{ height: `${Math.round((100 * minutes) / top)}%` }} />
              </li>
            );
          })}
        </ol>
      </figure>
      <Second label={t('library.time.add')}>
        <ManualForm
          lang={lang}
          onAdded={(entry) => {
            setStatus({ text: t('library.time.added', { time: formatMinutes(entry.minutes), kind: kindName(t, entry.kind) }) });
            changed();
          }}
        />
      </Second>
      <div role="status" className="time-status">
        {status && (
          <p>
            {status.text}{' '}
            {status.undo && (
              <Button
                data-variant="ghost"
                onClick={() => {
                  const back = status.undo!;
                  setStatus(undefined);
                  void library.addTime(back).then(changed);
                }}
              >
                {t('library.time.undo')}
              </Button>
            )}
          </p>
        )}
      </div>
      {view.manual.length > 0 && (
        <Second label={t('practice.progress.manual', { count: view.manual.length })}>
          <ul className="manual-list">
            {view.manual.map((e) => (
              <li key={e.id}>
                <span>{entryText(e)}</span>
                {e.note && <span className="muted"> · {e.note}</span>}{' '}
                <Button
                  data-variant="ghost"
                  aria-label={t('library.time.removeName', { entry: entryText(e) })}
                  onClick={() =>
                    void library.removeTime(e.id).then((removed) => {
                      setStatus({ text: t('library.time.removed', { entry: entryText(e) }), undo: removed });
                      changed();
                    })
                  }
                >
                  {t('library.time.remove')}
                </Button>
              </li>
            ))}
          </ul>
        </Second>
      )}
    </section>
  );
}

function goalName(t: ReturnType<typeof useT>, g: GoalProgress): string {
  if (g.kind === 'minutes') return t('library.goals.minutes.name', { minutes: g.goal.perDay });
  if (g.kind === 'cards') return t('library.goals.cards.name', { count: g.goal.perWeek });
  return t('library.goals.finish.name', { title: g.goal.title, date: formatDate(dayDate(g.goal.by), { dateStyle: 'medium' }) });
}

function GoalItem({ g, onRemove, onNewDate }: { g: GoalProgress; onRemove: () => void; onNewDate: (by: string) => void }) {
  const t = useT();
  const name = goalName(t, g);
  const [date, setDate] = useState('');
  let value = 0;
  let max = 1;
  const lines: string[] = [];
  if (g.kind === 'minutes') {
    value = Math.min(g.week.minutes, g.weekTarget);
    max = g.weekTarget;
    lines.push(t('library.goals.minutes.week', { done: formatNumber(g.week.minutes), target: formatNumber(g.weekTarget) }));
    lines.push(g.week.met ? t('library.goals.minutes.met') : t('library.goals.minutes.left', { count: Math.max(0, g.weekTarget - g.week.minutes) }));
    if (g.past.length) lines.push(t('library.goals.weeksMet', { met: g.metWeeks, count: g.past.length }));
  } else if (g.kind === 'cards') {
    value = Math.min(g.week, g.goal.perWeek);
    max = g.goal.perWeek;
    lines.push(t('library.goals.cards.week', { done: g.week, target: g.goal.perWeek }));
    if (g.past.length) lines.push(t('library.goals.weeksMet', { met: g.metWeeks, count: g.past.length }));
  } else {
    value = Math.round(g.done * 100);
    max = 100;
    if (g.finished) lines.push(t('library.goals.finish.done'));
    else if (g.passed) lines.push(t('library.goals.finish.passed', { percent: percent(g.done) }));
    else if (g.daysLeft === 0) lines.push(t('library.goals.finish.today', { percent: percent(g.done) }));
    else lines.push(t('library.goals.finish.status', { percent: percent(g.done), pages: g.perDay }));
  }
  return (
    <li className="goal" data-kind={g.kind}>
      <h3>{name}</h3>
      <Progress value={value} max={Math.max(1, max)} aria-label={name} getValueLabel={() => lines[0] ?? ''}>
        <ProgressTrack>
          <ProgressIndicator />
        </ProgressTrack>
      </Progress>
      {lines.map((l) => (
        <p key={l} className="goal-line">
          {l}
        </p>
      ))}
      {g.kind === 'minutes' && (
        <ol className="goal-days" aria-hidden="true">
          {g.days.map((d) => (
            <li key={d.day} data-future={d.future || undefined} data-time={d.minutes > 0 || undefined} title={t('library.goals.day', { day: formatDate(dayDate(d.day), { weekday: 'short' }), time: formatMinutes(d.minutes) })}>
              {formatDate(dayDate(d.day), { weekday: 'narrow' })}
            </li>
          ))}
        </ol>
      )}
      <div className="goal-actions">
        {g.kind === 'finish' && g.passed && (
          <>
            <Field>
              <FieldLabel>{t('library.goals.newDate')}</FieldLabel>
              <Input type="date" value={date} min={dayOf(Date.now())} onValueChange={(v: string) => setDate(v)} />
            </Field>
            <Button disabled={!date} onClick={() => onNewDate(date)}>
              {t('library.goals.save')}
            </Button>
          </>
        )}
        <Button data-variant="ghost" onClick={onRemove} aria-label={t('library.goals.removeName', { goal: name })}>
          {t('library.goals.remove')}
        </Button>
      </div>
    </li>
  );
}

function GoalForm({ lang, onSaved }: { lang: string; onSaved: () => void }) {
  const t = useT();
  const [kind, setKind] = useState<GoalKind>('minutes');
  const [amount, setAmount] = useState<number | null>(20);
  const [source, setSource] = useState('');
  const [by, setBy] = useState('');
  const [books, setBooks] = useState<LibraryEntry[]>();
  const [problem, setProblem] = useState('');
  useEffect(() => {
    if (kind === 'finish' && !books) void library.entries(lang).then((e) => setBooks(e.filter((x) => (x.kind === 'book' || x.kind === 'manga') && !x.hidden && (x.progress ?? 0) < 1)), () => setBooks([]));
  }, [kind, lang, books]);
  const save = () => {
    const book = books?.find((b) => b.id === source);
    const goal =
      kind === 'minutes' ? (amount ? { kind, lang, perDay: amount } : undefined) : kind === 'cards' ? (amount ? { kind, lang, perWeek: amount } : undefined) : book && by ? { kind, lang, source: book.id, title: book.title, by } : undefined;
    if (!goal) return setProblem(t('library.goals.bad'));
    setProblem('');
    void library.saveGoal(goal).then(
      (g) => (g ? onSaved() : setProblem(t('library.goals.bad'))),
      (e: unknown) => setProblem(t('library.goals.problem', { error: e instanceof Error ? e.message : String(e) })),
    );
  };
  return (
    <form
      className="goal-form"
      aria-label={t('library.goals.add')}
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <div className="time-fields">
        <Field>
          <FieldLabel>{t('library.goals.kind')}</FieldLabel>
          <Select
            value={kind}
            onValueChange={(v) => {
              if (!v) return;
              setKind(v as GoalKind);
              setAmount(v === 'cards' ? 30 : 20);
            }}
          >
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {(['minutes', 'finish', 'cards'] as const).map((k) => (
                <SelectItem key={k} value={k}>
                  {t(`library.goals.kind.${k}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        {kind !== 'finish' ? (
          <Field>
            <FieldLabel>{kind === 'minutes' ? t('library.goals.perDay') : t('library.goals.perWeek')}</FieldLabel>
            <NumberInput key={kind} locale={getLocale()} value={amount} min={1} max={kind === 'minutes' ? 1440 : 10000} step={5} onValueChange={(v) => setAmount(v)}>
              <NumberInputGroup>
                <NumberInputDecrement aria-label={t('settings.review.less', { label: kind === 'minutes' ? t('library.goals.perDay') : t('library.goals.perWeek') })} />
                <NumberInputControl />
                <NumberInputIncrement aria-label={t('settings.review.more', { label: kind === 'minutes' ? t('library.goals.perDay') : t('library.goals.perWeek') })} />
              </NumberInputGroup>
            </NumberInput>
          </Field>
        ) : books && !books.length ? (
          <p className="muted">{t('library.goals.noBooks')}</p>
        ) : (
          <>
            <Field>
              <FieldLabel>{t('library.goals.source')}</FieldLabel>
              <Select value={source || null} onValueChange={(v) => v && setSource(v)}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {(books ?? []).map((b) => (
                    <SelectItem key={b.id} value={b.id}>
                      {b.title}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field>
              <FieldLabel>{t('library.goals.by')}</FieldLabel>
              <Input type="date" value={by} min={dayOf(Date.now())} onValueChange={(v: string) => setBy(v)} />
            </Field>
          </>
        )}
      </div>
      {problem && <p role="alert">{problem}</p>}
      <Button type="submit" data-variant="solid">
        {t('library.goals.save')}
      </Button>
    </form>
  );
}

export function GoalsSection({ lang, refresh }: { lang: string; refresh?: number }) {
  const t = useT();
  const [goals, setGoals] = useState<GoalProgress[]>();
  const [adding, setAdding] = useState(false);
  const load = useCallback(() => void library.goals(lang).then(setGoals, () => setGoals([])), [lang]);
  useEffect(load, [load, refresh]);
  if (!goals) return null;
  return (
    <section className="goals" aria-labelledby="goals-title">
      <h2 id="goals-title">{t('library.goals.title')}</h2>
      <p className="muted">{t('library.goals.intro')}</p>
      {!goals.length && <p className="muted">{t('library.goals.none')}</p>}
      <ul className="goal-list">
        {goals.map((g) => (
          <GoalItem key={g.goal.id} g={g} onRemove={() => void library.removeGoal(g.goal.id).then(load)} onNewDate={(by) => void library.saveGoal({ ...g.goal, by } as never).then(load)} />
        ))}
      </ul>
      <Second label={t('library.goals.add')} open={adding} onOpenChange={setAdding}>
        <GoalForm
          lang={lang}
          onSaved={() => {
            setAdding(false);
            load();
          }}
        />
      </Second>
    </section>
  );
}
