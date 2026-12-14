/**
 * Plays the built-in voice's sound in the page that asked (a video site's content script, or an
 * extension page), through Web Audio: unlike an `<audio>` element with a data: address, a site's
 * content security policy cannot block it.
 */
import { base64ToFloat } from './pcm.ts';

let context: AudioContext | undefined;
let current: AudioBufferSourceNode | undefined;

/**
 * The page's audio context, created and resumed now. Call it at the start of a click handler, before
 * anything is awaited, so the browser counts the click as permission to play sound.
 */
export function primeAudio(): AudioContext | undefined {
  try {
    const Ctor = globalThis.AudioContext ?? (globalThis as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return undefined;
    context ??= new Ctor();
    if (context.state === 'suspended') void context.resume().catch(() => {});
    return context;
  } catch {
    return undefined;
  }
}

/** Stops the built-in voice if it is speaking. */
export function stopBuiltIn(): void {
  try {
    current?.stop();
  } catch {
    // already stopped
  }
  current = undefined;
}

/** Plays mono 16-bit base64 samples; resolves once playback started. */
export async function playSamples(audio: string, sampleRate: number): Promise<void> {
  const ctx = primeAudio();
  if (!ctx) throw new Error('this page cannot play sound');
  const samples = base64ToFloat(audio);
  const buffer = ctx.createBuffer(1, Math.max(1, samples.length), sampleRate);
  try {
    buffer.copyToChannel(samples as Float32Array<ArrayBuffer>, 0);
  } catch {
    // A content script's array handed to the page's audio buffer (Firefox): copy sample by sample.
    const channel = buffer.getChannelData(0);
    for (let i = 0; i < samples.length; i++) channel[i] = samples[i]!;
  }
  stopBuiltIn();
  const source = ctx.createBufferSource();
  source.buffer = buffer;
  source.connect(ctx.destination);
  current = source;
  source.onended = () => {
    if (current === source) current = undefined;
  };
  if (ctx.state === 'suspended') await ctx.resume().catch(() => {});
  source.start();
}
