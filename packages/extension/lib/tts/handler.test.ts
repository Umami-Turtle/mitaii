import 'fake-indexeddb/auto';
import type { Token } from '@mitaii/engine/view';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { makePackBrowser } from '../packs/fake-browser.ts';

const fake = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof makePackBrowser> }));
vi.mock('wxt/browser', () => ({
  get browser() {
    return fake.current.browser;
  },
}));

const { VOICES, voiceById, voiceFor } = await import('./catalog.ts');
const kokoro = voiceById('ja-kokoro-jf-alpha-1')!;
const { createTtsHandler, loadAccents, prepareInput, speakBuiltIn } = await import('./handler.ts');
const { installVoice, forgetVoiceDownloads } = await import('./download.ts');
const { closeVoiceStore, commitVoice, VOICES_DB } = await import('./store.ts');
import type { HostMessage, HostReply } from './host.ts';

const tok = (text: string, start: number, reading?: string, pos?: string): Token => ({ text, start, end: start + text.length, isWord: true, ...(reading ? { reading } : {}), ...(pos ? { pos } : {}) });

beforeEach(async () => {
  fake.current = makePackBrowser();
  closeVoiceStore();
  await new Promise((r) => {
    const req = indexedDB.deleteDatabase(VOICES_DB);
    req.onsuccess = req.onerror = () => r(undefined);
  });
});

const install = (lang: string) => {
  const voice = voiceFor(lang)!;
  return commitVoice({ lang, id: voice.id, bytes: 1, installedAt: 1 });
};

describe('preparing what the voice reads', () => {
  const analyze = vi.fn(async (lang: string, lines: string[]): Promise<Token[][]> => {
    if (lang === 'ja') return [[tok('猫', 0, 'ねこ'), tok('が', 1, 'が', 'particle'), tok('好き', 2, 'すき')]];
    if (lang === 'zh') return [[tok('你好', 0, 'nǐ hǎo')]];
    return [lines.map((l, i) => tok(l, i))];
  });

  it('gives German text as it is, for eSpeak', async () => {
    expect(await prepareInput(voiceFor('de')!, ' Guten Tag ', undefined, analyze)).toEqual({ kind: 'text', text: 'Guten Tag' });
  });

  it('uses a Chinese word’s reading, or the analysis of a sentence', async () => {
    expect(await prepareInput(voiceFor('zh')!, '好', 'hǎo', analyze)).toEqual({ kind: 'pinyin', sentences: [['h', 'ao', '3']] });
    expect(await prepareInput(voiceFor('zh')!, '你好', undefined, analyze)).toEqual({ kind: 'pinyin', sentences: [['n', 'i', '3', 'h', 'ao', '3']] });
  });

  it('uses a Japanese word’s reading, or the analysis of a sentence', async () => {
    expect(await prepareInput(kokoro, '東京', 'とうきょう', analyze)).toEqual({ kind: 'kokoro', sentences: ['toːkʲoː'] });
    expect(await prepareInput(kokoro, '猫が好き', undefined, analyze)).toEqual({ kind: 'kokoro', sentences: ['neko ɡa sɨkʲi'] });
  });

  it('has nothing to say for empty text or words without readings', async () => {
    expect(await prepareInput(voiceFor('de')!, '  ', undefined, analyze)).toBeUndefined();
    expect(await prepareInput(kokoro, '猫', undefined, async () => [[tok('猫', 0)]])).toBeUndefined();
  });
});

describe('speaking with the built-in voice', () => {
  const host = (reply: HostReply) => vi.fn(async (_m: HostMessage) => reply);
  const analyze = async () => [[]];

  it('answers null when no voice is downloaded for the language', async () => {
    const callHost = host({ ok: true });
    expect(await speakBuiltIn('de', 'Hund', undefined, { analyze, callHost })).toBeNull();
    expect(callHost).not.toHaveBeenCalled();
  });

  it('asks the host for sound and names the voice', async () => {
    await install('de');
    const callHost = host({ audio: 'AAA=', sampleRate: 22050, ms: 12 });
    expect(await speakBuiltIn('de', 'Hund', undefined, { analyze, callHost })).toEqual({ audio: 'AAA=', sampleRate: 22050, voice: 'Thorsten', ms: 12 });
    expect(callHost).toHaveBeenCalledWith({ type: 'ttsHost:synth', request: { voiceId: voiceFor('de')!.id, input: { kind: 'text', text: 'Hund' }, speed: 0.95 } });
  });

  it('passes the host’s errors on, but a voice gone missing is just no voice', async () => {
    await install('de');
    await expect(speakBuiltIn('de', 'Hund', undefined, { analyze, callHost: host({ error: 'out of memory' }) })).rejects.toThrow('out of memory');
    expect(await speakBuiltIn('de', 'Hund', undefined, { analyze, callHost: host({ error: 'not installed', notInstalled: true }) })).toBeNull();
  });

  it('handles tts:* messages: status, warm, remove', async () => {
    await install('zh');
    const callHost = host({ ok: true });
    const handle = createTtsHandler(() => ({ analyze, callHost }));
    const status = (await handle({ type: 'tts:status' }, {})) as Awaited<ReturnType<typeof import('./handler.ts').ttsStatus>>;
    expect(status.settings).toEqual({ preferBuiltIn: false });
    expect(status.voices.map((v) => [v.id, v.installed])).toEqual(VOICES.map((v) => [v.id, v.id === voiceFor('zh')!.id]));
    expect(status.voices[0]).toMatchObject({ name: 'Thorsten', licence: { name: 'CC0 (public domain)' }, progress: { state: 'idle' } });
    expect(await handle({ type: 'tts:warm', lang: 'de' }, {})).toBe(false);
    expect(await handle({ type: 'tts:warm', lang: 'zh' }, {})).toBe(true);
    expect(callHost).toHaveBeenLastCalledWith({ type: 'ttsHost:warm', voiceId: voiceFor('zh')!.id });
    expect(await handle({ type: 'tts:remove', lang: 'zh' }, {})).toBe(true);
    expect(callHost).toHaveBeenLastCalledWith({ type: 'ttsHost:forget', voiceId: voiceFor('zh')!.id });
    expect(await handle({ type: 'tts:speak', lang: 'zh', text: '你好' }, {})).toBeNull();
    expect(handle({ type: 'other:thing' }, {})).toBeUndefined();
  });

  it('does not show a download error on the voice once it is installed (W26)', async () => {
    forgetVoiceDownloads();
    const handle = createTtsHandler(() => ({ analyze, callHost: host({ ok: true }) }));
    type Status = Awaited<ReturnType<typeof import('./handler.ts').ttsStatus>>;
    // A refused download (no host access) leaves an error on the German row …
    await expect(installVoice('de')).rejects.toThrow();
    let status = (await handle({ type: 'tts:status' }, {})) as Status;
    expect(status.voices.find((v) => v.id === voiceFor('de')!.id)!.progress.state).toBe('error');
    // … which is not shown once the voice is there (installed by any route) …
    await install('de');
    status = (await handle({ type: 'tts:status' }, {})) as Status;
    expect(status.voices.find((v) => v.id === voiceFor('de')!.id)!.progress).toMatchObject({ state: 'idle' });
    // … nor after Remove.
    expect(await handle({ type: 'tts:remove', lang: 'de' }, {})).toBe(true);
    status = (await handle({ type: 'tts:status' }, {})) as Status;
    expect(status.voices.find((v) => v.id === voiceFor('de')!.id)!.progress).toMatchObject({ state: 'idle' });
  });

  it('never loads the accent list when non-commercial voices are not offered (W26)', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    await expect(loadAccents(false)).rejects.toThrow(/not offered/);
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it('fetches the accent list from its own file once, and again after a failure', async () => {
    const list = '# Pitch accent of common Japanese words\n箸\tはし\t1\n橋\tはし\t2\n';
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response('missing', { status: 404 }))
      .mockImplementation(async () => new Response(list));
    await expect(loadAccents(true, 'chrome-extension://x/tts/ja-accent.txt')).rejects.toThrow(/could not be read \(404\)/);
    const lookup = await loadAccents(true, 'chrome-extension://x/tts/ja-accent.txt');
    await loadAccents(true, 'chrome-extension://x/tts/ja-accent.txt');
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(fetchSpy).toHaveBeenLastCalledWith('chrome-extension://x/tts/ja-accent.txt');
    expect(lookup('箸', 'はし')).toBe(1);
    fetchSpy.mockRestore();
  });

  it('closes the voice page when it says no voice is loaded (tts:hostIdle)', async () => {
    const closeHost = vi.fn(async () => true);
    const handle = createTtsHandler(() => ({ analyze, callHost: host({ ok: true }), closeHost }));
    expect(await handle({ type: 'tts:hostIdle' }, {})).toBe(true);
    expect(closeHost).toHaveBeenCalledOnce();
    expect(await createTtsHandler(() => ({ analyze, callHost: host({ ok: true }) }))({ type: 'tts:hostIdle' }, {})).toBe(false);
  });
});
