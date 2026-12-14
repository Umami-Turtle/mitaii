/**
 * Background messages contributed by feature modules (AI, dictionaries, data import and export,
 * reviews...), so that features do not all edit one switch in background.ts.
 *
 * A module names its messages `<module>:<action>` (`ai:explain`), handles them in its own file,
 * and is listed once in `lib/modules/index.ts`. Pages and content scripts call it with
 * `callModule`, which unwraps the background's `{ ok, value | error }` reply like `send` does.
 */
import { browser, type Browser } from 'wxt/browser';

export interface ModuleMessage {
  type: `${string}:${string}`;
  [field: string]: unknown;
}

/** Return a promise for messages this module handles, `undefined` for any other. */
export type ModuleHandler = (message: ModuleMessage, sender: Browser.runtime.MessageSender) => Promise<unknown> | undefined;

export async function callModule<T>(message: ModuleMessage): Promise<T> {
  const reply = (await browser.runtime.sendMessage(message)) as { ok: true; value: T } | { ok: false; error: string };
  if (!reply?.ok) throw new Error(reply?.error ?? 'no reply from the background service');
  return reply.value;
}
