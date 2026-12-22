// @vitest-environment jsdom
/** W63 (SUB-68): the video chosen on a page with several is found again when the page changed a little. */
import { describe, expect, it, vi } from 'vitest';

const store: Record<string, unknown> = {};
vi.mock('wxt/browser', () => ({ browser: { storage: { local: { get: async (k: string) => ({ [k]: store[k] }), set: async (v: object) => void Object.assign(store, structuredClone(v)) } } } }));
const { chosenVideo, printOf, recognise, rememberVideo, VIDEO_CHOICES_KEY } = await import('../lib/adapters/video-memory.ts');

function page(html: string, durations: Record<string, number> = {}): HTMLVideoElement[] {
  document.body.innerHTML = html;
  const videos = [...document.querySelectorAll('video')];
  for (const v of videos) Object.defineProperty(v, 'duration', { value: durations[v.dataset.d ?? ''] ?? NaN });
  return videos;
}
const find = (chosen: HTMLVideoElement[], n: number, now: () => HTMLVideoElement[]) => {
  const print = printOf(chosen[n]!, chosen);
  const videos = now();
  return videos.indexOf(recognise(print, videos, (v) => printOf(v, videos))!);
};

describe('the video chosen on a page', () => {
  const lessons = '<h2>One</h2><div class="lesson"><video src="/a.mp4?sig=1"></video></div><h2>Two</h2><div class="lesson"><video src="/b.mp4?sig=1"></video></div>';

  it('is found by its file, whatever its signed address and place', () => {
    const now = () => page('<h2>New</h2><div class="lesson"><video src="/new.mp4"></video></div>' + lessons.replaceAll('sig=1', 'sig=2'));
    expect(find(page(lessons), 1, now)).toBe(2);
  });

  it('is found without an address (streams), by length and heading', () => {
    const html = (first: string) => `${first}<h2>One</h2><div><video src="blob:x" data-d="a"></video></div><h2>Two</h2><div><video src="blob:y" data-d="b"></video></div>`;
    const durations = { a: 600, b: 1200, ad: 15 };
    expect(find(page(html(''), durations), 1, () => page(html('<div><video data-d="ad" src="blob:z"></video></div>'), durations))).toBe(2);
  });

  it('is found by its place when the videos are alike in all else', () => {
    const same = '<div><video src="/v.mp4"></video><video src="/v.mp4"></video></div>';
    expect(find(page(same), 1, () => page(same))).toBe(1);
  });

  it('is not guessed when the page is another one', () => {
    expect(find(page(lessons), 1, () => page('<h2>X</h2><p><video src="/x.mp4"></video></p><h2>Y</h2><p><video src="/y.mp4"></video></p>'))).toBe(-1);
  });

  it('does not take made-up names for clues', () => {
    const videos = page('<div id="player-48213" class="css-1ab2 box"><video id="v83920184"></video></div>');
    expect(printOf(videos[0]!, videos)).toMatchObject({ path: 'div.box' });
    expect(printOf(videos[0]!, videos).id).toBeUndefined();
  });

  it('is kept per page, the oldest going first', async () => {
    const print = { index: 1, count: 2 };
    for (let i = 0; i < 302; i++) await rememberVideo(print, `site/${i}`, i);
    expect(Object.keys(store[VIDEO_CHOICES_KEY] as object)).toHaveLength(300);
    expect(await chosenVideo('site/301')).toEqual(print);
    expect(await chosenVideo('site/0')).toBeUndefined();
  });
});
