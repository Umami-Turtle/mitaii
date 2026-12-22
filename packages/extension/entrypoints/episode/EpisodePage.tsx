/**
 * MINE-13, MINE-14, MINE-18 and MINE-22 (W51): after watching. Opened from the end card of a video ("Words
 * to learn from this video") and from a session on the progress page, as `episode.html#<watch id>`.
 *
 * The words of the episode worth learning, best first, each with why and its best scene; the words fine to
 * skip in their own group; every line of the episode. Tick words and lines and make all the cards in one go:
 * a line saved while watching gives its picture and sound, other lines make text-only cards, flagged in the
 * review inbox. One Undo takes them all back. Cards for every word looked up are one button (MINE-22),
 * or made by themselves when the video ends if the learner turns that on.
 */
import { Button } from '@ui-sdk/react/button';
import { Checkbox, CheckboxIndicator } from '@ui-sdk/react/checkbox';
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from '@ui-sdk/react/collapsible';
import { useEffect, useMemo, useState } from 'react';
import type { Token } from '@mitaii/engine/view';
import { AfterWatching } from '../../lib/ai/AfterWatching.tsx'; // W72 (AI-11, AI-13, OUT-03)
import { formatNumber } from '../../lib/i18n/format.ts';
import { useT } from '../../lib/i18n/react.tsx';
import type { BulkResult } from '../../lib/mining/bulk.ts';
import { bulkItems, loadEpisodeView, type EpisodeView } from '../../lib/mining/episode-view.ts';
import { SettingSwitch } from '../../lib/mining/MiningSettings.tsx';
import { loadMiningSettings, saveMiningSettings } from '../../lib/mining/settings.ts';
import type { Suggestion } from '../../lib/mining/value.ts';
import { callModule } from '../../lib/modules/types.ts';
import { send } from '../../lib/protocol.ts';
import '../../lib/mining/mining.css';

/** Words shown before "Show more". */
const FIRST_WORDS = 30;

const episodeId = () => decodeURIComponent(location.hash.slice(1));

function loadView(id: string) {
  return loadEpisodeView(id, {
    analyze: (lang, lines) => send({ type: 'analyze', lang, lines }),
    entries: (lang, ids) => send({ type: 'entries', lang, ids }),
    call: (message) => callModule(message),
  });
}

/** A line with one token marked. */
function LineWith({ text, token, lang }: { text: string; token?: Token; lang: string }) {
  if (!token) return <span lang={lang}>{text}</span>;
  return (
    <span lang={lang}>
      {text.slice(0, token.start)}
      <mark>{text.slice(token.start, token.end)}</mark>
      {text.slice(token.end)}
    </span>
  );
}

function WordRow({ s, view, checked, made, onChange }: { s: Suggestion; view: EpisodeView; checked: boolean; made: boolean; onChange: (on: boolean) => void }) {
  const t = useT();
  const lang = view.episode.lang;
  const line = view.episode.lines[s.bestLine];
  const why = [
    t('mining.episode.times', { count: s.count }),
    s.seriesCount > 0 && t('mining.episode.series', { count: s.seriesCount }),
    s.plannedCount ? t('next.planned.times', { count: s.plannedCount }) : false, // W73 (MINE-27)
    s.rank != null ? (s.rank <= 2000 ? t('mining.episode.veryCommon') : s.rank <= 10_000 ? t('mining.episode.common') : t('mining.episode.rare')) : t('mining.episode.noRank'),
    s.lookedUp && t('mining.episode.lookedUp'),
  ].filter(Boolean);
  return (
    <li className="episode-word" data-made={made || undefined}>
      <label data-slot="label" className="episode-pick">
        <Checkbox checked={checked} disabled={made} onCheckedChange={(on) => onChange(on === true)} aria-label={t('mining.episode.pickWord', { word: s.headword })}>
          <CheckboxIndicator />
        </Checkbox>
        <span className="episode-headword" lang={lang}>
          {s.headword}
        </span>
        {s.reading && s.reading !== s.headword && (
          <span className="episode-reading" lang={lang}>
            {s.reading}
          </span>
        )}
        {s.gloss && <span className="episode-gloss">{s.gloss}</span>}
      </label>
      <p className="episode-why">
        <span className="episode-value">{t('mining.episode.value', { value: formatNumber(s.score) })}</span> · {why.join(' · ')}
        {made && <> · {t('mining.episode.made')}</>}
      </p>
      {line && (
        <p className="episode-scene">
          {view.moments.includes(s.bestLine) && <span className="episode-moment">{t('mining.episode.withMoment')} · </span>}
          <LineWith text={line.text} token={view.tokens[s.bestLine]?.[s.bestToken]} lang={lang} />
        </p>
      )}
    </li>
  );
}

export function EpisodePage() {
  const t = useT();
  const [id] = useState(episodeId);
  const [view, setView] = useState<EpisodeView | null>();
  const [words, setWords] = useState<Set<string>>(new Set());
  const [lines, setLines] = useState<Set<number>>(new Set());
  const [made, setMade] = useState<Set<string>>(new Set());
  const [madeLines, setMadeLines] = useState<Set<number>>(new Set());
  const [result, setResult] = useState<BulkResult & { words: string[]; lines: number[] }>();
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [more, setMore] = useState(false);
  const [linesOpen, setLinesOpen] = useState(false);
  const [autoMine, setAutoMine] = useState(false);
  const [autoMade, setAutoMade] = useState<BulkResult['made']>();

  useEffect(() => {
    void loadView(id).then(
      (v) => {
        setView(v);
        if (v) {
          setAutoMine(v.autoMine);
          if (v.episode.autoMined?.length) setAutoMade(v.episode.autoMined);
          document.title = `${t('mining.episode.title')} · ${v.episode.source.title}`;
        }
      },
      () => setView(null),
    );
    void loadMiningSettings().then((s) => setAutoMine(s.autoMineLookups));
  }, [id]);

  const groups = useMemo(() => {
    const all = view?.suggestions ?? [];
    return { learn: all.filter((s) => !s.skip), skip: all.filter((s) => s.skip) };
  }, [view]);

  if (view === undefined) return <main className="episode-page"><p className="muted" role="status">{t('mining.episode.loading')}</p></main>;
  if (view === null)
    return (
      <main className="episode-page">
        <h1>{t('mining.episode.title')}</h1>
        <p>{t('mining.episode.gone')}</p>
      </main>
    );

  const lang = view.episode.lang;
  const toggle = <T,>(set: Set<T>, value: T, on: boolean) => {
    const next = new Set(set);
    if (on) next.add(value);
    else next.delete(value);
    return next;
  };
  const count = words.size + lines.size;

  const make = async () => {
    setBusy(true);
    setStatus('');
    try {
      const r = await callModule<BulkResult>({ type: 'mining:bulkMine', id, items: bulkItems(view, words, lines) });
      setResult({ ...r, words: [...words], lines: [...lines] });
      setMade(new Set([...made, ...words]));
      setMadeLines(new Set([...madeLines, ...lines]));
      setWords(new Set());
      setLines(new Set());
      setStatus(t('mining.episode.madeSummary', { count: r.made.length, media: r.withMedia, text: r.textOnly }) + (r.duplicates ? ` ${t('mining.episode.duplicates', { count: r.duplicates })}` : ''));
    } catch {
      setStatus(t('mining.episode.failed'));
    } finally {
      setBusy(false);
    }
  };
  const undo = async (list: BulkResult['made'], after: () => void) => {
    setBusy(true);
    try {
      await callModule({ type: 'mining:undoBulk', made: list });
      after();
      setStatus(t('mining.episode.undone', { count: list.length }));
    } catch {
      setStatus(t('mining.episode.failed'));
    } finally {
      setBusy(false);
    }
  };
  const mineLookups = async () => {
    setBusy(true);
    try {
      const r = await callModule<BulkResult>({ type: 'mining:mineLookups', id });
      setAutoMade(r.made);
      setStatus(t('mining.episode.madeSummary', { count: r.made.length, media: r.withMedia, text: r.textOnly }));
    } catch {
      setStatus(t('mining.episode.failed'));
    } finally {
      setBusy(false);
    }
  };
  const lookedUp = new Set(view.episode.lookups.map((l) => l.key)).size;
  const shown = more ? groups.learn : groups.learn.slice(0, FIRST_WORDS);

  return (
    <main className="episode-page">
      <header>
        <h1>{t('mining.episode.title')}</h1>
        <p className="episode-source">
          <a href={view.episode.source.url} target="_blank" rel="noreferrer">
            {view.episode.source.title}
          </a>
        </p>
        <p className="muted">{t('mining.episode.intro')}</p>
      </header>

      <section aria-labelledby="lookups-title" className="episode-lookups">
        <h2 id="lookups-title">{t('mining.episode.lookupsTitle')}</h2>
        {autoMade?.length ? (
          <div className="mining-actions">
            <p>{t('mining.episode.autoMade', { count: autoMade.length })}</p>
            <Button data-variant="ghost" disabled={busy} onClick={() => void undo(autoMade, () => setAutoMade(undefined))}>
              {t('mining.episode.undo')}
            </Button>
          </div>
        ) : lookedUp > 0 ? (
          <div className="mining-actions">
            <Button disabled={busy} onClick={() => void mineLookups()}>
              {t('mining.episode.mineLookups', { count: lookedUp })}
            </Button>
          </div>
        ) : (
          <p className="muted">{t('mining.episode.noLookups')}</p>
        )}
        <SettingSwitch
          label={t('mining.settings.autoMine')}
          description={t('mining.settings.autoMineHint')}
          checked={autoMine}
          onChange={(on) => void saveMiningSettings({ autoMineLookups: on }).then((s) => setAutoMine(s.autoMineLookups))}
        />
      </section>

      <section aria-labelledby="words-title">
        <h2 id="words-title">{t('mining.episode.wordsTitle')}</h2>
        <p className="muted">{t('mining.episode.wordsHint')}</p>
        {!groups.learn.length && <p className="muted">{t('mining.episode.noWords')}</p>}
        <ol className="episode-words">
          {shown.map((s) => (
            <WordRow key={s.key} s={s} view={view} checked={words.has(s.key)} made={made.has(s.key)} onChange={(on) => setWords(toggle(words, s.key, on))} />
          ))}
        </ol>
        {groups.learn.length > FIRST_WORDS && !more && (
          <div className="mining-actions">
            <Button data-variant="ghost" onClick={() => setMore(true)}>
              {t('mining.episode.showMore', { count: groups.learn.length - FIRST_WORDS })}
            </Button>
          </div>
        )}
        {groups.skip.length > 0 && (
          <Collapsible className="episode-skip">
            <CollapsibleTrigger className="scene-more-trigger">{t('mining.episode.skipTitle', { count: groups.skip.length })}</CollapsibleTrigger>
            <CollapsiblePanel>
              <p className="muted">{t('mining.episode.skipHint')}</p>
              <ol className="episode-words">
                {groups.skip.slice(0, 200).map((s) => (
                  <WordRow key={s.key} s={s} view={view} checked={words.has(s.key)} made={made.has(s.key)} onChange={(on) => setWords(toggle(words, s.key, on))} />
                ))}
              </ol>
            </CollapsiblePanel>
          </Collapsible>
        )}
      </section>

      <section aria-labelledby="lines-title">
        <h2 id="lines-title">{t('mining.episode.linesTitle')}</h2>
        <p className="muted">{t('mining.episode.linesHint')}</p>
        <Collapsible open={linesOpen} onOpenChange={setLinesOpen}>
          <CollapsibleTrigger className="scene-more-trigger">{t('mining.episode.showLines', { count: view.episode.lines.length })}</CollapsibleTrigger>
          <CollapsiblePanel>
            {linesOpen && (
              <ol className="episode-lines">
                {view.episode.lines.map((line, i) => (
                  <li key={i} data-made={madeLines.has(i) || undefined}>
                    <label data-slot="label">
                      <Checkbox checked={lines.has(i)} disabled={madeLines.has(i)} onCheckedChange={(on) => setLines(toggle(lines, i, on === true))} aria-label={t('mining.episode.pickLine', { line: line.text })}>
                        <CheckboxIndicator />
                      </Checkbox>
                      <span lang={lang}>{line.text}</span>
                      {view.moments.includes(i) && <span className="episode-moment"> · {t('mining.episode.withMoment')}</span>}
                    </label>
                  </li>
                ))}
              </ol>
            )}
          </CollapsiblePanel>
        </Collapsible>
      </section>

      <AfterWatching episode={id} lang={lang} />

      <footer className="episode-bar">
        <Button disabled={busy || !count} onClick={() => void make()}>
          {count ? t('mining.episode.make', { count }) : t('mining.episode.makeNone')}
        </Button>
        {result && result.made.length > 0 && (
          <Button
            data-variant="ghost"
            disabled={busy}
            onClick={() =>
              void undo(result.made, () => {
                setMade(new Set([...made].filter((k) => !result.words.includes(k))));
                setMadeLines(new Set([...madeLines].filter((i) => !result.lines.includes(i))));
                setResult(undefined);
              })
            }
          >
            {t('mining.episode.undo')}
          </Button>
        )}
        <p role="status" aria-live="polite">
          {status}
        </p>
      </footer>
    </main>
  );
}
