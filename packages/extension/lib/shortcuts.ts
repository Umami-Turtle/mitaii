/**
 * The overlay's keyboard shortcuts: every action, its default key, and how a key press is
 * matched to one. Learners can remap any action and switch any of them off on one site
 * (a site's own shortcut that clashes wins there). Kept free of browser APIs so pages,
 * the overlay and tests share it. Labels and key names are in the interface language (UX-01).
 */
import { t, type Key } from './i18n/core.ts';

export type ShortcutAction =
  | 'playPause'
  | 'prevLine'
  | 'nextLine'
  | 'replayLine'
  | 'slowReplay'
  | 'loopLine'
  | 'revealTranslation'
  | 'revealLine'
  | 'prevWord'
  | 'nextWord'
  | 'pinWord'
  | 'mine'
  | 'mineWord'
  | 'nextSense'
  | 'markKnown'
  | 'markIgnored'
  | 'markNew'
  | 'cycleSense'
  | 'undo'
  | 'delayEarlier'
  | 'delayLater'
  | 'delayEarlierLarge'
  | 'delayLaterLarge'
  | 'lineStartsNow'
  | 'nextLineStartsNow'
  | 'syncPoint'
  | 'explainLine'
  | 'transcript'
  | 'cheatSheet'
  | 'toggleMode'
  | 'openManager'
  | 'openReviews'
  // W44
  | 'missedLine'
  | 'bookmarkLine'
  // W54 (SRS-16)
  | 'gotIt'
  // W53: the subtitle toolbox
  | 'fixLine'
  | 'skipSilences'
  | 'coverBar'
  | 'verticalLine'
  | 'ownFullscreen'
  | 'smallWindow'
  // W71 (SUB-21)
  | 'couchMode';

/** When an action may take its key: never steal a site's key for nothing. */
export type ShortcutScope =
  /** Only while subtitle lines are loaded. */
  | 'line'
  /** Only while a word's popup is open (or the word cursor is on a word). */
  | 'word'
  /** Whenever the overlay is up. */
  | 'always';

export type ShortcutGroup = 'Playback' | 'Words' | 'Cards' | 'Timing' | 'Panels';

export interface ShortcutInfo {
  action: ShortcutAction;
  key: string;
  /** What the key does, in the interface language. */
  readonly label: string;
  /** Stable id of the group; `groupLabel` names it. */
  group: ShortcutGroup;
  scope: ShortcutScope;
}

/** A group's name in the interface language. */
export function groupLabel(group: ShortcutGroup): string {
  return t(`overlay.group.${group}`);
}

function shortcut(action: ShortcutAction, key: string, group: ShortcutGroup, scope: ShortcutScope): ShortcutInfo {
  return {
    action,
    key,
    group,
    scope,
    get label() {
      return t(`overlay.shortcut.${action}`);
    },
  };
}

/**
 * Defaults avoid the keys the big players use for themselves (YouTube: k j l f m c t i,
 * digits, < > , .), so nothing clashes out of the box on the sites most people watch.
 */
export const SHORTCUTS: readonly ShortcutInfo[] = [
  shortcut('playPause', 'Space', 'Playback', 'line'),
  shortcut('prevLine', 'A', 'Playback', 'line'),
  shortcut('replayLine', 'S', 'Playback', 'line'),
  shortcut('nextLine', 'D', 'Playback', 'line'),
  shortcut('slowReplay', 'X', 'Playback', 'line'),
  shortcut('loopLine', 'R', 'Playback', 'line'),
  shortcut('revealTranslation', 'W', 'Playback', 'line'),
  shortcut('revealLine', 'Q', 'Playback', 'line'),
  // W44 (SUB-16): H as in "huh?". Works without subtitles too (a few seconds back), so always.
  shortcut('missedLine', 'H', 'Playback', 'always'),
  // W53 (SUB-24): G as in "gap".
  shortcut('skipSilences', 'G', 'Playback', 'line'),
  shortcut('prevWord', '[', 'Words', 'line'),
  shortcut('nextWord', ']', 'Words', 'line'),
  shortcut('pinWord', 'Enter', 'Words', 'word'),
  shortcut('markKnown', 'K', 'Words', 'word'),
  shortcut('markIgnored', 'I', 'Words', 'word'),
  shortcut('markNew', 'U', 'Words', 'word'),
  shortcut('mine', 'E', 'Cards', 'line'),
  shortcut('mineWord', 'Shift+E', 'Cards', 'line'),
  shortcut('nextSense', 'N', 'Cards', 'word'),
  shortcut('cycleSense', 'V', 'Cards', 'line'),
  shortcut('undo', 'Z', 'Cards', 'line'),
  // W44 (SUB-18)
  shortcut('bookmarkLine', 'B', 'Cards', 'line'),
  // W54 (SRS-16): Y as in "yes, I know this one": passes the card of a word due today on screen.
  shortcut('gotIt', 'Y', 'Cards', 'line'),
  shortcut('delayEarlier', 'Shift+ArrowLeft', 'Timing', 'line'),
  shortcut('delayLater', 'Shift+ArrowRight', 'Timing', 'line'),
  shortcut('delayEarlierLarge', 'Shift+ArrowDown', 'Timing', 'line'),
  shortcut('delayLaterLarge', 'Shift+ArrowUp', 'Timing', 'line'),
  shortcut('lineStartsNow', 'Shift+A', 'Timing', 'line'),
  shortcut('nextLineStartsNow', 'Shift+D', 'Timing', 'line'),
  shortcut('syncPoint', 'Shift+F', 'Timing', 'line'),
  // W53 (SUB-70): fix the line showing, in the transcript.
  shortcut('fixLine', 'Shift+L', 'Timing', 'line'),
  shortcut('explainLine', 'Shift+W', 'Panels', 'line'),
  shortcut('transcript', 'Shift+T', 'Panels', 'line'),
  shortcut('cheatSheet', 'Shift+?', 'Panels', 'always'),
  shortcut('toggleMode', 'Shift+M', 'Panels', 'always'),
  shortcut('openManager', 'Shift+S', 'Panels', 'always'),
  shortcut('openReviews', 'Shift+R', 'Panels', 'always'),
  // W53: a bar over the picture's own subtitles (SUB-14), lines top to bottom (SUB-26), mitaii's fullscreen (SUB-74).
  shortcut('coverBar', 'Shift+C', 'Panels', 'always'),
  shortcut('verticalLine', 'Shift+V', 'Panels', 'line'),
  shortcut('ownFullscreen', 'Shift+Enter', 'Panels', 'always'),
  // W70 (PLAT-14): O as in "on top" (YouTube has Shift+P for the video before).
  shortcut('smallWindow', 'Shift+O', 'Panels', 'always'),
  // W71 (SUB-21): larger text, and arrows and OK are enough. G as on a game controller.
  shortcut('couchMode', 'Shift+G', 'Panels', 'always'),
];

export const SHORTCUT_INFO = Object.fromEntries(SHORTCUTS.map((s) => [s.action, s])) as Record<ShortcutAction, ShortcutInfo>;

export interface ShortcutSettings {
  /** Remapped keys; an empty string switches the action off everywhere. */
  keys: Partial<Record<ShortcutAction, string>>;
  /** Per site (host name): actions switched off there because the site uses the key. */
  sitesOff: Record<string, ShortcutAction[]>;
}

export const DEFAULT_SHORTCUTS: ShortcutSettings = { keys: {}, sitesOff: {} };

/** Names for keys whose `KeyboardEvent.key` is unhelpful to show or store. */
const KEY_NAMES: Record<string, string> = { ' ': 'Space', Esc: 'Escape', Left: 'ArrowLeft', Right: 'ArrowRight', Up: 'ArrowUp', Down: 'ArrowDown' };

/**
 * The stored form of a key press: modifiers first ("Ctrl+Alt+Shift+K"), letters upper-case.
 * Shift is kept for letters and named keys but dropped for symbols, whose shifted character
 * already says it ("?" rather than "Shift+/"), except where the default spells it out.
 */
export function keyName(event: Pick<KeyboardEvent, 'key' | 'shiftKey' | 'ctrlKey' | 'altKey' | 'metaKey'>): string {
  let key = KEY_NAMES[event.key] ?? event.key;
  if (key.length === 1) key = key.toUpperCase();
  const mods = [event.ctrlKey && 'Ctrl', event.altKey && 'Alt', event.metaKey && 'Meta', event.shiftKey && 'Shift'].filter(Boolean);
  return [...mods, key].join('+');
}

/** Whether a stored key and a pressed key are the same; "Shift+?" and "?" both match a shifted "?". */
export function sameKey(stored: string, pressed: string): boolean {
  if (stored === pressed) return true;
  const bare = (k: string) => k.replace(/^Shift\+(?=[^A-Za-z0-9]$)/, '');
  return bare(stored) === bare(pressed);
}

/** Modifier keys pressed on their own never make a shortcut. */
export function isModifierOnly(event: Pick<KeyboardEvent, 'key'>): boolean {
  return ['Shift', 'Control', 'Alt', 'Meta', 'AltGraph', 'CapsLock', 'Dead'].includes(event.key);
}

/** The key each action uses, after the learner's remapping and this site's switches. */
export function resolveKeys(settings: ShortcutSettings, host?: string): Map<ShortcutAction, string> {
  const off = new Set(host ? settings.sitesOff[siteKey(host)] ?? [] : []);
  const keys = new Map<ShortcutAction, string>();
  for (const s of SHORTCUTS) {
    const key = settings.keys[s.action] ?? s.key;
    if (key && !off.has(s.action)) keys.set(s.action, key);
  }
  return keys;
}

/** Find the action a key press asks for, if any, among the keys in effect. */
export function actionFor(keys: Map<ShortcutAction, string>, pressed: string): ShortcutAction | undefined {
  for (const [action, key] of keys) if (sameKey(key, pressed)) return action;
  return undefined;
}

/** Actions sharing one key, for warning in the settings page. */
export function clashes(settings: ShortcutSettings): Map<string, ShortcutAction[]> {
  const byKey = new Map<string, ShortcutAction[]>();
  for (const [action, key] of resolveKeys(settings)) {
    const norm = key.replace(/^Shift\+(?=[^A-Za-z0-9]$)/, '');
    byKey.set(norm, [...(byKey.get(norm) ?? []), action]);
  }
  for (const [key, actions] of byKey) if (actions.length < 2) byKey.delete(key);
  return byKey;
}

/** Sites are remembered by host without "www.", so both spellings share one entry. */
export function siteKey(host: string): string {
  return host.replace(/^www\./, '').toLowerCase();
}

const ARROWS: Record<string, string> = { ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓' };
/** Keys whose name the keyboard says differently in other languages ("Umschalt" for Shift). */
const NAMED: Record<string, Key> = { Space: 'overlay.key.Space', Enter: 'overlay.key.Enter', Escape: 'overlay.key.Escape', Shift: 'overlay.key.Shift' };

/** "Shift+ArrowLeft" → "Shift + ←", for showing to people, in the interface language. */
export function displayKey(key: string): string {
  if (!key) return t('overlay.key.off');
  return key
    .split('+')
    .map((part) => ARROWS[part] ?? (NAMED[part] ? t(NAMED[part] as 'overlay.key.Space') : part))
    .join(' + ');
}

/** A key and what it does, as the word popup's last line shows them: "E save card". */
export function keyHint(key: string, action: string): string {
  return t('overlay.hint', { key: displayKey(key), action });
}
