/**
 * YouTube: the video's caption tracks (human-made first, then auto-generated, plus YouTube's
 * machine translation into the learner's language when there is no human one), with the
 * overlay inside YouTube's own player and hidden during adverts.
 */
import type { Cue } from '@mitaii/engine/view';
import { LANGUAGES, send } from '../protocol.ts';
import { askPage, type BridgeReply, type CaptionTrack } from '../youtube-bridge.ts';
import { hidingRules } from './profiles/page.ts';
import { isMusic, playingSong } from './music.ts'; // W71 (SUB-50)
import { pageProfile } from './profiles/use.ts';
import type { AdapterContext, SiteAdapter } from './types.ts';

type TracksReply = Extract<BridgeReply, { tracks: CaptionTrack[] }>;
type CaptionsReply = Extract<BridgeReply, { body: string }>;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const sameLanguage = (code: string, lang: string) => code === lang || code.startsWith(`${lang}-`);
const names = new Intl.DisplayNames(['en'], { type: 'language' });
const languageName = (code: string) => LANGUAGES.find((l) => l.code === code)?.name ?? names.of(code) ?? code;

/** Human-made captions beat auto-generated ones. */
export function pickTrack(tracks: CaptionTrack[], lang: string): CaptionTrack | undefined {
  const matching = tracks.filter((t) => sameLanguage(t.languageCode, lang));
  return matching.find((t) => !t.kind) ?? matching[0];
}

async function captions(track: CaptionTrack, tlang?: string): Promise<Cue[]> {
  const reply = await askPage<CaptionsReply | Extract<BridgeReply, { ok: false }>>({ cmd: 'captions', track, tlang });
  if (!reply.ok) throw new Error(reply.error);
  // The parser is part of the engine, which lives in the background.
  return send({ type: 'cues', body: reply.body });
}

/** Captions can fail while an advert starts; wait it out and try again. */
async function captionsWithRetry(track: CaptionTrack, tlang: string | undefined, inAd: () => boolean, stale: () => boolean): Promise<Cue[]> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await captions(track, tlang);
    } catch (error) {
      if (attempt === 3 || stale()) throw error;
      await sleep(3000);
      while (inAd() && !stale()) await sleep(500);
    }
  }
}

const hideNative = document.createElement('style');
let player: HTMLElement | null = null;
const inAd = () => pageProfile().is('advert', player);

/** YouTube Music goes on to the next song without a navigation of its own. */
const NEXT_SONG = 'mitaii-next-song';

export const youtube: SiteAdapter = {
  site: 'youtube',
  navigationEvents: ['yt-navigate-finish', NEXT_SONG],
  handles: (loc) => pageProfile().watches(loc.pathname),
  videoId: () => new URLSearchParams(location.search).get('v') ?? '',
  title: () => document.title.replace(/^\(\d+\)\s*/, '').replace(/ [-|] YouTube(?: Music)?$/, ''),
  url: () => `https://${isMusic() ? 'music' : 'www'}.youtube.com/watch?v=${youtube.videoId()}`,
  guess: () => (isMusic() ? playingSong(player?.querySelector('video')) : undefined),

  async findVideo({ stale }: AdapterContext) {
    let video: HTMLVideoElement | null = null;
    for (let i = 0; i < 120 && !stale(); i++) {
      player = pageProfile().find('player') ?? null;
      video = player?.querySelector('video') ?? null;
      if (player && video) break;
      await sleep(500);
    }
    if (stale() || !player || !video) return undefined;
    // Adverts are separate videos with their own captions and their own clock, so
    // nothing can be loaded or shown until they finish, however long they run.
    while (inAd() && !stale()) await sleep(500);
    return stale() ? undefined : { video, mount: player };
  },

  watch(session) {
    const observer = new MutationObserver(() => session.overlay.setHidden(inAd()));
    if (player) observer.observe(player, { attributes: true, attributeFilter: ['class'] });
    const id = youtube.videoId();
    const next = isMusic() ? setInterval(() => youtube.videoId() !== id && document.dispatchEvent(new CustomEvent(NEXT_SONG)), 1000) : undefined;
    return () => {
      observer.disconnect();
      clearInterval(next);
    };
  },

  cleanup: () => hideNative.remove(),

  async addTracks(session, { settings, stale }) {
    // W63 (ACQ-14): dubbed sound, and which one plays.
    session.watchSound(async () => {
      const r = await askPage<Extract<BridgeReply, { audio: unknown }> | Extract<BridgeReply, { ok: false }>>({ cmd: 'audio' });
      return r.ok ? r.audio : undefined;
    });
    let tracks: CaptionTrack[] = [];
    let answered = false;
    for (let i = 0; i < 12 && !stale(); i++) {
      const reply = await askPage<TracksReply | Extract<BridgeReply, { ok: false }>>({ cmd: 'tracks' }).catch(() => undefined);
      answered ||= Boolean(reply?.ok);
      if (reply?.ok && reply.tracks.length) {
        tracks = reply.tracks;
        break;
      }
      await sleep(500);
    }
    if (stale()) return;
    if (!answered) {
      // The page never answered: YouTube's player has changed in a way mitaii does not know yet.
      session.setMessage('mitaii: YouTube’s caption list could not be read (YouTube may have changed; an update of mitaii will fix it). You can still load a file or search online with Shift+S.');
      setTimeout(() => !stale() && session.setMessage(''), 12000);
      return;
    }
    const lang = settings.targetLang;
    // The track YouTube itself would pick goes first; the session shows it as the subtitles.
    const track = pickTrack(tracks, lang);
    const rest = tracks.filter((t) => t !== track).sort((a, b) => Number(Boolean(a.kind)) - Number(Boolean(b.kind)));
    const ordered = track ? [track, ...rest] : rest;
    const label = (t: CaptionTrack) => `YouTube: ${t.name ?? `${languageName(t.languageCode)}${t.kind === 'asr' ? ' (auto-generated)' : ''}`}`; // YouTube's own name says so already
    const load = (t: CaptionTrack, tlang?: string) => async () => {
      const cues = await captionsWithRetry(t, tlang, inAd, stale);
      hideNative.textContent = hidingRules(pageProfile().own('captions'));
      document.head.append(hideNative);
      return { cues, format: 'youtube', lang: tlang ?? t.languageCode };
    };
    for (const t of ordered) session.addSource({ label: label(t), lang: t.languageCode, origin: 'site', kind: t.kind === 'asr' ? 'auto' : 'subtitles' }, load(t)); // kind: W34 (ACQ-13)
    if (track && !sameLanguage(lang, settings.nativeLang) && !tracks.some((t) => sameLanguage(t.languageCode, settings.nativeLang) && !t.kind)) {
      // No human translation: YouTube's machine translation of the target track.
      session.addSource({ label: `YouTube: machine translation into ${languageName(settings.nativeLang)}`, lang: settings.nativeLang, origin: 'site', kind: 'translated' }, load(track, settings.nativeLang));
    }
    // SUB-50: few songs have captions; their lyrics are looked for instead.
    if (!track && isMusic()) return session.noSubtitlesFound(languageName(lang));
    if (!track) {
      session.setMessage(`mitaii: this video has no ${languageName(lang)} subtitles. Shift+S to load a file or search, or drop a file onto the video`);
      setTimeout(() => !stale() && session.setMessage(''), 8000);
    }
  },
};
