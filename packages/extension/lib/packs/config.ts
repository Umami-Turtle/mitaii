/**
 * Where language packs are downloaded from (PLAT-17).
 *
 * Packs are published as GitHub release files by `bun run packs:publish` (see
 * `crates/mitaii-pack/README.md`), and the packs repository's `Pages mirror` workflow copies each
 * published release to its GitHub Pages site, which the extension downloads from: release files
 * send no CORS headers (an extension could fetch them only with host access to github.com, which a
 * store install does not have), while GitHub Pages answers with `Access-Control-Allow-Origin: *`.
 * So packs download without any permission, by themselves too (lib/languages.ts). Each publish makes a dated release, `packs-<date>`, with the
 * files, and replaces `packs.json` in one fixed release, `packs-index`; the mirror puts the dated
 * release's files under `<site>/<tag>/` and its index at `<site>/packs.json`, naming that folder, so
 * an index and its files always match. A fixed tag rather than `releases/latest`, so packs can live
 * in any repository, even next to the app's own releases, without the two taking each other's
 * "latest" place.
 *
 * The repository is set when the extension is built: `WXT_PACK_REPO=<owner>/<name>` in the
 * environment or in `packages/extension/.env`. To try packs of your own before they are published
 * (docs/contributing/language-packs.md), `WXT_PACK_INDEX=<address of a packs.json>` replaces the
 * published index altogether (W75, COMM-05).
 */

/** The project's packs repository (public), used unless a build sets `WXT_PACK_REPO` to another. */
export const DEFAULT_PACK_REPO = 'Umami-Turtle/mitaii-packs';

/** The tag of the release that holds the current `packs.json`. */
export const PACK_INDEX_TAG = 'packs-index';

const REPO_NAME = /^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/;

/** `owner/name` from the build setting, or the placeholder when it is missing or malformed. */
export function packRepo(setting: string | undefined): string {
  const repo = setting?.trim();
  return repo && REPO_NAME.test(repo) ? repo : DEFAULT_PACK_REPO;
}

/** Where a repository's pack index is: its GitHub Pages site (owner names are lower case there). */
export function packIndexUrl(repo: string): string {
  const [owner, name] = repo.split('/') as [string, string];
  return `https://${owner.toLowerCase()}.github.io/${name}/packs.json`;
}

export const PACK_REPO = packRepo(import.meta.env.WXT_PACK_REPO);

export const PACK_INDEX_URL: string = import.meta.env.WXT_PACK_INDEX || packIndexUrl(PACK_REPO);

/**
 * The release hosts versions before 0.2.2 asked access to for pack downloads. A learner may still
 * have granted them: they are not video sites (lib/sites.ts leaves them out of the site list).
 */
export const OLD_PACK_ORIGINS = ['https://github.com/*', 'https://release-assets.githubusercontent.com/*', 'https://objects.githubusercontent.com/*'];

/**
 * The newest index layout this build reads (see `INDEX_FORMAT` in release.rs). Format 2 added
 * gzip-compressed files; format 1 indexes (uncompressed files only) still read.
 */
export const INDEX_FORMAT = 2;

/** How often an installed pack is checked for a newer version. JMdict's licence asks apps to keep its data up to date. */
export const UPDATE_CHECK_MS = 24 * 60 * 60 * 1000;
