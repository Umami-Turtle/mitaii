/**
 * ACQ-28: RAR and 7-Zip archives of subtitles (Assrt and Jimaku have many), unpacked with the decoder the
 * manga page uses for CBR (`lib/manga/unrar.ts`: libarchive, BSD-2-Clause). It runs in the background, where
 * files are read; its 1 MB of WebAssembly is fetched from the extension only when such an archive comes.
 */
import type { ArchiveEntry } from '@mitaii/engine';
import create from 'libarchive.js/src/webworker/wasm-gen/libarchive.js';
import { browser } from 'wxt/browser';
import { t } from './i18n/index.ts';
import { archiveKind, RarError, RarFile } from './manga/unrar.ts';

/** Subtitle archives are small; one bigger than this is something else. */
const MAX_BYTES = 40 * 1024 * 1024;
const MAX_FILE = 20 * 1024 * 1024;
const SUBTITLE = /\.(srt|ass|ssa|vtt|ttml|dfxp|sbv|sub|smi|txt|zip)$/i;

export const isRar = (bytes: Uint8Array): boolean => ['rar', '7z'].includes(archiveKind(bytes) ?? '');

/** Lists the archive, lets `choose` name one file, and gives that one's bytes. */
export async function readRar(bytes: Uint8Array, choose: (entries: ArchiveEntry[]) => ArchiveEntry, make: typeof create = create): Promise<{ name: string; bytes: Uint8Array }> {
  let rar: RarFile | undefined;
  try {
    if (bytes.length > MAX_BYTES) throw new RarError('tooBig');
    rar = await RarFile.open(new Blob([bytes as Uint8Array<ArrayBuffer>]), make, browser.runtime.getURL('/libarchive.wasm' as never));
    const entry = choose(rar.entries.map((e) => ({ name: e.name, size: e.size, isSubtitle: SUBTITLE.test(e.name) })));
    const found = rar.entries.find((e) => e.name === entry.name)!;
    if (found.size > MAX_FILE) throw new RarError('tooBig');
    return { name: entry.name, bytes: rar.read(found.order) };
  } catch (error) {
    if (!(error instanceof RarError)) throw error;
    throw new Error(t(`sites.archive.${error.reason}`));
  } finally {
    rar?.close();
  }
}
