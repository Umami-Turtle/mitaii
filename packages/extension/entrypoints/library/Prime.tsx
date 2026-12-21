/**
 * DISC-03 (W55): two minutes before an episode: the handful of words that matter most in it (W51's value
 * score: how often it comes back here and in the series, how common it is), one at a time, each with a
 * line from the episode. Never in the way: Esc (or Skip) leaves at once, → or Enter goes on.
 */
import { Button } from '@ui-sdk/react/button';
import { useEffect, useState } from 'react';
import { useT } from '../../lib/i18n/react.tsx';
import { library } from '../../lib/library/client.ts';
import type { Priming } from '../../lib/library/service.ts';
import { DifficultyChip, Marked, percent } from '../../lib/library/ui.tsx';

export function Prime({ lang, source, onDone }: { lang: string; source: string; onDone: () => void }) {
  const t = useT();
  const [priming, setPriming] = useState<Priming | null>();
  const [at, setAt] = useState(0);
  const [made, setMade] = useState<Set<string>>(new Set());

  useEffect(() => {
    void library.prime(lang, { source }).then((p) => setPriming(p ?? null), () => setPriming(null));
  }, [lang, source]);

  const count = priming?.words.length ?? 0;
  const finished = priming !== undefined && (priming === null || at >= count);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        onDone();
      } else if ((e.key === 'ArrowRight' || e.key === 'Enter') && !finished && !(e.target instanceof HTMLElement && e.target.closest('button, a'))) {
        e.preventDefault();
        setAt((n) => n + 1);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [finished, onDone]);

  if (priming === undefined) return <main className="library-page prime-page"><p className="muted" role="status">{t('library.words.loading')}</p></main>;

  const word = priming?.words[at];
  const makeCard = async () => {
    if (!word || !priming?.source) return;
    const r = await library.mine(lang, [{ key: word.key, source: priming.source, unit: word.unit }]);
    if (r.made.length || r.duplicates) setMade((m) => new Set(m).add(word.key));
  };
  return (
    <main className="library-page prime-page">
      <header>
        <h1>{t('library.prime.title', { title: priming?.title ?? '' })}</h1>
        <p className="muted">{t('library.prime.intro')}</p>
        <p className="muted prime-keys">{t('library.prime.keys')}</p>
      </header>
      {priming && count > 0 && (
        <p>
          {t('library.prime.coverage', { now: percent(priming.coverage.total ? priming.coverage.known / priming.coverage.total : 0), after: percent(priming.after.total ? priming.after.known / priming.after.total : 0) })} <DifficultyChip coverage={priming.coverage} label={priming.label} />
        </p>
      )}
      {priming === null && <p>{t('library.prime.gone')}</p>}
      {priming && !count && <p>{t('library.prime.none')}</p>}
      {word && (
        <section className="prime-word" aria-live="polite">
          <p className="muted">{t('library.prime.progress', { at: at + 1, count })}</p>
          <h2 lang={lang}>
            {word.headword}
            {word.reading && word.reading !== word.headword && <span className="prime-reading"> {word.reading}</span>}
          </h2>
          {word.gloss && <p className="prime-gloss">{word.gloss}</p>}
          <p className="prime-line">
            <Marked text={word.line} marks={word.marks} lang={lang} />
          </p>
          <p className="muted">{[t('library.prime.times', { count: word.count }), word.seriesCount > 0 && t('library.prime.series', { count: word.seriesCount })].filter(Boolean).join(' ')}</p>
          <div className="prime-actions">
            <Button data-variant="solid" onClick={() => setAt(at + 1)}>
              {t('library.prime.next')} <kbd aria-hidden="true">→</kbd>
            </Button>
            {priming?.source && (
              <Button disabled={made.has(word.key)} focusableWhenDisabled onClick={() => void makeCard()}>
                {made.has(word.key) ? t('library.prime.cardMade') : t('library.prime.card')}
              </Button>
            )}
            <Button data-variant="ghost" onClick={onDone}>
              {t('library.prime.skip')} <kbd aria-hidden="true">Esc</kbd>
            </Button>
          </div>
        </section>
      )}
      {finished && (
        <section className="prime-done">
          {priming && count > 0 && <p className="prime-ready">{t('library.prime.done')}</p>}
          <div className="prime-actions">
            {priming?.open && (
              <Button data-variant="solid" render={<a href={priming.open} />}>
                {t('library.prime.watch')}
              </Button>
            )}
            <Button onClick={onDone}>{t('library.prime.back')}</Button>
          </div>
        </section>
      )}
    </main>
  );
}
