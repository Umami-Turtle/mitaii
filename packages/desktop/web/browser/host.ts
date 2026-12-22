/**
 * What the native side tells a page before anything runs in it (src-tauri/src/windows.rs writes it),
 * and the one way to call it. Everything here is for mitaii's own pages: the windows that show other
 * people's sites never get it.
 */
export interface HostInfo {
  /** The address mitaii's pages are served from, without a slash at the end. */
  base: string;
  /** This window's number, used as its tab's and its window's id; 0 for the hidden background page. */
  tab: number;
  /** Different at every start of the app: what "session" storage belongs to. */
  run: string;
  /** `linux`, `mac` or `win`. */
  os: string;
  arch: string;
  /** Whether other sites can be shown in a window of the app's own (src-tauri/src/sites.rs). */
  sites?: boolean;
  /** The system package without which no video or sound plays, when it is not there. */
  missingMedia?: string;
}

/** An open window as the native side lists it. */
export interface WindowRow {
  id: number;
  url: string;
  title: string;
  focused: boolean;
  /** It shows another site, not a page of mitaii's. */
  site?: boolean;
}

export type Invoke = <T>(command: string, args?: Record<string, unknown>) => Promise<T>;
