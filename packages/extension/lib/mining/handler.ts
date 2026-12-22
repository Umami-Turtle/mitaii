/**
 * W51: background messages for mining (`mining:*`), listed in lib/modules/index.ts.
 *
 * Episodes (MINE-13, -14, -18, -22):
 * - `mining:saveEpisode` `{record}` → null: the overlay's lines and lookups of a session (with each summary save).
 * - `mining:finishEpisode` `{id}` → `{made, undo} | null`: the video ended; with MINE-22 on, a card for every word looked up.
 * - `mining:episode` `{id}` → `{episode, moments, autoMine} | null`: one episode for the page, with the lines whose moment is stored.
 * - `mining:episodeIds` → ids of the sessions whose episode is kept (the progress page links only those).
 * - `mining:seriesLines` `{id}` → the lines of the other kept episodes of the same series.
 * - `mining:wordFacts` `{lang, keys}` → per word: exposures before, looked up before, has a card.
 * - `mining:bulkMine` `{id, items}` → `BulkResult`; `mining:mineLookups` `{id}` → `BulkResult`; `mining:undoBulk` `{made}` → count.
 * - `mining:openEpisode` `{id}` → null: opens the after-watching page.
 *
 * Media (MINE-08, MINE-09, SUB-78):
 * - `mining:moments` `{lang}` → what is stored for each saved line; `mining:moment` `{id}` → its picture and sound.
 * - `mining:storage` → space used by clips and saved lines' media; `mining:removeClips` `{before?}`, `mining:removeMoments`.
 * - `mining:clip` `{sceneId}` → a scene's clip; `mining:around` `{sceneId}` → the sound of its lines around.
 */
import { browser } from 'wxt/browser';
import { cardsById, movedCardIds } from '../cards-db.ts';
import { cognatesAmong } from '../lang-details/german-handler.ts'; // W60
import { onBookmarksRemoved, loadBookmarks, ofVideo } from '../bookmarks.ts';
import { deleteMoment, momentMedia, momentsOf, momentStorage, removeAllMoments } from '../capture/moments.ts';
import { clipStorage, removeClips, sceneAroundAudio, sceneClip } from '../capture/store.ts';
import { cardId } from '../cards.ts';
import { knowledgeFor } from '../db.ts';
import { analyzeLines } from '../languages.ts';
import type { ModuleHandler, ModuleMessage } from '../modules/types.ts';
import { mine, unmine } from '../reviews.ts';
import { lookupItems } from './auto.ts';
import { bulkMine, undoBulk, type BulkItem, type BulkResult } from './bulk.ts';
import type { EpisodeRecord } from './episode.ts';
import { allEpisodes, episodeIds, getEpisode, putEpisode, seriesOf, updateEpisode } from './episodes-db.ts';
import { loadMiningSettings } from './settings.ts';
import { queueNewCard } from '../anki-connect/handler.ts';

// A saved line that goes away takes its picture and sound with it (SUB-78).
onBookmarksRemoved((ids) => {
  for (const id of ids) void deleteMoment(id).catch(() => {});
});

const str = (v: unknown, name: string): string => {
  if (typeof v !== 'string' || !v) throw new Error(`mining: "${name}" is missing`);
  return v;
};

/** A record sent by a content script, checked. */
function cleanRecord(raw: unknown): EpisodeRecord | undefined {
  const r = raw as Partial<EpisodeRecord> | null;
  if (!r || typeof r.id !== 'string' || typeof r.lang !== 'string' || !r.source || !Array.isArray(r.lines)) return undefined;
  const lines = r.lines
    .filter((l) => l && typeof l.text === 'string' && Number.isFinite(l.startMs) && Number.isFinite(l.endMs))
    .map((l) => ({ text: l.text.slice(0, 1000), startMs: l.startMs, endMs: l.endMs, ...(typeof l.translation === 'string' && l.translation && { translation: l.translation.slice(0, 1000) }), ...(typeof l.speaker === 'string' && l.speaker && { speaker: l.speaker.slice(0, 100) }) }));
  const lookups = (Array.isArray(r.lookups) ? r.lookups : []).filter((l) => l && typeof l.key === 'string' && Number.isInteger(l.line) && l.line >= 0 && l.line < lines.length).slice(0, 2000);
  const s = r.source;
  return {
    id: r.id,
    lang: r.lang,
    source: { site: s.site, id: String(s.id ?? ''), title: String(s.title ?? '').slice(0, 300), url: String(s.url ?? '') },
    startedAt: Number(r.startedAt) || Date.now(),
    savedAt: Date.now(),
    lines,
    lookups,
    ...(Number.isInteger(r.seenTo) && { seenTo: Math.min(r.seenTo!, lines.length - 1) }), // W72
    ...(r.ended && { ended: true }),
  };
}

/** Lines of this episode whose saved line keeps its moment. */
async function linesWithMoments(episode: EpisodeRecord): Promise<number[]> {
  const saved = (await loadBookmarks(episode.lang).catch(() => [])).filter((b) => ofVideo(b, episode.source));
  if (!saved.length) return [];
  const stored = await momentsOf(episode.lang);
  const out: number[] = [];
  episode.lines.forEach((line, i) => {
    const text = line.text.replace(/\s*\n\s*/g, ' ').trim();
    const b = saved.find((x) => x.text === text && Math.abs(x.source.startMs - line.startMs) < 1500);
    if (b && (stored[b.id]?.frame || stored[b.id]?.audio)) out.push(i);
  });
  return out;
}

// Cards made in one go go to Anki too, when the learner sends new cards as they are saved (MINE-21).
const deps = { mine: (request: Parameters<typeof mine>[0]) => mine(request).then((r) => (void queueNewCard(r.outcome === 'duplicate' ? undefined : r.card).catch(() => {}), r)), unmine };

async function mineLookups(episode: EpisodeRecord): Promise<BulkResult> {
  const wanted = [...new Set(episode.lookups.map((l) => l.line))];
  const analysed = new Map<number, Awaited<ReturnType<typeof analyzeLines>>[number]>();
  const tokens = wanted.length ? await analyzeLines(episode.lang, wanted.map((i) => episode.lines[i]!.text)) : [];
  wanted.forEach((line, i) => analysed.set(line, tokens[i]!));
  return bulkMine(episode, lookupItems(episode, (line) => analysed.get(line)), deps);
}

async function handle(message: ModuleMessage): Promise<unknown> {
  switch (message.type) {
    case 'mining:saveEpisode': {
      const record = cleanRecord(message.record);
      if (!record) throw new Error('mining: "record" is not an episode');
      await putEpisode(record);
      return null;
    }
    case 'mining:finishEpisode': {
      const id = str(message.id, 'id');
      const episode = await updateEpisode(id, (r) => ({ ...r, ended: true }));
      if (!episode || episode.autoMined || !episode.lookups.length) return null;
      if (!(await loadMiningSettings()).autoMineLookups) return null;
      const result = await mineLookups(episode);
      await updateEpisode(id, (r) => ({ ...r, autoMined: result.made }));
      return { made: result.made.length, undo: result.made };
    }
    case 'mining:episode': {
      const episode = await getEpisode(str(message.id, 'id'));
      if (!episode) return null;
      return { episode, moments: await linesWithMoments(episode), autoMine: (await loadMiningSettings()).autoMineLookups };
    }
    case 'mining:episodeIds':
      return episodeIds();
    case 'mining:seriesLines': {
      const episode = await getEpisode(str(message.id, 'id'));
      if (!episode) return [];
      const series = seriesOf(episode);
      if (!series) return [];
      const others = (await allEpisodes(episode.lang)).filter((e) => e.id !== episode.id && seriesOf(e) === series && !(e.source.site === episode.source.site && e.source.id === episode.source.id)).slice(0, 8);
      return others.flatMap((e) => e.lines.map((l) => l.text));
    }
    case 'mining:wordFacts': {
      const lang = str(message.lang, 'lang');
      const keys = (Array.isArray(message.keys) ? message.keys : []).filter((k): k is string => typeof k === 'string').slice(0, 5000);
      const records = await knowledgeFor(lang, keys);
      const ids = keys.map((key) => cardId({ lang, kind: 'word', itemKey: key, headword: key }));
      const cards = new Set((await cardsById(lang === 'de' ? [...new Set(ids.flatMap(movedCardIds))] : ids)).map((c) => c.itemKey)); // W60: movedCardIds
      const cognates = await cognatesAmong(lang, keys); // W60 (KNOW-21)
      return Object.fromEntries(keys.map((key) => [key, { watched: records.get(key)?.exposures ?? 0, lookedUpBefore: (records.get(key)?.lookups ?? 0) > 0, hasCard: cards.has(key), ...(cognates.has(key) && { cognate: true }) }]));
    }
    case 'mining:bulkMine': {
      const episode = await getEpisode(str(message.id, 'id'));
      if (!episode) throw new Error('mining: this episode is no longer kept');
      const items = (Array.isArray(message.items) ? message.items : []) as BulkItem[];
      return bulkMine(episode, items.slice(0, 500), deps);
    }
    case 'mining:mineLookups': {
      const episode = await getEpisode(str(message.id, 'id'));
      if (!episode) throw new Error('mining: this episode is no longer kept');
      return mineLookups(episode);
    }
    case 'mining:undoBulk':
      return undoBulk((Array.isArray(message.made) ? message.made : []) as Parameters<typeof undoBulk>[0], deps);
    case 'mining:openEpisode':
      await browser.tabs.create({ url: (browser.runtime.getURL as (path: string) => string)(`/episode.html#${encodeURIComponent(str(message.id, 'id'))}`) });
      return null;
    case 'mining:moments':
      return momentsOf(str(message.lang, 'lang'));
    case 'mining:moment':
      return momentMedia(str(message.id, 'id'));
    case 'mining:storage':
      return { clips: await clipStorage(), moments: await momentStorage() };
    case 'mining:removeClips':
      return removeClips(typeof message.before === 'number' ? message.before : undefined);
    case 'mining:removeMoments':
      return removeAllMoments();
    case 'mining:clip':
      return (await sceneClip(str(message.sceneId, 'sceneId'))) ?? null;
    case 'mining:around':
      return (await sceneAroundAudio(str(message.sceneId, 'sceneId'))) ?? null;
    default:
      throw new Error(`mining: unknown message ${message.type}`);
  }
}

export const miningHandler: ModuleHandler = (message) => (typeof message?.type === 'string' && message.type.startsWith('mining:') ? handle(message) : undefined);
