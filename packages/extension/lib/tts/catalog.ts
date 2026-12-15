/**
 * The built-in computer voices (DICT-09, DICT-10): one openly licensed neural voice per language,
 * downloaded on demand from its upstream release and run inside the extension (lib/tts/runtime.ts).
 * Why these voices, and what else was considered: docs/offline-speech.md.
 *
 * Every file is pinned to a commit of its repository and checked against its SHA-256 after
 * download, so a voice can never change under the learner.
 */

/** How a voice turns text into the symbols its model reads. */
export type VoiceEngine =
  /** Piper (VITS), phonemes from eSpeak NG. */
  | 'piper-espeak'
  /** Piper (VITS), pinyin initials, finals and tones. */
  | 'piper-pinyin'
  /** Kokoro (StyleTTS 2), misaki's phoneme alphabet; one style vector file per voice. */
  | 'kokoro'
  /** Piper (VITS), OpenJTalk-style IPA with pitch-accent marks (lib/tts/openjtalk-phonemes.ts). */
  | 'piper-japanese'
  /** Supertonic (flow matching, four models), reads text itself (lib/tts/supertonic.ts). */
  | 'supertonic';

export type VoiceFileRole = 'model' | 'config' | 'style' | 'durations' | 'encoder' | 'vocoder' | 'indexer';

/**
 * Use terms the learner accepts before a voice downloads (lib/tts/terms.ts), shown in plain words in
 * settings: free for non-commercial use only (CC BY-NC-SA), or OpenRAIL-M's use restrictions.
 */
export type VoiceTerms = 'non-commercial' | 'openrail-m';

/**
 * Whether voices under a non-commercial licence are offered at all. The owner's decision
 * (2026-12-14): offered as optional downloads while mitaii is not sold; if it ever is, set this to
 * false and they disappear from settings, downloads and playback (the free voices take over).
 */
export const OFFER_NON_COMMERCIAL_VOICES = true;

export interface VoiceFile {
  role: VoiceFileRole;
  url: string;
  /** Bytes. */
  size: number;
  sha256: string;
}

export interface VoiceInfo {
  /** Stable id: changes whenever any file changes, so an old download is never mixed with new files. */
  id: string;
  lang: string;
  /** The speaker's name, shown as "Computer voice (built-in, <name>)". */
  name: string;
  engine: VoiceEngine;
  sampleRate: number;
  files: VoiceFile[];
  /** Licence of the voice (model and the recordings it was trained on). */
  licence: { name: string; url: string };
  /** Where the voice comes from. */
  source: { name: string; url: string };
  /** eSpeak NG voice for `piper-espeak`. */
  espeakVoice?: string;
  /** Default inference settings from the voice's config. */
  scales?: { noise: number; length: number; noiseW: number };
  /** Terms to accept before download; absent for freely licensed voices. */
  terms?: VoiceTerms;
  /** The language's preselected voice, when it has several (otherwise the first one listed). */
  preferred?: boolean;
  /**
   * Who made the voice and under which licence, in full, shown in Settings next to the voice. For a
   * Creative Commons voice this is the attribution its licence asks for (CC BY-NC-SA 4.0 §3(a)): the
   * creators, the licence, a link to the material, and whether it was changed.
   */
  credit?: string;
  /** Links that go with the credit: the material, what it was made from, and their licences. */
  creditLinks?: { name: string; url: string }[];
  /** A short credit shown in the word panel each time the voice speaks (its licence travels with the sound). */
  panelCredit?: string;
  /** Supertonic: the language tag it reads, denoising steps. */
  supertonic?: { lang: string; steps: number };
}

const PIPER = 'https://huggingface.co/rhasspy/piper-voices/resolve/58a8b9408e89ae616f72cdef2df05ebce43aa58d';
const KOKORO = 'https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/1939ad2a8e416c0acfeecc08a694d14ef25f2231';
const SUPERTONIC = 'https://huggingface.co/Supertone/supertonic-3/resolve/3cadd1ee6394adea1bd021217a0e650ede09a323';

/** Supertonic 3's files: the same for every language it reads; one style (F1, a female voice). */
const supertonicFiles = (): VoiceFile[] => [
  { role: 'model', url: `${SUPERTONIC}/onnx/vector_estimator.onnx`, size: 256534781, sha256: '883ac868ea0275ef0e991524dc64f16b3c0376efd7c320af6b53f5b780d7c61c' },
  { role: 'vocoder', url: `${SUPERTONIC}/onnx/vocoder.onnx`, size: 101424195, sha256: '085de76dd8e8d5836d6ca66826601f615939218f90e519f70ee8a36ed2a4c4ba' },
  { role: 'encoder', url: `${SUPERTONIC}/onnx/text_encoder.onnx`, size: 36416150, sha256: 'c7befd5ea8c3119769e8a6c1486c4edc6a3bc8365c67621c881bbb774b9902ff' },
  { role: 'durations', url: `${SUPERTONIC}/onnx/duration_predictor.onnx`, size: 3700147, sha256: 'c3eb91414d5ff8a7a239b7fe9e34e7e2bf8a8140d8375ffb14718b1c639325db' },
  { role: 'config', url: `${SUPERTONIC}/onnx/tts.json`, size: 8253, sha256: '42078d3aef1cd43ab43021f3c54f47d2d75ceb4e75f627f118890128b06a0d09' },
  { role: 'indexer', url: `${SUPERTONIC}/onnx/unicode_indexer.json`, size: 277676, sha256: '9bf7346e43883a81f8645c81224f786d43c5b57f3641f6e7671a7d6c493cb24f' },
  { role: 'style', url: `${SUPERTONIC}/voice_styles/F1.json`, size: 292046, sha256: 'bbdec6ee00231c2c742ad05483df5334cab3b52fda3ba38e6a07059c4563dbc2' },
];

const SUPERTONIC_LICENCE = { name: 'OpenRAIL-M', url: 'https://huggingface.co/Supertone/supertonic-3/blob/main/LICENSE' };
const SUPERTONIC_SOURCE = { name: 'Supertonic 3 (Supertone)', url: 'https://huggingface.co/Supertone/supertonic-3' };

/** Every voice mitaii knows, before `OFFER_NON_COMMERCIAL_VOICES` is applied. */
const ALL_VOICES: readonly VoiceInfo[] = [
  {
    id: 'de-thorsten-medium-1',
    lang: 'de',
    name: 'Thorsten',
    engine: 'piper-espeak',
    espeakVoice: 'de',
    sampleRate: 22050,
    scales: { noise: 0.5, length: 1, noiseW: 0.333 },
    files: [
      { role: 'model', url: `${PIPER}/de/de_DE/thorsten/medium/de_DE-thorsten-medium.onnx`, size: 63221984, sha256: 'fd270eb3d1ebf91d763f8a0f949b1b1bebdfefaea18c3aaf8577dd34536e064f' },
      { role: 'config', url: `${PIPER}/de/de_DE/thorsten/medium/de_DE-thorsten-medium.onnx.json`, size: 6455, sha256: 'e5bb7410dcbbcc0be6f4544f6bc66612b315ab5cb3099ec44bb46d860bc7cca9' },
    ],
    licence: { name: 'CC0 (public domain)', url: 'https://huggingface.co/rhasspy/piper-voices/blob/main/de/de_DE/thorsten/medium/MODEL_CARD' },
    source: { name: 'Piper voices (Thorsten-Voice)', url: 'https://huggingface.co/rhasspy/piper-voices' },
  },
  {
    id: 'zh-chaowen-medium-1',
    lang: 'zh',
    name: '超文 (Chaowen)',
    engine: 'piper-pinyin',
    sampleRate: 22050,
    scales: { noise: 0.5, length: 1, noiseW: 0.333 },
    files: [
      { role: 'model', url: `${PIPER}/zh/zh_CN/chaowen/medium/zh_CN-chaowen-medium.onnx`, size: 63221984, sha256: '83a5268616ad0aa2d3e2b67158824b5e23b24e0973473ce28859c059457b824e' },
      { role: 'config', url: `${PIPER}/zh/zh_CN/chaowen/medium/zh_CN-chaowen-medium.onnx.json`, size: 4360, sha256: '48477042ba5f07dc1f10ac535a25f21bb6a0f9c40581d2f6d0ce5f51a1d347a6' },
    ],
    licence: { name: 'CC0 (public domain)', url: 'https://huggingface.co/rhasspy/piper-voices/blob/main/zh/zh_CN/chaowen/medium/MODEL_CARD' },
    source: { name: 'Piper voices (OHF voice datasets)', url: 'https://huggingface.co/rhasspy/piper-voices' },
  },
  {
    id: 'ja-kokoro-jf-alpha-1',
    lang: 'ja',
    name: 'Alpha (Kokoro)',
    engine: 'kokoro',
    sampleRate: 24000,
    files: [
      { role: 'model', url: `${KOKORO}/onnx/model_quantized.onnx`, size: 92361116, sha256: 'fbae9257e1e05ffc727e951ef9b9c98418e6d79f1c9b6b13bd59f5c9028a1478' },
      { role: 'style', url: `${KOKORO}/voices/jf_alpha.bin`, size: 522240, sha256: '56b479360aad9f367aeb8cef908f9201cf48b4555e488c5f4590c9dfcd978bb6' },
    ],
    licence: { name: 'Apache-2.0', url: 'https://huggingface.co/hexgrad/Kokoro-82M' },
    source: { name: 'Kokoro-82M (hexgrad), ONNX export by onnx-community', url: 'https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX' },
  },
  // W22: optional voices with use terms (docs/offline-speech.md, "More Japanese voices").
  {
    id: 'ja-hi-fi-captain-medium-1',
    lang: 'ja',
    name: 'Hi-Fi-CAPTAIN',
    engine: 'piper-japanese',
    sampleRate: 22050,
    scales: { noise: 0.5, length: 1, noiseW: 0.333 },
    files: [
      { role: 'model', url: `${PIPER}/ja/ja_JP/hi_fi_captain/medium/ja_JP-hi_fi_captain-medium.onnx`, size: 76753841, sha256: '03353b7ccece261223ad74de482eb7fcc7477214eae481e4202350529082258c' },
      { role: 'config', url: `${PIPER}/ja/ja_JP/hi_fi_captain/medium/ja_JP-hi_fi_captain-medium.onnx.json`, size: 6057, sha256: 'e798dc33c968722517210bf9001330db7a0bf662dc55f68732663d1e46b3e3cb' },
    ],
    licence: { name: 'CC BY-NC-SA 4.0', url: 'https://creativecommons.org/licenses/by-nc-sa/4.0/' },
    source: { name: 'Piper voices (Hi-Fi-CAPTAIN corpus, NICT)', url: 'https://huggingface.co/rhasspy/piper-voices/blob/main/ja/ja_JP/hi_fi_captain/medium/MODEL_CARD' },
    terms: 'non-commercial',
    preferred: true,
    // Attribution for CC BY-NC-SA 4.0 §3(a)(1) and, for the base model, CC BY 4.0 §3(a)(1). The model card
    // names no copyright notice, so none is invented here. mitaii downloads the files unchanged.
    credit:
      'Voice “ja_JP-hi_fi_captain-medium” from the Piper voices (rhasspy/piper-voices), trained on the Hi-Fi-CAPTAIN corpus by the National Institute of Information and Communications Technology (NICT), licensed under CC BY-NC-SA 4.0. ' +
      'It was fine-tuned from a Piper voice trained on the Hi-Fi TTS dataset (E. Bakhturina, V. Lavrukhin, B. Ginsburg and Y. Zhang, 2021; reader Cori Samuel), licensed under CC BY 4.0. ' +
      'mitaii uses the voice unchanged. The voice and the speech it makes are offered as is, without warranties, for non-commercial use only.',
    creditLinks: [
      { name: 'Voice and model card', url: 'https://huggingface.co/rhasspy/piper-voices/tree/main/ja/ja_JP/hi_fi_captain/medium' },
      { name: 'Hi-Fi-CAPTAIN corpus (NICT)', url: 'https://ast-astrec.nict.go.jp/en/release/hi-fi-captain/' },
      { name: 'CC BY-NC-SA 4.0', url: 'https://creativecommons.org/licenses/by-nc-sa/4.0/' },
      { name: 'Hi-Fi TTS dataset', url: 'https://www.openslr.org/109/' },
      { name: 'CC BY 4.0', url: 'https://creativecommons.org/licenses/by/4.0/' },
    ],
    panelCredit: 'Hi-Fi-CAPTAIN corpus, NICT · CC BY-NC-SA 4.0 · non-commercial',
  },
  {
    id: 'ja-supertonic3-f1-1',
    lang: 'ja',
    name: 'Supertonic 3 (F1)',
    engine: 'supertonic',
    sampleRate: 44100,
    supertonic: { lang: 'ja', steps: 8 },
    files: supertonicFiles(),
    licence: SUPERTONIC_LICENCE,
    source: SUPERTONIC_SOURCE,
    terms: 'openrail-m',
    credit: 'Supertonic 3 by Supertone Inc.',
    panelCredit: 'Supertonic 3, Supertone Inc. · OpenRAIL-M',
  },
  {
    id: 'de-supertonic3-f1-1',
    lang: 'de',
    name: 'Supertonic 3 (F1)',
    engine: 'supertonic',
    sampleRate: 44100,
    supertonic: { lang: 'de', steps: 8 },
    files: supertonicFiles(),
    licence: SUPERTONIC_LICENCE,
    source: SUPERTONIC_SOURCE,
    terms: 'openrail-m',
    credit: 'Supertonic 3 by Supertone Inc.',
    panelCredit: 'Supertonic 3, Supertone Inc. · OpenRAIL-M',
  },
];

/** The voices offered: all of them, less the non-commercial ones when those are switched off. */
export function offeredVoices(offerNonCommercial: boolean = OFFER_NON_COMMERCIAL_VOICES): readonly VoiceInfo[] {
  return ALL_VOICES.filter((v) => offerNonCommercial || v.terms !== 'non-commercial');
}

export const VOICES: readonly VoiceInfo[] = offeredVoices();

/**
 * Hosts the voices are downloaded from: Hugging Face, which redirects each file to its CDN.
 * Asked for from a click in settings, like the language packs' host.
 */
export const VOICE_ORIGINS = ['https://huggingface.co/*', 'https://*.hf.co/*'];

/** The language's preselected voice: the one marked `preferred`, else the first listed. (`voices`: for tests.) */
export function voiceFor(lang: string, voices: readonly VoiceInfo[] = VOICES): VoiceInfo | undefined {
  const base = lang.toLowerCase().split(/[-_]/)[0];
  return voices.find((v) => v.lang === base && v.preferred) ?? voices.find((v) => v.lang === base);
}

/** Every voice offered for a language, preselected one first. */
export function voicesFor(lang: string, voices: readonly VoiceInfo[] = VOICES): VoiceInfo[] {
  const base = lang.toLowerCase().split(/[-_]/)[0];
  const first = voiceFor(lang, voices);
  return voices.filter((v) => v.lang === base).sort((a, b) => Number(b === first) - Number(a === first));
}

export function voiceById(id: string): VoiceInfo | undefined {
  return VOICES.find((v) => v.id === id);
}

/** Bytes to download for a voice. */
export function voiceSize(voice: VoiceInfo): number {
  return voice.files.reduce((sum, f) => sum + f.size, 0);
}
