import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from '@ui-sdk/react/collapsible';
import { Field, FieldDescription, FieldLabel } from '@ui-sdk/react/field';
import { NumberInput, NumberInputControl, NumberInputDecrement, NumberInputGroup, NumberInputIncrement } from '@ui-sdk/react/number-input';
import { useCallback, useEffect, useState } from 'react';
import { formatDate, formatNumber } from '../../lib/i18n/format.ts';
import { useLocale, useT } from '../../lib/i18n/react.tsx';
import { callReviews } from '../../lib/review/messages.ts';
import type { Workload } from '../../lib/review/workload.ts';

/**
 * The coming month (SRS-23): minutes and reviews per day, simulated by the engine from the cards
 * and the learner's own answer times, at a pace of new cards the learner can change.
 */
export function WorkloadView({ lang }: { lang: string }) {
  const t = useT();
  const locale = useLocale();
  const [data, setData] = useState<Workload>();
  const [error, setError] = useState('');

  const load = useCallback(
    async (newPerDay?: number) => {
      try {
        setData(await callReviews({ type: 'reviews:workload', lang, ...(newPerDay != null && { newPerDay }) }));
        setError('');
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      }
    },
    [lang],
  );
  useEffect(() => {
    setData(undefined);
    void load();
  }, [load]);

  if (!data) return <p className="muted">{error || t('common.loading')}</p>;

  const one = (n: number) => formatNumber(n, { maximumFractionDigits: 1 });
  const top = Math.max(1, data.minutesPerDay, ...data.days.map((d) => d.minutes));
  const day = (ms: number) => formatDate(ms, { weekday: 'short', day: 'numeric', month: 'short' });
  const over = data.minutesPerDay > 0 && data.lastWeek > data.minutesPerDay;

  return (
    <section className="workload" aria-label={t('cards.tab.workload')}>
      <h2>{t('cards.workload.heading')}</h2>
      <p className="muted">{t('cards.workload.intro')}</p>
      <Field className="per-day">
        <FieldLabel>{t('cards.workload.newPerDay')}</FieldLabel>
        <NumberInput key={`${lang}:${data.newPerDay}`} locale={locale} defaultValue={data.newPerDay} min={0} max={200} step={1} format={{ maximumFractionDigits: 1 }} onValueCommit={(v) => v != null && v !== data.newPerDay && void load(v)}>
          <NumberInputGroup>
            <NumberInputDecrement aria-label={`${t('cards.workload.newPerDay')} −`} />
            <NumberInputControl />
            <NumberInputIncrement aria-label={`${t('cards.workload.newPerDay')} +`} />
          </NumberInputGroup>
        </NumberInput>
        <FieldDescription>
          {t('cards.workload.pace', { n: one(data.pace) })} {t('cards.workload.waiting', { count: data.waiting })}
        </FieldDescription>
      </Field>

      <p className="workload-summary" role="status">
        {t('cards.workload.summary', { n: one(data.newPerDay), first: one(data.firstWeek), last: one(data.lastWeek) })}{' '}
        {data.minutesPerDay > 0 && (over ? t('cards.workload.overBudget', { minutes: data.minutesPerDay }) : t('cards.workload.underBudget', { minutes: data.minutesPerDay }))}
      </p>

      <figure className="chart">
        <figcaption className="muted">{t('cards.workload.chart')}</figcaption>
        <div className="bars" role="list" aria-label={t('cards.workload.chart')}>
          {data.minutesPerDay > 0 && <div className="budget" style={{ bottom: `${(data.minutesPerDay / top) * 100}%` }} title={t('cards.workload.budgetLine')} aria-hidden="true" />}
          {data.days.map((d, i) => (
            <div key={d.day} className="bar" role="listitem" data-today={i === 0 || undefined} aria-label={t('cards.workload.bar', { date: day(d.day), minutes: one(d.minutes), reviews: d.reviews, fresh: d.fresh })}>
              <span className="fill" style={{ height: `${(d.minutes / top) * 100}%` }} />
            </div>
          ))}
        </div>
        <div className="axis muted" aria-hidden="true">
          <span>{t('cards.workload.today')}</span>
          <span>{t('cards.workload.inAMonth')}</span>
        </div>
      </figure>
      <p className="muted">{t('cards.workload.timing', { review: one(data.secondsPerReview), fresh: one(data.secondsPerNew) })}</p>

      <Collapsible>
        <CollapsibleTrigger>{t('cards.workload.table')}</CollapsibleTrigger>
        <CollapsiblePanel>
          <table className="workload-table">
            <thead>
              <tr>
                <th scope="col">{t('cards.workload.day')}</th>
                <th scope="col">{t('cards.workload.reviews')}</th>
                <th scope="col">{t('cards.workload.fresh')}</th>
                <th scope="col">{t('cards.workload.minutes')}</th>
              </tr>
            </thead>
            <tbody>
              {data.days.map((d) => (
                <tr key={d.day}>
                  <th scope="row">{day(d.day)}</th>
                  <td>{d.reviews}</td>
                  <td>{d.fresh}</td>
                  <td>{one(d.minutes)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </CollapsiblePanel>
      </Collapsible>
    </section>
  );
}
