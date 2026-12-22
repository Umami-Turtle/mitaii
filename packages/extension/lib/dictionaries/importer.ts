/**
 * Importing a Yomitan dictionary zip into the dictionary database, in the settings page.
 *
 * Big dictionaries (JMdict is 100+ MB of JSON once unzipped) are read one bank at a time and written
 * in batches, each batch its own transaction; the page gets the event loop back between batches, so it
 * stays responsive and a progress bar can move. Only one bank's rows are in memory at once. A failed or
 * cancelled import removes what it had written.
 */
import { extractArchive, listArchive, type ArchiveEntry } from '@mitaii/engine';
import { addRows, deleteDictionary, listDictionaries, putDictionary, putWordIndex } from './store.ts';
import { WordIndexBuilder } from './word-index.ts';
import type { DictionaryInfo, Rows } from './types.ts';
import { bankOf, convertKanji, convertKanjiMeta, convertTermMeta, convertTerms, guessLanguage, IMPORT_ERRORS, parseBank, parseIndex, type BankKind } from './yomitan.ts';

/** The files of a zip. `read` may be synchronous (the engine's reader is). */
export interface Archive {
  list(): ArchiveEntry[];
  read(name: string): Uint8Array;
}

/** A zip read by the Rust engine; the engine must be initialised. */
export function engineArchive(bytes: Uint8Array): Archive {
  return { list: () => listArchive(bytes), read: (name) => extractArchive(bytes, name) };
}

export interface ImportProgress {
  /** Bytes of dictionary data handled so far, out of `total` (uncompressed). */
  done: number;
  total: number;
  /** Rows saved so far. */
  rows: number;
}

export interface ImportOptions {
  /** Size of the zip, for the list in the settings. */
  size: number;
  /** The language the learner says the dictionary is for; otherwise the index's or a guess. */
  lang?: string;
  /** Used when neither the index nor the words say which language it is. */
  fallbackLang: string;
  onProgress?: (progress: ImportProgress) => void;
  signal?: AbortSignal;
  /** Rows converted and written per step (one transaction each). */
  batchSize?: number;
}

export const ALREADY_IMPORTED = (title: string): string => IMPORT_ERRORS.already(title);
/** The message of an import cancelled with its signal (read it when comparing: it is in the interface language). */
export const cancelledText = (): string => IMPORT_ERRORS.cancelled;

const ORDER: BankKind[] = ['tag', 'term', 'termMeta', 'kanji', 'kanjiMeta'];
const decoder = new TextDecoder('utf-8');
const yieldToPage = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

function newId(): string {
  return `y${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
}

export async function importDictionary(archive: Archive, options: ImportOptions): Promise<DictionaryInfo> {
  const batchSize = options.batchSize ?? 500;
  const entries = archive.list();
  // The index at the top level, or (zips made by zipping a folder) one folder down.
  const indexEntry = entries.filter((e) => /(^|\/)index\.json$/.test(e.name)).sort((a, b) => a.name.split('/').length - b.name.split('/').length)[0];
  if (!indexEntry) throw new Error(IMPORT_ERRORS.noIndex);
  const index = parseIndex(decoder.decode(archive.read(indexEntry.name)));
  const folder = indexEntry.name.slice(0, indexEntry.name.length - 'index.json'.length);

  for (const existing of await listDictionaries()) {
    if (existing.title !== index.title || existing.revision !== index.revision) continue;
    // A half-finished import (the page was closed) is cleared away; a finished one is kept.
    if (existing.status === 'ready') throw new Error(ALREADY_IMPORTED(index.title));
    await deleteDictionary(existing.id);
  }

  const banks = entries
    .filter((e) => e.name.startsWith(folder) && !e.name.slice(folder.length).includes('/'))
    .map((e) => ({ entry: e, bank: bankOf(e.name) }))
    .filter((b): b is { entry: ArchiveEntry; bank: NonNullable<ReturnType<typeof bankOf>> } => Boolean(b.bank))
    .sort((a, b) => ORDER.indexOf(a.bank.kind) - ORDER.indexOf(b.bank.kind) || a.bank.n - b.bank.n);

  const info: DictionaryInfo = {
    id: newId(),
    title: index.title,
    revision: index.revision,
    lang: options.lang ?? index.sourceLanguage?.split('-')[0]?.toLowerCase() ?? options.fallbackLang,
    format: index.format,
    author: index.author,
    url: index.url,
    description: index.description,
    attribution: index.attribution,
    counts: { terms: 0, termMeta: 0, kanji: 0, kanjiMeta: 0 },
    has: { freq: false, pitch: false, ipa: false },
    frequencyMode: index.frequencyMode,
    status: 'importing',
    importedAt: Date.now(),
    size: options.size,
  };
  // W65 (DICT-18, DICT-32): the search index grows with the rows
  const words = new WordIndexBuilder();
  const guessFromWords = !options.lang && !index.sourceLanguage;
  await putDictionary(info);

  const total = banks.reduce((sum, b) => sum + b.entry.size, 0) || 1;
  const progress: ImportProgress = { done: 0, total, rows: 0 };
  options.onProgress?.({ ...progress });

  try {
    for (const { entry, bank } of banks) {
      if (options.signal?.aborted) throw new Error(cancelledText());
      if (bank.kind === 'tag') {
        progress.done += entry.size;
        continue;
      }
      // Unzipping and parsing a bank are the two longest steps that cannot be split; the page gets a turn between them.
      const raw = archive.read(entry.name);
      await yieldToPage();
      const rows = parseBank(entry.name, decoder.decode(raw));
      await yieldToPage();
      // Converted and written a slice at a time: a bank of 10,000 entries is several megabytes of JSON.
      for (let at = 0; at < rows.length; at += batchSize) {
        if (options.signal?.aborted) throw new Error(cancelledText());
        const slice = rows.slice(at, at + batchSize);
        let converted: Rows;
        if (bank.kind === 'term') {
          converted = { store: 'terms', rows: convertTerms(slice, index.format, info.id, info.counts.terms) };
          if (guessFromWords && info.counts.terms === 0) info.lang = guessLanguage(converted.rows.slice(0, 500).map((r) => r.term)) ?? info.lang;
          words.add(converted.rows);
          info.counts.terms += converted.rows.length;
        } else if (bank.kind === 'termMeta') {
          converted = { store: 'termMeta', rows: convertTermMeta(slice, info.id, info.counts.termMeta) };
          for (const r of converted.rows) info.has[r.mode] = true;
          if (guessFromWords && !info.counts.terms && !info.counts.termMeta) info.lang = guessLanguage(converted.rows.slice(0, 500).map((r) => r.term)) ?? info.lang;
          info.counts.termMeta += converted.rows.length;
        } else if (bank.kind === 'kanji') {
          converted = { store: 'kanji', rows: convertKanji(slice, index.format, info.id, info.counts.kanji) };
          info.counts.kanji += converted.rows.length;
        } else {
          converted = { store: 'kanjiMeta', rows: convertKanjiMeta(slice, info.id, info.counts.kanjiMeta) };
          info.counts.kanjiMeta += converted.rows.length;
        }
        await addRows(converted);
        progress.rows += converted.rows.length;
        // Progress inside a bank moves with its rows, so a single huge bank still shows movement.
        options.onProgress?.({ ...progress, done: progress.done + Math.round((entry.size * Math.min(rows.length, at + batchSize)) / Math.max(1, rows.length)) });
        await yieldToPage();
      }
      progress.done += entry.size;
      options.onProgress?.({ ...progress });
      await yieldToPage();
    }
    const { terms, termMeta, kanji, kanjiMeta } = info.counts;
    if (!terms && !termMeta && !kanji && !kanjiMeta) throw new Error(IMPORT_ERRORS.empty);
    if (terms) await putWordIndex(await words.finish(info.id, yieldToPage));
    info.status = 'ready';
    await putDictionary(info);
    return info;
  } catch (error) {
    await deleteDictionary(info.id).catch(() => {});
    throw error;
  }
}

/**
 * Imports what the learner picked, in the settings page: a Yomitan zip, or (W65, DICT-06) a StarDict or
 * DSL dictionary, as its loose files or in a zip. Loads the engine's zip reader first.
 */
export async function importFiles(files: readonly File[], options: Omit<ImportOptions, 'size'>): Promise<DictionaryInfo> {
  const size = files.reduce((sum, f) => sum + f.size, 0);
  const { otherArchive } = await import('./other-formats.ts');
  const zip = files.find((f) => /\.zip$/i.test(f.name)) ?? (files.length === 1 && !/\.(ifo|idx|dict|syn|dsl|dz|gz|mdx|mdd)$/i.test(files[0]!.name) ? files[0] : undefined);
  if (!zip) {
    const other = await otherArchive(files.map((f) => ({ name: f.name, read: async () => new Uint8Array(await f.arrayBuffer()) })));
    if (!other) throw new Error(IMPORT_ERRORS.noIndex);
    return importDictionary(other, { ...options, size });
  }
  const { engineReady } = await import('../languages.ts');
  const [bytes] = await Promise.all([zip.arrayBuffer().then((b) => new Uint8Array(b)), engineReady()]);
  const archive = engineArchive(bytes);
  const inside = archive.list();
  const other = inside.some((e) => /(^|\/)index\.json$/.test(e.name)) ? undefined : await otherArchive(inside.map((e) => ({ name: e.name, read: () => archive.read(e.name) })));
  return importDictionary(other ?? archive, { ...options, size: zip.size });
}
