import { describe, expect, it, vi } from 'vitest';

vi.mock('wxt/browser', () => ({ browser: { runtime: { sendMessage: vi.fn() }, storage: { local: { get: async () => ({}) } } } }));

const { PictureSource } = await import('./picture-source.ts');
import type { OcrAvailability } from './handler.ts';
import type { LiveTrackLike, PictureSessionLike } from './picture-source.ts';

function session() {
  const s = {
    isAlive: true,
    sources: [] as { id: string; info: { label: string; lang: string; origin: 'picture' }; live: LiveTrackLike }[],
    selected: undefined as string | undefined,
    notes: [] as { title: string; detail?: string; action?: string; run?: () => void }[],
    addLiveSource(info: { label: string; lang: string; origin: 'picture' }, live: LiveTrackLike) {
      const id = `s${s.sources.length + 1}`;
      s.sources.push({ id, info, live });
      return id;
    },
    select: vi.fn(async (_role: 'subtitles', id: string) => void (s.selected = id)),
    state: () => ({ subtitles: s.selected }),
    overlay: {
      notify: (title: string, detail?: string, action?: { label: string; run: () => void }) => s.notes.push({ title, detail, action: action?.label, run: action?.run }),
    },
  };
  return s;
}

const avail = (over: Partial<OcrAvailability>): OcrAvailability => ({ available: false, auto: true, band: 'auto', size: 23_090_547, ...over });

function source(a: OcrAvailability, mediaKeys: unknown = null) {
  const s = session();
  const calls: Record<string, unknown>[] = [];
  const call = vi.fn(async (message: Record<string, unknown>) => {
    calls.push(message);
    if (message.type === 'ocr:available') return a;
    return true;
  });
  const video = { mediaKeys } as unknown as HTMLVideoElement;
  const picture = new PictureSource(s as unknown as PictureSessionLike, { video, lang: 'zh', key: 'web:x' }, call as never);
  return { s, picture, calls };
}

const settle = () => new Promise((r) => setTimeout(r, 0));

describe('read from the picture, as a track', () => {
  it('is listed when the learner set it up, and starts when a site has no track', async () => {
    const { s, picture } = source(avail({ available: true }));
    await settle();
    expect(s.sources.map((x) => x.info)).toEqual([{ label: 'Read from the picture', lang: 'zh', origin: 'picture' }]);
    expect(await picture.offer('no-track')).toBe(true);
    expect(s.selected).toBe('s1');
    expect(s.notes[0]).toMatchObject({ title: 'Read from the picture', detail: expect.stringContaining('just after it is shown') });
  });

  it('is not listed when it is not set up, and the offer says how to set it up', async () => {
    const { s, picture, calls } = source(avail({ reason: 'notInstalled' }));
    await settle();
    expect(s.sources).toEqual([]);
    expect(await picture.offer('no-track')).toBe(true);
    expect(s.selected).toBeUndefined();
    expect(s.notes[0]).toMatchObject({ title: 'This video has no subtitles of its own.', detail: expect.stringMatching(/23 MB/), action: 'Open Settings' });
    s.notes[0]!.run!();
    expect(calls.some((c) => c.type === 'ocr:openSettings')).toBe(true);
  });

  it('offers to read a video when downloaded but switched off', async () => {
    const { s, picture } = source(avail({ reason: 'off' }));
    expect(await picture.offer('no-track')).toBe(true);
    expect(s.notes[0]).toMatchObject({ action: 'Read the picture' });
    s.notes[0]!.run!();
    await settle();
    expect(s.selected).toBe('s1');
  });

  it('answers false where the picture cannot be read: a protected video, a language with no reader', async () => {
    expect(await source(avail({ available: true }), {}).picture.offer('no-track')).toBe(false);
    const { s, picture } = source(avail({ reason: 'language' }));
    expect(await picture.offer('no-track')).toBe(false);
    expect(s.notes[0]!.detail).toMatch(/isn’t available for/);
  });

  it('on the quiet path starts only when set to start by itself, and offers nothing', async () => {
    const off = source(avail({ available: true, auto: false }));
    expect(await off.picture.offer('no-track', { quiet: true })).toBe(false);
    expect(off.s.notes).toEqual([]);
    const missing = source(avail({ reason: 'notInstalled' }));
    expect(await missing.picture.offer('no-track', { quiet: true })).toBe(false);
    expect(missing.s.notes).toEqual([]);
    const on = source(avail({ available: true }));
    expect(await on.picture.offer('no-track', { quiet: true })).toBe(true);
    expect(on.s.selected).toBe('s1');
  });
});
