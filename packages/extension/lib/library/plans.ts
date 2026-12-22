/**
 * W73 (DISC-06): the learner's list of what to watch and read later. A title, a link when there is one,
 * and, once the learner gives them or they were on the page, the words of its text, so that "What next"
 * can say how much of it they would understand. Without the words nothing is claimed about a title.
 *
 * The list is in `storage.local` (`watchList`) and in backups; a title's text or word counts are in the
 * library's own database (`texts` in store.ts) and are not. Nothing is fetched: only the learner's click on
 * "Look it up on Jiten" (jiten.ts) asks an outside service.
 */
import { browser } from 'wxt/browser';
import { guessFromText } from '../title-guess.ts';
import type { EntryKind } from './catalog.ts';

export const PLANS_KEY = 'watchList';
export const MAX_PLANS = 500;

export interface Plan {
  id: string;
  lang: string;
  title: string;
  kind: EntryKind;
  url?: string;
  added: number;
  /** Where its words are from: its lines (a subtitle file, the page it was saved from) or Jiten's counts. */
  words?: 'lines' | 'jiten';
  /** The title on Jiten, for the credit and the link back. */
  jiten?: { id: number; title: string };
  /** Changes with the text kept, so the index is made again. */
  version?: number;
}

const text = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');
export const planId = (now = Date.now()) => `${now.toString(36)}${Math.random().toString(36).slice(2, 7)}`;

/** A web address, or undefined for anything else. */
export function webUrl(value: unknown): string | undefined {
  try {
    const u = new URL(typeof value === 'string' ? value.trim() : '');
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.href.slice(0, 2000) : undefined;
  } catch {
    return undefined;
  }
}

export function cleanPlan(value: unknown): Plan | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const v = value as Partial<Plan>;
  const title = text(v.title, 300);
  const lang = text(v.lang, 16).toLowerCase().split(/[-_]/)[0];
  if (!title || !lang) return undefined;
  const url = webUrl(v.url);
  const jiten = v.jiten && Number.isInteger(v.jiten.id) ? { id: v.jiten.id, title: text(v.jiten.title, 300) } : undefined;
  return {
    id: text(v.id, 40) || planId(),
    lang,
    title,
    kind: v.kind === 'book' || v.kind === 'manga' ? v.kind : 'video',
    ...(url && { url }),
    added: Number.isFinite(v.added) ? v.added! : Date.now(),
    ...((v.words === 'lines' || v.words === 'jiten') && { words: v.words }),
    ...(jiten && { jiten }),
    ...(Number.isFinite(v.version) && { version: v.version }),
  };
}

export const cleanPlans = (value: unknown): Plan[] => (Array.isArray(value) ? value.flatMap((v) => cleanPlan(v) ?? []).slice(-MAX_PLANS) : []);

export async function loadPlans(): Promise<Plan[]> {
  return cleanPlans((await browser.storage.local.get(PLANS_KEY))[PLANS_KEY]);
}

let queue: Promise<unknown> = Promise.resolve();
/** Changes the list, one change at a time. */
function change<T>(edit: (plans: Plan[]) => { plans: Plan[]; result: T }): Promise<T> {
  const run = queue.then(async () => {
    const { plans, result } = edit(await loadPlans());
    await browser.storage.local.set({ [PLANS_KEY]: plans });
    return result;
  });
  queue = run.catch(() => {});
  return run;
}

/** Puts a title on the list; the same page (or, without a link, the same name) is the same title, brought up to date. */
export function putPlan(value: unknown): Promise<Plan | undefined> {
  const plan = cleanPlan(value);
  if (!plan) return Promise.resolve(undefined);
  return change((plans) => {
    const key = plan.url && pageKey(plan.url);
    const there = plans.find((p) => p.id === plan.id || (p.lang === plan.lang && (key ? p.url && pageKey(p.url) === key : !p.url && p.title.toLowerCase() === plan.title.toLowerCase())));
    const next = there ? { ...there, ...plan, id: there.id, added: there.added } : plan;
    return { plans: [...plans.filter((p) => p !== there), next].slice(-MAX_PLANS), result: next };
  });
}

export function removePlan(id: string): Promise<Plan | undefined> {
  return change((plans) => ({ plans: plans.filter((p) => p.id !== id), result: plans.find((p) => p.id === id) }));
}

/** What a page is, whatever way it was linked: the video's id on the sites known, else the address without its tracking parts. */
export function pageKey(url: string): string {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return url;
  }
  const host = u.hostname.replace(/^(www|m)\./, '');
  if (host === 'youtu.be') return `youtube:${u.pathname.slice(1)}`;
  if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    const id = u.searchParams.get('v') ?? /^\/(?:shorts|embed|live)\/([^/]+)/.exec(u.pathname)?.[1];
    if (id) return `youtube:${id}`;
  }
  const watch = host === 'netflix.com' && /\/(?:watch|title)\/(\d+)/.exec(u.pathname);
  if (watch) return `netflix:${watch[1]}`;
  for (const name of [...u.searchParams.keys()]) if (/^(utm_\w+|t|fbclid|gclid|si|feature|pp|ref|ref_src|spm_id_from)$/.test(name)) u.searchParams.delete(name);
  u.searchParams.sort();
  return `${host}${u.pathname.replace(/\/$/, '')}${u.search}`;
}

/** The series, season and episode a saved title names. */
export function planParts(plan: Pick<Plan, 'title'>): { seriesTitle: string; season?: number; episode?: number } {
  // `guessFromText` drops the part after a dash as a site's name; a title typed by hand has none.
  const guess = guessFromText(`${plan.title} | x`);
  return { seriesTitle: guess.title || plan.title, ...(guess.season != null && { season: guess.season }), ...(guess.episode != null && { episode: guess.episode }) };
}
