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
  | 'kokoro';

export type VoiceFileRole = 'model' | 'config' | 'style';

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
}

const PIPER = 'https://huggingface.co/rhasspy/piper-voices/resolve/58a8b9408e89ae616f72cdef2df05ebce43aa58d';
const KOKORO = 'https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/1939ad2a8e416c0acfeecc08a694d14ef25f2231';

export const VOICES: readonly VoiceInfo[] = [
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
];

/**
 * Hosts the voices are downloaded from: Hugging Face, which redirects each file to its CDN.
 * Asked for from a click in settings, like the language packs' host.
 */
export const VOICE_ORIGINS = ['https://huggingface.co/*', 'https://*.hf.co/*'];

export function voiceFor(lang: string): VoiceInfo | undefined {
  const base = lang.toLowerCase().split(/[-_]/)[0];
  return VOICES.find((v) => v.lang === base);
}

export function voiceById(id: string): VoiceInfo | undefined {
  return VOICES.find((v) => v.id === id);
}

/** Bytes to download for a voice. */
export function voiceSize(voice: VoiceInfo): number {
  return voice.files.reduce((sum, f) => sum + f.size, 0);
}
