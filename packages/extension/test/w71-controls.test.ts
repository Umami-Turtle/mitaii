// @vitest-environment jsdom
// W71: the line stays above the player's own controls while they show, and the hard parts are drawn once.
import { afterEach, describe, expect, it } from 'vitest';
import { ControlsWatch } from '../lib/overlay/controls.ts';

const place = (el: Element, left: number, top: number, width: number, height: number) => {
  el.getBoundingClientRect = () => ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON() {} }) as DOMRect;
};
const box = { left: 0, top: 0, width: 960, height: 540, right: 960, bottom: 540, x: 0, y: 0, toJSON() {} } as DOMRect;

/** A player of 960×540 whose part `.bar` is where `at` says. */
function player(html: string, parts: Record<string, [number, number, number, number]>) {
  document.body.innerHTML = `<main><div class="player"><video></video>${html}</div></main>`;
  const video = document.querySelector('video')!;
  place(video, 0, 0, 960, 540);
  for (const [name, at] of Object.entries(parts)) place(document.querySelector(name)!, ...at);
  return { video, watch: new ControlsWatch(video) };
}
afterEach(() => document.body.replaceChildren());

describe('controls under the line', () => {
  it('keeps clear of a known player’s controls while they show', () => {
    const { watch } = player('<div class="vjs-control-bar"></div>', { '.vjs-control-bar': [0, 460, 960, 80] });
    expect(watch.clear(box, 0, 0)).toBe(86);
    const bar = document.querySelector<HTMLElement>('.vjs-control-bar')!;
    bar.checkVisibility = () => false; // faded out
    expect(watch.clear(box, 10, 0)).toBe(0);
  });

  it('counts the room inside the controls, not their empty padding', () => {
    const { watch } = player('<div class="vjs-control-bar" style="padding-top: 50px"></div>', { '.vjs-control-bar': [0, 410, 960, 130] });
    expect(watch.clear(box, 0, 0)).toBe(86);
  });

  it('goes by the progress bar on a player it does not know', () => {
    const { watch } = player('<div class="x"><input type="range" class="seek"><input type="range" class="volume"></div>', { '.seek': [20, 480, 900, 10], '.volume': [20, 300, 80, 10] });
    expect(watch.clear(box, 0, 0)).toBe(66);
  });

  it('leaves the line alone for a layer over the picture, another player’s bar or no controls', () => {
    expect(player('<div class="vjs-control-bar"></div>', { '.vjs-control-bar': [0, 0, 960, 540] }).watch.clear(box, 0, 0)).toBe(0);
    expect(player('<div></div>', {}).watch.clear(box, 0, 0)).toBe(0);
    const { watch } = player('<div class="vjs-control-bar"></div>', { '.vjs-control-bar': [0, 500, 960, 40] });
    document.querySelector('.player')!.append(document.createElement('video'));
    expect(watch.clear(box, 0, 0)).toBe(0);
  });

  it('looks beside the video for known controls when the player fills the window, as Jellyfin does', () => {
    [window.innerWidth, window.innerHeight] = [960, 540];
    document.body.innerHTML = '<div class="videoPlayerContainer"><video></video></div><div class="videoOsdBottom"><div class="osdControls"></div></div>';
    const video = document.querySelector('video')!;
    place(video, 0, 0, 960, 540);
    place(document.querySelector('.osdControls')!, 0, 450, 960, 80);
    expect(new ControlsWatch(video).clear(box, 0, 0)).toBe(96);
    place(video, 0, 0, 480, 270); // a video in a page: what is elsewhere is not its own
    expect(new ControlsWatch(video).clear(box, 0, 0)).toBe(0);
  });

  it('finds controls built after the video', () => {
    const { watch } = player('<div class="later"></div>', {});
    expect(watch.clear(box, 0, 0)).toBe(0);
    const late = document.querySelector('.later')!;
    late.className = 'vjs-control-bar';
    place(late, 0, 500, 960, 40);
    expect(watch.clear(box, 2500, 0)).toBe(46);
  });

  it('leaves room for the browser’s own controls while they show', () => {
    const { video, watch } = player('', {});
    video.controls = true;
    expect(watch.clear(box, 0, 0)).toBeGreaterThan(40); // paused
    Object.defineProperty(video, 'paused', { value: false });
    expect(watch.clear(box, 10_000, 9_000)).toBeGreaterThan(40);
    expect(watch.clear(box, 20_000, 9_000)).toBe(0);
  });
});
