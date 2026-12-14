/**
 * The offscreen document's side of tab-sound recording (see tab-audio.ts): keeps the last minute
 * of the tab's sound in a buffer, plays it back (capturing mutes the tab), and builds clips for the
 * wall-clock pieces the page's timeline names.
 */
import { buildClip, downmix, type AudioClip, type ClipTools } from './clip.ts';
import type { OffscreenMessage, TabClipRequest } from './messages.ts';
import { cutRecording } from './recording.ts';
import { SampleRing } from './ring.ts';
import { wallNow } from './timeline.ts';

export interface TabRecorderDeps {
  getUserMedia: (constraints: MediaStreamConstraints) => Promise<MediaStream>;
  createContext: () => AudioContext;
  tools: ClipTools;
  now?: () => number;
}

export class TabRecorder {
  tabId: number | undefined;
  ring: SampleRing | undefined;
  private stream: MediaStream | undefined;
  private context: AudioContext | undefined;
  private readonly now: () => number;

  constructor(private readonly deps: TabRecorderDeps) {
    this.now = deps.now ?? wallNow;
  }

  async start(streamId: string, tabId: number): Promise<void> {
    this.stop();
    const stream = await this.deps.getUserMedia({
      audio: { mandatory: { chromeMediaSource: 'tab', chromeMediaSourceId: streamId } } as MediaTrackConstraints,
      video: false,
    });
    const context = this.deps.createContext();
    const source = context.createMediaStreamSource(stream);
    // Capturing a tab mutes it: play it back so the learner still hears it.
    source.connect(context.destination);
    const ring = new SampleRing(context.sampleRate, 60);
    const processor = context.createScriptProcessor(4096, 2, 1);
    processor.onaudioprocess = (event) => {
      const channels: Float32Array[] = [];
      for (let c = 0; c < event.inputBuffer.numberOfChannels; c++) channels.push(event.inputBuffer.getChannelData(c));
      ring.push(downmix(channels), this.now());
    };
    const mute = context.createGain();
    mute.gain.value = 0;
    source.connect(processor);
    processor.connect(mute);
    mute.connect(context.destination);
    for (const track of stream.getAudioTracks()) track.addEventListener('ended', () => this.tabId === tabId && this.stop());
    Object.assign(this, { stream, context, ring, tabId });
  }

  stop(): void {
    for (const track of this.stream?.getTracks() ?? []) track.stop();
    void this.context?.close().catch(() => {});
    this.stream = undefined;
    this.context = undefined;
    this.ring = undefined;
    this.tabId = undefined;
  }

  async clip(tabId: number, request: TabClipRequest): Promise<AudioClip | null> {
    if (tabId !== this.tabId || !this.ring) return null;
    const { recording, covered } = cutRecording(this.ring, request.pieces, request, 'tab');
    if (!recording || covered < 0.8) return null;
    return (await buildClip(recording, this.deps.tools, request.options)) ?? null;
  }

  /** Answers an offscreen message; undefined for messages that are not ours. */
  handle(message: OffscreenMessage): Promise<unknown> | undefined {
    switch (message.type) {
      case 'captureOffscreen:start':
        return this.start(message.streamId, message.tabId).then(() => null);
      case 'captureOffscreen:stop':
        if (message.tabId == null || message.tabId === this.tabId) this.stop();
        return Promise.resolve(null);
      case 'captureOffscreen:status':
        return Promise.resolve({ tabId: this.tabId });
      case 'captureOffscreen:clip':
        return this.clip(message.tabId, message);
      default:
        return undefined;
    }
  }
}
