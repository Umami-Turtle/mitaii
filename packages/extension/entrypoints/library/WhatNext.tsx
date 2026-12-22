/**
 * W73 (DISC-06, DISC-07): what to watch or read next, at the top of the library: up to three titles, best
 * first, each with why and one button. Below, closed: everything not started yet with how near it is (W64,
 * DISC-15) and a small form that puts a title on the learner's list. A title whose words mitaii does not have
 * says so; the learner can add its subtitles or, for Japanese, ask Jiten.
 */
import { Button } from '@ui-sdk/react/button';
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from '@ui-sdk/react/collapsible';
import { Field, FieldDescription, FieldLabel } from '@ui-sdk/react/field';
import { Input } from '@ui-sdk/react/input';
import { Menu, MenuContent, MenuItem, MenuTrigger } from '@ui-sdk/react/menu';
import { useMemo, useRef, useState } from 'react';
import { useT } from '../../lib/i18n/react.tsx';
import type { LibraryEntry } from '../../lib/library/catalog.ts';
import { library } from '../../lib/library/client.ts';
import { JitenError, jitenPage, jitenWords, JITEN_LICENCE, jitenOrigin, searchJiten, type JitenTitle } from '../../lib/library/jiten.ts';
import { rankNext, type NextPick } from '../../lib/library/next.ts';
import { webUrl } from '../../lib/library/plans.ts';
import { DifficultyChip, percent, roughPercent } from '../../lib/library/ui.tsx';
import { send } from '../../lib/protocol.ts';
import { askAccess } from '../../lib/reader/fetch-page.ts';

/** Suggestions shown: enough to choose from, few enough to choose. */
const SHOWN = 3;

/** DISC-15: titles not started yet, fewest words missing first; those whose words are not known last. */
export function notStarted(entries: readonly LibraryEntry[]): LibraryEntry[] {
  return entries
    .filter((e) => !e.hidden && (e.toReady !== undefined || (e.planned !== undefined && !e.progress)))
    .sort((a, b) => (a.toReady ?? Infinity) - (b.toReady ?? Infinity) || b.lastAt - a.lastAt);
}

type T = ReturnType<typeof useT>;
const readyText = (t: T, words: number) => (words ? t('practice.ready.words', { count: words }) : t('practice.ready.now'));

/** What is expected of a title, and what that is from. */
function knownText(t: T, known: number | undefined, basis: NextPick['basis'], episodes: number | undefined): string {
  if (known === undefined) return t('next.unknown');
  if (basis === 'series') return t('next.expected', { percent: roughPercent(known), count: episodes ?? 1 });
  if (basis === 'jiten') return t('next.aboutKnown', { percent: roughPercent(known) });
  return t('next.known', { percent: percent(known) });
}

function reasonsText(t: T, pick: NextPick): string[] {
  const { entry } = pick;
  return pick.reasons.flatMap((r) => {
    // The title of a next episode names its series already.
    if (r === 'series') return pick.kind === 'nextEpisode' ? [] : [t('next.reason.series', { series: entry.seriesTitle })];
    if (r === 'author') return entry.author ? [t('next.reason.author', { author: entry.author })] : [];
    return [t(`next.reason.${r}`)];
  });
}

async function toBase64(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

async function linesOf(file: File) {
  const parsed = await send({ type: 'readSubtitleFile', base64: await toBase64(file), name: file.name });
  return parsed.cues.map((c) => ({ text: c.text.replace(/\s*\n\s*/g, ' '), startMs: c.startMs, endMs: c.endMs }));
}

function Pick({ pick, onPrime }: { pick: NextPick; onPrime: (source: string) => void }) {
  const t = useT();
  const { entry } = pick;
  const next = pick.kind === 'nextEpisode' ? entry.nextEpisode : undefined;
  const coverage = next ? next.coverage : entry.coverage;
  const why = [knownText(t, pick.known, pick.basis, pick.episodes), ...reasonsText(t, pick)].join(' · ');
  return (
    <li className="next-pick" data-kind={pick.kind} data-id={entry.id}>
      <div className="next-pick-text">
        <div className="lib-entry-head">
          <h3 className="lib-entry-title" lang={next ? undefined : entry.lang}>
            {next ? t('next.episodeAfter', { series: entry.seriesTitle, episode: entry.episode! }) : entry.title}
          </h3>
          {pick.known !== undefined && <DifficultyChip coverage={coverage} label={next ? undefined : entry.label} pace={next ? undefined : entry.pace} />}
        </div>
        <p className="lib-entry-where muted">{why}</p>
      </div>
      {entry.open ? (
        <Button
          render={<a href={entry.open} target="_blank" rel="noopener" />}
          aria-label={next ? t('next.openEpisodeName', { episode: entry.episode!, series: entry.seriesTitle }) : t(pick.kind === 'continue' ? 'library.entry.continueName' : 'next.startName', { title: entry.title })}
        >
          {next ? t('next.openEpisode', { episode: entry.episode! }) : t(pick.kind === 'continue' ? 'library.entry.continue' : 'next.start')}
        </Button>
      ) : (
        entry.source &&
        entry.upcoming &&
        entry.basis !== 'jiten' && (
          <Button onClick={() => onPrime(entry.source!)} aria-label={t('library.entry.primeName', { title: entry.title })}>
            {t('library.entry.prime')}
          </Button>
        )
      )}
    </li>
  );
}

/** DISC-07: the title's word counts from Jiten, after the learner picked which title it is. */
function Jiten({ entry, onDone }: { entry: LibraryEntry; onDone: () => void }) {
  const t = useT();
  const [state, setState] = useState<'idle' | 'looking' | 'reading'>('idle');
  const [found, setFound] = useState<JitenTitle[]>();
  const [problem, setProblem] = useState('');
  const run = async (step: 'looking' | 'reading', work: () => Promise<void>) => {
    setState(step);
    setProblem('');
    try {
      await work();
    } catch (error) {
      setProblem(t(`next.jiten.problem.${error instanceof JitenError ? error.problem : 'failed'}`));
    } finally {
      setState('idle');
    }
  };
  const look = () => {
    // The site is asked for in this very click.
    const allowed = askAccess(jitenOrigin());
    void run('looking', async () => {
      await allowed;
      setFound(await searchJiten(entry.seriesTitle || entry.title));
    });
  };
  const choose = (title: JitenTitle) =>
    void run('reading', async () => {
      const { words, rest } = await jitenWords(title);
      await library.savePlan({ id: entry.planned!, lang: entry.lang, title: entry.title, kind: title.kind, ...(entry.url && { url: entry.url }), jiten: { id: title.id, title: title.title } }, { words, rest });
      setFound(undefined);
      onDone();
    });
  return (
    <div className="next-jiten">
      {!found && (
        <>
          <Button data-variant="ghost" onClick={look} disabled={state !== 'idle'} focusableWhenDisabled aria-label={`${t('next.jiten.look')}: ${entry.title}`}>
            {state === 'looking' ? t('next.jiten.looking') : t('next.jiten.look')}
          </Button>
          <span className="muted lib-note">{t('next.jiten.about')}</span>
        </>
      )}
      {found && !found.length && <p role="status">{t('next.jiten.none')}</p>}
      {found && found.length > 0 && (
        <div role="group" aria-label={t('next.jiten.which')} className="next-jiten-which">
          <p>{state === 'reading' ? t('next.jiten.reading') : t('next.jiten.which')}</p>
          {found.map((f) => (
            <Button key={f.id} disabled={state !== 'idle'} focusableWhenDisabled onClick={() => choose(f)}>
              <span lang="ja">{f.title}</span>
              {f.english && <span className="muted"> {f.english}</span>} <span className="muted">· {t(`library.entry.${f.kind}`)}</span>
            </Button>
          ))}
          <Button data-variant="ghost" onClick={() => setFound(undefined)}>
            {t('next.jiten.cancel')}
          </Button>
        </div>
      )}
      {problem && <p role="alert">{problem}</p>}
    </div>
  );
}

function Waiting({ entry, onWords, onChange, onRemove }: { entry: LibraryEntry; onWords: (series: string) => void; onChange: () => void; onRemove: (entry: LibraryEntry) => void }) {
  const t = useT();
  const file = useRef<HTMLInputElement>(null);
  const [problem, setProblem] = useState('');
  const blank = entry.planned !== undefined && !entry.source && (entry.basis !== undefined || !entry.label);
  const attach = async (chosen: File | undefined) => {
    if (!chosen) return;
    setProblem('');
    try {
      const lines = await linesOf(chosen);
      if (!lines.length) return setProblem(t('next.add.noLines'));
      await library.savePlan({ id: entry.planned!, lang: entry.lang, title: entry.title, kind: entry.kind, ...(entry.url && { url: entry.url }) }, { lines });
      onChange();
    } catch (error) {
      setProblem(t('next.add.failed', { error: error instanceof Error ? error.message : String(error) }));
    }
  };
  return (
    <li>
      <span className="lib-waiting-title" lang={entry.lang}>
        {entry.open ? (
          <a href={entry.open} target="_blank" rel="noopener">
            {entry.title}
          </a>
        ) : (
          entry.title
        )}
      </span>
      <span className="muted">{entry.toReady !== undefined ? readyText(t, entry.toReady) : knownText(t, entry.label && entry.coverage ? entry.coverage.known / entry.coverage.total : undefined, entry.basis, entry.basisCount)}</span>
      {(entry.toReady ?? 0) > 0 && (
        <Button data-variant="ghost" onClick={() => onWords(entry.series)} aria-label={t('practice.ready.learnName', { title: entry.title })}>
          {t('practice.ready.learn')}
        </Button>
      )}
      {entry.planned && entry.id.startsWith('plan:') && (
        <Menu onAction={(value) => (value === 'subtitles' ? file.current?.click() : onRemove(entry))}>
          <MenuTrigger data-variant="ghost" aria-label={t('practice.entry.moreName', { title: entry.title })}>
            {t('practice.entry.more')}
          </MenuTrigger>
          <MenuContent align="start">
            <MenuItem value="subtitles">{t('next.subtitles')}</MenuItem>
            <MenuItem value="remove">{t('next.remove')}</MenuItem>
          </MenuContent>
        </Menu>
      )}
      <input ref={file} type="file" hidden aria-hidden="true" tabIndex={-1} accept=".srt,.vtt,.ass,.ssa,.ttml,.xml,.sbv,.sub,.txt,.zip" onChange={(e) => (void attach(e.target.files?.[0]), (e.target.value = ''))} />
      {blank && entry.lang === 'ja' && <Jiten entry={entry} onDone={onChange} />}
      {entry.basis === 'jiten' && entry.jiten && (
        <span className="muted lib-note">
          <a href={jitenPage(entry.jiten.id)} target="_blank" rel="noopener">
            {t('next.jiten.credit')}
          </a>
          <a href={JITEN_LICENCE} target="_blank" rel="license noopener" className="visually-hidden">
            CC BY-SA 4.0
          </a>
        </span>
      )}
      {problem && <p role="alert">{problem}</p>}
    </li>
  );
}

/** A title for the list: its name, and its link and subtitles when the learner has them. */
function AddTitle({ lang, onAdded }: { lang: string; onAdded: (title: string) => void }) {
  const t = useT();
  const [title, setTitle] = useState('');
  const [url, setUrl] = useState('');
  const [file, setFile] = useState<File>();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const form = useRef<HTMLFormElement>(null);
  const add = async () => {
    setBusy(true);
    setProblem('');
    try {
      const lines = file ? await linesOf(file) : [];
      if (file && !lines.length) return setProblem(t('next.add.noLines'));
      const link = webUrl(url) ?? webUrl(url.trim() && `https://${url.trim()}`);
      await library.savePlan({ lang, title, ...(link && { url: link }) }, { lines });
      onAdded(title.trim());
      setTitle('');
      setUrl('');
      setFile(undefined);
      form.current?.reset();
    } catch (error) {
      setProblem(t('next.add.failed', { error: error instanceof Error ? error.message : String(error) }));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Collapsible className="next-add">
      <CollapsibleTrigger data-variant="ghost">{t('next.add')}</CollapsibleTrigger>
      <CollapsiblePanel>
        <form
          ref={form}
          className="next-form"
          onSubmit={(event) => {
            event.preventDefault();
            if (title.trim() && !busy) void add();
          }}
        >
          <Field>
            <FieldLabel>{t('next.add.title')}</FieldLabel>
            <Input value={title} onValueChange={(v: string) => setTitle(v)} autoComplete="off" />
          </Field>
          <Field>
            <FieldLabel>{t('next.add.url')}</FieldLabel>
            <Input value={url} onValueChange={(v: string) => setUrl(v)} inputMode="url" autoComplete="off" spellCheck={false} />
          </Field>
          <Field>
            <FieldLabel>{t('next.add.file')}</FieldLabel>
            <Input type="file" accept=".srt,.vtt,.ass,.ssa,.ttml,.xml,.sbv,.sub,.txt,.zip" onChange={(e) => setFile((e.target as HTMLInputElement).files?.[0])} />
            <FieldDescription>{t('next.add.hint')}</FieldDescription>
          </Field>
          <Button type="submit" data-variant="solid" disabled={busy || !title.trim()} focusableWhenDisabled>
            {busy ? t('next.add.saving') : t('next.add.save')}
          </Button>
          {problem && <p role="alert">{problem}</p>}
        </form>
      </CollapsiblePanel>
    </Collapsible>
  );
}

export function WhatNext({ lang, entries, onWords, onPrime, onChange }: { lang: string; entries: readonly LibraryEntry[]; onWords: (series: string) => void; onPrime: (source: string) => void; /** The list changed: read the library again. */ onChange: () => void }) {
  const t = useT();
  // A title nothing is known about and that cannot be opened from here is no suggestion; the list below has it.
  const picks = useMemo(() => rankNext(entries).filter((p) => p.known !== undefined || p.entry.open).slice(0, SHOWN), [entries]);
  const waiting = useMemo(() => notStarted(entries), [entries]);
  const [said, setSaid] = useState<{ text: string; undo?: () => Promise<unknown> }>();
  const first = waiting[0];
  const remove = async (entry: LibraryEntry) => {
    const gone = await library.dropPlan(entry.planned!);
    if (gone) setSaid({ text: t('next.removed', { title: entry.title }), undo: () => library.savePlan(gone.plan, gone.words ?? {}) });
    onChange();
  };
  return (
    <section className="lib-next" {...(picks.length ? { 'aria-labelledby': 'next-heading' } : { 'aria-label': t('next.title') })}>
      {picks.length > 0 && (
        <>
          <h2 id="next-heading" title={t('next.how')}>
            {t('next.title')}
          </h2>
          <ul className="next-list">
            {picks.map((p) => (
              <Pick key={p.entry.id} pick={p} onPrime={onPrime} />
            ))}
          </ul>
        </>
      )}
      {first && (
        <Collapsible className="lib-waiting">
          <CollapsibleTrigger data-variant="ghost">
            <span>
              {t('practice.ready.title', { count: waiting.length })} {first.toReady !== undefined && <span className="muted">· {t('practice.ready.nearest', { title: first.title, when: readyText(t, first.toReady) })}</span>}
            </span>
          </CollapsibleTrigger>
          <CollapsiblePanel>
            <ul className="lib-waiting-list">
              {waiting.map((e) => (
                <Waiting key={e.id} entry={e} onWords={onWords} onChange={onChange} onRemove={(entry) => void remove(entry)} />
              ))}
            </ul>
            <p className="muted lib-note">
              {t('practice.ready.how')} {picks.length > 0 && t('next.how')}
            </p>
          </CollapsiblePanel>
        </Collapsible>
      )}
      <AddTitle
        lang={lang}
        onAdded={(title) => {
          setSaid({ text: t('next.add.done', { title }) });
          onChange();
        }}
      />
      <div role="status" className="next-status">
        {said && (
          <p>
            {said.text}{' '}
            {said.undo && (
              <Button
                data-variant="ghost"
                onClick={() => {
                  const { undo } = said;
                  setSaid(undefined);
                  void undo!().then(onChange);
                }}
              >
                {t('next.undo')}
              </Button>
            )}
          </p>
        )}
      </div>
    </section>
  );
}
