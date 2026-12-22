/**
 * Due counts (SRS-31): how many cards each language's review would show now, kept under
 * `storage.local.dueCounts` (keyed by language, for a language picker), and the count of the
 * language being learned on the toolbar icon.
 *
 * Counted after anything that changes what is due (`review/changes.ts`), every half hour (a new
 * review day, cards falling due), and when the learner switches language.
 */
import { browser } from 'wxt/browser';
import { accessIsMissing } from '../access.ts'; // W70
import { cardCount } from '../cards-db.ts';
import { LANGUAGES, loadSettings } from '../protocol.ts';
import { reviewCounts } from '../reviews.ts';
import { onCardsChanged } from './changes.ts';

export const DUE_KEY = 'dueCounts';
export const BADGE_ALARM = 'mitaii-due-badge';

export interface LanguageDue {
  /** Reviews to do now. */
  due: number;
  /** New cards today's time allows. */
  fresh: number;
  at: number;
}

export type DueCounts = Record<string, LanguageDue>;

/** The badge's text: empty with nothing due, and never wider than the icon. */
export function badgeText(count: number): string {
  if (!(count > 0)) return '';
  return count > 999 ? '999+' : String(count);
}

export async function loadDueCounts(): Promise<DueCounts> {
  try {
    return ((await browser.storage.local.get(DUE_KEY))[DUE_KEY] as DueCounts | undefined) ?? {};
  } catch {
    return {};
  }
}

/** Count every language with cards (and the one being learned), store the counts, and update the icon. */
export async function refreshDueCounts(now = Date.now()): Promise<DueCounts> {
  const { targetLang } = await loadSettings();
  const counts: DueCounts = {};
  for (const lang of new Set([targetLang, ...LANGUAGES.map((l) => l.code)])) {
    if (lang !== targetLang && !(await cardCount(lang))) continue;
    const plan = await reviewCounts(lang);
    counts[lang] = { due: plan.due, fresh: plan.fresh, at: now };
  }
  await browser.storage.local.set({ [DUE_KEY]: counts });
  await showBadge(counts[targetLang]);
  return counts;
}

async function showBadge(due: LanguageDue | undefined): Promise<void> {
  const action = (browser as { action?: typeof browser.action }).action;
  if (!action) return;
  // W70 (PLAT-20): a site's access was switched off: that comes before the number of cards.
  const locked = await accessIsMissing();
  await action.setBadgeText({ text: locked ? '!' : badgeText((due?.due ?? 0) + (due?.fresh ?? 0)) });
  await action.setBadgeBackgroundColor({ color: locked ? '#b3261e' : '#2f6fd6' });
  // Not in every browser version.
  await (action as { setBadgeTextColor?: (d: { color: string }) => Promise<void> }).setBadgeTextColor?.({ color: '#ffffff' })?.catch?.(() => {});
}

let timer: ReturnType<typeof setTimeout> | undefined;
let running: Promise<unknown> | undefined;
/** A change came while counting: count once more afterwards. */
let again = false;

function count(): void {
  if (running) {
    again = true;
    return;
  }
  running = refreshDueCounts()
    .catch((error) => console.warn('[mitaii] counting due cards failed', error))
    .finally(() => {
      running = undefined;
      if (again) {
        again = false;
        count();
      }
    });
}

/** Count again shortly; several changes in a row count once, and none is lost to a count already running. */
export function refreshSoon(delayMs = 1500): void {
  clearTimeout(timer);
  timer = setTimeout(count, delayMs);
}

/** Call once from the background script's top level. */
export function startDueBadge(): void {
  onCardsChanged(() => refreshSoon());
  const alarms = (browser as { alarms?: typeof browser.alarms }).alarms;
  if (alarms) {
    alarms.onAlarm.addListener((alarm) => {
      if (alarm.name === BADGE_ALARM) refreshSoon(0);
    });
    void alarms.get(BADGE_ALARM).then((existing) => {
      if (!existing) void alarms.create(BADGE_ALARM, { delayInMinutes: 1, periodInMinutes: 30 });
    });
  }
  // Another language chosen: its count goes on the icon.
  browser.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !changes.settings) return;
    const before = (changes.settings.oldValue as { targetLang?: string } | undefined)?.targetLang;
    const after = (changes.settings.newValue as { targetLang?: string } | undefined)?.targetLang;
    if (before !== after) refreshSoon(0);
  });
  refreshSoon(3000);
}
