/**
 * Whether a file of site profiles can be used (PLAT-11). It comes from the net, so everything is looked at before
 * any of it is: a file with one thing wrong is refused as a whole, and the one in use stays. Fields this build does
 * not know are left out, so a newer file still works here. No page and no browser API is needed: the background
 * checks updates, and `scripts/site-profiles.ts` checks the file before it is published.
 */
import { PARTS, type MomentRule, type Parts, type PlayerProfile, type SiteProfile, type SiteProfiles } from './types.ts';

/** Larger files are not site profiles. */
export const MAX_BYTES = 100_000;
const MAX_ENTRIES = 300;
const MAX_LIST = 40;

export class ProfileError extends Error {}
const no = (where: string, what: string): never => {
  throw new ProfileError(`${where}: ${what}`);
};

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => Boolean(v) && typeof v === 'object' && !Array.isArray(v);

/** Only what a selector is made of: no braces, semicolons, at-signs, comments or escapes that could end the rule it is put into. */
const SELECTOR = /^[\w\s.#>+~:*()[\]="'^$|,-]{1,200}$/;
/** Selectors that take in the page itself. */
const TOO_WIDE = /(^|[\s>+~,(])(\*|html|body|:root)(?=$|[\s>+~,):.[])/i;

export function selectorProblem(selector: unknown): string | undefined {
  if (typeof selector !== 'string' || !SELECTOR.test(selector) || !selector.trim()) return 'not a plain selector';
  if (TOO_WIDE.test(selector)) return 'takes in the whole page';
  for (const [open, close] of ['()', '[]']) if (selector.split(open!).length !== selector.split(close!).length) return 'brackets do not match';
  for (const quote of ['"', "'"]) if (selector.split(quote).length % 2 === 0) return 'quotes do not match';
  return undefined;
}

function list<T>(value: unknown, where: string, item: (v: unknown, at: string) => T, max = MAX_LIST): T[] {
  if (!Array.isArray(value)) return no(where, 'not a list');
  if (value.length > max) return no(where, 'too long');
  return value.map((v, i) => item(v, `${where}[${i}]`));
}

function text(value: unknown, where: string, pattern: RegExp): string {
  return typeof value === 'string' && pattern.test(value) ? value : no(where, `not allowed: ${JSON.stringify(value)?.slice(0, 80)}`);
}

const ID = /^[a-z0-9-]{1,40}$/;
const HOST = /^(?=.{4,100}$)[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/;
const PATH = /^\/[\w\-./*%]{0,120}$/;
const KEY = /^(?:(?:Ctrl|Alt|Meta|Shift)\+)*(?:[A-Za-z0-9]{1,12}|[^\sA-Za-z0-9])$/;
const NAME = /^[a-zA-Z][\w-]{0,30}$/;
const ENDPOINT = /^[\w\-./?=&%:]{3,200}$/;

function parts(raw: Json, where: string): Parts {
  const out: Parts = {};
  for (const part of PARTS) {
    if (raw[part] === undefined) continue;
    out[part] = list(raw[part], `${where}.${part}`, (v, at) => {
      const problem = selectorProblem(v);
      return problem ? no(at, problem) : (v as string);
    });
  }
  return out;
}

function moment(value: unknown, where: string): MomentRule {
  if (!isObject(value)) return no(where, 'not an entry');
  const place = value.in;
  const as = value.as;
  if (place !== 'query' && place !== 'hash') return no(`${where}.in`, 'neither query nor hash');
  if (as !== 'number' && as !== 'seconds' && as !== 'clock') return no(`${where}.as`, 'not a known way to write a time');
  return { ...(value.path !== undefined && { path: text(value.path, `${where}.path`, PATH) }), in: place, name: text(value.name, `${where}.name`, NAME), as };
}

/** A part of an address, or a whole one: then https and on one of the site's own hosts. */
function endpoint(value: unknown, where: string, hosts: readonly string[]): string {
  const address = text(value, where, ENDPOINT);
  if (!/^[a-z][a-z0-9+.-]*:|^\/\//i.test(address)) return address;
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    return no(where, 'not an address');
  }
  if (url.protocol !== 'https:' || url.username || url.port || !hosts.some((h) => url.hostname === h || url.hostname.endsWith(`.${h}`))) return no(where, 'not on the site’s own hosts');
  return address;
}

function site(value: unknown, where: string): SiteProfile {
  if (!isObject(value)) return no(where, 'not an entry');
  const hosts = list(value.hosts, `${where}.hosts`, (v, at) => text(v, at, HOST));
  if (!hosts.length) return no(`${where}.hosts`, 'empty');
  const out: SiteProfile = { id: text(value.id, `${where}.id`, ID), hosts, ...parts(value, where) };
  if (value.watch !== undefined) out.watch = list(value.watch, `${where}.watch`, (v, at) => text(v, at, PATH));
  if (value.keys !== undefined) out.keys = list(value.keys, `${where}.keys`, (v, at) => text(v, at, KEY));
  if (value.moment !== undefined) out.moment = list(value.moment, `${where}.moment`, moment);
  if (value.endpoints !== undefined) {
    if (!isObject(value.endpoints)) return no(`${where}.endpoints`, 'not an entry');
    out.endpoints = Object.fromEntries(Object.entries(value.endpoints).map(([name, v]) => [text(name, `${where}.endpoints`, NAME), endpoint(v, `${where}.endpoints.${name}`, hosts)]));
  }
  return out;
}

/** The file as this build uses it; throws a `ProfileError` naming the first thing wrong. */
export function readProfiles(value: unknown): SiteProfiles {
  if (!isObject(value)) return no('file', 'not an object');
  if (value.format !== 1) return no('format', `not known here: ${JSON.stringify(value.format)}`);
  // A day and a count. One too far ahead would keep every later file out.
  const version = value.version;
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 2026_01_01_00 || version > 2100_00_00_00) return no('version', 'not a day and a count');
  const players = list(value.players, 'players', (v, at): PlayerProfile => (isObject(v) ? { id: text(v.id, `${at}.id`, ID), ...parts(v, at) } : no(at, 'not an entry')), MAX_ENTRIES);
  const sites = list(value.sites, 'sites', site, MAX_ENTRIES);
  for (const [name, entries] of [['players', players], ['sites', sites]] as const) {
    const ids = entries.map((e) => e.id);
    if (new Set(ids).size !== ids.length) return no(name, 'two entries with one id');
  }
  return { format: 1, version, players, sites };
}
