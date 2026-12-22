/** Puts site.ts in place in a window with another site, before the extension's scripts run there. */
import { siteBrowser } from './site.ts';

const w = globalThis as unknown as { webkit?: { messageHandlers?: { mitaii?: { postMessage(text: string): Promise<unknown> } } }; browser?: unknown };
const handler = w.webkit?.messageHandlers?.mitaii;

if (handler && !w.browser && /^https?:$/.test(location.protocol)) {
  const made = siteBrowser({
    post: (text) => handler.postMessage(text),
    frame: window === window.top ? 0 : 1 + Math.floor(Math.random() * 0x7ffffffe),
    url: () => location.href,
  });
  w.browser = made.browser;
  void made.listen();
  void made.here().catch(() => {});
}
