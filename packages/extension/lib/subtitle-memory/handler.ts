/**
 * Background messages for subtitles that just work (W34), listed in lib/modules/index.ts:
 *
 * - `subs:cleanup` (SUB-72): cues with sound notes, speaker names or music symbols left out.
 * - `subs:split` (ACQ-29): a bilingual file split by script, or null.
 * - `subs:recall` (ACQ-21): the files remembered for an episode, and its title's sources.
 * - `subs:remember`: keep the file the learner chose for an episode (and, from an online source,
 *   that source for the title); then fetch the next episode's file in advance.
 * - `subs:used`: a remembered file was loaded again; fetch the episode after it.
 * - `subs:forgetRole`, `subs:forget`: forget one line's file for an episode, or a whole title.
 * - `subs:list`: everything remembered, without the lines (subtitle manager, "Your data").
 * - `subs:prefetch`: fetch the next episode's file now, and say what happened.
 */
import { cleanupCues, splitBilingual, type BilingualSplit, type CleanupOptions } from '@mitaii/engine';
import type { Cue } from '@mitaii/engine/view';
import { engineReady } from '../languages.ts';
import type { ModuleHandler, ModuleMessage } from '../modules/types.ts';
import type { SourceOrigin, SubtitleRole } from '../protocol.ts';
import { downloadSubtitle, searchSubtitles } from '../sources/search.ts';
import type { SubtitleQuery, SubtitleResult } from '../sources/types.ts';
import { readFile } from '../subtitle-files.ts';
import type { TitleIds } from './keys.ts';
import { prefetchNext } from './prefetch.ts';
import { loadMemorySettings } from './settings.ts';
import { countDownload, deleteFile, filesFor, forgetTitle, getFile, getTitle, listMemory, putFile, putTitle, type PrefetchOutcome, type RememberedFile, type RememberedTitle } from './store.ts';

export interface RememberRequest {
  ids: TitleIds;
  role: SubtitleRole;
  label: string;
  origin: SourceOrigin;
  lang?: string;
  cues: Cue[];
  format?: string;
  /** The online result, when the file was downloaded. */
  result?: SubtitleResult;
  /** The search that found it. */
  query?: Pick<SubtitleQuery, 'title' | 'year' | 'season'>;
}

export type SubsMessage =
  | { type: 'subs:cleanup'; cues: Cue[]; options: CleanupOptions }
  | { type: 'subs:split'; cues: Cue[] }
  | { type: 'subs:recall'; ids: TitleIds }
  | ({ type: 'subs:remember' } & RememberRequest)
  | { type: 'subs:used'; ids: TitleIds; role: SubtitleRole }
  | { type: 'subs:forgetRole'; episodeId: string; role: SubtitleRole }
  | { type: 'subs:forget'; titleId: string }
  | { type: 'subs:list' }
  | { type: 'subs:prefetch'; ids: TitleIds; role?: SubtitleRole };

export interface SubsReplies {
  'subs:cleanup': Cue[];
  'subs:split': BilingualSplit | null;
  'subs:recall': { files: RememberedFile[]; title?: RememberedTitle };
  'subs:remember': null;
  'subs:used': null;
  'subs:forgetRole': null;
  'subs:forget': number;
  'subs:list': Awaited<ReturnType<typeof listMemory>>;
  'subs:prefetch': PrefetchOutcome | undefined;
}

const prefetchDeps = {
  search: searchSubtitles,
  async download(result: SubtitleResult, at: { season?: number; episode?: number }) {
    const file = await downloadSubtitle(result);
    await engineReady();
    const parsed = readFile(file.base64, file.name, { lang: result.lang, ...at });
    return { ...parsed, remaining: file.remaining };
  },
};

/** One advance fetch per title and line at a time. */
const running = new Map<string, Promise<PrefetchOutcome | undefined>>();

async function prefetch(ids: TitleIds, role: SubtitleRole, force = false): Promise<PrefetchOutcome | undefined> {
  if (!force && !(await loadMemorySettings()).prefetch) return undefined;
  const key = `${ids.titleId}|${role}`;
  const busy = running.get(key);
  if (busy) return busy;
  const work = prefetchNext(ids, role, prefetchDeps).finally(() => running.delete(key));
  running.set(key, work);
  return work;
}

async function remember(r: RememberRequest): Promise<null> {
  if (!(await loadMemorySettings()).remember) return null;
  const now = Date.now();
  const id = `${r.ids.episodeId}|${r.role}`;
  const before = await getFile(id);
  await putFile({
    id,
    episodeId: r.ids.episodeId,
    titleId: r.ids.titleId,
    role: r.role,
    label: r.label,
    origin: r.origin,
    lang: r.lang,
    ...(r.result && { result: r.result, provider: r.result.provider }),
    cues: r.cues,
    format: r.format,
    season: r.ids.season,
    episode: r.ids.episode,
    savedAt: before?.savedAt ?? now,
    usedAt: now,
  });
  // A download the learner chose counts against the source's daily limit.
  if (r.result && before?.result?.id !== r.result.id) await countDownload(r.result.provider);
  const title = (await getTitle(r.ids.titleId)) ?? { titleId: r.ids.titleId, site: r.ids.site, sources: {}, updated: now };
  const sources = { ...title.sources };
  if (r.result) {
    sources[r.role] = { provider: r.result.provider, lang: r.result.lang ?? r.lang ?? '', release: r.result.name, query: r.query ?? { title: r.ids.series ?? r.label, season: r.ids.season || undefined } };
  } else {
    // A file from disk: no source to fetch the next episode from.
    delete sources[r.role];
  }
  await putTitle({ ...title, title: r.query?.title ?? title.title, sources, lastEpisode: r.ids.episode ?? title.lastEpisode, updated: now });
  if (r.result) void prefetch(r.ids, r.role).catch(() => undefined);
  return null;
}

async function used(ids: TitleIds, role: SubtitleRole): Promise<null> {
  const id = `${ids.episodeId}|${role}`;
  const file = await getFile(id);
  if (!file) return null;
  await putFile({ ...file, usedAt: Date.now(), prefetched: false });
  const title = await getTitle(ids.titleId);
  if (title) await putTitle({ ...title, lastEpisode: ids.episode ?? title.lastEpisode, updated: Date.now() });
  if (title?.sources[role]) void prefetch(ids, role).catch(() => undefined);
  return null;
}

export const subtitleMemoryHandler: ModuleHandler = (message: ModuleMessage) => {
  const m = message as unknown as SubsMessage;
  switch (m.type) {
    case 'subs:cleanup':
      return engineReady().then(() => cleanupCues(m.cues, m.options));
    case 'subs:split':
      return engineReady().then(() => splitBilingual(m.cues));
    case 'subs:recall':
      return Promise.all([filesFor(m.ids.episodeId), getTitle(m.ids.titleId)]).then(([files, title]) => ({ files, title }));
    case 'subs:remember':
      return remember(m);
    case 'subs:used':
      return used(m.ids, m.role);
    case 'subs:forgetRole':
      return deleteFile(`${m.episodeId}|${m.role}`).then(() => null);
    case 'subs:forget':
      return forgetTitle(m.titleId);
    case 'subs:list':
      return listMemory();
    case 'subs:prefetch':
      return prefetch(m.ids, m.role ?? 'subtitles', true);
    default:
      return undefined;
  }
};
