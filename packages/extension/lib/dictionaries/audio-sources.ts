/**
 * Every source of word audio but the computer voice, put together in the learner's order (DICT-09).
 * Runs in the background service (`audio-handler.ts`).
 *
 * - Wikimedia Commons (`audio.ts`): the pack's Wiktionary names first, then a search.
 * - Tatoeba: recordings of short example sentences with the word. The API (`api.tatoeba.org/v1`) answers
 *   any origin; only recordings with a licence are used (Tatoeba marks the others as not reusable).
 *   **Tested** with curl on 2026-12-14: the file is at `/v1/audios/<id>/file`; the `download_url` the API
 *   gives (`/v1/audio/<id>/file`) answers 404.
 * - The learner's own URL sources, as in Yomitan: a URL with `{term}`, `{reading}`, `{language}` that is
 *   the sound itself, or answers `{"type":"audioSourceList","audioSources":[{"name","url"}]}`.
 *
 * Forvo is not a source: its API terms forbid encouraging end users to get their own keys, and forbid
 * caching (see docs/pronunciation-sources.md).
 */
import { cachedOr } from './audio-cache.ts';
import { commonsClip, commonsCredits, findCommons, ISO3 } from './audio.ts';
import { activeSources, type WordAudioSettings } from './audio-settings.ts';
import type { AudioClip, AudioFound, AudioSourceId, CustomAudioSource } from './audio-types.ts';

export interface AudioRequest {
  lang: string;
  term: string;
  reading?: string;
  /** Commons file names the pack entry keeps (`entryAudioFiles`). */
  files?: string[];
}

// -------------------------------------------------------------------- Tatoeba

const TATOEBA = 'https://api.tatoeba.org/v1/sentences';
/** A site that takes longer is left out, so it does not hold up the others' recordings. */
const SOURCE_TIMEOUT_MS = 8000;
/** Example sentences offered at most. */
const MAX_SENTENCES = 3;

interface TatoebaSentence {
  id: number;
  text: string;
  audios?: { id: number; author?: string; license?: string | null; attribution_url?: string }[];
}

/** Short sentences with the word that have a reusable recording, shortest first. Exported for tests. */
export function tatoebaClips(sentences: TatoebaSentence[]): AudioClip[] {
  const out: AudioClip[] = [];
  for (const s of sentences) {
    const audio = s.audios?.find((a) => a.license);
    if (!audio) continue;
    out.push({
      source: 'tatoeba',
      kind: 'sentence',
      url: `https://api.tatoeba.org/v1/audios/${audio.id}/file`,
      page: `https://tatoeba.org/sentences/show/${s.id}`,
      author: audio.author,
      license: audio.license ?? undefined,
      text: s.text,
    });
    if (out.length >= MAX_SENTENCES) break;
  }
  return out;
}

export async function searchTatoeba(lang: string, term: string, fetchImpl: typeof fetch = fetch): Promise<AudioClip[]> {
  const code = ISO3[lang]?.[0];
  if (!code || !term.trim() || term.length > 80) return [];
  const params = new URLSearchParams({ lang: code, q: term, has_audio: 'yes', sort: 'words', include: 'audios', limit: '10' });
  const res = await fetchImpl(`${TATOEBA}?${params}`, { signal: AbortSignal.timeout(SOURCE_TIMEOUT_MS) });
  if (!res.ok) throw new Error(`Tatoeba answered ${res.status}`);
  const body = (await res.json()) as { data?: TatoebaSentence[] };
  return tatoebaClips(body.data ?? []);
}

// --------------------------------------------------------------------- custom

/** A custom source's URL for a word (Yomitan's placeholders; unknown ones stay as they are). */
export function fillTemplate(url: string, values: { term: string; reading?: string; language: string }): string {
  const data: Record<string, string> = { term: values.term, reading: values.reading || values.term, language: values.language };
  return url.replace(/\{([^}]*)\}/g, (whole, name: string) => (name in data ? encodeURIComponent(data[name]!) : whole));
}

export async function customClips(source: CustomAudioSource, request: AudioRequest, fetchImpl: typeof fetch = fetch): Promise<AudioClip[]> {
  const url = fillTemplate(source.url, { term: request.term, reading: request.reading, language: request.lang });
  if (source.type === 'audio') return [{ source: 'custom', kind: 'word', url, name: source.name }];
  const res = await fetchImpl(url, { signal: AbortSignal.timeout(SOURCE_TIMEOUT_MS) });
  if (!res.ok) throw new Error(`${source.name} answered ${res.status}`);
  const body = (await res.json()) as { type?: string; audioSources?: { name?: string; url?: string }[] };
  if (body.type !== 'audioSourceList' || !Array.isArray(body.audioSources)) return [];
  return body.audioSources
    .filter((a): a is { name?: string; url: string } => typeof a?.url === 'string' && /^(https?|data):/.test(a.url))
    .map((a) => ({ source: 'custom' as const, kind: 'word' as const, url: a.url, name: a.name ? `${source.name}: ${a.name}` : source.name }));
}

// ------------------------------------------------------------------ together

export interface SourceDeps {
  fetch?: typeof fetch;
}

/** Bundled names as clips with their credits (credits left out if Commons cannot be reached). */
async function bundled(files: string[], fetchImpl: typeof fetch): Promise<AudioClip[]> {
  const clips = files.map((f) => commonsClip(f, 'wiktionary'));
  if (!clips.length) return clips;
  const credits = await commonsCredits(files, fetchImpl).catch(() => []);
  return clips.map((c) => {
    const credit = credits.find((x) => x.file === c.file);
    return credit ? { ...c, author: c.author ?? credit.author, license: credit.license, licenseUrl: credit.licenseUrl } : c;
  });
}

/**
 * Every clip for a word from the sources that are on, in the learner's order (the voice is the page's
 * business). A source that fails is left out; the others still answer.
 */
export async function findWordAudio(request: AudioRequest, settings: WordAudioSettings, deps: SourceDeps = {}): Promise<AudioFound> {
  const fetchImpl = deps.fetch ?? fetch;
  const sources = activeSources(settings);
  const status: AudioFound['status'] = settings.online ? 'ok' : 'off';
  const wants = (id: AudioSourceId) => sources.includes(id);
  const commons = settings.online && (wants('wiktionary') || wants('lingualibre'));
  const [own, found, sentences, custom] = await Promise.all([
    settings.online && wants('wiktionary') ? bundled(request.files ?? [], fetchImpl) : [],
    commons ? findCommons(request.lang, request.term, request.reading, fetchImpl).catch(() => [] as AudioClip[]) : [],
    settings.online && wants('tatoeba') ? cachedOr(`tatoeba\u0000${request.lang}\u0000${request.term}`, () => searchTatoeba(request.lang, request.term, fetchImpl)).catch(() => [] as AudioClip[]) : [],
    wants('custom') ? Promise.all(settings.custom.map((c) => customClips(c, request, fetchImpl).catch(() => [] as AudioClip[]))).then((l) => l.flat()) : [],
  ]);
  const seen = new Set(own.map((c) => c.file));
  const all = [...own, ...found.filter((c) => !seen.has(c.file) && wants(c.source)), ...sentences, ...custom];
  const rank = (c: AudioClip) => sources.indexOf(c.source);
  // Stable: within a source, the order each one gave.
  const clips = all.map((c, i) => ({ c, i })).sort((a, b) => rank(a.c) - rank(b.c) || a.i - b.i).map((x) => x.c);
  return { status, clips };
}

