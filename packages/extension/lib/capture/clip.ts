/**
 * Turning a recording of a line into a card's audio clip: find the speech (MINE-04), add a little
 * padding, even out loudness across cards (MINE-19), keep a margin either side so the clip can be
 * nudged later, and encode it.
 *
 * Everything here is plain computation on mono samples, so it runs wherever the recording is: the
 * page's content script (the video element's sound) or the offscreen document (a tab's sound).
 */
import type { SpeechSpan } from '@mitaii/engine';

/** A card's sound, as stored with its scene (see store.ts). Times are milliseconds in the recording. */
export interface AudioClip {
  /** The encoded recording, as a data URL (Ogg/Opus, WebM/Opus or WAV). */
  data: string;
  mime: string;
  /** Length of the whole stored recording; it runs `marginMs` past the clip on both sides where audio was available. */
  durationMs: number;
  /** The part played on the card. */
  clipStartMs: number;
  clipEndMs: number;
  /** Where the subtitle line falls in the recording. */
  lineStartMs: number;
  lineEndMs: number;
  /** Whether speech was found and used to place the clip; false means subtitle timing plus padding. */
  speech: boolean;
  /** Gain already applied to the samples, in dB, and the loudness measured before it (LUFS). */
  gainDb: number;
  loudness: number;
  /** Speed the video played at while recording; 1 is normal. */
  playbackRate: number;
  /** Where the sound came from: the video element, or the whole tab (protected sites); W51 (MINE-16): `voice`, an installed voice reading a sentence from the reader. */
  origin: 'element' | 'tab' | 'voice';
  /** W51 (MINE-16): the voice's name, and the credit its licence asks for, when `origin` is `voice`. */
  voice?: string;
  credit?: string;
}

export interface ClipOptions {
  /** Silence kept before the first and after the last word. */
  padBeforeMs?: number;
  padAfterMs?: number;
  /** How far speech may start before / end after the subtitle line and still count as the line's. */
  reachMs?: number;
  /** Extra recording kept either side of the clip for adjusting it later. */
  marginMs?: number;
  /** Loudness every clip is brought to, LUFS; `null` keeps the recording's own level. */
  targetLufs?: number | null;
}

export const CLIP_DEFAULTS: Required<ClipOptions> = { padBeforeMs: 150, padAfterMs: 250, reachMs: 400, marginMs: 1000, targetLufs: -20 };

// ---------------------------------------------------------------- sample helpers

export function downmix(channels: Float32Array[]): Float32Array {
  if (channels.length === 1) return channels[0]!.slice();
  const length = channels[0]?.length ?? 0;
  const out = new Float32Array(length);
  for (const channel of channels) for (let i = 0; i < length; i++) out[i]! += channel[i]! / channels.length;
  return out;
}

/** Linear-interpolation resampling: enough for speech moving between 44.1, 48 and 16 kHz. */
export function resample(samples: Float32Array, from: number, to: number): Float32Array {
  if (from === to) return samples;
  const length = Math.max(1, Math.round((samples.length * to) / from));
  const out = new Float32Array(length);
  const step = from / to;
  if (to < from) {
    // Average the input samples each output sample stands for, to keep aliasing down.
    for (let i = 0; i < length; i++) {
      const a = Math.floor(i * step);
      const b = Math.max(a + 1, Math.min(samples.length, Math.floor((i + 1) * step)));
      let sum = 0;
      for (let j = a; j < b; j++) sum += samples[j] ?? 0;
      out[i] = sum / (b - a);
    }
    return out;
  }
  for (let i = 0; i < length; i++) {
    const x = i * step;
    const j = Math.floor(x);
    const frac = x - j;
    const a = samples[j] ?? 0;
    const b = samples[j + 1] ?? a;
    out[i] = a + (b - a) * frac;
  }
  return out;
}

/** Joins pieces of a recording, with a short fade at each join so it does not click. */
export function joinPieces(pieces: Float32Array[], sampleRate: number, fadeMs = 5): Float32Array {
  const length = pieces.reduce((n, p) => n + p.length, 0);
  const out = new Float32Array(length);
  const fade = Math.round((fadeMs * sampleRate) / 1000);
  let at = 0;
  pieces.forEach((piece, index) => {
    const copy = piece.slice();
    const n = Math.min(fade, Math.floor(copy.length / 2));
    for (let i = 0; i < n; i++) {
      const g = i / n;
      if (index > 0) copy[i]! *= g;
      if (index < pieces.length - 1) copy[copy.length - 1 - i]! *= g;
    }
    out.set(copy, at);
    at += copy.length;
  });
  return out;
}

export function peak(samples: Float32Array): number {
  let max = 0;
  for (const s of samples) max = Math.max(max, Math.abs(s));
  return max;
}

export function isSilent(samples: Float32Array, threshold = 1e-4): boolean {
  return peak(samples) < threshold;
}

// ---------------------------------------------------------------- loudness (ITU-R BS.1770)

type Biquad = { b: [number, number, number]; a: [number, number] };

/** The two K-weighting filters of BS.1770 at any sample rate (coefficients as derived in libebur128). */
function kWeighting(rate: number): [Biquad, Biquad] {
  let f0 = 1681.974450955533;
  const G = 3.999843853973347;
  let Q = 0.7071752369554196;
  let K = Math.tan((Math.PI * f0) / rate);
  const Vh = 10 ** (G / 20);
  const Vb = Vh ** 0.4996667741545416;
  let a0 = 1 + K / Q + K * K;
  const shelf: Biquad = {
    b: [(Vh + (Vb * K) / Q + K * K) / a0, (2 * (K * K - Vh)) / a0, (Vh - (Vb * K) / Q + K * K) / a0],
    a: [(2 * (K * K - 1)) / a0, (1 - K / Q + K * K) / a0],
  };
  f0 = 38.13547087602444;
  Q = 0.5003270373238773;
  K = Math.tan((Math.PI * f0) / rate);
  a0 = 1 + K / Q + K * K;
  const highPass: Biquad = { b: [1, -2, 1], a: [(2 * (K * K - 1)) / a0, (1 - K / Q + K * K) / a0] };
  return [shelf, highPass];
}

function filter(samples: Float32Array, { b, a }: Biquad): Float32Array {
  const out = new Float32Array(samples.length);
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  for (let i = 0; i < samples.length; i++) {
    const x = samples[i]!;
    const y = b[0] * x + b[1] * x1 + b[2] * x2 - a[0] * y1 - a[1] * y2;
    x2 = x1;
    x1 = x;
    y2 = y1;
    y1 = y;
    out[i] = y;
  }
  return out;
}

/**
 * Integrated loudness of mono audio in LUFS: K-weighted, 400 ms blocks overlapping by 75 %, the
 * absolute gate at -70 LUFS and the relative gate 10 LU below. A clip shorter than one block is
 * measured whole. `-Infinity` for silence.
 */
export function loudness(samples: Float32Array, sampleRate: number): number {
  const [shelf, highPass] = kWeighting(sampleRate);
  const weighted = filter(filter(samples, shelf), highPass);
  const block = Math.round(0.4 * sampleRate);
  const hop = Math.round(0.1 * sampleRate);
  const powers: number[] = [];
  const meanSquare = (from: number, to: number) => {
    let sum = 0;
    for (let i = from; i < to; i++) sum += weighted[i]! * weighted[i]!;
    return sum / Math.max(1, to - from);
  };
  if (weighted.length < block) powers.push(meanSquare(0, weighted.length));
  else for (let at = 0; at + block <= weighted.length; at += hop) powers.push(meanSquare(at, at + block));
  const lufs = (power: number) => -0.691 + 10 * Math.log10(power);
  const absolute = powers.filter((p) => lufs(p) > -70);
  if (!absolute.length) return -Infinity;
  const relativeGate = lufs(absolute.reduce((s, p) => s + p, 0) / absolute.length) - 10;
  const gated = absolute.filter((p) => lufs(p) > relativeGate);
  return lufs(gated.reduce((s, p) => s + p, 0) / gated.length);
}

/**
 * Gain in dB that brings `measured` LUFS to `target`, limited so the loudest sample stays below
 * -1 dBFS and the change stays within ±20 dB (a near-silent clip is not blown up into noise).
 */
export function normalisingGain(measured: number, samplePeak: number, target: number, ceilingDb = -1, limitDb = 20): number {
  if (!Number.isFinite(measured) || samplePeak <= 0) return 0;
  let gain = target - measured;
  const headroom = ceilingDb - 20 * Math.log10(samplePeak);
  gain = Math.min(gain, headroom, limitDb);
  return Math.max(gain, -limitDb);
}

export function applyGain(samples: Float32Array, gainDb: number): Float32Array {
  if (!gainDb) return samples;
  const g = 10 ** (gainDb / 20);
  const out = new Float32Array(samples.length);
  for (let i = 0; i < samples.length; i++) out[i] = Math.max(-1, Math.min(1, samples[i]! * g));
  return out;
}

// ---------------------------------------------------------------- placing the clip

/**
 * Where the clip should start and end in the recording: from the first to the last speech that
 * overlaps the subtitle line (allowing it to start or end up to `reachMs` outside the line), plus
 * padding. Speech running on far beyond the line (the next line said without a pause) is cut at
 * the reach. Without speech, the line's own timing plus padding.
 */
export function placeClip(
  line: { startMs: number; endMs: number },
  spans: SpeechSpan[],
  durationMs: number,
  options: ClipOptions = {},
): { startMs: number; endMs: number; speech: boolean } {
  const { padBeforeMs, padAfterMs, reachMs } = { ...CLIP_DEFAULTS, ...options };
  const lo = line.startMs - reachMs;
  const hi = line.endMs + reachMs;
  const inside = spans.filter((s) => s.endMs > lo && s.startMs < hi && s.endMs - s.startMs >= 80);
  const clamp = (ms: number) => Math.max(0, Math.min(durationMs, ms));
  if (!inside.length) return { startMs: clamp(line.startMs - padBeforeMs), endMs: clamp(line.endMs + padAfterMs), speech: false };
  const first = Math.max(lo, Math.min(...inside.map((s) => s.startMs)));
  const last = Math.min(hi, Math.max(...inside.map((s) => s.endMs)));
  return { startMs: clamp(first - padBeforeMs), endMs: clamp(last + padAfterMs), speech: true };
}

// ---------------------------------------------------------------- building a clip

/** A recording of (at least) one subtitle line, with where the line falls in it. */
export interface Recording {
  samples: Float32Array;
  sampleRate: number;
  lineStartMs: number;
  lineEndMs: number;
  playbackRate: number;
  origin: AudioClip['origin'];
}

export interface ClipTools {
  /** Speech in mono samples; usually the engine's `detectSpeech` (run in the background). */
  detectSpeech?: (samples: Float32Array, sampleRate: number) => Promise<SpeechSpan[]>;
  encode: (samples: Float32Array, sampleRate: number) => Promise<{ data: string; mime: string }>;
}

export async function buildClip(recording: Recording, tools: ClipTools, options: ClipOptions = {}): Promise<AudioClip | undefined> {
  const settings = { ...CLIP_DEFAULTS, ...options };
  const { samples, sampleRate } = recording;
  if (!samples.length || isSilent(samples)) return undefined;
  const msToIndex = (ms: number) => Math.max(0, Math.min(samples.length, Math.round((ms * sampleRate) / 1000)));
  const durationMs = (samples.length / sampleRate) * 1000;

  let spans: SpeechSpan[] = [];
  if (tools.detectSpeech) {
    const found = await tools.detectSpeech(samples, sampleRate).catch(() => []);
    if (Array.isArray(found)) spans = found;
  }
  const placed = placeClip({ startMs: recording.lineStartMs, endMs: recording.lineEndMs }, spans, durationMs, settings);

  // Keep a margin either side for adjusting later; times are re-based on the kept part.
  const keepFrom = Math.max(0, placed.startMs - settings.marginMs);
  const keepTo = Math.min(durationMs, placed.endMs + settings.marginMs);
  const kept = samples.subarray(msToIndex(keepFrom), msToIndex(keepTo));

  // Loudness is measured on the clip itself, not the margins (music before a line would skew it).
  const clipped = samples.subarray(msToIndex(placed.startMs), msToIndex(placed.endMs));
  const measured = loudness(clipped, sampleRate);
  const gainDb = settings.targetLufs == null ? 0 : normalisingGain(measured, peak(kept), settings.targetLufs);
  const encoded = await tools.encode(applyGain(kept, gainDb), sampleRate);

  const round = (ms: number) => Math.round(ms);
  return {
    data: encoded.data,
    mime: encoded.mime,
    durationMs: round(keepTo - keepFrom),
    clipStartMs: round(placed.startMs - keepFrom),
    clipEndMs: round(placed.endMs - keepFrom),
    lineStartMs: round(recording.lineStartMs - keepFrom),
    lineEndMs: round(recording.lineEndMs - keepFrom),
    speech: placed.speech,
    gainDb: Math.round(gainDb * 10) / 10,
    loudness: Number.isFinite(measured) ? Math.round(measured * 10) / 10 : -70,
    playbackRate: recording.playbackRate,
    origin: recording.origin,
  };
}

/** A clip's play range moved by the learner, kept inside the stored recording and at least 200 ms long. */
export function adjustRange(clip: Pick<AudioClip, 'durationMs'>, startMs: number, endMs: number): { clipStartMs: number; clipEndMs: number } {
  const start = Math.max(0, Math.min(clip.durationMs - 200, Math.round(startMs)));
  const end = Math.max(start + 200, Math.min(clip.durationMs, Math.round(endMs)));
  return { clipStartMs: start, clipEndMs: end };
}
