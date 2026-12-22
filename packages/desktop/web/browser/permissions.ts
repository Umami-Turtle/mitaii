/**
 * `browser.permissions`. In a browser these guard the learner's signed-in sites. The desktop app has
 * no such thing: its requests carry no cookies, so any public address is open to it from the start.
 * What it does guard are the learner's own machines: an address on this computer or the home network
 * (Anki, a WebDAV drive, a local AI server) opens only when the learner sets it up, from a click, and
 * the native side keeps the list and enforces it (src-tauri/src/guard.rs).
 */
import { event, type HostEvent } from './event.ts';
import type { Invoke } from './host.ts';
import { hostOfPattern, isPrivateHost } from './match.ts';

export interface Permissions {
  origins?: string[];
  permissions?: string[];
}

export interface PermissionsApi {
  contains(p: Permissions): Promise<boolean>;
  request(p: Permissions): Promise<boolean>;
  remove(p: Permissions): Promise<boolean>;
  getAll(): Promise<Required<Permissions>>;
  onAdded: HostEvent<[Permissions]>;
  onRemoved: HostEvent<[Permissions]>;
}

/** What the app cannot do for an extension, whatever it is asked. */
const MISSING = new Set(['tabCapture', 'offscreen', 'declarativeNetRequestWithHostAccess', 'contextMenus', 'menus']);

/** Asked for to sync with the browser: the browsers on this computer are told of the app, or no longer. */
const BRIDGE = 'nativeMessaging';

const privateHosts = (p: Permissions) => [...new Set((p.origins ?? []).map(hostOfPattern).filter((h): h is string => h !== undefined && isPrivateHost(h)))];

export function permissionsApi(invoke: Invoke, clicked: () => boolean = () => navigator.userActivation?.isActive ?? true): PermissionsApi {
  const onAdded = event<[Permissions]>();
  const onRemoved = event<[Permissions]>();
  const possible = (p: Permissions) => !(p.permissions ?? []).some((name) => MISSING.has(name));
  const granted = () => invoke<string[]>('grants');
  return {
    onAdded,
    onRemoved,
    async contains(p) {
      if (!possible(p)) return false;
      const hosts = privateHosts(p);
      if (!hosts.length) return true;
      const have = await granted();
      return hosts.every((h) => have.includes(h));
    },
    async request(p) {
      if (!possible(p)) return false;
      const hosts = privateHosts(p);
      const bridge = p.permissions?.includes(BRIDGE);
      if (!hosts.length && !bridge) return true;
      // As in a browser: only from something the learner just did.
      if (!clicked()) throw new Error('permissions.request may only be called from a user input handler');
      if (bridge) await invoke('bridge_set', { on: true });
      if (hosts.length) await invoke('grant', { hosts });
      onAdded.fire({ origins: p.origins ?? [], permissions: [] });
      return true;
    },
    async remove(p) {
      const hosts = privateHosts(p);
      if (hosts.length) await invoke('revoke', { hosts });
      if (p.permissions?.includes(BRIDGE)) await invoke('bridge_set', { on: false });
      onRemoved.fire({ origins: p.origins ?? [], permissions: [] });
      return true;
    },
    // No site is "turned on" here: lib/sites.ts reads its list from the origins.
    getAll: async () => ({ origins: (await granted()).map((h) => `*://${h}/*`), permissions: ['storage', 'unlimitedStorage', 'alarms'] }),
  };
}
