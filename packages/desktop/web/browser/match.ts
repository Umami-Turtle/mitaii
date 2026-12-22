/** Match patterns as `tabs.query({ url })` and `permissions` take them. */

/** Whether an address fits a pattern: `*` stands for anything, and what follows `#` does not count. */
export function matchesUrl(pattern: string, url: string): boolean {
  if (pattern === '<all_urls>') return /^https?:/.test(url);
  const bare = url.replace(/#.*$/, '');
  const text = pattern
    .replace(/[.+?^${}()|[\]\\]/g, '\\$&')
    // `*://` is http or https, `*.` any subdomain or none, any other `*` anything.
    .replace(/^\*:\/\//, 'https?://')
    .replace(/\/\/\*\\\./, '//(?:[^/]+\\.)?')
    .replace(/(?<![(?:\]])\*/g, '.*');
  return new RegExp(`^${text}$`).test(bare);
}

/** The host a permission pattern is about; undefined for every host. */
export function hostOfPattern(pattern: string): string | undefined {
  const host = /^(?:\*|https?):\/\/([^/]+)\//.exec(pattern)?.[1];
  if (!host || host === '*') return undefined;
  return host.replace(/^\*\./, '').replace(/:\d+$/, '').toLowerCase();
}

/**
 * Whether a host is this computer or one on the home network, by its name alone. The native side
 * decides (src-tauri/src/guard.rs), and also looks at where a public name leads; this is only for
 * telling the learner's own servers apart when permission is asked.
 */
export function isPrivateHost(host: string): boolean {
  const h = host.replace(/^\[|\]$/g, '').toLowerCase();
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.lan') || h.endsWith('.internal') || h.endsWith('.home.arpa')) return true;
  if (h.includes(':')) return h === '::1' || h === '::' || /^f[cde]/.test(h) || h.startsWith('::ffff:');
  const four = /^(\d+)\.(\d+)\.\d+\.\d+$/.exec(h);
  if (!four) return !h.includes('.');
  const [a, b] = [Number(four[1]), Number(four[2])];
  return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b < 128) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b < 32) || (a === 192 && b === 168);
}
