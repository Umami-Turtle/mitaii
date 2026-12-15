import { describe, expect, it, vi } from 'vitest';
import { fetchTrackText } from '../lib/page-tracks.ts';

const ok = (text: string) => new Response(text, { status: 200 });

describe('fetching a listed subtitle file from the page (SUB-61)', () => {
  it('asks without cookies first, as players do, so CDNs answering "*" work', async () => {
    const fetcher = vi.fn(async () => ok('WEBVTT'));
    expect(await fetchTrackText('https://cdn.example/s-de.vtt', fetcher as unknown as typeof fetch)).toBe('WEBVTT');
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher.mock.calls[0]).toEqual(['https://cdn.example/s-de.vtt']);
  });

  it('asks again with the page’s cookies when the first try is refused', async () => {
    const fetcher = vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.credentials === 'include') return ok('WEBVTT\n\n00:01.000 --> 00:02.000\nHallo');
      throw new TypeError('Failed to fetch');
    });
    expect(await fetchTrackText('https://site.example/subs.vtt', fetcher as unknown as typeof fetch)).toContain('Hallo');
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('also retries with cookies when the site answers an error, and reports the first problem', async () => {
    const fetcher = vi.fn(async (_url: string, init?: RequestInit) => (init?.credentials === 'include' ? ok('1\n00:00:01,000 --> 00:00:02,000\nHallo') : new Response('', { status: 403 })));
    expect(await fetchTrackText('https://site.example/a.srt', fetcher as unknown as typeof fetch)).toContain('Hallo');

    const refused = vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.credentials === 'include') throw new TypeError('Failed to fetch');
      return new Response('', { status: 404 });
    });
    await expect(fetchTrackText('https://site.example/gone.vtt', refused as unknown as typeof fetch)).rejects.toThrow('the site answered 404');
  });
});
