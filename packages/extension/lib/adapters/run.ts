/**
 * Runs a site adapter: loads the settings, waits for the video, creates the session and lets
 * the adapter fill it, and starts again when the site shows another video or the learner
 * changes a setting that alters what is shown. Appearance changes apply live.
 */
import { browser } from 'wxt/browser';
import { loadSettings, type Settings } from '../protocol.ts';
import { VideoSession } from '../session.ts';
import { Stage } from '../stage.ts';
import type { AdapterContext, SiteAdapter } from './types.ts';

/** Settings whose change means starting over; the rest apply to the live session. */
const RESTART_ON = ['enabled', 'targetLang', 'nativeLang', 'showTranslation'] as const;

export function runAdapter(adapter: SiteAdapter): { stop: () => void; restart: () => Promise<void> } {
  let session: VideoSession | undefined;
  let stage: Stage | undefined;
  let unwatch: (() => void) | undefined;
  let run = 0;

  function stop(): void {
    run++;
    unwatch?.();
    unwatch = undefined;
    session?.destroy();
    session = undefined;
    stage?.destroy();
    stage = undefined;
    adapter.cleanup?.();
  }

  async function start(): Promise<void> {
    stop();
    const mine = run;
    const ctx: AdapterContext = { settings: await loadSettings(), stale: () => mine !== run };
    if (ctx.stale() || !ctx.settings.enabled || !adapter.handles(location)) return;
    const found = await adapter.findVideo(ctx);
    if (!found || ctx.stale()) return;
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
    else if (after?.appearance) void loadSettings().then((s) => session?.overlay.setAppearance(s.appearance));
  });
  for (const event of adapter.navigationEvents ?? []) document.addEventListener(event, () => void start());
  void start();
  return { stop, restart: start };
}
