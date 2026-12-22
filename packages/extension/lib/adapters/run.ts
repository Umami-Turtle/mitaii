/**
 * Runs a site adapter: loads the settings, waits for the video, creates the session and lets
 * the adapter fill it, and starts again when the site shows another video or the learner
 * changes a setting that alters what is shown. Appearance changes apply live.
 */
import { browser } from 'wxt/browser';
import { loadSettings, type Settings } from '../protocol.ts';
import { VideoSession } from '../session.ts';
import { Stage } from '../stage.ts';
import { useSitePlayer } from '../site-player.ts';
import { tellPage } from './profiles/page.ts';
import { loadPageProfile } from './profiles/use.ts';
import type { AdapterContext, SiteAdapter } from './types.ts';

/** Settings whose change means starting over; the rest apply to the live session. */
const RESTART_ON = ['enabled', 'targetLang', 'nativeLang', 'showTranslation'] as const;

export function runAdapter(adapter: SiteAdapter): { stop: () => void; restart: () => Promise<void> } {
  let session: VideoSession | undefined;
  let stage: Stage | undefined;
  let unwatch: (() => void) | undefined;
  /** W33 (SUB-41): stops seeking through the site's player. */
  let unplayer: (() => void) | undefined;
  let run = 0;

  function stop(): void {
    run++;
    unwatch?.();
    unwatch = undefined;
    unplayer?.();
    unplayer = undefined;
    session?.destroy();
    session = undefined;
    stage?.destroy();
    stage = undefined;
    adapter.cleanup?.();
  }

  async function start(): Promise<void> {
    stop();
    const mine = run;
    const [settings, profile] = await Promise.all([loadSettings(), loadPageProfile()]);
    tellPage(profile); // PLAT-11
    const ctx: AdapterContext = { settings, stale: () => mine !== run };
    if (ctx.stale() || !ctx.settings.enabled || !adapter.handles(location)) return;
    const found = await adapter.findVideo(ctx);
    if (!found || ctx.stale()) return;
    // W33 (SUB-41): seeks and card pictures go through the site's player where it has its own.
    if (adapter.seek || adapter.poster) {
      const video = found.video;
      unplayer = useSitePlayer(video, { seek: adapter.seek && ((s) => adapter.seek!(s, video)), poster: adapter.poster && (() => adapter.poster!()) });
    }
    let mount = found.mount;
    if (!mount) {
      stage = new Stage(found.video);
      mount = stage.el;
    }
    const id = adapter.videoId();
    session = new VideoSession({
      video: found.video,
      mount,
      settings: ctx.settings,
      titleKey: `${adapter.site}:${id}`,
      title: () => adapter.title(),
      guess: adapter.guess && (() => adapter.guess!()),
      source: () => ({ site: adapter.site, id, title: adapter.title(), url: adapter.url() }),
    });
    unwatch = adapter.watch?.(session, ctx);
    await adapter.addTracks(session, ctx);
  }

  browser.storage.onChanged.addListener((changes) => {
    if (!changes.settings) return;
    const before = changes.settings.oldValue as Partial<Settings> | undefined;
    const after = changes.settings.newValue as Partial<Settings> | undefined;
    if (RESTART_ON.some((k) => before?.[k] !== after?.[k])) void start();
    else if (after?.appearance) void loadSettings().then((s) => session?.applyAppearance(s.appearance)); // W34 (SUB-68): keeps a site's own look
  });
  for (const event of adapter.navigationEvents ?? []) document.addEventListener(event, () => void start());
  // W71: a page left behind says so, or the popup lists its subtitles on the next site; one come back to starts again.
  let left = false;
  window.addEventListener('pagehide', () => {
    left = Boolean(session);
    stop();
  });
  window.addEventListener('pageshow', (event) => {
    if (event.persisted && left) void start();
    left = false;
  });
  void start();
  return { stop, restart: start };
}
