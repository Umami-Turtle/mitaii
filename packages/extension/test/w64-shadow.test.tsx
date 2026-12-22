// @vitest-environment jsdom
/** W64 (LISTEN-05): saying a line after it: the order of what is heard, what is kept, and what is let go. */
import './setup-dom.ts';
import { act, cleanup, configure, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.setConfig({ testTimeout: 30_000 });
configure({ asyncUtilTimeout: 8000 });
vi.mock('wxt/browser', () => ({ browser: { storage: { local: { get: async () => ({}) }, onChanged: { addListener: () => {}, removeListener: () => {} } }, i18n: { getUILanguage: () => 'en-US' } } }));
const { ensureI18n } = await import('../lib/i18n/index.ts');
await ensureI18n();
const { Shadow } = await import('../entrypoints/library/Shadow.tsx');
const { record, recordFor } = await import('../lib/library/recorder.ts');

const trackStop = vi.fn();
let deny: string | undefined;
let recorders: FakeRecorder[] = [];
class FakeRecorder {
  state = 'inactive';
  mimeType = 'audio/webm;codecs=opus';
  ondataavailable?: (e: { data: Blob }) => void;
  onstop?: () => void;
  constructor() {
    recorders.push(this);
  }
  start() {
    this.state = 'recording';
  }
  stop() {
    this.state = 'inactive';
    this.ondataavailable?.({ data: new Blob(['voice']) });
    this.onstop?.();
  }
}
const played: string[] = [];
const revoked: string[] = [];
beforeEach(() => {
  recorders = [];
  played.length = revoked.length = 0;
  deny = undefined;
  trackStop.mockClear();
  vi.stubGlobal('MediaRecorder', FakeRecorder);
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: async () => { if (deny) throw new DOMException('no', deny); return { getTracks: () => [{ stop: trackStop }] }; } } });
  let n = 0;
  URL.createObjectURL = () => `blob:${++n}`;
  URL.revokeObjectURL = (u) => void revoked.push(u);
  vi.stubGlobal('Audio', class {
    src = '';
    onended?: () => void;
    async play() { played.push(this.src); setTimeout(() => this.onended?.()); }
    pause() {}
  });
});
afterEach(cleanup);
const show = (playLine = async () => void played.push('line')) => render(<Shadow text="Der Hund schläft." lang="de" lineMs={2000} playLine={playLine} stopLine={() => {}} onNext={() => {}} />);

describe('saying it after', () => {
  it('records, then plays the line and the learner in turn; again drops the first recording', async () => {
    const user = userEvent.setup();
    const { unmount } = show();
    expect(screen.queryByText('Der Hund schläft.')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Record yourself' }));
    expect(await screen.findByText('Say the line now.')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Stop' }));
    const both = await screen.findByRole('button', { name: 'Hear both again' });
    await vi.waitFor(() => expect(played).toEqual(['line', 'blob:1']));
    expect(trackStop).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('link', { name: 'Save the recording' }).getAttribute('download')).toBe('my recording.webm');
    await user.click(both);
    await vi.waitFor(() => expect(played).toHaveLength(4));
    await user.click(screen.getByRole('button', { name: 'Record again' }));
    await user.click(await screen.findByRole('button', { name: 'Stop' }));
    await vi.waitFor(() => expect(revoked).toEqual(['blob:1']));
    unmount();
    expect(revoked).toEqual(['blob:1', 'blob:2']);
  });
  it('says why when the microphone is not allowed or missing', async () => {
    const user = userEvent.setup();
    show();
    deny = 'NotAllowedError';
    await user.click(screen.getByRole('button', { name: 'Record yourself' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/did not allow the microphone/);
    deny = 'NotFoundError';
    await user.click(screen.getByRole('button', { name: 'Record yourself' }));
    await vi.waitFor(() => expect(screen.getByRole('alert').textContent).toBe('No microphone was found.'));
  });
  it('lets the microphone go when the page moves on while recording', async () => {
    const user = userEvent.setup();
    const { unmount } = show();
    await user.click(screen.getByRole('button', { name: 'Record yourself' }));
    await screen.findByText('Say the line now.');
    await act(async () => unmount());
    expect(trackStop).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(revoked).toEqual(['blob:1']));
    expect(played).toEqual([]);
  });
  it('stops by itself after a while that fits the line', async () => {
    expect([recordFor(500), recordFor(3000), recordFor(60_000)]).toEqual([4000, 7500, 20_000]);
    const r = await record(20);
    expect((await r.done).extension).toBe('webm');
  });
});
