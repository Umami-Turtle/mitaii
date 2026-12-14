/**
 * Errors in plain words (UX-09, lib/errors.ts), and the error messages that reach the learner from
 * downloading dictionaries (lib/packs/download.ts), subtitle sources (lib/sources/**) and word-list
 * imports (lib/portability/wordlists.ts).
 */
export const errors = {
  /** A message on the subtitle line: what failed, then what to do. */
  'errors.failure': 'mitaii: {what}. {detail}',
  'errors.restarted': 'mitaii was updated or restarted. Reload this page to continue.',
  'errors.offline': 'The connection failed. Check that you are online and try again.',
  'errors.quota': 'The browser has no room left for mitaii’s data. Free some disk space, or remove old backups in mitaii’s settings.',
  'errors.engine': 'The word analysis stopped unexpectedly. It restarts by itself; if this keeps happening, reload the page.',
  'errors.timeout': 'That took too long. Try again in a moment.',
  'errors.permission': 'mitaii is not allowed to do that here. Check the site’s permission in the mitaii button in the toolbar.',

  'errors.pack.noHost': 'mitaii needs permission to download dictionaries from github.com.',
  'errors.pack.notPublished': 'There is no dictionary for {language} to download yet.',
  'errors.pack.badChecksum': 'The downloaded file {path} was damaged. Please try again.',
  'errors.pack.http': 'The download failed (error {status}). Please try again later.',
  'errors.pack.offline': 'The download failed. Check your connection and try again.',
  'errors.pack.newer': 'The dictionaries on the server need a newer version of mitaii.',

  'errors.source.refused': '{source} refused the request: check the key ({detail})',
  'errors.source.tooMany': '{source}: too many requests for now; try again later',
  'errors.source.http': '{source}: HTTP {status}',
  'errors.source.httpDetail': '{source}: HTTP {status} ({detail})',
  'errors.source.failed': '{source}: the search failed',
  'errors.source.failedDetail': '{source}: {detail}',
  'errors.source.slow': '{source} did not answer in time',
  'errors.source.unknown': 'mitaii does not know the subtitle source “{source}”.',

  'errors.list.notJson': 'This file is not valid JSON, so it cannot be read as a {format} file.',
} as const;
