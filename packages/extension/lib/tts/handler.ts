/**
 * Background messages of the built-in voices (`tts:*`), listed in `lib/modules/index.ts`.
 *
 * - `tts:status` → `TtsStatus`: every voice, whether it is downloaded and in use, download progress,
 *   and the space the downloaded voices take.
 * - `tts:install` `{lang, voiceId?}` → `true` once the voice (default: the language's preselected one) is
 *   downloaded and in use. The page asked for the host first, and for a voice with terms the learner
 *   accepted them. A voice already downloaded switches at once.
 * - `tts:use` `{voiceId}` → `true` once that downloaded voice is its language's voice.
 * - `tts:remove` `{lang, voiceId?}` → `true`: forgets that downloaded voice (default: the language's
 *   voice in use) and the files no other downloaded voice uses.
 * - `tts:speak` `{lang, text, reading?}` → `BuiltInSpeech | null` (null: no voice downloaded).
 * - `tts:warm` `{lang}` → `true`: loads the voice so the next word plays at once.
 * - `tts:hostIdle` (from the voice page) → whether the page was closed to give its memory back.
 *
 * The background turns text into what the voice reads (Japanese and Chinese through the language
 * pack's analysis, for readings); the voice itself runs elsewhere (lib/tts/bridge.ts).
 */
import type { Token } from '@mitaii/engine/view';
import { browser } from 'wxt/browser';
import type { ModuleHandler, ModuleMessage } from '../modules/types.ts';
import { ACCENT_LIST_PATH } from './accent-file.ts';
import { OFFER_NON_COMMERCIAL_VOICES, VOICES, voiceById, voiceFor, voiceSize, type VoiceEngine, type VoiceInfo, type VoiceTerms } from './catalog.ts';
import { clearVoiceError, DOWNLOAD_TEXT, downloadingFiles, installVoice, voiceProgress, type VoiceProgress } from './download.ts';
import type { HostMessage, HostReply } from './host.ts';
import { chinesePhonemes, japanesePhonemes, kanaToKokoro, numberedPinyin, pinyinGroup, spokenReading, toHiragana } from './phonemes.ts';
import type { SynthInput } from './runtime.ts';
import { loadTtsSettings, type TtsSettings } from './settings.ts';
import { downloadedVoices, installedVoice, installedVoices, removeVoice, storageOf, useVoice } from './store.ts';
import { japanesePiperPhonemes, japaneseWordPhonemes, type AccentLookup } from './openjtalk-phonemes.ts';
import { supertonicJapanese } from './supertonic-text.ts';
import { acceptedTerms, termsAccepted } from './terms.ts';

export interface VoiceStatus {
  lang: string;
  id: string;
  name: string;
  size: number;
  licence: { name: string; url: string };
  source: { name: string; url: string };
  /** Its files are all stored. */
  installed: boolean;
  /** The voice its language speaks with. */
  inUse: boolean;
  progress: VoiceProgress;
  engine?: VoiceEngine;
  /** Use terms to accept before download (lib/tts/terms.ts), and whether the learner did. */
  terms?: VoiceTerms;
  accepted?: boolean;
  credit?: string;
  creditLinks?: { name: string; url: string }[];
  /** The language's preselected voice. */
  preferred?: boolean;
}

export interface TtsStatus {
  settings: TtsSettings;
  voices: VoiceStatus[];
  /** Bytes the downloaded voices take (shared files once). */
  storage: number;
}

/** Sound from the built-in voice, for the page to play (lib/tts/play.ts). */
export interface BuiltInSpeech {
  /** Mono 16-bit samples, base64. */
  audio: string;
  sampleRate: number;
  /** The voice's name for the label. */
  voice: string;
  /** The short credit its licence asks to go with the sound (`VoiceInfo.panelCredit`). */
  credit?: string;
  /** Time the synthesis took (ms). */
  ms: number;
}

export interface TtsDeps {
  analyze: (lang: string, lines: string[]) => Promise<Token[][]>;
  callHost: (message: HostMessage) => Promise<HostReply>;
  /** Pitch accents of common Japanese words, for the Piper Japanese voice (loaded the first time it speaks). */
  accents?: () => Promise<AccentLookup>;
  /** Closes the page the voices run in once none is loaded (lib/tts/bridge.ts). */
  closeHost?: () => Promise<boolean>;
}

/**
 * The accent list (lib/tts/vendor/ja-accent.txt), fetched once from the extension's own files, the
 * first time the Japanese voice speaks. The build ships it as a file of its own
 * (`ACCENT_LIST_PATH`, modules/ja-accent.ts) rather than inside the background code, which would
 * parse it on every start. Only the Japanese voice under a non-commercial licence (Hi-Fi-CAPTAIN)
 * uses it: with those voices not offered, it is never loaded nor built.
 */
let accentList: Promise<AccentLookup> | undefined;
export function loadAccents(offered: boolean = OFFER_NON_COMMERCIAL_VOICES, url?: string): Promise<AccentLookup> {
  if (!offered) return Promise.reject(new Error('the accent list is only for voices that are not offered'));
  accentList ??= (async () => {
    const { parseAccentList } = await import('./openjtalk-phonemes.ts');
    const response = await fetch(url ?? accentListUrl());
    if (!response.ok) throw new Error(`the accent list could not be read (${response.status})`);
    return parseAccentList(await response.text());
  })();
  accentList.catch(() => (accentList = undefined));
  return accentList;
}

function accentListUrl(): string {
  // Added by the build (modules/ja-accent.ts), so not among the typed public paths.
  return (browser.runtime.getURL as (path: string) => string)(ACCENT_LIST_PATH);
}

const defaultDeps = (): TtsDeps => ({
  analyze: async (lang, lines) => (await import('../languages.ts')).analyzeLines(lang, lines),
  callHost: async (message) => (await import('./bridge.ts')).callHost(message),
  ...(OFFER_NON_COMMERCIAL_VOICES ? { accents: () => loadAccents() } : {}),
  closeHost: async () => (await import('./bridge.ts')).closeHost(),
});

/** What the voice reads for this text. Undefined when nothing in it can be said. */
export async function prepareInput(voice: VoiceInfo, text: string, reading: string | undefined, analyze: TtsDeps['analyze'], accents?: TtsDeps['accents']): Promise<SynthInput | undefined> {
  const trimmed = text.trim();
  if (!trimmed) return undefined;
  if (voice.engine === 'piper-espeak') return { kind: 'text', text: trimmed };
  if (voice.engine === 'piper-japanese') {
    // Without the accent list every word is said flat; better than not speaking.
    const lookup = await accents?.().catch(() => undefined);
    const sentences = reading
      ? [japaneseWordPhonemes(reading, lookup?.(trimmed, toHiragana(reading.replace(/\s+/g, ''))))]
      : japanesePiperPhonemes((await analyze(voice.lang, [trimmed]).catch(() => [[]]))[0] ?? [], lookup);
    const said = sentences.filter((s) => s.length);
    return said.length ? { kind: 'phonemes', sentences: said } : undefined;
  }
  if (voice.engine === 'supertonic') {
    const lang = voice.supertonic?.lang ?? voice.lang;
    // Japanese is read from the pack's kana: Supertonic misreads kanji (docs/offline-speech.md).
    if (lang !== 'ja') return { kind: 'supertonic', text: trimmed, lang };
    const said = reading ? toHiragana(reading.replace(/\s+/g, '')) : supertonicJapanese((await analyze(voice.lang, [trimmed]).catch(() => [[]]))[0] ?? [], trimmed);
    return said.trim() ? { kind: 'supertonic', text: said, lang } : undefined;
  }
  if (voice.engine === 'piper-pinyin') {
    const sentences = reading
      ? [numberedPinyin(reading).flatMap((s) => pinyinGroup(s) ?? [])]
      : chinesePhonemes((await analyze(voice.lang, [trimmed]).catch(() => [[]]))[0] ?? []);
    const said = sentences.filter((s) => s.length);
    return said.length ? { kind: 'pinyin', sentences: said } : undefined;
  }
  const sentences = reading
    ? [kanaToKokoro(spokenReading(toHiragana(reading.replace(/\s+/g, ''))))]
    : japanesePhonemes((await analyze(voice.lang, [trimmed]).catch(() => [[]]))[0] ?? []);
  const said = sentences.filter((s) => s.trim());
  return said.length ? { kind: 'kokoro', sentences: said } : undefined;
}

export async function ttsStatus(): Promise<TtsStatus> {
  const inUse = new Map((await installedVoices()).map((v) => [v.lang, v.id]));
  const downloaded = await downloadedVoices();
  const stored = new Set(downloaded.map((v) => v.id));
  const accepted = await acceptedTerms();
  return {
    settings: await loadTtsSettings(),
    storage: storageOf(downloaded),
    voices: VOICES.map((v) => {
      const isInstalled = stored.has(v.id);
      const progress = voiceProgress(v.lang, v.id);
      return {
        lang: v.lang,
        id: v.id,
        name: v.name,
        size: voiceSize(v),
        licence: v.licence,
        source: v.source,
        installed: isInstalled,
        inUse: isInstalled && inUse.get(v.lang) === v.id,
        // An installed voice has no download error to show (one left from before it was installed).
        progress: isInstalled && progress.state === 'error' ? { state: 'idle' as const, received: 0, total: 0 } : progress,
        engine: v.engine,
        ...(v.terms ? { terms: v.terms, accepted: Boolean(accepted[v.id]) } : {}),
        ...(v.credit ? { credit: v.credit } : {}),
        ...(v.creditLinks ? { creditLinks: v.creditLinks } : {}),
        preferred: voiceFor(v.lang)?.id === v.id,
      };
    }),
  };
}

/** The language's downloaded voice, if its files match a voice the catalog offers for it. */
async function usableVoice(lang: string): Promise<VoiceInfo | undefined> {
  const base = voiceFor(lang)?.lang;
  const stored = base && (await installedVoice(base));
  const voice = stored ? voiceById(stored.id) : undefined;
  return voice?.lang === base ? voice : undefined;
}

export async function speakBuiltIn(lang: string, text: string, reading: string | undefined, deps: TtsDeps = defaultDeps(), speed = 0.95): Promise<BuiltInSpeech | null> {
  const voice = await usableVoice(lang);
  if (!voice) return null;
  const input = await prepareInput(voice, text, reading, deps.analyze, deps.accents);
  if (!input) throw new Error('nothing in this text can be said');
  // W52 (READ-11): the reader's read-aloud asks for its own speed.
  const reply = await deps.callHost({ type: 'ttsHost:synth', request: { voiceId: voice.id, input, speed: Math.min(2, Math.max(0.4, speed)) } });
  if ('audio' in reply) return { audio: reply.audio, sampleRate: reply.sampleRate, voice: voice.name, ...(voice.panelCredit ? { credit: voice.panelCredit } : {}), ms: reply.ms };
  if ('error' in reply) {
    if (reply.notInstalled) return null;
    throw new Error(reply.error);
  }
  throw new Error('the voice did not answer');
}

const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);

export function createTtsHandler(deps: () => TtsDeps = defaultDeps): ModuleHandler {
  return (message: ModuleMessage) => {
    const lang = str(message.lang) ?? '';
    switch (message.type) {
      case 'tts:status':
        return ttsStatus();
      case 'tts:install':
        return installVoice(lang, { voiceId: str(message.voiceId) }).then(() => true);
      case 'tts:use':
        return (async () => {
          const voice = voiceById(str(message.voiceId) ?? '');
          if (!voice) throw new Error(DOWNLOAD_TEXT.unknownLanguage);
          // Files another voice brought still wait for this voice's own "I accept".
          if (voice.terms && !(await termsAccepted(voice))) throw new Error(DOWNLOAD_TEXT.terms);
          const before = await usableVoice(voice.lang);
          if (!(await useVoice(voice.id))) throw new Error(DOWNLOAD_TEXT.notDownloaded);
          clearVoiceError(voice.lang);
          // The voice used before gives its memory back.
          if (before && before.id !== voice.id) await deps().callHost({ type: 'ttsHost:forget', voiceId: before.id }).catch(() => undefined);
          return true;
        })();
      case 'tts:remove':
        return (async () => {
          const id = str(message.voiceId);
          const voice = id ? voiceById(id) : await usableVoice(lang);
          if (voice) await removeVoice(voice.id, downloadingFiles());
          clearVoiceError(voice?.lang ?? voiceFor(lang)?.lang ?? lang);
          if (voice) await deps().callHost({ type: 'ttsHost:forget', voiceId: voice.id }).catch(() => undefined);
          return true;
        })();
      case 'tts:speak':
        return speakBuiltIn(lang, str(message.text) ?? '', str(message.reading), deps(), typeof message.speed === 'number' && Number.isFinite(message.speed) ? message.speed : undefined);
      case 'tts:hostIdle':
        // From the voice page: no voice is loaded any more.
        return deps().closeHost?.() ?? Promise.resolve(false);
      case 'tts:warm':
        return (async () => {
          const voice = await usableVoice(lang);
          if (!voice) return false;
          await deps().callHost({ type: 'ttsHost:warm', voiceId: voice.id });
          return true;
        })();
      default:
        return undefined;
    }
  };
}

export const ttsHandler: ModuleHandler = createTtsHandler();
