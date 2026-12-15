// @vitest-environment jsdom
import '../../test/setup-dom.ts';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createAgent } from '@ui-sdk/react/agent';
import { describe, expect, it, vi } from 'vitest';

vi.mock('wxt/browser', () => ({ browser: { storage: { local: { get: async () => ({}), set: async () => {} } }, runtime: { sendMessage: vi.fn() }, permissions: { request: vi.fn(async () => true) } } }));

const { VoicesSettings } = await import('./VoicesSettings.tsx');
const { VOICES, voiceFor, voiceSize } = await import('./catalog.ts');
import type { TtsStatus, VoiceStatus } from './handler.ts';
import type { ModuleMessage } from '../modules/types.ts';

const agent = createAgent();

function statusOf(over: Partial<Record<string, Partial<VoiceStatus>>> = {}, prefer = false): TtsStatus {
  return {
    settings: { preferBuiltIn: prefer },
    // Overrides by language apply to the language's preselected voice.
    voices: VOICES.map((v) => {
      const preferred = voiceFor(v.lang)!.id === v.id;
      return { lang: v.lang, id: v.id, name: v.name, size: voiceSize(v), licence: v.licence, source: v.source, installed: false, progress: { state: 'idle' as const, received: 0, total: 0 }, engine: v.engine, preferred, ...(v.terms ? { terms: v.terms, accepted: false } : {}), ...(v.credit ? { credit: v.credit } : {}), ...(preferred ? over[v.lang] : {}) };
    }),
  };
}

function backend(initial: TtsStatus) {
  let status = initial;
  const calls: ModuleMessage[] = [];
  let finishInstall: () => void = () => {};
  const call = vi.fn(async (m: ModuleMessage) => {
    calls.push(m);
    if (m.type === 'tts:status') return status;
    if (m.type === 'tts:install') {
      status = statusOf({ [String(m.lang)]: { progress: { state: 'downloading', received: 31_000_000, total: 63_228_439 } } });
      await new Promise<void>((r) => (finishInstall = r));
      status = statusOf({ [String(m.lang)]: { installed: true } });
      return true;
    }
    if (m.type === 'tts:remove') {
      status = statusOf();
      return true;
    }
    return undefined;
  });
  return { call, calls, finish: () => finishInstall(), set: (s: TtsStatus) => (status = s) };
}

const anna = { name: 'Anna', lang: 'de-DE', localService: true, default: true } as SpeechSynthesisVoice;

describe('Settings → computer voices', () => {
  it('lists each language’s voice with its size and licence, and what plays now', async () => {
    const b = backend(statusOf());
    render(<VoicesSettings deps={{ call: b.call, systemVoices: () => [anna] }} />);
    expect(await screen.findByText('German: Thorsten')).toBeTruthy();
    expect(screen.getByText('Japanese: Hi-Fi-CAPTAIN')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Download the German voice (63 MB)' })).toBeTruthy();
    expect(screen.getAllByRole('link', { name: 'Licence: CC0 (public domain)' })[0]!.getAttribute('href')).toContain('MODEL_CARD');
    expect(screen.getByRole('link', { name: 'Licence: CC BY-NC-SA 4.0' })).toBeTruthy();
    expect(screen.getByText('Plays: your device’s voice (Anna)')).toBeTruthy();
    expect(screen.getAllByText('Plays: nothing yet: this device has no voice for the language')).toHaveLength(2);
    for (const entry of agent.snapshot().filter((e) => !e.offPage)) expect(entry.label, `${entry.component} has no name`).toBeTruthy();
  });

  it('asks for the host from the click, then downloads with progress', async () => {
    const b = backend(statusOf());
    const requestAccess = vi.fn(async () => true);
    render(<VoicesSettings deps={{ call: b.call, requestAccess, systemVoices: () => [] }} />);
    await userEvent.click(await screen.findByRole('button', { name: 'Download the Chinese voice (63 MB)' }));
    expect(requestAccess).toHaveBeenCalled();
    expect(b.calls).toContainEqual({ type: 'tts:install', lang: 'zh', voiceId: voiceFor('zh')!.id });
    await waitFor(() => expect(screen.getByRole('progressbar')).toBeTruthy());
    expect(screen.getAllByText(/Downloading… 49%/).length).toBeGreaterThan(0);
    b.finish();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Test the Chinese voice' })).toBeTruthy());
    expect(screen.getByText('Plays: the built-in voice (超文 (Chaowen))')).toBeTruthy();
  });

  it('does not download without permission, and says why', async () => {
    const b = backend(statusOf());
    render(<VoicesSettings deps={{ call: b.call, requestAccess: async () => false, systemVoices: () => [] }} />);
    await userEvent.click(await screen.findByRole('button', { name: 'Download the German voice (63 MB)' }));
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', 'Without permission to reach Hugging Face, the voice cannot be downloaded.');
    expect(b.calls.some((m) => m.type === 'tts:install')).toBe(false);
  });

  it('tests and removes a downloaded voice, and shows a failed download', async () => {
    const b = backend(statusOf({ de: { installed: true }, ja: { progress: { state: 'error', received: 5, total: 10, error: 'The download failed (HTTP 503).' } } }));
    const speak = vi.fn(async () => ({ kind: 'voice' as const, builtIn: true, label: 'Computer voice (built-in, Thorsten), not a recording' }));
    render(<VoicesSettings deps={{ call: b.call, speak, systemVoices: () => [] }} />);
    expect(await screen.findByText('The download failed (HTTP 503).')).toBeTruthy();
    await userEvent.click(await screen.findByRole('button', { name: 'Test the German voice' }));
    expect(speak).toHaveBeenCalledWith('de', 'Guten Tag! Wie geht es dir?');
    expect(await screen.findByText('Computer voice (built-in, Thorsten), not a recording')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Remove the German voice' }));
    expect(b.calls).toContainEqual({ type: 'tts:remove', lang: 'de' });
    expect(await screen.findByRole('button', { name: 'Download the German voice (63 MB)' })).toBeTruthy();
  });

  it('saves “prefer the built-in voice” and then names the built-in voice as the one that plays', async () => {
    const b = backend(statusOf({ de: { installed: true } }));
    const setPrefer = vi.fn(async () => undefined);
    render(<VoicesSettings deps={{ call: b.call, setPrefer, systemVoices: () => [anna] }} />);
    expect(await screen.findByText('Plays: your device’s voice (Anna)')).toBeTruthy();
    await userEvent.click(screen.getByRole('switch', { name: 'Prefer the built-in voice' }));
    expect(setPrefer).toHaveBeenCalledWith(true);
    expect(await screen.findByText('Plays: the built-in voice (Thorsten)')).toBeTruthy();
  });
});
