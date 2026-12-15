import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('wxt/browser', () => ({ browser: { storage: { local: { get: async () => ({}), set: async () => {} } }, runtime: { sendMessage: vi.fn() } } }));

const { speak, voiceOrder, warmVoice } = await import('../dictionaries/speak.ts');
import type { BuiltInSpeech } from './handler.ts';

const anna = { name: 'Anna', lang: 'de-DE', localService: true, default: false } as SpeechSynthesisVoice;
const spoken: string[] = [];

function stubSynth(voices: SpeechSynthesisVoice[]) {
  spoken.length = 0;
  vi.stubGlobal('SpeechSynthesisUtterance', class {
    lang = '';
    voice: unknown;
    rate = 1;
    constructor(public text: string) {}
  });
  vi.stubGlobal('speechSynthesis', { getVoices: () => voices, cancel: vi.fn(), speak: (u: { text: string }) => spoken.push(u.text) });
}

afterEach(() => vi.unstubAllGlobals());

const speech: BuiltInSpeech = { audio: 'AAA=', sampleRate: 22050, voice: 'Thorsten', ms: 5 };

function deps(options: { prefer?: boolean; builtIn?: BuiltInSpeech | null | Error; voices?: SpeechSynthesisVoice[] } = {}) {
  const played: string[] = [];
  return {
    played,
    deps: {
      voices: async () => options.voices ?? [],
      settings: async () => ({ preferBuiltIn: options.prefer ?? false }),
      builtIn: vi.fn(async () => {
        if (options.builtIn instanceof Error) throw options.builtIn;
        return options.builtIn === undefined ? speech : options.builtIn;
      }),
      play: vi.fn(async (audio: string) => void played.push(audio)),
    },
  };
}

describe('which computer voice speaks', () => {
  it('orders the device’s voice and the built-in one', () => {
    expect(voiceOrder(true, false)).toEqual(['system']);
    expect(voiceOrder(false, false)).toEqual(['builtIn']);
    expect(voiceOrder(true, true)).toEqual(['builtIn', 'system']);
    expect(voiceOrder(false, true)).toEqual(['builtIn']);
  });

  it('uses the device’s voice when it has one for the language', async () => {
    stubSynth([anna]);
    const { deps: d, played } = deps({ voices: [anna] });
    const result = await speak('de', 'Hund', { deps: d });
    expect(result).toEqual({ kind: 'voice', label: 'Computer voice (Anna), not a recording' });
    expect(spoken).toEqual(['Hund']);
    expect(d.builtIn).not.toHaveBeenCalled();
    expect(played).toEqual([]);
  });

  it('falls back to the built-in voice, labelled as built-in, when the device has none', async () => {
    stubSynth([]);
    const { deps: d, played } = deps();
    const result = await speak('de', 'Hund', { deps: d, reading: 'hʊnt' });
    expect(result).toEqual({ kind: 'voice', builtIn: true, label: 'Computer voice (built-in, Thorsten), not a recording' });
    expect(d.builtIn).toHaveBeenCalledWith('de', 'Hund', 'hʊnt');
    expect(played).toEqual(['AAA=']);
    expect(spoken).toEqual([]);
  });

  it('names the voice’s licence next to it when the voice asks for credit', async () => {
    stubSynth([]);
    const { deps: d } = deps({ builtIn: { ...speech, voice: 'Hi-Fi-CAPTAIN', credit: 'Hi-Fi-CAPTAIN corpus, NICT · CC BY-NC-SA 4.0 · non-commercial' } });
    const result = await speak('ja', '雨', { deps: d });
    expect(result.label).toBe('Computer voice (built-in, Hi-Fi-CAPTAIN), not a recording · Hi-Fi-CAPTAIN corpus, NICT · CC BY-NC-SA 4.0 · non-commercial');
  });

  it('works where the browser has no speech synthesis at all', async () => {
    const { deps: d, played } = deps();
    expect((await speak('ja', '猫', { deps: d })).builtIn).toBe(true);
    expect(played).toHaveLength(1);
  });

  it('puts the built-in voice first when the learner prefers it, and the device’s voice after it', async () => {
    stubSynth([anna]);
    const preferred = deps({ voices: [anna], prefer: true });
    expect((await speak('de', 'Hund', { deps: preferred.deps })).builtIn).toBe(true);
    expect(spoken).toEqual([]);
    const notDownloaded = deps({ voices: [anna], prefer: true, builtIn: null });
    expect(await speak('de', 'Hund', { deps: notDownloaded.deps })).toMatchObject({ kind: 'voice', label: 'Computer voice (Anna), not a recording' });
    const broken = deps({ voices: [anna], prefer: true, builtIn: new Error('boom') });
    expect((await speak('de', 'Hund', { deps: broken.deps })).kind).toBe('voice');
  });

  it('says where to get a voice when there is none, and why the built-in one failed', async () => {
    stubSynth([]);
    const none = await speak('de', 'Hund', { deps: deps({ builtIn: null }).deps });
    expect(none.kind).toBe('none');
    expect(none.label).toContain('Settings → Dictionaries → Computer voices');
    const failed = await speak('de', 'Hund', { deps: deps({ builtIn: new Error('the voice page did not start') }).deps });
    expect(failed).toEqual({ kind: 'none', label: 'The built-in voice could not speak: the voice page did not start' });
  });

  it('can be limited to the built-in voice (the settings page’s test button)', async () => {
    stubSynth([anna]);
    const { deps: d } = deps({ voices: [anna] });
    expect((await speak('de', 'Hund', { deps: d, only: 'builtIn' })).builtIn).toBe(true);
  });

  it('warms the built-in voice only when it is the one that will speak', async () => {
    const warm = vi.fn(async () => true);
    await warmVoice('de', { voices: async () => [anna], settings: async () => ({ preferBuiltIn: false }), warm });
    expect(warm).not.toHaveBeenCalled();
    await warmVoice('de', { voices: async () => [], settings: async () => ({ preferBuiltIn: false }), warm });
    await warmVoice('de', { voices: async () => [anna], settings: async () => ({ preferBuiltIn: true }), warm });
    expect(warm).toHaveBeenCalledTimes(2);
    await expect(warmVoice('de', { voices: async () => [], settings: async () => ({ preferBuiltIn: false }), warm: async () => Promise.reject(new Error('x')) })).resolves.toBeUndefined();
  });
});
