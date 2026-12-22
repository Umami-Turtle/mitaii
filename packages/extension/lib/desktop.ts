/**
 * Whether these pages run in the desktop app (packages/desktop) and not in a browser. The app's
 * stand-in for `browser.*` sets the mark before a page's first script (web/browser/install.ts).
 *
 * One flag, for what has no meaning there: turning sites on, the toolbar button. Texts that speak of
 * the browser need no change where they are used: `t(key)` shows `desktop.at.<key>` in the app when
 * there is one (lib/i18n/en/desktop.ts).
 */
export const onDesktop: boolean = 'mitaiiDesktop' in globalThis;

interface Desktop {
  sites?: boolean;
  missingMedia?: string;
}
const desktop = (globalThis as { mitaiiDesktop?: Desktop }).mitaiiDesktop;

/** Whether mitaii works on other sites here: in a browser always, in the app where it has windows for them. */
export const hasSites: boolean = !desktop || Boolean(desktop.sites);

/** The system package without which nothing plays in the app, when it is missing. */
export const missingMedia: string | undefined = desktop?.missingMedia;
