/**
 * Word lookup on any web page (DICT-14), on the sites mitaii is turned on for.
 *
 * Registered at run time for the granted hosts next to the any-site video scripts (lib/sites.ts), in
 * every frame. It stays idle unless the tab's site is turned on, mitaii is enabled and page lookup is
 * on in the dictionary settings; the words are read as the learner's target language.
 */
import { browser } from 'wxt/browser';
import { PageLookup } from '../lib/dictionaries/page-lookup.ts';
import { hostOf, hostTurnedOn } from '../lib/sites.ts';
import { loadDictionarySettings } from '../lib/dictionaries/settings.ts';
import { loadSettings, send } from '../lib/protocol.ts';

export default defineContentScript({
  matches: [],
  registration: 'runtime',
  allFrames: true,
  runAt: 'document_idle',
  main() {
    const win = window as unknown as { __mitaiiLookup?: boolean };
    if (win.__mitaiiLookup) return;
    win.__mitaiiLookup = true;

    let lookup: PageLookup | undefined;
    let starting = 0;

    async function start(): Promise<void> {
      const run = ++starting;
      const [settings, dict, active] = await Promise.all([loadSettings(), loadDictionarySettings(), send({ type: 'siteActive' }).catch(() => false)]);
      if (run !== starting) return;
      lookup?.destroy();
      lookup = undefined;
      if (!active || !settings.enabled || !dict.pageLookup) return;
      // Frames see their own host; the tab's site (what the learner turned on) decides activity above.
      let host: string | undefined;
      try {
        host = hostOf(top?.location.href) ?? hostOf(location.href);
      } catch {
        host = hostOf(location.href);
      }
      // Same matching as the site switch: a listed site covers its subdomains and www.
      const alwaysOn = hostTurnedOn({ hosts: dict.alwaysOn, all: false }, host);
      lookup = new PageLookup({ lang: settings.targetLang, modifier: dict.modifier, alwaysOn });
    }

    /** Whether any of these fields differs between the old and new value of a stored object. */
    const differs = (change: { oldValue?: unknown; newValue?: unknown } | undefined, fields: string[]) => {
      if (!change) return false;
      const before = (change.oldValue ?? {}) as Record<string, unknown>;
      const after = (change.newValue ?? {}) as Record<string, unknown>;
      return fields.some((f) => JSON.stringify(before[f]) !== JSON.stringify(after[f]));
    };
    browser.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local') return;
      // Folding a dictionary in the panel also writes the dictionary settings: that must not close the popup.
      if (changes.sites || differs(changes.settings, ['enabled', 'targetLang']) || differs(changes.dictionaries, ['pageLookup', 'modifier', 'alwaysOn'])) void start();
    });
    window.addEventListener('pagehide', () => {
      lookup?.destroy();
      lookup = undefined;
    });
    void start();
  },
});
