/**
 * Media for flashcards. The full capture (mid-line frame, the line's audio clip, poster fallback)
 * is `LineCapture` in capture/line-capture.ts; `captureFrame` is the simple "frame showing now".
 */
import { isBlackImage } from './capture/frames.ts';

export { LineCapture, type AudioOutcome, type CaptureResult, type LineRange } from './capture/line-capture.ts';
export type { AudioClip } from './capture/clip.ts';

/**
 * Grab the frame a video is showing, as a JPEG data URL.
 *
 * Returns undefined when there is nothing usable: the video has no picture
 * yet, the browser refuses to read it (cross-origin media taints the canvas),
 * or the frame is black, which is what protected streams hand back.
 */
export function captureFrame(video: HTMLVideoElement, maxWidth = 640): string | undefined {
  if (!video.videoWidth || video.readyState < 2) return undefined;
  try {
    const scale = Math.min(1, maxWidth / video.videoWidth);
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(video.videoWidth * scale);
    canvas.height = Math.round(video.videoHeight * scale);
    const context = canvas.getContext('2d');
    if (!context) return undefined;
    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    if (isBlackImage(context, canvas.width, canvas.height)) return undefined;
    return canvas.toDataURL('image/jpeg', 0.82);
  } catch {
    return undefined;
  }
}
