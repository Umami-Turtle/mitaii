/**
 * The small part of `browser.*` that the extension's site scripts use, for windows that show other
 * sites. Runs before them, in their script world (src-tauri/src/sites.rs), in every frame. It knows
 * nothing of the native commands: all it can do is what a site script may do in a browser, which is to
 * send messages and to read and write the extension's storage.
 */
import { event } from './event.ts';
import { ask, type Sender } from './messages.ts';
import type { SiteCall, SiteNews } from './site-protocol.ts';

/** Sends text to the native side; the answer comes with the promise. */
export type Post = (text: string) => Promise<unknown>;

export function siteBrowser({ post, frame, url, id = 'mitaii' }: { post: Post; frame: number; url: () => string; id?: string }) {
  const onMessage = event<[message: unknown, sender: Sender, sendResponse: (value?: unknown) => void]>();
  const onChanged = event<[changes: Record<string, unknown>, area: string]>();

  async function call(c: SiteCall): Promise<unknown> {
    const text = await post(JSON.stringify({ op: 'call', frame, url: url(), call: c }));
    const answer = JSON.parse(String(text)) as { value?: unknown; error?: string };
    if (answer.error !== undefined) throw new Error(answer.error);
    return answer.value;
  }

  function hear(news: SiteNews): void {
    if (news.t === 'storage') return void onChanged.fire(news.changes, news.area);
    const say = (part: Omit<Extract<SiteCall, { t: 'answer' }>, 't' | 'id'>) => void call({ t: 'answer', id: news.id, ...part }).catch(() => {});
    let heard = false;
    let early: Parameters<typeof say>[0] | undefined;
    const result = ask(onMessage.list(), news.message, news.sender, (answer) => {
      const part = { listeners: true, answers: true, answer };
      if (heard) say(part);
      else early = part;
    });
    heard = true;
    say(early ?? result);
  }

  /** Asks for news, again and again; the native side answers when there is some. */
  async function listen(): Promise<never> {
    for (let first = true, failed = 0; ; ) {
      try {
        const text = await post(JSON.stringify({ op: 'next', frame, url: url(), first }));
        first = false;
        failed = 0;
        for (const news of JSON.parse(String(text)) as SiteNews[]) hear(news);
      } catch {
        await new Promise((done) => setTimeout(done, Math.min(5000, 100 * 2 ** failed++)));
      }
    }
  }

  const area = (name: 'local' | 'session') => ({
    get: (keys?: unknown) => call({ t: 'storage', area: name, op: 'get', args: keys === undefined ? [null] : [keys] }),
    set: (items: unknown) => call({ t: 'storage', area: name, op: 'set', args: [items] }),
    remove: (keys: unknown) => call({ t: 'storage', area: name, op: 'remove', args: [keys] }),
  });

  return {
    listen,
    here: () => call({ t: 'here' }),
    browser: {
      runtime: { id, lastError: undefined, onMessage, sendMessage: (message: unknown) => call({ t: 'send', message }) },
      storage: { local: area('local'), session: area('session'), onChanged },
      i18n: { getUILanguage: () => navigator.language || 'en' },
    },
  };
}
