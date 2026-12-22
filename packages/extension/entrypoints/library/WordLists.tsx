/**
 * DISC-05 (W55): per series, show and book, "the 50 words that make up most of what you don't know
 * here", ranked by how much of the unknown running text each makes up, each with a scene (played or
 * opened at its moment) and a card in one click, or all the chosen ones at once with one Undo (an
 * episode's lines go through W51's bulk mining, so a saved moment gives its picture and sound).
 */
import { Button } from '@ui-sdk/react/button';
import { Checkbox, CheckboxIndicator } from '@ui-sdk/react/checkbox';
import { Field, FieldLabel } from '@ui-sdk/react/field';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@ui-sdk/react/select';
import { useEffect, useState } from 'react';
import { useT } from '../../lib/i18n/react.tsx';
import { library } from '../../lib/library/client.ts';
import type { LibraryMineResult, SeriesInfo, SeriesWord, SeriesWords } from '../../lib/library/service.ts';
import { DifficultyChip, labelName, percent, SceneLine } from '../../lib/library/ui.tsx';

function WordRow({ word, lang, checked, made, onCheck, onMake }: { word: SeriesWord; lang: string; checked: boolean; made: boolean; onCheck: (on: boolean) => void; onMake: () => void }) {
  const t = useT();
  const state = word.state === 'lookedUp' || word.state === 'seen' ? t(`library.words.state.${word.state}`) : '';
  return (
    <li className="lib-word" data-made={made || undefined} data-key={word.key}>
      <div className="lib-word-head">
        <label data-slot="label" className="lib-word-pick">
          <Checkbox checked={checked} disabled={made || !word.scene} onCheckedChange={(on) => onCheck(on === true)} aria-label={t('library.words.pick', { word: word.headword })}>
            <CheckboxIndicator aria-hidden="true">✓</CheckboxIndicator>
          </Checkbox>
          <span className="lib-word-headword" lang={lang}>
            {word.headword}
          </span>
          {word.reading && word.reading !== word.headword && (
            <span className="lib-word-reading" lang={lang}>
              {word.reading}
            </span>
          )}
          {word.gloss && <span className="lib-word-gloss">{word.gloss}</span>}
        </label>
        {word.scene && (
          <Button data-variant="ghost" disabled={made} focusableWhenDisabled onClick={onMake} aria-label={t('library.words.makeOneName', { word: word.headword })}>
            {made ? t('library.words.hasCard') : t('library.words.makeOne')}
          </Button>
        )}
      </div>
      <p className="lib-word-why muted">{[t('library.words.times', { count: word.count }), t('library.words.share', { percent: percent(word.share) }), state].filter(Boolean).join(' · ')}</p>
      {word.scene && <SceneLine view={word.scene} lang={lang} />}
    </li>
  );
}

function WordList({ lang, series, refresh }: { lang: string; series: string; refresh: number }) {
  const t = useT();
  const [list, setList] = useState<SeriesWords | null>();
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [made, setMade] = useState<Set<string>>(new Set());
  const [last, setLast] = useState<LibraryMineResult & { keys: string[] }>();
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setList(undefined);
    setPicked(new Set());
    void library.seriesWords(lang, series).then((l) => setList(l ?? null), () => setList(null));
  }, [lang, series]);
  // When the library is indexed again, the list is fetched again in place: cards just made, their Undo
  // and the words ticked stay.
  useEffect(() => {
    if (!refresh) return;
    let live = true;
    void library.seriesWords(lang, series).then((l) => live && l && setList(l), () => {});
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refresh]);

  if (list === undefined) return <p className="muted" role="status">{t('library.words.loading')}</p>;
  if (list === null) return <p className="muted">{t('library.words.none')}</p>;

  const make = async (keys: string[]) => {
    const items = keys.map((key) => list.words.find((w) => w.key === key)).filter((w): w is SeriesWord => Boolean(w?.scene)).map((w) => ({ key: w.key, source: w.scene!.source, unit: w.scene!.unit }));
    if (!items.length) return;
    setBusy(true);
    try {
      const r = await library.mine(lang, items);
      const done = new Set(made);
      for (const k of keys) done.add(k);
      setMade(done);
      setPicked(new Set());
      setLast({ ...r, keys });
      setStatus(r.duplicates || r.failed ? t('library.words.madeSome', { made: r.made.length, duplicates: r.duplicates, failed: r.failed }) : t('library.words.made', { count: r.made.length }));
    } finally {
      setBusy(false);
    }
  };
  const undo = async () => {
    if (!last) return;
    const n = await library.unmine(last.made);
    const done = new Set(made);
    for (const k of last.keys) done.delete(k);
    setMade(done);
    setLast(undefined);
    setStatus(t('library.words.undone', { count: n }));
  };
  const available = list.words.filter((w) => w.scene && !made.has(w.key));
  const coverage = list.coverage;
  return (
    <div className="lib-wordlist">
      <p>
        {t('library.words.summary', { percent: coverage.total ? percent(coverage.known / coverage.total) : percent(0), title: list.title })} <DifficultyChip coverage={coverage} label={list.label} pace={list.pace} />
      </p>
      {list.words.length ? <p className="muted">{t('library.words.covers', { count: list.words.length, percent: percent(list.list.covered) })}</p> : <p>{t('library.words.allKnown')}</p>}
      {list.words.length > 0 && (
        <div className="lib-word-tools">
          <Button onClick={() => setPicked(new Set(available.map((w) => w.key)))} disabled={!available.length}>
            {t('library.words.pickAll')}
          </Button>
          <Button data-variant="solid" disabled={!picked.size || busy} focusableWhenDisabled onClick={() => void make([...picked])}>
            {t('library.words.make', { count: picked.size })}
          </Button>
          <span role="status" className="lib-status">
            {status}{' '}
            {last && last.made.length > 0 && (
              <Button data-variant="ghost" onClick={() => void undo()}>
                {t('library.entry.undo')}
              </Button>
            )}
          </span>
        </div>
      )}
      <ol className="lib-words">
        {list.words.map((w) => (
          <WordRow
            key={w.key}
            word={w}
            lang={lang}
            checked={picked.has(w.key)}
            made={made.has(w.key)}
            onCheck={(on) =>
              setPicked((p) => {
                const next = new Set(p);
                if (on) next.add(w.key);
                else next.delete(w.key);
                return next;
              })
            }
            onMake={() => void make([w.key])}
          />
        ))}
      </ol>
    </div>
  );
}

export function WordLists({ lang, refresh, series, onSeries }: { lang: string; refresh: number; series?: string; onSeries: (series: string) => void }) {
  const t = useT();
  const [all, setAll] = useState<SeriesInfo[]>();
  useEffect(() => {
    void library.series(lang).then(setAll, () => setAll([]));
  }, [lang, refresh]);
  const chosen = series ?? all?.[0]?.series;
  if (!all) return <p className="muted" role="status">{t('library.words.loading')}</p>;
  if (!all.length) return <p className="muted">{t('library.words.none')}</p>;
  return (
    <section className="lib-wordlists" aria-label={t('library.tab.words')}>
      <Field>
        <FieldLabel>{t('library.words.choose')}</FieldLabel>
        <Select value={chosen} onValueChange={(v) => v && onSeries(v)}>
          <SelectTrigger>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {all.map((s) => (
              <SelectItem key={s.series} value={s.series}>
                {s.title}
                {s.label ? ` · ${labelName(s.label)}` : ''}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      {chosen && <WordList key={chosen} lang={lang} series={chosen} refresh={refresh} />}
    </section>
  );
}
