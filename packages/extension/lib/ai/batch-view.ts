/**
 * W58 (AI-14): "Prepare the whole video…", at the foot of the explanation panel. One click reads the
 * lines and shows what preparing would cost (requests, tokens and money for the chosen model, and this
 * month's spending against the limit); Start runs it with a progress bar; Stop ends it, keeping what was
 * done. Framework-free, for the overlay's shadow root. Nothing here pauses or stops the video.
 */
import { h } from '../dom.ts';
import { t } from '../i18n/core.ts';
import { BatchRun, type BatchDeps } from './batch.ts';
import { unavailableText } from './chat-view.ts';
import { formatTokens, formatUsd } from './format.ts';
import type { BatchJob, Estimate } from './types.ts';

export interface BatchViewDeps extends BatchDeps {
  /** The jobs for the video now playing (reads its lines and their dictionary words). */
  jobs(): Promise<BatchJob[]>;
}

type State = 'closed' | 'reading' | 'estimate' | 'running' | 'finished';

export class BatchView {
  readonly el = h('div', 'ai-batch');
  private readonly openButton = h('button', 'ai-batch-open');
  private readonly body = h('div', 'ai-batch-body');
  private state: State = 'closed';
  private run: BatchRun | undefined;
  private estimate: Estimate | undefined;
  private message: () => string = () => '';
  private progress = { done: 0, total: 0 };
  private generation = 0;

  constructor(private readonly deps: BatchViewDeps) {
    this.openButton.type = 'button';
    this.openButton.addEventListener('click', () => void this.open());
    this.el.append(this.openButton, this.body);
    this.el.setAttribute('aria-live', 'polite');
    this.draw();
  }

  get running(): boolean {
    return this.state === 'running';
  }

  /** The panel closed or the video changed: a run in progress goes on (its answers are wanted); anything else resets. */
  reset(): void {
    if (this.state === 'running') return;
    this.generation++;
    this.state = 'closed';
    this.run = undefined;
    this.estimate = undefined;
    this.draw();
  }

  retranslate(): void {
    this.draw();
  }

  /** Read the lines and work out the cost. */
  async open(): Promise<void> {
    if (this.state === 'running' || this.state === 'reading') return;
    const generation = ++this.generation;
    this.state = 'reading';
    this.message = () => t('aiTools.batch.reading');
    this.draw();
    try {
      const jobs = await this.deps.jobs();
      if (generation !== this.generation) return;
      this.run = new BatchRun(jobs, this.deps);
      this.message = () => t('aiTools.batch.estimating');
      this.draw();
      const answer = await this.run.estimate();
      if (generation !== this.generation) return;
      if (answer.state !== 'ok') return this.finish(() => unavailableText(answer));
      this.estimate = answer.estimate;
      this.state = 'estimate';
      this.draw();
      this.focusFirst();
    } catch (error) {
      if (generation !== this.generation) return;
      const text = error instanceof Error ? error.message : String(error);
      this.finish(() => text);
    }
  }

  async start(): Promise<void> {
    const run = this.run;
    if (!run || this.state !== 'estimate') return;
    this.state = 'running';
    this.progress = { done: 0, total: run.total };
    this.draw();
    this.focusFirst();
    const result = await run.run((done, total) => {
      this.progress = { done, total };
      this.drawProgress();
    });
    if (result.outcome === 'done') this.finish(() => t('aiTools.batch.done', { count: result.lines }));
    else if (result.outcome === 'stopped') this.finish(() => t('aiTools.batch.stopped'));
    else this.finish(() => t('aiTools.batch.failed', { reason: unavailableText(result.reason) }));
  }

  stop(): void {
    this.run?.stop();
  }

  private finish(message: () => string): void {
    const root = this.el.getRootNode() as Document | ShadowRoot;
    const active = (root as { activeElement?: Element | null }).activeElement;
    const hadFocus = Boolean(active && this.el.contains(active));
    this.state = 'finished';
    this.message = message;
    this.draw();
    // The button that was pressed is gone: the focus goes to Close, not to the page.
    if (hadFocus) this.focusFirst();
  }

  private close(): void {
    this.reset();
    this.openButton.focus();
  }

  private focusFirst(): void {
    this.body.querySelector<HTMLButtonElement>('button')?.focus();
  }

  private button(label: string, onClick: () => void, primary = false): HTMLButtonElement {
    const b = h('button', primary ? 'primary' : undefined, label);
    b.type = 'button';
    b.addEventListener('click', onClick);
    return b;
  }

  private drawProgress(): void {
    const bar = this.body.querySelector('progress');
    const text = this.body.querySelector('.ai-batch-progress');
    if (!bar || !text) return this.draw();
    bar.max = Math.max(1, this.progress.total);
    bar.value = this.progress.done;
    text.textContent = t('aiTools.batch.progress', { done: this.progress.done, total: this.progress.total });
  }

  private draw(): void {
    this.openButton.textContent = t('aiTools.batch.open');
    this.openButton.hidden = this.state !== 'closed';
    this.body.hidden = this.state === 'closed';
    const parts: (HTMLElement | null)[] = [];
    if (this.state !== 'closed') parts.push(h('p', undefined, h('b', undefined, t('aiTools.batch.title'))));
    if (this.state === 'reading' || this.state === 'finished') {
      parts.push(h('p', 'panel-note', this.message()));
      if (this.state === 'finished') parts.push(h('div', 'ai-batch-actions', this.button(t('aiTools.batch.close'), () => this.close())));
    } else if (this.state === 'estimate' && this.estimate) {
      parts.push(...this.estimateParts(this.estimate));
    } else if (this.state === 'running') {
      const bar = h('progress');
      bar.max = Math.max(1, this.progress.total);
      bar.value = this.progress.done;
      bar.setAttribute('aria-label', t('aiTools.batch.progressLabel'));
      parts.push(bar, h('p', 'ai-batch-progress', t('aiTools.batch.progress', { done: this.progress.done, total: this.progress.total })), h('div', 'ai-batch-actions', this.button(t('aiTools.batch.stop'), () => this.stop())));
    }
    this.body.replaceChildren(...parts.filter((p): p is HTMLElement => Boolean(p)));
  }

  private estimateParts(e: Estimate): HTMLElement[] {
    const out: HTMLElement[] = [h('p', 'panel-note', t('aiTools.batch.intro'))];
    if (!e.requests) {
      out.push(h('p', undefined, t('aiTools.batch.nothing')), h('div', 'ai-batch-actions', this.button(t('aiTools.batch.close'), () => this.close())));
      return out;
    }
    out.push(h('p', undefined, t('aiTools.batch.lines', { count: e.lines }), e.cachedLines ? ` · ${t('aiTools.batch.cached', { count: e.cachedLines })}` : ''));
    out.push(h('p', undefined, t('aiTools.batch.size', { requests: e.requests, tokens: formatTokens(e.inputTokens + e.outputTokens), model: e.model })));
    if (e.costUsd === undefined) out.push(h('p', 'panel-note', t('aiTools.batch.costUnknown', { model: e.model })));
    else out.push(h('p', undefined, h('b', undefined, e.costUsd === 0 ? t('aiTools.batch.free') : t('aiTools.batch.cost', { cost: formatUsd(e.costUsd) }))));
    const s = e.spend;
    out.push(h('p', 'panel-note', s.capUsd ? t('aiTools.batch.month', { spent: formatUsd(s.totalUsd), cap: formatUsd(s.capUsd) }) : t('aiTools.batch.monthNoCap', { spent: formatUsd(s.totalUsd) })));
    if (s.capUsd && (s.level === 'over' || s.totalUsd + (e.costUsd ?? 0) > s.capUsd)) out.push(h('p', 'ai-batch-warn', s.level === 'over' ? t('aiTools.capReached') : t('aiTools.batch.overCap')));
    const start = this.button(t('aiTools.batch.start'), () => void this.start(), true);
    start.disabled = s.level === 'over';
    out.push(h('div', 'ai-batch-actions', start, this.button(t('aiTools.batch.notNow'), () => this.close())));
    return out;
  }
}
