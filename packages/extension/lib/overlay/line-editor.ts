/**
 * W53 (SUB-70): fixing a line in place, from the transcript (✎ on a line) or with a key on the line
 * showing. The words, the start and the end can be changed ("now" takes where the video is), the line
 * can be split at the cursor or joined with the next one. What is saved is an operation on the line
 * (lib/subtitle-memory/fixes.ts), kept for the title and undone with the undo key.
 *
 * Times are shown and typed on the video's clock (as the transcript shows them) and handed back on the
 * subtitles' own clock, so a fix stays right when the timing is changed afterwards.
 */
import type { Cue } from '@mitaii/engine/view';
import { h } from '../dom.ts';
import { t } from '../i18n/core.ts';

/** "1:02.5", "1:02:03.25": minutes and seconds (hours when there are any), tenths to milliseconds as needed. */
export function formatTime(ms: number): string {
  const total = Math.max(0, Math.round(ms));
  const hours = Math.floor(total / 3_600_000);
  const minutes = Math.floor(total / 60_000) % 60;
  const seconds = Math.floor(total / 1000) % 60;
  const fraction = String(total % 1000).padStart(3, '0').replace(/0+$/, '');
  const s = `${String(seconds).padStart(2, '0')}${fraction ? `.${fraction}` : ''}`;
  return hours ? `${hours}:${String(minutes).padStart(2, '0')}:${s}` : `${minutes}:${s}`;
}

/**
 * A typed time back to milliseconds: "1:02.5", "1:02,5", "62.5", "1:02:03", "00:01:02,500". Undefined
 * for anything else.
 */
export function parseTime(text: string): number | undefined {
  const m = /^\s*(?:(\d+):)?(?:(\d+):)?(\d+(?:[.,]\d+)?)\s*$/.exec(text);
  if (!m) return undefined;
  const parts = [m[1], m[2]].filter((p): p is string => p !== undefined).map(Number);
  const seconds = Number(m[3]!.replace(',', '.'));
  if (parts.length && seconds >= 60) return undefined;
  if (parts.length === 2 && parts[1]! >= 60) return undefined;
  const [hours, minutes] = parts.length === 2 ? parts : [0, parts[0] ?? 0];
  return Math.round(((hours! * 60 + minutes!) * 60 + seconds) * 1000);
}

/** What the learner asked for, on the subtitles' own clock. */
export type EditRequest =
  | { kind: 'save'; text: string; startMs: number; endMs: number }
  | { kind: 'split'; text: string; offset: number; splitMs?: number }
  | { kind: 'merge'; text: string };

export interface EditorHooks {
  /** The playhead, on the subtitles' own clock. */
  now(): number;
  /** Whether the video is paused (a split then falls where it stands, when that is inside the line). */
  paused(): boolean;
  toVideo(ms: number): number;
  fromVideo(ms: number): number;
  /** Returns a reason to show when the request cannot be done. */
  done(request: EditRequest): string | undefined;
  close(): void;
}

/** The editor itself: one at a time, under the transcript row of the line being fixed. */
export class LineEditor {
  readonly el = h('div', 'line-editor');
  private readonly text = h('textarea', 'line-editor-text');
  private readonly start = h('input', 'line-editor-time');
  private readonly end = h('input', 'line-editor-time');
  private readonly problem = h('p', 'line-editor-problem');
  private readonly mergeButton = h('button');
  private cue: Cue | null = null;

  constructor(
    lang: string,
    private readonly hooks: EditorHooks,
  ) {
    // The overlay's keys stay out of it: typing, Enter and Space are the editor's (lib/overlay.ts skips `data-own-keys`).
    this.el.dataset.ownKeys = 'true';
    this.el.setAttribute('role', 'group');
    this.el.hidden = true;
    this.text.lang = lang;
    this.text.rows = 2;
    this.start.type = this.end.type = 'text';
    this.start.inputMode = this.end.inputMode = 'decimal';
    this.problem.setAttribute('role', 'alert');
    this.problem.hidden = true;
    this.el.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        this.close();
      } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        e.stopPropagation();
        this.save();
      }
    });
    // Clicks in the editor are not clicks on the transcript row (which jump there).
    this.el.addEventListener('click', (e) => e.stopPropagation());
    this.build();
  }

  private labels: { el: HTMLElement; text: () => string }[] = [];

  /** Text in the interface language, put right again by `retranslate`. */
  private label<E extends HTMLElement>(text: () => string, el: E): E {
    this.labels.push({ el, text });
    el.textContent = text();
    return el;
  }

  private button(text: () => string, run: () => void, className?: string): HTMLButtonElement {
    const b = h('button', className);
    b.type = 'button';
    this.label(text, b);
    b.addEventListener('click', run);
    return b;
  }

  private build(): void {
    const id = `le-${Math.random().toString(36).slice(2, 8)}`;
    const textLabel = this.label(() => t('subTools.edit.text'), h('label'));
    textLabel.htmlFor = this.text.id = `${id}-text`;
    const startLabel = this.label(() => t('subTools.edit.start'), h('label'));
    startLabel.htmlFor = this.start.id = `${id}-start`;
    const endLabel = this.label(() => t('subTools.edit.end'), h('label'));
    endLabel.htmlFor = this.end.id = `${id}-end`;
    const nowStart = this.button(() => t('subTools.edit.startNow'), () => (this.start.value = formatTime(this.hooks.toVideo(this.hooks.now()))), 'line-editor-now');
    const nowEnd = this.button(() => t('subTools.edit.endNow'), () => (this.end.value = formatTime(this.hooks.toVideo(this.hooks.now()))), 'line-editor-now');
    this.label(() => t('subTools.edit.merge'), this.mergeButton);
    this.mergeButton.type = 'button';
    this.mergeButton.addEventListener('click', () => this.ask({ kind: 'merge', text: this.text.value }));
    const hint = this.label(() => t('subTools.edit.hint'), h('p', 'panel-note'));
    const title = this.label(() => t('subTools.edit.title'), h('b'));
    this.el.append(
      title,
      textLabel,
      this.text,
      h('div', 'line-editor-times', h('span', undefined, startLabel, this.start, nowStart), h('span', undefined, endLabel, this.end, nowEnd)),
      this.problem,
      h(
        'div',
        'line-editor-actions',
        this.button(() => t('subTools.edit.save'), () => this.save(), 'primary'),
        this.button(() => t('subTools.edit.split'), () => this.split()),
        this.mergeButton,
        this.button(() => t('subTools.edit.cancel'), () => this.close()),
      ),
      hint,
    );
    this.el.setAttribute('aria-label', t('subTools.edit.title'));
  }

  retranslate(): void {
    for (const { el, text } of this.labels) el.textContent = text();
    this.el.setAttribute('aria-label', t('subTools.edit.title'));
  }

  get open(): boolean {
    return !this.el.hidden;
  }

  /** Opens on `cue` (`hasNext`: a line follows it, so it can be joined), inside the transcript's `row`, under its text. */
  show(cue: Cue, hasNext: boolean, row: Element): void {
    this.cue = cue;
    this.text.value = cue.text;
    this.start.value = formatTime(this.hooks.toVideo(cue.startMs));
    this.end.value = formatTime(this.hooks.toVideo(cue.endMs));
    this.mergeButton.disabled = !hasNext;
    this.problem.hidden = true;
    row.append(this.el);
    this.el.hidden = false;
    this.text.focus();
    this.text.setSelectionRange(this.text.value.length, this.text.value.length);
  }

  close(): void {
    if (this.el.hidden) return;
    this.el.hidden = true;
    this.cue = null;
    this.hooks.close();
  }

  private say(reason: string | undefined): boolean {
    this.problem.hidden = !reason;
    this.problem.textContent = reason ?? '';
    return !reason;
  }

  private ask(request: EditRequest): void {
    if (this.say(this.hooks.done(request))) this.close();
  }

  private save(): void {
    const start = parseTime(this.start.value);
    const end = parseTime(this.end.value);
    if (start === undefined || end === undefined) return void this.say(t('subTools.edit.badTime'));
    if (!(end > start)) return void this.say(t('subTools.edit.badOrder'));
    this.ask({ kind: 'save', text: this.text.value, startMs: Math.round(this.hooks.fromVideo(start)), endMs: Math.round(this.hooks.fromVideo(end)) });
  }

  private split(): void {
    const cue = this.cue;
    if (!cue) return;
    const offset = this.text.selectionStart ?? 0;
    const text = this.text.value;
    if (!text.slice(0, offset).trim() || !text.slice(offset).trim()) return void this.say(t('subTools.edit.noSplit'));
    // Paused inside the line: split where the video is, else by the share of the text.
    const now = this.hooks.now();
    const splitMs = this.hooks.paused() && now > cue.startMs + 100 && now < cue.endMs - 100 ? Math.round(now) : undefined;
    this.ask({ kind: 'split', text, offset, splitMs });
  }
}
