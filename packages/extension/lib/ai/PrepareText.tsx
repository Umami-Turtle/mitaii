/**
 * W65 (AI-17): "Prepare … with AI help", in the reader's words panel and the manga page's settings: the
 * cost first (as for a video, AI-14), then Start with progress and Stop. Shown only while AI help is on.
 */
import { Button } from '@ui-sdk/react/button';
import { Progress, ProgressIndicator, ProgressLabel, ProgressTrack } from '@ui-sdk/react/progress';
import { useEffect, useRef, useState } from 'react';
import { useT } from '../i18n/react.tsx';
import { BatchRun } from './batch.ts';
import { unavailableText } from './chat-view.ts';
import { callAi } from './client.ts';
import { formatTokens, formatUsd } from './format.ts';
import type { AiResponses, BatchJob, Estimate } from './types.ts';

type State = { at: 'closed' } | { at: 'reading'; text: string } | { at: 'estimate'; run: BatchRun; estimate: Estimate } | { at: 'running'; run: BatchRun; done: number; total: number } | { at: 'finished'; text: string };

/** Whether AI help is on and set up. */
export function useAiOn(): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => {
    let alive = true;
    const read = () =>
      void callAi({ type: 'ai:status' }).then(
        (s) => alive && setOn(Boolean(s?.enabled && !s.problem)),
        () => {},
      );
    read();
    // (switched on in the settings in another tab)
    window.addEventListener('focus', read);
    return () => {
      alive = false;
      window.removeEventListener('focus', read);
    };
  }, []);
  return on;
}

/** `onAnswer` sees each job's answer as it comes (READ-14: the translations are kept with the text). */
export function PrepareText({ label, intro, jobs, onPrepared, onAnswer }: { label: string; intro: string; jobs: (signal: AbortSignal) => Promise<BatchJob[]>; onPrepared: () => void; onAnswer?: (answer: AiResponses[BatchJob['type']]) => void }) {
  const t = useT();
  const on = useAiOn();
  const [state, setState] = useState<State>({ at: 'closed' });
  const reading = useRef<AbortController>(undefined);
  const running = useRef<BatchRun>(undefined);
  const main = useRef<HTMLButtonElement>(null);
  // leaving the page ends the run after the request on its way: what was answered is kept
  useEffect(
    () => () => {
      reading.current?.abort();
      running.current?.stop();
    },
    [],
  );
  // the button pressed is gone at each step: the focus goes to the next one, not to the page
  const [moved, setMoved] = useState(0);
  useEffect(() => {
    if (moved) main.current?.focus();
  }, [moved]);
  const go = (next: State) => {
    setState(next);
    if (next.at !== 'reading') setMoved((n) => n + 1);
  };

  if (!on && state.at === 'closed') return null;

  const open = async () => {
    const controller = (reading.current = new AbortController());
    go({ at: 'reading', text: t('aiTools.batch.reading') });
    try {
      const run = new BatchRun(await jobs(controller.signal), {
        estimate: callAi,
        run: async (job) => {
          const answer = await callAi(job);
          onAnswer?.(answer);
          return answer as never;
        },
      });
      if (controller.signal.aborted) return;
      go({ at: 'reading', text: t('aiTools.batch.estimating') });
      const answer = await run.estimate();
      if (controller.signal.aborted) return;
      // Everything was answered before: with the answers wanted here, they are only fetched again.
      if (onAnswer && answer.state === 'ok' && !answer.estimate.requests && run.total) return void start(run);
      go(answer.state === 'ok' ? { at: 'estimate', run, estimate: answer.estimate } : { at: 'finished', text: unavailableText(answer) });
    } catch (error) {
      if (!controller.signal.aborted) go({ at: 'finished', text: error instanceof Error ? error.message : String(error) });
    }
  };
  const start = async (run: BatchRun) => {
    running.current = run;
    go({ at: 'running', run, done: 0, total: run.total });
    const result = await run.run((done, total) => setState({ at: 'running', run, done, total }));
    running.current = undefined;
    onPrepared();
    go({ at: 'finished', text: result.outcome === 'done' ? t('aiTools.batch.done', { count: result.lines }) : result.outcome === 'stopped' ? t('aiTools.batch.stopped') : t('aiTools.batch.failed', { reason: unavailableText(result.reason) }) });
  };
  const close = () => {
    reading.current?.abort();
    go({ at: 'closed' });
  };

  if (state.at === 'closed')
    return (
      <div className="ai-prepare">
        <Button ref={main} onClick={() => void open()}>
          {label}
        </Button>
      </div>
    );
  return (
    <section className="ai-prepare" aria-label={label}>
      {state.at === 'reading' && (
        <p role="status" className="muted">
          {state.text}
        </p>
      )}
      {state.at === 'estimate' && <Cost intro={intro} estimate={state.estimate} />}
      {state.at === 'running' && (
        <Progress value={state.done} max={Math.max(1, state.total)}>
          <ProgressLabel>{t('aiTools.batch.progress', { done: state.done, total: state.total })}</ProgressLabel>
          <ProgressTrack>
            <ProgressIndicator />
          </ProgressTrack>
        </Progress>
      )}
      {state.at === 'finished' && <p role="status">{state.text}</p>}
      <div className="row-buttons">
        {state.at === 'estimate' && state.estimate.requests > 0 && (
          <Button ref={main} data-variant="solid" disabled={state.estimate.spend.level === 'over'} focusableWhenDisabled onClick={() => void start(state.run)}>
            {t('aiTools.batch.start')}
          </Button>
        )}
        {state.at === 'running' ? (
          <Button ref={main} onClick={() => state.run.stop()}>
            {t('aiTools.batch.stop')}
          </Button>
        ) : (
          <Button ref={state.at === 'estimate' && state.estimate.requests > 0 ? undefined : main} onClick={close}>
            {t(state.at === 'estimate' && state.estimate.requests > 0 ? 'aiTools.batch.notNow' : 'aiTools.batch.close')}
          </Button>
        )}
      </div>
    </section>
  );
}

function Cost({ intro, estimate: e }: { intro: string; estimate: Estimate }) {
  const t = useT();
  if (!e.requests) return <p role="status">{t('aiTools.batch.nothing')}</p>;
  const s = e.spend;
  const over = s.capUsd ? s.level === 'over' || s.totalUsd + (e.costUsd ?? 0) > s.capUsd : false;
  return (
    <div role="status">
      <p className="muted">{intro}</p>
      <p>
        {t('aiTools.batch.lines', { count: e.lines })}
        {e.cachedLines ? ` · ${t('aiTools.batch.cached', { count: e.cachedLines })}` : ''}
      </p>
      <p>{t('aiTools.batch.size', { count: e.requests, tokens: formatTokens(e.inputTokens + e.outputTokens), model: e.model })}</p>
      {e.costUsd === undefined ? <p className="muted">{t('aiTools.batch.costUnknown', { model: e.model })}</p> : <p><strong>{e.costUsd === 0 ? t('aiTools.batch.free') : t('aiTools.batch.cost', { cost: formatUsd(e.costUsd) })}</strong></p>}
      <p className="muted">{s.capUsd ? t('aiTools.batch.month', { spent: formatUsd(s.totalUsd), cap: formatUsd(s.capUsd) }) : t('aiTools.batch.monthNoCap', { spent: formatUsd(s.totalUsd) })}</p>
      {over && <p className="error">{s.level === 'over' ? t('aiTools.capReached') : t('aiTools.batch.overCap')}</p>}
    </div>
  );
}
