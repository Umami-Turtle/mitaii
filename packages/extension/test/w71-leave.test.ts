// @vitest-environment jsdom
/** W71: a page that is left takes its session with it, so the next site in the tab does not list its subtitles. */
import { beforeEach, expect, it, vi } from 'vitest';
import type { SiteAdapter } from '../lib/adapters/types.ts';

vi.mock('wxt/browser', () => ({ browser: { storage: { onChanged: { addListener() {} }, local: { get: async () => ({}) } } } }));
vi.mock('../lib/protocol.ts', () => ({ loadSettings: async () => ({ enabled: true }) }));
vi.mock('../lib/stage.ts', () => ({ Stage: class { el = document.body; destroy() {} } }));
const sessions: { alive: boolean }[] = [];
vi.mock('../lib/session.ts', () => ({
  VideoSession: class {
    alive = true;
    constructor() {
      sessions.push(this);
    }
    destroy() {
      this.alive = false;
    }
  },
}));
const { runAdapter } = await import('../lib/adapters/run.ts');

const adapter = { site: 'test', handles: () => true, videoId: () => '1', title: () => 'x', url: () => 'x', findVideo: async () => ({ video: document.createElement('video') }), addTracks: async () => {} } as unknown as SiteAdapter;
const show = (persisted: boolean) => window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted }));
beforeEach(() => sessions.splice(0));

it('ends with the page, and starts again when the browser brings the page back', async () => {
  runAdapter(adapter);
  await vi.waitFor(() => expect(sessions).toHaveLength(1));
  show(false);
  window.dispatchEvent(new Event('pagehide'));
  expect(sessions[0]!.alive).toBe(false);
  show(true);
  await vi.waitFor(() => expect(sessions).toHaveLength(2));
  expect(sessions[1]!.alive).toBe(true);
});

it('a tab at another site, or one mitaii may not see, has left the page', async () => {
  const { leaves } = await import('../lib/session-registry.ts');
  expect(leaves('https://www.youtube.com/watch?v=a', 'https://www.youtube.com/watch?v=b')).toBe(false);
  expect(leaves('https://www.youtube.com/watch?v=a', 'https://www.zdf.de/')).toBe(true);
  expect(leaves('https://www.youtube.com/watch?v=a', undefined)).toBe(true);
});
