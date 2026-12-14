/**
 * Where language packs are downloaded from (PLAT-17).
 *
 * Packs are published as GitHub release files by `bun run packs:publish` (see
 * `crates/mitaii-pack/README.md`). Each publish makes a dated release, `packs-<date>`, with the
 * files, and replaces `packs.json` in one fixed release, `packs-index`. The extension reads the
 * index from that fixed release; the index names the dated release that holds the files, so an
 * index and its files always match. A fixed tag rather than `releases/latest`, so packs can live
 * in any repository, even next to the app's own releases, without the two taking each other's
 * "latest" place.
 *
 * The repository is set when the extension is built: `WXT_PACK_REPO=<owner>/<name>` in the
 * environment or in `packages/extension/.env`.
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

/** Where a repository's pack index is. */
export function packIndexUrl(repo: string): string {
  return `https://github.com/${repo}/releases/download/${PACK_INDEX_TAG}/packs.json`;
}

export const PACK_REPO = packRepo(import.meta.env.WXT_PACK_REPO);

export const PACK_INDEX_URL = packIndexUrl(PACK_REPO);

/**
 * Sites the downloads touch: GitHub answers release downloads with a redirect to its asset host.
 * Neither sends CORS headers, so the extension needs host access to both. They are optional
 * permissions, asked for the first time a pack is downloaded (`requestPackAccess`).
 */
export const PACK_ORIGINS = ['https://github.com/*', 'https://release-assets.githubusercontent.com/*', 'https://objects.githubusercontent.com/*'];

/**
 * The newest index layout this build reads (see `INDEX_FORMAT` in release.rs). Format 2 added
 * gzip-compressed files; format 1 indexes (uncompressed files only) still read.
 */
export const INDEX_FORMAT = 2;

/** How often an installed pack is checked for a newer version. JMdict's licence asks apps to keep its data up to date. */
export const UPDATE_CHECK_MS = 24 * 60 * 60 * 1000;
