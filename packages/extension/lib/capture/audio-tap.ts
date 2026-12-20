/**
 * Listens to a video element's sound while it plays and keeps the last ~40 seconds in a
 * `SampleRing`, so a mined line's audio is already there: nothing is replayed, paused or shown
 * (MINE-01, MINE-04, MINE-26).
 *
 * Two ways to tap the sound:
 *
 * - `stream` (default): `captureStream()` (Chromium) / `mozCaptureStream()` (Firefox) gives a copy of
 *   what the element plays, fed into an `AudioContext` that is not connected to the speakers. The
 *   video's own output is not touched, and a suspended `AudioContext` costs nothing but the
 *   recording. Works for `blob:` (Media Source) videos, which is how YouTube and hls.js-style players
 *   (aniworld, miruro...) play. Chromium refuses cross-origin media without CORS (Documented: W3C
 *   mediacapture-fromelement issue on Chrome's denial); Firefox feeds silence instead (Documented:
 *   Mozilla bug 1177793). Firefox silences the element only when every consumer of the captured
 *   stream is muted (Documented: bug 1563430 / 1541471); our consumer is an unmuted Web Audio source.
 * - `element`: `createMediaElementSource()` routes the element's sound through our graph, which then
 *   plays it to the speakers. This is permanent for the element and silences it while the
 *   `AudioContext` is suspended, so it is only connected once the context runs; cross-origin media
 *   without CORS gives silence. A fallback for players where `stream` stays silent.
 *
 * Samples are read with a `ScriptProcessorNode`: deprecated but supported by both browsers, and
 * unlike an `AudioWorklet` it needs no module URL, which page CSPs can block in content scripts.
 */
import { downmix } from './clip.ts';
import { SampleRing } from './ring.ts';
import { wallNow, type Timeline } from './timeline.ts';

export type TapState = 'idle' | 'waiting' | 'running' | 'suspended' | 'unavailable';
export type TapProblem = 'protected' | 'crossOrigin' | 'unsupported' | 'silent';

export interface AudioTapOptions {
  mode?: 'stream' | 'element';
  capacitySeconds?: number;
  /** For tests. */
  createContext?: () => AudioContext;
  now?: () => number;
  /**
   * How far (ms) the tapped sound runs ahead of the video's clock; see `soundLead`. Default: the
   * tap's own output latency in Chromium, 0 in Firefox.
   */
  leadMs?: number;
}

/**
 * How far ahead of `video.currentTime` the sound from `captureStream()` arrives, in milliseconds.
 *
 * Chromium copies the element's sound into the captured stream as its output device takes it,
 * while `currentTime` follows what is heard, one output latency later. Measured on Linux
 * (PipeWire) by packages/e2e/media.mjs, with a spoken line starting exactly at its subtitle:
 * the recording was 245–265 ms early in Chromium 159 (whose AudioContext reported 184–240 ms of
 * output latency plus 11 ms base latency) and 10 ms off in Firefox 162 (which reported 250 ms). So
 * Chromium's sound is stamped that much later, estimated from the tap's own context; Firefox's is
 * left alone.
 */
export function soundLead(context: Pick<AudioContext, 'baseLatency' | 'outputLatency'> | undefined, firefox: boolean): number {
  if (firefox || !context) return 0;
  const seconds = (Number(context.outputLatency) || 0) + (Number(context.baseLatency) || 0);
  return Math.max(0, Math.min(1000, seconds * 1000));
}

const IS_FIREFOX = Boolean(import.meta.env?.FIREFOX);

interface CapturableVideo extends HTMLVideoElement {
  captureStream?: () => MediaStream;
  mozCaptureStream?: () => MediaStream;
}

/** True when the video is protected by EME (Netflix, Disney+, Prime...): its sound cannot be tapped in the page. */
export function isProtected(video: HTMLVideoElement): boolean {
  try {
    return Boolean((video as HTMLVideoElement & { mediaKeys?: unknown }).mediaKeys);
  } catch {
    return false;
  }
}

export class AudioTap {
  state: TapState = 'idle';
  problem: TapProblem | undefined;
  ring: SampleRing | undefined;
  private context: AudioContext | undefined;
  private stream: MediaStream | undefined;
  private source: AudioNode | undefined;
  private processor: ScriptProcessorNode | undefined;
  private mute: GainNode | undefined;
  /** W51 (MINE-09): the tapped sound as a stream, made when a video clip first asks for it. */
  private output: MediaStreamAudioDestinationNode | undefined;
  private readonly mode: 'stream' | 'element';
  private readonly now: () => number;
  /** Wall time since which only silence arrived while the video played. */
  private silentSince: number | undefined;
  private heardSound = false;
  private readonly onTracks = () => this.connectStream();

  constructor(
    private readonly video: HTMLVideoElement,
    private readonly timeline: Timeline,
    private readonly options: AudioTapOptions = {},
  ) {
    this.mode = options.mode ?? 'stream';
    this.now = options.now ?? wallNow;
  }

  /** Starts listening; call again after a user gesture if the state is `suspended`. */
  async start(): Promise<void> {
    if (this.state === 'running' || this.state === 'unavailable') return;
    if (isProtected(this.video)) return this.fail('protected');
    if (!this.context) {
      const Context = globalThis.AudioContext as typeof AudioContext | undefined;
      if (!this.options.createContext && !Context) return this.fail('unsupported');
      try {
        this.context = this.options.createContext?.() ?? new Context!();
      } catch {
        return this.fail('unsupported');
      }
      this.ring = new SampleRing(this.context.sampleRate, this.options.capacitySeconds ?? 40);
      this.processor = this.context.createScriptProcessor(4096, 2, 1);
      this.processor.onaudioprocess = (event) => this.onAudio(event);
      // The processor only runs while connected onwards; a silent gain keeps it off the speakers.
      this.mute = this.context.createGain();
      this.mute.gain.value = 0;
      this.processor.connect(this.mute);
      this.mute.connect(this.context.destination);
    }
    if (this.context.state !== 'running') await this.context.resume().catch(() => {});
    if (this.context.state !== 'running') {
      this.state = 'suspended';
      return;
    }
    if (this.mode === 'element') this.connectElement();
    else this.connectStream();
  }

  /**
   * W51 (MINE-09): the tapped sound as a track, for recording a short video clip with it. Taken from this
   * tap's own graph, so Firefox never gets a second capture of the element (which could mute it).
   */
  outputTrack(): MediaStreamTrack | undefined {
    if (this.state !== 'running' || !this.context || !this.source) return undefined;
    if (!this.output) {
      try {
        this.output = this.context.createMediaStreamDestination();
        this.source.connect(this.output);
      } catch {
        this.output = undefined;
        return undefined;
      }
    }
    return this.output.stream.getAudioTracks()[0];
  }

  /** How much of the recent past was silent while playing: a sign the tap gets no real sound. */
  get silent(): boolean {
    return this.problem === 'silent' || (!this.heardSound && this.silentSince !== undefined && this.now() - this.silentSince > 3000);
  }

  dispose(): void {
    this.stream?.removeEventListener('addtrack', this.onTracks);
    this.stream?.removeEventListener('removetrack', this.onTracks);
    if (this.processor) this.processor.onaudioprocess = null;
    // In `element` mode the element's sound goes through this context: keep it running.
    if (this.mode !== 'element') void this.context?.close().catch(() => {});
    this.ring?.clear();
    this.state = 'idle';
  }

  private fail(problem: TapProblem): void {
    this.problem = problem;
    this.state = 'unavailable';
  }

  private connectStream(): void {
    const context = this.context;
    if (!context || !this.processor) return;
    if (!this.stream) {
      const video = this.video as CapturableVideo;
      const capture = video.captureStream ?? video.mozCaptureStream;
      if (!capture) return this.fail('unsupported');
      try {
        this.stream = capture.call(video);
      } catch (error) {
        return this.fail(error instanceof DOMException && /security|cross|origin/i.test(`${error.name} ${error.message}`) ? 'crossOrigin' : 'unsupported');
      }
      this.stream.addEventListener('addtrack', this.onTracks);
      this.stream.addEventListener('removetrack', this.onTracks);
    }
    const tracks = this.stream.getAudioTracks().filter((t) => t.readyState === 'live');
    this.source?.disconnect();
    this.source = undefined;
    if (!tracks.length) {
      this.state = 'waiting'; // no sound yet: `addtrack` reconnects
      return;
    }
    try {
      // The newest track: players switching source (an ad, the next episode) add a track.
      this.source = context.createMediaStreamSource(new MediaStream([tracks[tracks.length - 1]!]));
      this.source.connect(this.processor);
      if (this.output) this.source.connect(this.output); // W51: a clip being recorded keeps its sound
      this.state = 'running';
    } catch {
      this.fail('unsupported');
    }
  }

  private connectElement(): void {
    const context = this.context;
    if (!context || !this.processor || this.source) return;
    try {
      const source = context.createMediaElementSource(this.video);
      source.connect(context.destination);
      source.connect(this.processor);
      this.source = source;
      this.state = 'running';
    } catch {
      // Another script (the site's own player) already owns the element's sound.
      this.fail('unsupported');
    }
  }

  private onAudio(event: AudioProcessingEvent): void {
    const wall = this.now();
    const video = this.video;
    const playing = !video.paused && !video.seeking && video.readyState > 2;
    this.timeline.observe(wall, video.currentTime * 1000, video.playbackRate, playing);
    if (!playing || !this.ring) return;
    const input = event.inputBuffer;
    const channels: Float32Array[] = [];
    for (let c = 0; c < input.numberOfChannels; c++) channels.push(input.getChannelData(c));
    const mono = downmix(channels);
    let loud = false;
    for (let i = 0; i < mono.length; i += 16) if (Math.abs(mono[i]!) > 1e-4) {
      loud = true;
      break;
    }
    if (loud) {
      this.heardSound = true;
      this.silentSince = undefined;
    } else {
      this.silentSince ??= wall;
    }
    this.ring.push(mono, wall + (this.options.leadMs ?? soundLead(this.context, IS_FIREFOX)));
  }
}
