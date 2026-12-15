// @vitest-environment jsdom
/** SUB-41: seeks and card pictures go through a site's own player when its adapter has one (Netflix). */
import { describe, expect, it, vi } from 'vitest';
import { posterUrl } from '../lib/capture/poster.ts';
import { seekVideo, sitePoster, useSitePlayer } from '../lib/site-player.ts';

describe('a site’s own player (SUB-41)', () => {
  it('seeks the video directly when no site player is registered', () => {
    const video = document.createElement('video');
    const set = vi.spyOn(video, 'currentTime', 'set');
    seekVideo(video, 12.5);
    expect(set).toHaveBeenCalledWith(12.5);
    expect(sitePoster(video)).toBeUndefined();
  });

  it('seeks through the site player instead, never touching currentTime, until it is let go', () => {
    const video = document.createElement('video');
    const set = vi.spyOn(video, 'currentTime', 'set');
    const seek = vi.fn();
    const stop = useSitePlayer(video, { seek, poster: () => 'https://img.example.invalid/a.jpg' });
    seekVideo(video, 7);
    seekVideo(video, -3);
    expect(seek.mock.calls).toEqual([[7], [0]]);
    expect(set).not.toHaveBeenCalled();
    expect(posterUrl(video)).toBe('https://img.example.invalid/a.jpg');
    // A newer registration is not removed by an older one's stop.
    const newer = vi.fn();
    const stopNewer = useSitePlayer(video, { seek: newer });
    stop();
    seekVideo(video, 1);
    expect(newer).toHaveBeenCalledWith(1);
    stopNewer();
    seekVideo(video, 2);
    expect(set).toHaveBeenCalledWith(2);
  });

  it('falls back to the page’s own poster when the site has no picture', () => {
    const video = document.createElement('video');
    video.setAttribute('poster', 'https://img.example.invalid/p.jpg');
    const stop = useSitePlayer(video, { poster: () => undefined });
    expect(posterUrl(video)).toBe('https://img.example.invalid/p.jpg');
    stop();
  });
});
