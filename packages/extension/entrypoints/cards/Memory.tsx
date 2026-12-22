/**
 * W50: the cards page's "Memory" view, one language at a time. The learner's own memory curve
 * (SRS-02): where it stands, a fit on demand, what it changes, and one click back to the standard
 * curve. Cards worth retiring (SRS-22): confirmed by the learner, never silently, and brought back
 * from the list of retired cards. The starter deck by level (SRS-28).
 */
import { Button } from '@ui-sdk/react/button';
import { Field, FieldLabel } from '@ui-sdk/react/field';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@ui-sdk/react/select';
import { useCallback, useEffect, useState } from 'react';
import { formatDate, formatNumber, formatPercent } from '../../lib/i18n/format.ts';
import { useT } from '../../lib/i18n/react.tsx';
import type { FitInput } from '../../lib/review/fit.ts';
import { runFit } from '../../lib/review/fit-page.ts';
import { callReviews } from '../../lib/review/messages.ts';
import type { RetireSuggestion } from '../../lib/review/retire.ts';
import type { RetiredCard } from '../../lib/review/retiring.ts';
import type { StarterInfo } from '../../lib/review/starter.ts';
import { fitSentence } from '../review/Notes.tsx';

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

function FitSection({ lang }: { lang: string }) {
  const t = useT();
  const [input, setInput] = useState<FitInput>();
  const [running, setRunning] = useState(false);
  const [status, setStatus] = useState('');

  const load = useCallback(async () => {
    setInput(await callReviews({ type: 'reviews:fitInput', lang, withHistories: false }));
  }, [lang]);
  useEffect(() => {
    setInput(undefined);
    setStatus('');
    void load().catch((e) => setStatus(t('scheduling.fit.failed', { error: message(e) })));
  }, [load]);

  const fitNow = async () => {
    setRunning(true);
    setStatus(t('scheduling.fit.running'));
    try {
      const run = await runFit(lang);
      await load();
      if (!run) setStatus('');
      else if (run.outcome === 'fitted' && run.entry) setStatus(fitSentence(run.entry));
      else if (run.outcome === 'notBetter') setStatus(t('scheduling.fit.notBetter'));
      else setStatus('');
      if (run?.entry?.unseen) await callReviews({ type: 'reviews:fitSeen', lang });
    } catch (e) {
      setStatus(t('scheduling.fit.failed', { error: message(e) }));
    } finally {
      setRunning(false);
    }
  };
  const use = async (active: boolean) => {
    await callReviews({ type: 'reviews:fitUse', lang, active });
    setStatus(active ? '' : t('scheduling.fit.backDone'));
    await load();
  };

  if (!input) return <p className="muted">{status || t('common.loading')}</p>;
  const entry = input.entry;
  const own = Boolean(entry?.parameters.length);
  const date = entry ? formatDate(entry.at, { dateStyle: 'medium' }) : '';
  const enough = input.reviews >= input.min;
  const loss = (n: number) => formatNumber(n, { maximumFractionDigits: 3, minimumFractionDigits: 3 });
  return (
    <section className="memory-part" aria-labelledby="fit-heading">
      <h2 id="fit-heading">{t('scheduling.fit.heading')}</h2>
      <p className="muted">{t('scheduling.fit.intro', { min: input.min })}</p>
      <p className="fit-status">
        {entry?.active && own ? t('scheduling.fit.status.own', { date, reviews: entry.reviews, cards: entry.cards }) : own ? t('scheduling.fit.status.kept', { date }) : t('scheduling.fit.status.default')}
      </p>
      <p className="muted">
        {t('scheduling.fit.reviews', { count: input.reviews })} {!enough && t('scheduling.fit.needMore', { count: input.min - input.reviews })}
      </p>
      {own && entry?.workload && (
        <p className="fit-compare">
          {t('scheduling.fit.compare', { before: formatNumber(entry.workload.before, { maximumFractionDigits: 1 }), after: formatNumber(entry.workload.after, { maximumFractionDigits: 1 }), retention: formatPercent(entry.workload.retention) })}
        </p>
      )}
      {entry?.before && entry.after && <p className="muted fit-predict">{t('scheduling.fit.predict', { before: loss(entry.before.logLoss), after: loss(entry.after.logLoss) })}</p>}
      <div className="actions">
        <Button data-variant="solid" disabled={!enough || running} focusableWhenDisabled onClick={() => void fitNow()}>
          {t('scheduling.fit.now')}
        </Button>
        {own && (entry?.active ? <Button onClick={() => void use(false)}>{t('scheduling.fit.back')}</Button> : <Button onClick={() => void use(true)}>{t('scheduling.fit.useOwn')}</Button>)}
      </div>
      <p className="muted fit-message" role="status">
        {status}
      </p>
    </section>
  );
}

function RetireSection({ lang }: { lang: string }) {
  const t = useT();
  const [suggested, setSuggested] = useState<RetireSuggestion[]>();
  const [retired, setRetired] = useState<RetiredCard[]>([]);
  const [status, setStatus] = useState('');

  const load = useCallback(async () => {
    const [list, gone] = await Promise.all([callReviews({ type: 'reviews:retireSuggestions', lang }), callReviews({ type: 'reviews:retired', lang })]);
    setSuggested(list);
    setRetired(gone);
  }, [lang]);
  useEffect(() => {
    setSuggested(undefined);
    setStatus('');
    void load().catch((e) => setStatus(message(e)));
  }, [load]);

  const retire = async (ids: string[], ignore = false) => {
    const { changed } = await callReviews({ type: 'reviews:retire', ids, ignore });
    setStatus(ignore ? t('scheduling.retire.kept', { count: changed }) : t('scheduling.retire.done', { count: changed }));
    await load();
  };
  const bringBack = async (card: RetiredCard) => {
    await callReviews({ type: 'reviews:unretire', id: card.id });
    setStatus(t('scheduling.retire.back', { name: card.headword }));
    await load();
  };

  return (
    <section className="memory-part" aria-labelledby="retire-heading">
      <h2 id="retire-heading">{t('scheduling.retire.heading')}</h2>
      <p className="muted">{t('scheduling.retire.intro')}</p>
      {!suggested ? (
        <p className="muted">{t('common.loading')}</p>
      ) : suggested.length === 0 ? (
        <p className="muted">{t('scheduling.retire.none')}</p>
      ) : (
        <>
          <ul className="retire-list">
            {suggested.map((s) => (
              <li key={s.id}>
                <div className="retire-word">
                  <strong lang={lang}>{s.headword}</strong>
                  {s.reading && s.reading !== s.headword && (
                    <span className="muted" lang={lang}>
                      {' '}
                      {s.reading}
                    </span>
                  )}
                  {s.gloss && <span className="muted"> · {s.gloss}</span>}
                  <span className="muted retire-why">{t('scheduling.retire.row', { days: Math.round(s.stability), exposures: s.exposures, sessions: s.sessions })}</span>
                </div>
                <div className="actions">
                  <Button aria-label={`${t('scheduling.retire.one')}: ${s.headword}`} onClick={() => void retire([s.id])}>
                    {t('scheduling.retire.one')}
                  </Button>
                  <Button data-variant="ghost" aria-label={`${t('scheduling.retire.ignore')}: ${s.headword}`} onClick={() => void retire([s.id], true)}>
                    {t('scheduling.retire.ignore')}
                  </Button>
                </div>
              </li>
            ))}
          </ul>
          {suggested.length > 1 && (
            <div className="actions">
              <Button onClick={() => void retire(suggested.map((s) => s.id))}>{t('scheduling.retire.all')}</Button>
            </div>
          )}
        </>
      )}
      {retired.length > 0 && (
        <>
          <h3>{t('scheduling.retire.retiredHeading')}</h3>
          <ul className="retire-list">
            {retired.map((c) => (
              <li key={c.id}>
                <div className="retire-word">
                  <strong lang={lang}>{c.headword}</strong>
                  {c.gloss && <span className="muted"> · {c.gloss}</span>}
                  <span className="muted retire-why">{t('scheduling.retire.retiredOn', { date: formatDate(c.retired, { dateStyle: 'medium' }) })}</span>
                </div>
                <Button aria-label={`${t('scheduling.retire.bringBack')}: ${c.headword}`} onClick={() => void bringBack(c)}>
                  {t('scheduling.retire.bringBack')}
                </Button>
              </li>
            ))}
          </ul>
        </>
      )}
      <p className="muted" role="status">
        {status}
      </p>
    </section>
  );
}

const ALL = 'all';

function StarterSection({ lang }: { lang: string }) {
  const t = useT();
  const [info, setInfo] = useState<StarterInfo>();
  const [level, setLevel] = useState(ALL);
  const [size, setSize] = useState('100');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');

  useEffect(() => {
    setInfo(undefined);
    setStatus('');
    setLevel(ALL);
    void callReviews({ type: 'reviews:starter', lang }).then(setInfo, (e) => setStatus(message(e)));
  }, [lang]);

  const add = async () => {
    setBusy(true);
    try {
      const result = await callReviews({ type: 'reviews:starterDeck', lang, count: Number(size), ...(level !== ALL && { level }) });
      // W64 (SRS-32): how many came with an example sentence.
      const examples = result.added === 0 ? '' : result.withExample === undefined ? t('practice.starter.noneReached') : result.withExample ? t('practice.starter.addedWith', { count: result.withExample }) : '';
      setStatus([t('scheduling.starter.added', { count: result.added, skipped: result.skipped }), examples].filter(Boolean).join(' '));
    } catch (e) {
      setStatus(message(e));
    } finally {
      setBusy(false);
    }
  };

  if (!info) return <p className="muted">{status || t('common.loading')}</p>;
  return (
    <section className="memory-part" aria-labelledby="starter-heading">
      <h2 id="starter-heading">{t('scheduling.starter.heading')}</h2>
      <p className="muted">{t('scheduling.starter.intro')}</p>
      <div className="starter-form">
        {info.levels.length > 0 && (
          <Field>
            <FieldLabel>{t('scheduling.starter.level')}</FieldLabel>
            <Select value={level} onValueChange={(v) => v && setLevel(String(v))}>
              <SelectTrigger aria-label={t('scheduling.starter.level')}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>{t('scheduling.starter.allLevels')}</SelectItem>
                {info.levels.map((l) => (
                  <SelectItem key={l.name} value={l.name}>
                    {l.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
        )}
        <Field>
          <FieldLabel>{t('scheduling.starter.size')}</FieldLabel>
          <Select value={size} onValueChange={(v) => v && setSize(String(v))}>
            <SelectTrigger aria-label={t('scheduling.starter.size')}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {info.sizes.map((n) => (
                <SelectItem key={n} value={String(n)}>
                  {formatNumber(n)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Button data-variant="solid" disabled={!info.ready || busy} focusableWhenDisabled onClick={() => void add()}>
          {t('scheduling.starter.add')}
        </Button>
      </div>
      {!info.ready && <p className="muted">{t('scheduling.starter.noPack')}</p>}
      <p className="muted">{info.voice ? t('scheduling.starter.voice') : t('scheduling.starter.noVoice')}</p>
      <p className="muted">{t('practice.starter.examples')}</p>
      <p className="muted" role="status">
        {status}
      </p>
    </section>
  );
}

export function MemoryView({ lang }: { lang: string }) {
  return (
    <div className="memory">
      <FitSection lang={lang} />
      <RetireSection lang={lang} />
      <StarterSection lang={lang} />
    </div>
  );
}
