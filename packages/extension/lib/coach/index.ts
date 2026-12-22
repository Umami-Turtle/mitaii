/**
 * ONB-09: coach marks in the first sessions on a video. Framework-free, like the overlay it lives in:
 * a small box at the top of the video (never over the line or the word popup, never pausing), one tip
 * at a time, announced politely to screen readers. The overlay reports what happens with one call per
 * hook (`coach.mount`, `coach.note`, `coach.unmount`); `plan.ts` decides which tip to show.
 */
import { browser } from 'wxt/browser';
import { h } from '../dom.ts';
import { t } from '../i18n/core.ts';
import { displayKey, type ShortcutAction } from '../shortcuts.ts';
import { CoachPlan } from './plan.ts';
import { COACH_KEY, loadCoach, normalizeCoach, updateCoach, type Tip } from './state.ts';

/** How long a tip stays up when nothing happens. */
export const TIP_MS = 14000;

/** The keys each tip names, in the order its text uses them. */
const TIP_KEYS: Record<Tip, ShortcutAction[]> = {
  hover: [],
  save: ['mine'],
  lines: ['playPause', 'prevLine', 'nextLine'],
  hide: ['revealLine'],
  keys: ['cheatSheet'],
};

const CSS = `
/* W70: it stands with the other messages (.notes, overlay.css), which move clear of open panels. */
.coach{box-sizing:border-box;max-width:min(420px,100%);
  display:flex;align-items:center;gap:10px;padding:8px 10px 8px 12px;border-radius:8px;pointer-events:auto;
  background:rgba(18,20,24,.98);color:#eef1f5;box-shadow:0 6px 24px rgba(0,0,0,.45);
  font:14px/1.4 system-ui,-apple-system,'Segoe UI','Noto Sans',sans-serif}
.coach[hidden]{display:none}
/* Lead (wave 10): no tip over the end-of-video panels (the sweep and the end card come before it in the frame). */
.sweep:not([hidden])~.notes .coach,.endcard:not([hidden])~.notes .coach{display:none}
.coach-text{margin:0;flex:1}
.coach kbd{padding:0 5px;border:1px solid #5b6470;border-radius:4px;background:#262b33;font:inherit;font-size:13px}
.coach button{flex:none;padding:3px 8px;border:1px solid #5b6470;border-radius:6px;background:#262b33;color:inherit;font:inherit;font-size:13px;cursor:pointer}
.coach button:hover{background:#38404b}
.coach button:focus-visible{outline:2px solid #6cb6ff;outline-offset:1px}
.coach-live{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
`;

type KeyOf = (action: ShortcutAction) => string | undefined;

/** A tip's text, with its keys as the learner has them set. */
export function tipText(tip: Tip, keyOf: KeyOf): string {
  const k = (action: ShortcutAction) => displayKey(keyOf(action) ?? '');
  switch (tip) {
    case 'hover':
      return t('coach.hover');
    case 'save':
      return t('coach.save', { key: k('mine') });
    case 'lines':
      return t('coach.lines', { play: k('playPause'), prev: k('prevLine'), next: k('nextLine') });
    case 'hide':
      return t('coach.hide', { key: k('revealLine') });
    case 'keys':
      return t('coach.keys', { key: k('cheatSheet') });
  }
}

/** Draws text with the keys it names in `<kbd>`. */
function withKeys(text: string, keys: string[]): Node[] {
  const out: Node[] = [];
  let rest = text;
  for (const key of keys) {
    const at = key ? rest.indexOf(key) : -1;
    if (at < 0) continue;
    if (at) out.push(document.createTextNode(rest.slice(0, at)));
    out.push(h('kbd', undefined, key));
    rest = rest.slice(at + key.length);
  }
  if (rest) out.push(document.createTextNode(rest));
  return out;
}

interface View {
  style: HTMLStyleElement;
  box: HTMLDivElement;
  text: HTMLParagraphElement;
  live: HTMLDivElement;
  gotIt: HTMLButtonElement;
  stopAll: HTMLButtonElement;
}

export class Coach {
  private plan: CoachPlan | undefined;
  private view: View | undefined;
  private keyOf: KeyOf = () => undefined;
  private moved: () => void = () => {};
  private timer = 0;
  private mounted = false;
  private frame: HTMLElement | undefined;
  private pending: string[] = [];
  private generation = 0;

  /** Built on first mount, so importing this module touches no document. */
  private ui(): View {
    if (this.view) return this.view;
    const view: View = { style: h('style', undefined, CSS), box: h('div', 'coach'), text: h('p', 'coach-text'), live: h('div', 'coach-live'), gotIt: h('button'), stopAll: h('button') };
    view.box.hidden = true;
    view.box.setAttribute('role', 'note');
    view.live.setAttribute('role', 'status');
    view.live.setAttribute('aria-live', 'polite');
    view.gotIt.type = 'button';
    view.stopAll.type = 'button';
    view.gotIt.addEventListener('click', () => this.dismiss());
    view.stopAll.addEventListener('click', () => this.stop());
    view.box.append(view.text, view.gotIt, view.stopAll);
    return (this.view = view);
  }

  /** Put the coach in the overlay's frame; `keyOf` gives the key set for an action (undefined: off); `moved`: a tip came or went (W70). */
  mount(frame: HTMLElement, keyOf: KeyOf, moved: () => void = () => {}): void {
    this.unmount();
    this.moved = moved;
    this.mounted = true;
    this.frame = frame;
    this.keyOf = keyOf;
    const { style, box, live } = this.ui();
    frame.append(style, box, live);
    browser?.storage?.onChanged?.addListener(this.onStorage);
    const generation = ++this.generation;
    void loadCoach().then((state) => {
      if (!this.mounted || generation !== this.generation) return;
      this.plan = new CoachPlan(state, (tip) => TIP_KEYS[tip].every((a) => Boolean(this.keyOf(a))));
      const waiting = this.pending;
      this.pending = [];
      for (const event of waiting) this.note(event);
    });
  }

  /** Take the coach away (only from `frame`, when given: a newer overlay may have it now). */
  unmount(frame?: HTMLElement): void {
    if (!this.mounted || (frame && frame !== this.frame)) return;
    this.mounted = false;
    this.frame = undefined;
    clearTimeout(this.timer);
    browser?.storage?.onChanged?.removeListener(this.onStorage);
    const view = this.ui();
    view.box.hidden = true;
    view.style.remove();
    view.box.remove();
    view.live.remove();
    this.plan = undefined;
    this.pending = [];
  }

  /** Something happened in the overlay: `line`, `lookup`, or a key action's name. */
  note(event: string): void {
    if (!this.mounted) return;
    if (!this.plan) {
      // The stored state is still loading; keep the first few events.
      if (this.pending.length < 20) this.pending.push(event);
      return;
    }
    const decision = this.plan.note(event, performance.now());
    if (decision.hide) this.hide();
    if (decision.show) this.show(decision.show);
    if (decision.changed) this.save();
  }

  /** The tip showing, for tests and the e2e harness. */
  get showing(): Tip | undefined {
    return !this.view || this.view.box.hidden ? undefined : this.plan?.showing;
  }

  private show(tip: Tip): void {
    const view = this.ui();
    const text = tipText(tip, this.keyOf);
    const keys = TIP_KEYS[tip].map((a) => displayKey(this.keyOf(a) ?? ''));
    view.text.replaceChildren(...withKeys(text, keys));
    view.gotIt.textContent = t('coach.gotIt');
    view.stopAll.textContent = t('coach.noMore');
    view.box.setAttribute('aria-label', t('coach.label'));
    view.box.dataset.tip = tip;
    view.box.hidden = false;
    view.live.textContent = t('coach.announce', { text });
    this.moved();
    clearTimeout(this.timer);
    this.timer = window.setTimeout(() => {
      this.plan?.closed(performance.now());
      this.hide();
    }, TIP_MS);
  }

  private hide(): void {
    clearTimeout(this.timer);
    if (!this.view) return;
    this.view.box.hidden = true;
    delete this.view.box.dataset.tip;
    this.view.live.textContent = '';
    this.moved();
  }

  private dismiss(): void {
    this.plan?.dismiss(performance.now());
    this.hide();
    this.save();
  }

  private stop(): void {
    this.plan?.stop();
    this.hide();
    this.save();
  }

  private save(): void {
    const state = this.plan?.state;
    if (state) void updateCoach(() => state).catch(() => {});
  }

  /** "Show tips again" in settings, or another tab's progress. */
  private onStorage = (changes: Record<string, { newValue?: unknown }>, area: string): void => {
    if (area !== 'local' || !changes[COACH_KEY] || !this.plan) return;
    const next = normalizeCoach(changes[COACH_KEY].newValue);
    const reset = next.done.length < this.plan.state.done.length || (this.plan.state.off && !next.off);
    if (reset) this.plan = new CoachPlan(next, (tip) => TIP_KEYS[tip].every((a) => Boolean(this.keyOf(a))));
    else this.plan.state = next;
  };
}

/** The page's coach: one overlay per page at a time. */
export const coach = new Coach();
