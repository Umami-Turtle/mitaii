/**
 * Couch mode (SUB-21, W71): watching on a television, from across the room. The line, the word panel and the notes are
 * larger, and four arrows and OK are enough, as a remote control or a small keyboard sends them:
 *
 * - ← → go from line to line, or from word to word once a word is chosen;
 * - ↓ goes into the words of the line, and out again; ↑ shows the translation;
 * - OK plays and pauses, or opens the chosen word; Back (or Esc) closes what is open.
 *
 * A game controller does the same with its cross and stick, and has buttons for the rest (`PAD`). Pressing one while
 * subtitles are there turns couch mode on by itself, which Start (or the shortcut) takes back; from then on the
 * controller works with the text at its usual size.
 */
import { browser } from 'wxt/browser';
import { t } from '../i18n/core.ts';
import type { ShortcutAction } from '../shortcuts.ts';

export type CouchAction = ShortcutAction | 'leaveWord' | 'back' | 'couch';

export const COUCH_KEY = 'couchMode';

type Direction = 'left' | 'right' | 'up' | 'down' | 'ok';

/** What an arrow or OK does, with or without a word chosen. */
export function couchAction(press: Direction, word: boolean): CouchAction {
  switch (press) {
    case 'left':
      return word ? 'prevWord' : 'prevLine';
    case 'right':
      return word ? 'nextWord' : 'nextLine';
    case 'down':
      return word ? 'leaveWord' : 'nextWord';
    case 'up':
      return 'revealTranslation';
    case 'ok':
      return word ? 'pinWord' : 'playPause';
  }
}

/** Keys of a remote: televisions name some of them differently. */
const KEYS: Record<string, Direction | 'back'> = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down', Enter: 'ok', Select: 'ok', GoBack: 'back', BrowserBack: 'back' };

export function couchKey(event: Pick<KeyboardEvent, 'key' | 'shiftKey' | 'ctrlKey' | 'altKey' | 'metaKey'>, word: boolean): CouchAction | undefined {
  if (event.shiftKey || event.ctrlKey || event.altKey || event.metaKey) return undefined;
  const press = KEYS[event.key];
  return press && (press === 'back' ? 'back' : couchAction(press, word));
}

/** Buttons of the standard layout, by number (https://w3c.github.io/gamepad/#remapping). */
export const PAD: Record<number, Direction | CouchAction> = {
  0: 'ok',
  1: 'back',
  2: 'mine',
  3: 'markKnown',
  4: 'prevLine',
  5: 'nextLine',
  6: 'slowReplay',
  7: 'replayLine',
  8: 'cheatSheet',
  9: 'couch',
  12: 'up',
  13: 'down',
  14: 'left',
  15: 'right',
};
/** Held down, these go on by themselves. */
const REPEATS = new Set([4, 5, 14, 15]);
const FIRST_REPEAT_MS = 500;
const REPEAT_MS = 180;
/** The stick counts as pressed past this, and as let go before the second: no flicker at the edge. */
const STICK_ON = 0.6;
const STICK_OFF = 0.35;

type Pad = Pick<Gamepad, 'connected' | 'mapping' | 'index'> & { buttons: readonly Pick<GamepadButton, 'pressed'>[]; axes: readonly number[] };

/** Turns the state of a controller into presses. Pure: `read` is given what the browser says, and the time. */
export class PadReader {
  private held = new Map<string, number>();

  read(pads: readonly (Pad | null)[], now: number): number[] {
    const presses: number[] = [];
    const down = new Set<string>();
    for (const pad of pads) {
      // Another layout has its buttons elsewhere: guessing would press the wrong one.
      if (!pad?.connected || pad.mapping !== 'standard') continue;
      const [x = 0, y = 0] = pad.axes;
      const stick = (id: number, value: number) => value > (this.held.has(`${pad.index}:s${id}`) ? STICK_OFF : STICK_ON);
      const on: [string, number][] = pad.buttons.flatMap((b, i): [string, number][] => (b.pressed && i in PAD ? [[`${pad.index}:${i}`, i]] : []));
      if (Math.abs(x) >= Math.abs(y)) for (const [id, value] of [[14, -x], [15, x]] as const) if (stick(id, value)) on.push([`${pad.index}:s${id}`, id]);
      if (Math.abs(y) > Math.abs(x)) for (const [id, value] of [[12, -y], [13, y]] as const) if (stick(id, value)) on.push([`${pad.index}:s${id}`, id]);
      for (const [key, id] of on) {
        down.add(key);
        const next = this.held.get(key);
        if (next === undefined) {
          presses.push(id);
          this.held.set(key, now + FIRST_REPEAT_MS);
        } else if (REPEATS.has(id) && now >= next) {
          presses.push(id);
          this.held.set(key, now + REPEAT_MS);
        }
      }
    }
    for (const key of [...this.held.keys()]) if (!down.has(key)) this.held.delete(key);
    return presses;
  }

  /** What is held now does nothing until it is let go and pressed again (the page was not in front). */
  settle(pads: readonly (Pad | null)[]): void {
    this.held.clear();
    this.read(pads, Infinity);
  }
}

export interface CouchHost {
  frame: HTMLElement;
  /** Whether a word is chosen. */
  word(): boolean;
  /** Runs an action when it can do something now; false when it cannot. */
  act(action: Exclude<CouchAction, 'couch'>): boolean;
  /** Whether subtitles are there: without them the controller is the page's. */
  ready(): boolean;
  say(text: string, ms: number): void;
  /** The key that turns couch mode on and off, as shown. */
  key(): string;
}

export class Couch {
  on = false;
  private readonly reader = new PadReader();
  private frame: number | undefined;
  private inFront = true;
  /** Taken back by the learner: the controller no longer turns it on by itself. */
  private declined = false;

  constructor(private readonly host: CouchHost) {
    window.addEventListener('gamepadconnected', this.watch);
    this.watch();
    void browser?.storage?.local
      .get(COUCH_KEY)
      .then((stored) => stored[COUCH_KEY] === true && this.set(true, false))
      .catch(() => {});
  }

  destroy(): void {
    window.removeEventListener('gamepadconnected', this.watch);
    if (this.frame !== undefined) cancelAnimationFrame(this.frame);
    this.frame = undefined;
  }

  toggle(): void {
    this.declined = this.on;
    this.set(!this.on, true);
  }

  private set(on: boolean, tell: boolean): void {
    this.on = on;
    this.host.frame.classList.toggle('couch', on);
    if (!tell) return;
    this.host.say(t(on ? 'sites.couch.on' : 'sites.couch.off', { key: this.host.key() }), on ? 8000 : 2500);
    void browser?.storage?.local.set({ [COUCH_KEY]: on }).catch(() => {});
  }

  /** A key of the remote; true when it was taken. */
  key(event: KeyboardEvent): boolean {
    if (!this.on || !this.host.ready()) return false;
    const action = couchKey(event, this.host.word());
    if (!action || action === 'couch') return false;
    // Holding OK would play and pause in turns.
    if (event.repeat && (action === 'playPause' || action === 'pinWord' || action === 'leaveWord' || action === 'revealTranslation')) return true;
    return this.host.act(action);
  }

  private pads(): readonly (Gamepad | null)[] {
    try {
      return navigator.getGamepads?.() ?? [];
    } catch {
      return []; // A frame the page did not let near controllers.
    }
  }

  /** The browser tells of a controller only once a button is pressed; nothing runs before that. */
  private watch = (): void => {
    if (this.frame !== undefined || !this.pads().some(Boolean)) return;
    this.reader.settle(this.pads());
    this.frame = requestAnimationFrame(this.step);
  };

  private step = (now: number): void => {
    const pads = this.pads();
    if (!pads.some(Boolean)) {
      this.frame = undefined;
      return;
    }
    this.frame = requestAnimationFrame(this.step);
    const inFront = document.hasFocus();
    if (inFront !== this.inFront) this.reader.settle(pads);
    this.inFront = inFront;
    if (!inFront || !this.host.ready()) return;
    for (const id of this.reader.read(pads, now)) this.press(id);
  };

  /** One press of a controller's button. */
  press(id: number): void {
    const button = PAD[id];
    if (!button) return;
    if (button === 'couch') return this.toggle();
    if (!this.on && !this.declined) this.set(true, true);
    const action = button === 'left' || button === 'right' || button === 'up' || button === 'down' || button === 'ok' ? couchAction(button, this.host.word()) : button;
    if (action !== 'couch') this.host.act(action);
  }
}
