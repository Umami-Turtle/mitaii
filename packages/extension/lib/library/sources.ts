/**
 * W55: everything the learner watched or read, as sources for the corpus index (corpus.ts). Background
 * only; reads the other modules' databases through their own functions, never writes them.
 *
 * - Episodes: the after-watching page's database (W51, `mitaii-episodes`): every line of the latest
 *   videos, on the video's clock. One source per video (a video watched twice is one source, its
 *   newest record).
 * - Subtitle files kept per episode (W34, `mitaii-subtitles`): the files the learner chose, and the next
 *   episode's file fetched ahead (`upcoming`), for an episode not watched yet.
 * - Manga volumes (W48, `mitaii-manga`): their bubbles in reading order.
 * - Books and texts (W46, `mitaii-reader`) are listed here, but their paragraphs come from a page:
 *   only a page can read them out of their HTML (the background of Chromium has no DOM).
 */
import { allEpisodes } from '../mining/episodes-db.ts';
import type { EpisodeRecord } from '../mining/episode.ts';
import { getFile, listMemory, type RememberedFile, type RememberedTitle } from '../subtitle-memory/store.ts';
import { getSeries, listSeries, listVolumes, textsOf } from '../manga/store.ts';
import { bubblesOf } from '../manga/volume-words.ts';
import { listDocs } from '../reader/store.ts';
import type { ReaderDoc } from '../reader/types.ts';
import { guessFromText } from '../title-guess.ts';
import { loadPlans, planParts, type Plan } from './plans.ts'; // W73
import { getRow, type PlanText } from './store.ts';
import { indexOfWords, mangaUnit, textFingerprint, videoSeriesId, type AnalyzeOut, type SourceIndex, type SourceMeta, type SourceText } from './corpus.ts';

/** A source the background can read (`load`), or a book a page has to send (`load` absent). */
export interface Listed {
  meta: SourceMeta;
  load?: () => Promise<SourceText>;
  /** W73: a title with word counts but no text makes its index itself. */
  build?: (analyze: (lang: string, lines: string[]) => Promise<AnalyzeOut>) => Promise<SourceIndex>;
}

/** W73: a title of the learner's list whose words are known: like an episode's subtitles fetched ahead. */
function planMeta(plan: Plan): SourceMeta {
  const { seriesTitle, season, episode } = planParts(plan);
  return {
    id: `plan:${plan.id}`,
    kind: 'subtitles',
    lang: plan.lang,
    title: plan.title,
    series: videoSeriesId(plan.lang, seriesTitle),
    seriesTitle,
    ...(season != null && { season }),
    ...(episode != null && { episode }),
    at: plan.added,
    upcoming: true,
    fingerprint: `${plan.words}:${plan.version ?? 0}`,
  };
}

const primary = (lang: string | undefined) => lang?.toLowerCase().split(/[-_]/)[0];

/** The video a record is of: site and the site's id. */
export const videoKey = (source: Pick<EpisodeRecord['source'], 'site' | 'id' | 'url'>) => `${source.site}:${source.id || source.url}`;

function episodeMeta(record: EpisodeRecord): SourceMeta {
  const guess = guessFromText(record.source.title || '');
  const seriesTitle = guess.title || record.source.title || '';
  return {
    id: `ep:${videoKey(record.source)}`,
    kind: 'episode',
    lang: primary(record.lang) ?? record.lang,
    title: record.source.title,
    series: videoSeriesId(primary(record.lang) ?? record.lang, seriesTitle),
    seriesTitle,
    ...(guess.season != null && { season: guess.season }),
    ...(guess.episode != null && { episode: guess.episode }),
    video: record.source,
    episodeId: record.id,
    at: record.savedAt,
    fingerprint: textFingerprint(record.lang, record.lines.map((l) => l.text)),
  };
}

function fileMeta(file: Omit<RememberedFile, 'cues'>, title: RememberedTitle | undefined, lang: string): SourceMeta {
  const seriesTitle = guessFromText(title?.title ?? '').title || title?.title || file.label;
  const name = file.episode != null ? `${seriesTitle} ${file.season != null ? `S${file.season}` : ''}E${file.episode}`.replace(/\s+/g, ' ') : seriesTitle;
  return {
    id: `sub:${file.id}`,
    kind: 'subtitles',
    lang,
    title: name,
    series: videoSeriesId(lang, seriesTitle),
    seriesTitle,
    ...(file.season != null && { season: file.season }),
    ...(file.episode != null && { episode: file.episode }),
    at: file.usedAt,
    ...(file.prefetched && { upcoming: true }),
    fingerprint: `${file.savedAt}:${(file as { lines?: number }).lines ?? 0}`,
  };
}

/** Every source the background can index, and the books a page must send. */
export async function listSources(): Promise<Listed[]> {
  const out: Listed[] = [];
  // Episodes: the newest record of each video.
  const episodes = await allEpisodes().catch(() => [] as EpisodeRecord[]);
  const seen = new Set<string>();
  for (const record of episodes) {
    const key = videoKey(record.source);
    if (seen.has(key) || !record.lines.length) continue;
    seen.add(key);
    const meta = episodeMeta(record);
    out.push({ meta, load: async () => ({ ...meta, units: record.lines.map((l, at) => ({ at, text: l.text.replace(/\s*\n\s*/g, ' '), startMs: l.startMs, endMs: l.endMs })) }) });
  }
  // Subtitle files kept per episode: only the learned language's line.
  const memory = await listMemory().catch(() => ({ titles: [] as RememberedTitle[], files: [] as Omit<RememberedFile, 'cues'>[] }));
  const titles = new Map(memory.titles.map((t) => [t.titleId, t]));
  for (const file of memory.files) {
    if (file.role !== 'subtitles') continue;
    const title = titles.get(file.titleId);
    const lang = primary(file.lang ?? title?.sources.subtitles?.lang);
    if (!lang) continue;
    const meta = fileMeta(file, title, lang);
    out.push({
      meta,
      load: async () => {
        const full = await getFile(file.id);
        return { ...meta, units: (full?.cues ?? []).map((c, at) => ({ at, text: c.text.replace(/\s*\n\s*/g, ' '), startMs: c.startMs, endMs: c.endMs })) };
      },
    });
  }
  // W73: titles on the learner's list whose words are known.
  for (const plan of await loadPlans().catch(() => [] as Plan[])) {
    if (!plan.words) continue;
    const meta = planMeta(plan);
    const text = () => getRow<PlanText>('texts', plan.id);
    if (plan.words === 'jiten') out.push({ meta, load: async () => ({ ...meta, units: [] }), build: async (analyze) => ((t) => indexOfWords(meta, t?.words ?? [], t?.rest ?? 0, analyze))(await text()) });
    else out.push({ meta, load: async () => ({ ...meta, units: (await text())?.units ?? [] }) });
  }
  // Manga volumes.
  const [volumes, series] = await Promise.all([listVolumes().catch(() => []), listSeries().catch(() => [])]);
  const seriesTitle = new Map(series.map((s) => [s.id, s.title]));
  for (const volume of volumes) {
    if (!volume.textPages) continue;
    const lang = primary(volume.lang) ?? volume.lang;
    const texts = await textsOf(volume.id).catch(() => new Map());
    const bubbles = bubblesOf(texts, lang, volume.direction);
    const meta: SourceMeta = {
      id: `manga:${volume.id}`,
      kind: 'manga',
      lang,
      title: volume.title,
      series: `manga:${volume.series}`,
      seriesTitle: seriesTitle.get(volume.series) ?? (await getSeries(volume.series).catch(() => undefined))?.title ?? volume.title,
      ...(volume.number != null && { volume: volume.number }),
      at: volume.opened,
      fingerprint: textFingerprint(lang, bubbles.map((b) => `${b.page}/${b.block}/${b.text}`)),
    };
    out.push({ meta, load: async () => ({ ...meta, units: bubbles.map((b) => ({ at: mangaUnit(b.page, b.block), text: b.text })) }) });
  }
  // Books: listed for the page to send.
  for (const doc of await listDocs().catch(() => [] as ReaderDoc[])) out.push({ meta: bookMeta(doc) });
  return out;
}

/** What a book is as a source; the page sends its paragraphs (see `bookUnit`). */
export function bookMeta(doc: ReaderDoc): SourceMeta {
  const lang = primary(doc.lang) ?? doc.lang;
  return { id: `reader:${doc.id}`, kind: 'book', lang, title: doc.title, series: `reader:${doc.id}`, seriesTitle: doc.title, at: doc.opened, fingerprint: `${lang}:${doc.chars}:${doc.chapters.length}` };
}
