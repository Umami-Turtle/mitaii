// @vitest-environment jsdom
// The word panel and the built-in computer voice (W21): the reading goes to the voice, the voice
// warms up when the pinned panel opens if it is what will speak, and the panel says why no voice spoke.
import { describe, expect, it, vi } from 'vitest';
import { WordAudio } from '../../lib/dictionaries/audio-player.ts';
import { DEFAULT_WORD_AUDIO, type WordAudioSettings } from '../../lib/dictionaries/audio-settings.ts';
import { audioLine } from '../../lib/dictionaries/audio-view.ts';
import { commonsClip } from '../../lib/dictionaries/audio.ts';
import type { AudioFound } from '../../lib/dictionaries/audio-types.ts';
import type { PlayResult } from '../../lib/dictionaries/speak.ts';

vi.mock('wxt/browser', () => ({ browser: { runtime: { sendMessage: vi.fn() }, storage: { local: { get: vi.fn(async () => ({})) } } } }));

function make(lang: string, term: string, reading: string | undefined, settings: Partial<WordAudioSettings> = {}, voice?: PlayResult) {
  const calls = { voice: [] as unknown[][], warm: [] as string[] };
  const audio = new WordAudio(lang, term, reading, [], () => {}, {
    settings: async () => ({ ...DEFAULT_WORD_AUDIO, ...settings }),
    find: async () => ({ status: 'off', clips: [] }),
    voice: async (...args) => {
      calls.voice.push(args);
      return voice ?? { kind: 'voice', builtIn: true, label: 'Computer voice (built-in, 超文 (Chaowen)), not a recording' };
    },
    warm: async (l) => void calls.warm.push(l),
    playUrl: async () => {},
  });
  return { audio, calls };
}

describe('word panel and the built-in voice', () => {
  it('gives the voice the reading the panel knows', async () => {
    const { audio, calls } = make('zh', '电影', 'diàn yǐng');
    await audio.play();
    expect(calls.voice).toEqual([['zh', '电影', { reading: 'diàn yǐng' }]]);
    expect(audio.line).toEqual({ kind: 'voice', label: 'Computer voice (built-in, 超文 (Chaowen)), not a recording' });
  });

  it('asks for no reading when there is none (German)', async () => {
    const { audio, calls } = make('de', 'Hund', undefined);
    await audio.play();
    expect(calls.voice).toEqual([['de', 'Hund', {}]]);
  });

  it('warms the voice once when recordings are off (the voice is what will speak)', async () => {
    const { audio, calls } = make('ja', '天気', 'てんき');
    await audio.warm();
    await audio.warm();
    expect(calls.warm).toEqual(['ja']);
  });

  it('does not warm the voice when a recording comes first, or the voice is off', async () => {
    const online = make('ja', '天気', 'てんき', { online: true });
    await online.audio.warm();
    expect(online.calls.warm).toEqual([]);
    const off = make('ja', '天気', 'てんき', { off: ['voice'] });
    await off.audio.warm();
    expect(off.calls.warm).toEqual([]);
    const custom = make('de', 'Hund', undefined, { custom: [{ name: 'Mine', url: 'https://example.com/{word}.mp3' }] as WordAudioSettings['custom'] });
    await custom.audio.warm();
    expect(custom.calls.warm).toEqual([]);
  });

  it('warms the voice when the learner put it first, even with recordings on', async () => {
    const { audio, calls } = make('de', 'Hund', undefined, { online: true, order: ['voice', 'wiktionary', 'lingualibre', 'custom', 'tatoeba'] });
    await audio.warm();
    expect(calls.warm).toEqual(['de']);
  });

  it('shows where to download a voice, or why the built-in voice failed', async () => {
    const pointer = 'No computer voice for this language on this device. You can download one in Settings → Dictionaries → Computer voices.';
    const none = make('de', 'Hund', undefined, {}, { kind: 'none', label: pointer });
    await none.audio.play();
    expect(audioLine(none.audio)!.textContent).toBe(pointer);

    const failed = make('de', 'Hund', undefined, {}, { kind: 'none', label: 'The built-in voice could not speak: out of memory' });
    await failed.audio.choose({ kind: 'voice' });
    expect(audioLine(failed.audio)!.textContent).toBe('The built-in voice could not speak: out of memory');

    const online = make('de', 'Hund', undefined, { online: true }, { kind: 'none', label: pointer });
    await online.audio.play();
    expect(audioLine(online.audio)!.textContent).toBe(`No recording found for this word. ${pointer}`);
  });
});

describe('who made the recording that plays', () => {
  const clip = commonsClip('De-Stiefel.ogg', 'wiktionary');
  const credit = { file: 'De-Stiefel.ogg', page: clip.page!, author: 'Jeuwre', license: 'CC BY-SA 4.0' };
  const player = (find: () => Promise<AudioFound>) =>
    new WordAudio('de', 'Stiefel', undefined, ['De-Stiefel.ogg'], () => {}, {
      settings: async () => ({ ...DEFAULT_WORD_AUDIO, online: true }),
      find,
      credits: async () => [credit],
      playUrl: async () => {},
    });

  it('is shown while a slow site still holds up the search', async () => {
    const audio = player(() => new Promise(() => {}));
    await audio.play();
    await vi.waitFor(() => expect(audio.line).toMatchObject({ kind: 'clip', clip: { author: 'Jeuwre', license: 'CC BY-SA 4.0' } }));
  });

  it('stays when the search comes back without it', async () => {
    let answer = (_: AudioFound) => {};
    const audio = player(() => new Promise((resolve) => (answer = resolve)));
    await audio.play();
    await vi.waitFor(() => expect(audio.line).toMatchObject({ clip: { license: 'CC BY-SA 4.0' } }));
    answer({ status: 'ok', clips: [clip] });
    await new Promise((r) => setTimeout(r, 10));
    expect(audio.line).toMatchObject({ clip: { license: 'CC BY-SA 4.0' } });
    expect(audio.clips[0]).toMatchObject({ license: 'CC BY-SA 4.0' });
  });
});
