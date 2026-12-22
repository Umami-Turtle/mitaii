/** What Settings → Your data and the background say to each other about the sync (W74): types, and failures by kind. */
import type { SyncStep } from './engine.ts';
import type { SyncErrorKind } from './format.ts';
import type { SyncPlace, SyncStatus } from './settings.ts';

export interface SyncView {
  place?: SyncPlace;
  status: SyncStatus;
  running: boolean;
  step?: SyncStep;
}

/** What is at an address. */
export interface PlaceLook {
  exists: boolean;
  encrypted: boolean;
  created?: number;
}

/** A failure's kind, from the "[kind] message" text the background sends. */
export function errorKind(error: unknown): SyncErrorKind {
  return (/^\[(\w+)\]/.exec(error instanceof Error ? error.message : String(error))?.[1] ?? 'server') as SyncErrorKind;
}

/** "Firefox on Linux", from what the browser says about itself. */
export function deviceParts(agent: string): { browser: string; system: string } {
  const browser = /Edg\//.test(agent) ? 'Edge' : /Firefox\//.test(agent) ? 'Firefox' : /OPR\//.test(agent) ? 'Opera' : 'Chrome';
  const system = /Android/.test(agent) ? 'Android' : /Windows/.test(agent) ? 'Windows' : /Mac OS/.test(agent) ? 'Mac' : /CrOS/.test(agent) ? 'ChromeOS' : 'Linux';
  return { browser, system };
}
