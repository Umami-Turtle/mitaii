/**
 * What goes between mitaii's scripts in a window with another site (site.ts) and the background page
 * (sites.ts). All of it is JSON text, and the native side (src-tauri/src/sites.rs) only carries it.
 *
 * The scripts run in a script world of their own: they see the page's document, but the page sees
 * neither them nor the way they talk through. The page's own scripts have no way to call anything.
 */
import type { Answer, Sender } from './messages.ts';

/** From a script to the background; each gets one answer. */
export type SiteCall =
  | { t: 'here' }
  | { t: 'send'; message: unknown }
  | { t: 'storage'; area: 'local' | 'session'; op: 'get' | 'set' | 'remove'; args: unknown[] }
  | { t: 'answer'; id: string; listeners: boolean; answers: boolean; answer?: Answer };

/** From the background to a script. */
export type SiteNews = { t: 'message'; id: string; message: unknown; sender: Sender } | { t: 'storage'; changes: Record<string, unknown>; area: string };

/** A call as the native side hands it to the background: which window and frame it is from. */
export interface SiteArrival {
  ticket: number;
  tab: number;
  frame: number;
  /** The address in the window's title bar, as the web view says it. */
  tabUrl: string;
  title: string;
  /** The frame's own address, as its script says it. */
  url: string;
  call: SiteCall;
}
