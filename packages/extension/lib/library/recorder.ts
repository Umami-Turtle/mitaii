/**
 * LISTEN-05 (W64): the learner's own voice after a line. Recorded with the microphone in the page and kept
 * only in its memory: nothing is sent or stored, and it is gone with the next recording or when the page
 * closes, unless the learner saves it as a file. The microphone is let go as soon as a recording ends.
 */
export interface Recording {
  blob: Blob;
  /** An address in this page's memory (`dropRecording` lets it go). */
  url: string;
  extension: 'ogg' | 'webm' | 'm4a';
}

export type RecordProblem = 'denied' | 'none' | 'failed';
export class RecordError extends Error {
  constructor(readonly problem: RecordProblem) {
    super(problem);
  }
}

/** How long to listen for a line of this length: slower speech and a moment to begin. **Assumed.** */
export const recordFor = (lineMs: number) => Math.min(20_000, Math.max(4000, Math.round(lineMs * 2 + 1500)));

const extensionOf = (type: string): Recording['extension'] => (type.includes('ogg') ? 'ogg' : type.includes('mp4') ? 'm4a' : 'webm');

export interface Recorder {
  done: Promise<Recording>;
  stop: () => void;
}

/** Records until `stop` or for `maxMs`; resolves once the microphone is listening. */
export async function record(maxMs: number, media: Pick<MediaDevices, 'getUserMedia'> | undefined = globalThis.navigator?.mediaDevices): Promise<Recorder> {
  if (!media?.getUserMedia || typeof MediaRecorder === 'undefined') throw new RecordError('failed');
  let stream: MediaStream;
  try {
    stream = await media.getUserMedia({ audio: true });
  } catch (error) {
    const name = (error as DOMException).name;
    throw new RecordError(name === 'NotAllowedError' || name === 'SecurityError' ? 'denied' : name === 'NotFoundError' ? 'none' : 'failed');
  }
  const release = () => stream.getTracks().forEach((track) => track.stop());
  try {
    const recorder = new MediaRecorder(stream);
    const parts: Blob[] = [];
    recorder.ondataavailable = (e) => e.data.size && parts.push(e.data);
    const stop = () => recorder.state !== 'inactive' && recorder.stop();
    const timer = setTimeout(stop, maxMs);
    const done = new Promise<Recording>((resolve, reject) => {
      recorder.onstop = () => {
        clearTimeout(timer);
        release();
        const type = recorder.mimeType || parts[0]?.type || 'audio/webm';
        const blob = new Blob(parts, { type });
        if (!blob.size) return reject(new RecordError('failed'));
        resolve({ blob, url: URL.createObjectURL(blob), extension: extensionOf(type) });
      };
      recorder.onerror = () => {
        clearTimeout(timer);
        release();
        reject(new RecordError('failed'));
      };
    });
    recorder.start();
    return { done, stop };
  } catch {
    release();
    throw new RecordError('failed');
  }
}

export function dropRecording(recording: Recording | undefined): void {
  if (recording) URL.revokeObjectURL(recording.url);
}
