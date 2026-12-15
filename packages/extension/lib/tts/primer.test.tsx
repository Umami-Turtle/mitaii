// @vitest-environment jsdom
import '../../test/setup-dom.ts';
import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const sent = vi.hoisted(() => [] as { type: string; [k: string]: unknown }[]);
vi.mock('wxt/browser', () => ({
  browser: {
    storage: { local: { get: async () => ({}), set: async () => {} } },
    runtime: {
      sendMessage: vi.fn(async (m: { type: string }) => {
        sent.push(m);
        if (m.type === 'tts:speak') return { ok: true, value: { audio: btoa('\u0000\u0010\u0000 '), sampleRate: 22050, voice: '超文 (Chaowen)', ms: 3 } };
        if (m.type === 'tts:status') return { ok: true, value: { settings: { preferBuiltIn: false }, voices: [{ lang: 'zh', installed: true }, { lang: 'de', installed: false }] } };
        return { ok: true, value: undefined };
      }),
    },
  },
}));

const { speak } = await import('../onboarding/primer.ts');
const { BuiltInVoiceNote } = await import('./BuiltInVoiceNote.tsx');

/** A Web Audio stand-in that records what was played. */
function fakeAudio() {
  const started: number[] = [];
  vi.stubGlobal(
    'AudioContext',
    class {
      state = 'running';
      destination = {};
      createBuffer(_c: number, length: number, rate: number) {
        const data = new Float32Array(length);
        return { length, sampleRate: rate, copyToChannel: (s: Float32Array) => data.set(s), getChannelData: () => data };
      }
      createBufferSource() {
        return { buffer: null as unknown, connect() {}, start: () => started.push(1), stop() {}, onended: null };
      }
      resume = async () => {};
    },
  );
  return started;
}

afterEach(() => {
  vi.unstubAllGlobals();
  sent.length = 0;
});

describe('the beginner primer without a device voice', () => {
  it('speaks with the built-in voice, giving it the pinyin', async () => {
    const started = fakeAudio();
    vi.stubGlobal('speechSynthesis', { getVoices: () => [], cancel() {}, speak: vi.fn() });
    expect(speak('zh', '马', globalThis.speechSynthesis, 'mǎ')).toBe(true);
    await vi.waitFor(() => expect(started).toHaveLength(1));
    expect(sent).toContainEqual({ type: 'tts:speak', lang: 'zh', text: '马', reading: 'mǎ' });
  });

  it('says whether the built-in voice will speak, or where to get it', async () => {
    render(
      <>
        <BuiltInVoiceNote lang="zh" />
        <BuiltInVoiceNote lang="de" />
      </>,
    );
    expect(await screen.findByText('Heard through mitaii’s built-in computer voice: synthesised, not a recording.')).toBeTruthy();
    expect(await screen.findByText(/Download mitaii’s built-in voice in Settings → Dictionaries/)).toBeTruthy();
  });
});
