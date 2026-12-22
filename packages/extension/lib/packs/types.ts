/** Shapes shared by the pack store, the downloader and the pages that show pack status. */

/** `packs.json`, written by `mitaii-pack release`. */
export interface ReleaseIndex {
  format: number;
  created: string;
  /** Prefix for every file's `asset`; empty means "next to the index". */
  base: string;
  languages: ReleasePack[];
}

export interface ReleasePack {
  lang: string;
  version: string;
  /** Bytes to download for the dictionary and tokeniser, without gloss files (compressed where a file is). */
  size: number;
  /** Bytes the dictionary and tokeniser take once installed (format 2). */
  unpackedSize?: number;
  files: ReleaseFile[];
  /** W64 (SRS-32): files beside the pack, fetched only when something asks for them (extras.ts). Not counted in the sizes. */
  extras?: ReleaseFile[];
}

/** How a release file is compressed. Only what `DecompressionStream` reads in every supported browser. */
export type ReleaseEncoding = 'gzip';

export interface ReleaseFile {
  /** Path inside the pack folder (`dictionary.pack`, `tokenizer/dict.trie`). */
  path: string;
  asset: string;
  /** Size of the file as stored (after decompressing). */
  size: number;
  /** SHA-256 of the file as stored (after decompressing). */
  sha256: string;
  /** Set for gloss files: the language their meanings are written in. */
  glossLang?: string;
  /** Set when the asset is compressed (format 2). */
  encoding?: ReleaseEncoding;
  /** Bytes to download, when the asset is compressed. */
  downloadSize?: number;
  /** SHA-256 of the asset as downloaded, when it is compressed (not checked by the extension). */
  downloadSha256?: string;
}

/** Where a language's files come from right now. */
export type PackSource = 'installed' | 'bundled' | 'none';

export type InstallState = 'idle' | 'downloading' | 'verifying' | 'failed';

/** Everything a page needs to show a language pack's state. */
export interface PackInfo {
  lang: string;
  source: PackSource;
  /** Installed or bundled version. */
  version?: string;
  /** Newest version on the release host, when known. */
  latest?: string;
  /** Bytes to download the pack (without gloss files), when the release host lists it. */
  downloadSize?: number;
  /** Gloss languages installed for this pack (besides the pack's own English). */
  glossLangs: string[];
  /** W75 (LANG-13): languages the pack has meanings in, installed or not, besides the pack's own. */
  glossesOffered?: string[];
  install: { state: InstallState; received: number; total: number; error?: string };
}
