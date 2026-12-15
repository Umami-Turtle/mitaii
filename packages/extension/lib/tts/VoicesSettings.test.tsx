// @vitest-environment jsdom
import '../../test/setup-dom.ts';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createAgent } from '@ui-sdk/react/agent';
import { describe, expect, it, vi } from 'vitest';

vi.mock('wxt/browser', () => ({ browser: { storage: { local: { get: async () => ({}), set: async () => {} } }, runtime: { sendMessage: vi.fn() }, permissions: { request: vi.fn(async () => true) } } }));

const { VoicesSettings } = await import('./VoicesSettings.tsx');
const { VOICES, voiceFor, voiceSize } = await import('./catalog.ts');
import type { TtsStatus, VoiceStatus } from './handler.ts';
import type { ModuleMessage } from '../modules/types.ts';

const agent = createAgent();
const THORSTEN = voiceFor('de')!.id;
const SUPERTONIC_DE = 'de-supertonic3-f1-1';
const CHAOWEN = voiceFor('zh')!.id;

/** What the background knows: downloaded voices, the one in use per language, progress and errors. */
interface World {
  downloaded: Set<string>;
  inUse: Map<string, string>;
  progress: Map<string, VoiceStatus['progress']>;
  accepted: Set<string>;
  prefer: boolean;
}

const world = (over: Partial<World> = {}): World => ({ downloaded: new Set(), inUse: new Map(), progress: new Map(), accepted: new Set(), prefer: false, ...over });

function statusOf(w: World): TtsStatus {
  return {
    settings: { preferBuiltIn: w.prefer },
    storage: [...w.downloaded].reduce((sum, id) => sum + voiceSize(VOICES.find((v) => v.id === id)!), 0),
    voices: VOICES.map((v) => ({
      lang: v.lang,
      id: v.id,
      name: v.name,
      size: voiceSize(v),
      licence: v.licence,
      source: v.source,
      installed: w.downloaded.has(v.id),
      inUse: w.inUse.get(v.lang) === v.id,
      progress: w.progress.get(v.id) ?? { state: 'idle' as const, received: 0, total: 0 },
      engine: v.engine,
      preferred: voiceFor(v.lang)!.id === v.id,
      ...(v.terms ? { terms: v.terms, accepted: w.accepted.has(v.id) } : {}),
      ...(v.credit ? { credit: v.credit } : {}),
      ...(v.creditLinks ? { creditLinks: v.creditLinks } : {}),
    })),
  };
}

/** A background that keeps every downloaded voice; `tts:install` waits for `finish()` when `hold` is set. */
function backend(w: World, hold = false) {
  const calls: ModuleMessage[] = [];
  let finishInstall: () => void = () => {};
  const call = vi.fn(async (m: ModuleMessage) => {
    calls.push(m);
    const id = String(m.voiceId ?? '');
    const voice = VOICES.find((v) => v.id === id);
    if (m.type === 'tts:status') return statusOf(w);
    if (m.type === 'tts:install' && voice) {
      if (hold && !w.downloaded.has(id)) {
        w.progress.set(id, { state: 'downloading', received: 31_000_000, total: 63_228_439, voiceId: id });
        await new Promise<void>((r) => (finishInstall = r));
        w.progress.delete(id);
      }
      w.downloaded.add(id);
      w.inUse.set(voice.lang, id);
      return true;
    }
    if (m.type === 'tts:use' && voice) {
      w.inUse.set(voice.lang, id);
      return true;
    }
    if (m.type === 'tts:remove' && voice) {
      w.downloaded.delete(id);
      if (w.inUse.get(voice.lang) === id) {
        const next = VOICES.find((v) => v.lang === voice.lang && w.downloaded.has(v.id));
        if (next) w.inUse.set(voice.lang, next.id);
        else w.inUse.delete(voice.lang);
      }
      return true;
    }
    return undefined;
  });
  return { call, calls, finish: () => finishInstall() };
}

const anna = { name: 'Anna', lang: 'de-DE', localService: true, default: true } as SpeechSynthesisVoice;
const block = async (language: string) => (await screen.findByRole('heading', { name: language })).closest('section') as HTMLElement;
const voiceRow = (within_: HTMLElement, name: string) => within(within_).getByRole('listitem', { name });

describe('Settings → computer voices', () => {
  it('lists every language with its voices as rows: name, one line, state and actions', async () => {
    const b = backend(world());
    render(<VoicesSettings deps={{ call: b.call, systemVoices: () => [anna] }} />);
    const german = await block('German');
    expect(within(german).getByRole('list', { name: 'German voices' })).toBeTruthy();
    const thorsten = voiceRow(german, 'Thorsten');
    expect(thorsten.textContent).toContain('Recommended');
    expect(thorsten.textContent).toContain('Not downloaded');
    expect(thorsten.textContent).toContain('Quick and clear. · 63 MB ·');
    expect(within(thorsten).getByRole('link', { name: 'Licence: CC0 (public domain)' }).getAttribute('href')).toContain('MODEL_CARD');
    expect(within(thorsten).getByRole('button', { name: 'Download the German voice Thorsten (63 MB)' })).toBeTruthy();
    expect(within(german).getByText('Plays: your device’s voice (Anna)')).toBeTruthy();
    // A language with one voice has the same row, not a different layout.
    const chinese = await block('Chinese');
    expect(within(chinese).getAllByRole('listitem').filter((li) => li.hasAttribute('data-voice-row'))).toHaveLength(1);
    expect(within(voiceRow(chinese, '超文 (Chaowen)')).getByRole('button', { name: /^Download the Chinese voice/ })).toBeTruthy();
    expect(screen.getByText(/^No voice is downloaded yet\./)).toBeTruthy();
    for (const entry of agent.snapshot().filter((e) => !e.offPage && e.component !== 'closed')) expect(entry.label, `${entry.component} has no name`).toBeTruthy();
  });

  it('asks for the host from the click, downloads with progress, then the voice is in use and focus stays on its row', async () => {
    const b = backend(world(), true);
    const requestAccess = vi.fn(async () => true);
    render(<VoicesSettings deps={{ call: b.call, requestAccess, systemVoices: () => [] }} />);
    const chinese = await block('Chinese');
    await userEvent.click(within(chinese).getByRole('button', { name: 'Download the Chinese voice 超文 (Chaowen) (63 MB)' }));
    expect(requestAccess).toHaveBeenCalled();
    expect(b.calls).toContainEqual({ type: 'tts:install', lang: 'zh', voiceId: CHAOWEN });
    await waitFor(() => expect(within(chinese).getByRole('progressbar')).toBeTruthy());
    expect(within(chinese).getByText('Downloading 49%')).toBeTruthy();
    b.finish();
    const testButton = await within(chinese).findByRole('button', { name: 'Test the Chinese voice (超文 (Chaowen))' });
    expect(voiceRow(chinese, '超文 (Chaowen)').getAttribute('data-state')).toBe('inUse');
    expect(within(chinese).getByText('In use')).toBeTruthy();
    expect(within(chinese).getByText('Plays: the built-in voice (超文 (Chaowen))')).toBeTruthy();
    expect(within(chinese).getByRole('status').textContent).toBe('超文 (Chaowen) is now the Chinese voice.');
    await waitFor(() => expect(document.activeElement).toBe(testButton));
    expect(await screen.findByText(/^Downloaded voices take 63 MB on this device\./)).toBeTruthy();
  });

  it('does not download without permission, and says why under the voice', async () => {
    const b = backend(world());
    render(<VoicesSettings deps={{ call: b.call, requestAccess: async () => false, systemVoices: () => [] }} />);
    const german = await block('German');
    await userEvent.click(within(german).getByRole('button', { name: 'Download the German voice Thorsten (63 MB)' }));
    expect(within(voiceRow(german, 'Thorsten')).getByRole('alert').textContent).toBe('Without permission to reach Hugging Face, the voice cannot be downloaded.');
    expect(b.calls.some((m) => m.type === 'tts:install')).toBe(false);
  });

  it('keeps two downloaded voices: switches between them with Use, no download, and removes one on its own', async () => {
    const w = world({ downloaded: new Set([THORSTEN, SUPERTONIC_DE]), inUse: new Map([['de', THORSTEN]]), accepted: new Set([SUPERTONIC_DE]) });
    const b = backend(w);
    const requestAccess = vi.fn(async () => true);
    render(<VoicesSettings deps={{ call: b.call, requestAccess, systemVoices: () => [] }} />);
    const german = await block('German');
    const supertonic = () => voiceRow(german, 'Supertonic 3 (F1)');
    expect(voiceRow(german, 'Thorsten').getAttribute('data-state')).toBe('inUse');
    expect(supertonic().getAttribute('data-state')).toBe('downloaded');
    // The voice in use is tested; the other one is switched to.
    expect(within(supertonic()).queryByRole('button', { name: /^Test/ })).toBeNull();
    // Terms accepted and voice downloaded: no terms box any more.
    expect(within(supertonic()).queryByRole('checkbox')).toBeNull();
    await userEvent.click(within(supertonic()).getByRole('button', { name: 'Use Supertonic 3 (F1) as the German voice' }));
    expect(b.calls).toContainEqual({ type: 'tts:use', voiceId: SUPERTONIC_DE });
    expect(requestAccess).not.toHaveBeenCalled();
    expect(b.calls.some((m) => m.type === 'tts:install')).toBe(false);
    await waitFor(() => expect(supertonic().getAttribute('data-state')).toBe('inUse'));
    expect(voiceRow(german, 'Thorsten').getAttribute('data-state')).toBe('downloaded');
    expect(within(german).getByText('Plays: the built-in voice (Supertonic 3 (F1))')).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(within(supertonic()).getByRole('button', { name: /^Test the German voice/ })));
    // Back to Thorsten: only its row speaks of being the voice now.
    await userEvent.click(within(voiceRow(german, 'Thorsten')).getByRole('button', { name: 'Use Thorsten as the German voice' }));
    await waitFor(() => expect(voiceRow(german, 'Thorsten').getAttribute('data-state')).toBe('inUse'));
    expect(within(voiceRow(german, 'Thorsten')).getByRole('status').textContent).toBe('Thorsten is now the German voice.');
    expect(within(supertonic()).getByRole('status').textContent).toBe('');

    await userEvent.click(within(voiceRow(german, 'Thorsten')).getByRole('button', { name: 'Remove the German voice Thorsten' }));
    expect(b.calls).toContainEqual({ type: 'tts:remove', lang: 'de', voiceId: THORSTEN });
    await waitFor(() => expect(voiceRow(german, 'Thorsten').getAttribute('data-state')).toBe('notDownloaded'));
    // The language falls back to its other downloaded voice.
    expect(supertonic().getAttribute('data-state')).toBe('inUse');
    expect(within(voiceRow(german, 'Thorsten')).getByRole('status').textContent).toBe('Thorsten was removed.');
    // Focus stays on the row: its Download button replaced Remove.
    await waitFor(() => expect(document.activeElement).toBe(within(voiceRow(german, 'Thorsten')).getByRole('button', { name: /^Download the German voice Thorsten/ })));
  });

  it('tests the voice in use and shows a failed download under its voice only', async () => {
    const w = world({ downloaded: new Set([THORSTEN]), inUse: new Map([['de', THORSTEN]]) });
    w.progress.set(voiceFor('ja')!.id, { state: 'error', received: 5, total: 10, error: 'The download failed (HTTP 503).', voiceId: voiceFor('ja')!.id });
    const b = backend(w);
    const speak = vi.fn(async () => ({ kind: 'voice' as const, builtIn: true, label: 'Computer voice (built-in, Thorsten), not a recording' }));
    render(<VoicesSettings deps={{ call: b.call, speak, systemVoices: () => [] }} />);
    const japanese = await block('Japanese');
    expect(within(voiceRow(japanese, 'Hi-Fi-CAPTAIN')).getByRole('alert').textContent).toBe('The download failed (HTTP 503).');
    expect(within(voiceRow(japanese, 'Alpha (Kokoro)')).queryByRole('alert')).toBeNull();
    const german = await block('German');
    await userEvent.click(within(german).getByRole('button', { name: 'Test the German voice (Thorsten)' }));
    expect(speak).toHaveBeenCalledWith('de', 'Guten Tag! Wie geht es dir?');
    expect(await within(german).findByText('Computer voice (built-in, Thorsten), not a recording')).toBeTruthy();
  });

  it('drops a failed download’s message once the voice is downloaded after all (W26)', async () => {
    const w = world();
    const b = backend(w);
    let fail = true;
    const call = vi.fn(async (m: ModuleMessage) => {
      if (m.type === 'tts:install' && fail) {
        fail = false;
        throw new Error('The download failed (HTTP 503).');
      }
      if (m.type === 'tts:install') w.downloaded.add(THORSTEN).add(CHAOWEN);
      return b.call(m);
    });
    render(<VoicesSettings deps={{ call, requestAccess: async () => true, systemVoices: () => [] }} />);
    const german = await block('German');
    await userEvent.click(within(german).getByRole('button', { name: /^Download the German voice Thorsten/ }));
    expect((await within(german).findByRole('alert')).textContent).toBe('The download failed (HTTP 503).');
    // Downloaded later from elsewhere (the word panel, another settings tab): the next look clears the error.
    await userEvent.click(screen.getByRole('button', { name: /^Download the Chinese voice/ }));
    await waitFor(() => expect(voiceRow(german, 'Thorsten').getAttribute('data-state')).toBe('downloaded'));
    await waitFor(() => expect(screen.queryByText('The download failed (HTTP 503).')).toBeNull());
  });

  it('saves “prefer the built-in voice” and then names the built-in voice as the one that plays', async () => {
    const b = backend(world({ downloaded: new Set([THORSTEN]), inUse: new Map([['de', THORSTEN]]) }));
    const setPrefer = vi.fn(async () => undefined);
    render(<VoicesSettings deps={{ call: b.call, setPrefer, systemVoices: () => [anna] }} />);
    expect(await screen.findByText('Plays: your device’s voice (Anna)')).toBeTruthy();
    await userEvent.click(screen.getByRole('switch', { name: 'Prefer the built-in voice' }));
    expect(setPrefer).toHaveBeenCalledWith(true);
    expect(await screen.findByText('Plays: the built-in voice (Thorsten)')).toBeTruthy();
  });

  it('shows German interface texts', async () => {
    const { setLocale } = await import('../i18n/core.ts');
    setLocale('de');
    try {
      const b = backend(world({ downloaded: new Set([THORSTEN]), inUse: new Map([['de', THORSTEN]]) }));
      render(<VoicesSettings deps={{ call: b.call, systemVoices: () => [] }} />);
      const german = await block('Deutsch');
      expect(within(german).getByText('In Gebrauch')).toBeTruthy();
      expect(within(german).getByRole('button', { name: 'Stimme Supertonic 3 (F1) für Deutsch herunterladen (399 MB)' })).toBeTruthy();
    } finally {
      setLocale('en');
    }
  });
});
