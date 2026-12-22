// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { pipSize, SmallWindow } from '../lib/overlay/pip.ts';

describe('the small window on top (PLAT-14)', () => {
  afterEach(() => {
    delete (window as { documentPictureInPicture?: unknown }).documentPictureInPicture;
    document.body.replaceChildren();
  });

  it('has the shape of the video and stays small', () => {
    expect(pipSize({ width: 1920, height: 1080 }, { width: 1920, height: 1080 })).toEqual({ width: 720, height: 405 });
    const tall = pipSize({ width: 1080, height: 1920 }, { width: 1920, height: 1080 });
    expect(tall.height).toBe(648);
    expect(tall.width).toBe(365);
    expect(pipSize({ width: 0, height: 0 }, { width: 1000, height: 800 }).width).toBe(480);
  });

  it('says no where the browser has no such window', async () => {
    const video = document.createElement('video');
    document.body.append(video);
    expect(await new SmallWindow(video, document.createElement('div'), () => {}).toggle()).toBe('refused');
    expect(video.ownerDocument).toBe(document);
  });

  it('moves the video and the overlay there, passes keys on, and puts everything back', async () => {
    const frame = document.createElement('iframe');
    document.body.append(frame);
    const win = frame.contentWindow!;
    const other = frame.contentDocument!;
    (window as { documentPictureInPicture?: unknown }).documentPictureInPicture = { requestWindow: async () => win };
    const box = document.createElement('div');
    box.innerHTML = '<video controls style="width: 50%"></video><p>after</p>';
    const host = document.createElement('div');
    document.body.append(box, host);
    const video = box.querySelector('video')!;
    const moved = vi.fn();
    const small = new SmallWindow(video, host, moved);
    expect(await small.toggle()).toBe('opened');
    expect(other.body.contains(video)).toBe(true);
    expect(other.body.contains(host)).toBe(true);
    expect(video.controls).toBe(false);
    const keys: string[] = [];
    const heard = (e: KeyboardEvent) => { keys.push(e.key); e.preventDefault(); };
    window.addEventListener('keydown', heard);
    const press = new (win as unknown as typeof globalThis).KeyboardEvent('keydown', { key: 'd', bubbles: true, cancelable: true });
    other.body.dispatchEvent(press);
    window.removeEventListener('keydown', heard);
    expect(keys).toEqual(['d']);
    expect(press.defaultPrevented).toBe(true);
    expect(await small.toggle()).toBe('closed');
    expect(box.firstElementChild).toBe(video);
    expect(video.getAttribute('style')).toBe('width: 50%');
    expect(video.controls).toBe(true);
    expect(host.parentNode).toBe(document.body);
    expect(moved).toHaveBeenCalledTimes(2);
  });
});
