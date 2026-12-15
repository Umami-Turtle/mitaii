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

/** The background's status: every voice, with per-voice overrides. */
function statusOf(over: Record<string, Partial<VoiceStatus>> = {}): TtsStatus {
  return {
    settings: { preferBuiltIn: false },
    voices: VOICES.map((v) => ({
      lang: v.lang,
      id: v.id,
      name: v.name,
      size: voiceSize(v),
      licence: v.licence,
      source: v.source,
      installed: false,
      progress: { state: 'idle' as const, received: 0, total: 0 },
      engine: v.engine,
      preferred: voiceFor(v.lang)!.id === v.id,
      ...(v.terms ? { terms: v.terms, accepted: false } : {}),
      ...(v.credit ? { credit: v.credit } : {}),
      ...(v.creditLinks ? { creditLinks: v.creditLinks } : {}),
      ...over[v.id],
    })),
  };
}

function backend(status: TtsStatus) {
  const calls: ModuleMessage[] = [];
  const call = vi.fn(async (m: ModuleMessage) => {
    calls.push(m);
    return m.type === 'tts:status' ? status : true;
  });
  return { call, calls };
}

const japaneseRow = async () => (await screen.findByText(/^Japanese: /)).closest('li')!;

describe('Settings → computer voices, a language with several voices', () => {
  it('offers the Japanese voices, recommends the quick one, and waits for “I accept” before downloading it', async () => {
    const b = backend(statusOf());
    const acceptTerms = vi.fn(async () => undefined);
    const requestAccess = vi.fn(async () => true);
    render(<VoicesSettings deps={{ call: b.call, acceptTerms, requestAccess, systemVoices: () => [] }} />);
    const row = await japaneseRow();
    expect(within(row).getByText('Japanese: Hi-Fi-CAPTAIN')).toBeTruthy();
    const group = within(row).getByRole('radiogroup', { name: 'Voice for Japanese' });
    // The recommended voice is listed first (found in a real browser: it came second, after Kokoro).
    expect(within(group).getAllByRole('radio').map((r) => r.closest('label')?.textContent)).toEqual(['Hi-Fi-CAPTAIN (recommended)', 'Alpha (Kokoro)', 'Supertonic 3 (F1)']);
    expect(within(group).getByRole('radio', { name: 'Hi-Fi-CAPTAIN (recommended)' }).getAttribute('aria-checked')).toBe('true');
    expect(within(row).getByText(/^Credit: Voice “ja_JP-hi_fi_captain-medium”.*Hi-Fi-CAPTAIN corpus by the National Institute/)).toBeTruthy();
    expect(within(row).getByRole('link', { name: 'Hi-Fi-CAPTAIN corpus (NICT)' }).getAttribute('href')).toBe('https://ast-astrec.nict.go.jp/en/release/hi-fi-captain/');
    expect(within(row).getByRole('link', { name: 'CC BY 4.0' })).toBeTruthy();
    expect(within(row).getByText(/Free for non-commercial use only \(CC BY-NC-SA 4\.0\)/)).toBeTruthy();
    expect(within(row).getByRole('link', { name: 'Read the full licence (CC BY-NC-SA 4.0)' }).getAttribute('href')).toContain('creativecommons.org/licenses/by-nc-sa/4.0');

    const download = within(row).getByRole('button', { name: /^Download the Japanese voice/ });
    expect(download.getAttribute('aria-disabled') ?? String((download as HTMLButtonElement).disabled)).toBe('true');
    await userEvent.click(download);
    expect(b.calls.some((m) => m.type === 'tts:install')).toBe(false);
    expect(within(row).getByText('Accept the voice’s terms above to download it.')).toBeTruthy();

    await userEvent.click(within(row).getByRole('checkbox', { name: 'I accept the terms of the Hi-Fi-CAPTAIN voice' }));
    expect(acceptTerms).toHaveBeenCalledWith('ja-hi-fi-captain-medium-1', true);
    await userEvent.click(within(row).getByRole('button', { name: /^Download the Japanese voice/ }));
    expect(requestAccess).toHaveBeenCalled();
    expect(b.calls).toContainEqual({ type: 'tts:install', lang: 'ja', voiceId: 'ja-hi-fi-captain-medium-1' });
    for (const entry of agent.snapshot().filter((e) => !e.offPage)) expect(entry.label, `${entry.component} has no name`).toBeTruthy();
  });

  it('lists OpenRAIL-M’s restrictions for Supertonic, and needs no acceptance for Kokoro', async () => {
    const b = backend(statusOf());
    render(<VoicesSettings deps={{ call: b.call, systemVoices: () => [] }} />);
    const row = await japaneseRow();
    await userEvent.click(within(row).getByRole('radio', { name: 'Supertonic 3 (F1)' }));
    expect(within(row).getByText('Japanese: Supertonic 3 (F1)')).toBeTruthy();
    expect(within(row).getByText(/OpenRAIL-M licence, which does not allow/)).toBeTruthy();
    expect(within(row).getByText('to pretend to be someone else without their consent (deepfakes);')).toBeTruthy();
    expect(within(row).getByText('to publish what it says without saying clearly that it was made by a machine;')).toBeTruthy();
    expect(within(row).getByRole('link', { name: 'Read the full licence (OpenRAIL-M)' }).getAttribute('href')).toContain('supertonic-3/blob/main/LICENSE');
    expect(within(row).getByText('Credit: Supertonic 3 by Supertone Inc.')).toBeTruthy();
    expect(within(row).getByRole('button', { name: /^Download the Japanese voice \(39\d MB\)/ })).toBeTruthy();

    await userEvent.click(within(row).getByRole('radio', { name: 'Alpha (Kokoro)' }));
    expect(within(row).queryByRole('checkbox')).toBeNull();
    await userEvent.click(within(row).getByRole('button', { name: /^Download the Japanese voice \(93 MB\)/ }));
    expect(b.calls).toContainEqual({ type: 'tts:install', lang: 'ja', voiceId: 'ja-kokoro-jf-alpha-1' });
  });

  it('remembers terms accepted before, and says a new voice replaces the downloaded one', async () => {
    const b = backend(statusOf({ 'ja-kokoro-jf-alpha-1': { installed: true }, 'ja-hi-fi-captain-medium-1': { accepted: true } }));
    render(<VoicesSettings deps={{ call: b.call, systemVoices: () => [] }} />);
    const row = await japaneseRow();
    expect(within(row).getByText('Japanese: Alpha (Kokoro)')).toBeTruthy();
    expect(within(row).getByRole('button', { name: 'Test the Japanese voice' })).toBeTruthy();
    expect(within(row).getByText('Plays: the built-in voice (Alpha (Kokoro))')).toBeTruthy();
    await userEvent.click(within(row).getByRole('radio', { name: 'Hi-Fi-CAPTAIN (recommended)' }));
    expect(within(row).getByRole('checkbox', { name: 'I accept the terms of the Hi-Fi-CAPTAIN voice' }).getAttribute('aria-checked')).toBe('true');
    expect(within(row).getByText('Downloading this voice replaces the Japanese voice you have now.')).toBeTruthy();
    await userEvent.click(within(row).getByRole('button', { name: /^Download the Japanese voice/ }));
    await waitFor(() => expect(b.calls).toContainEqual({ type: 'tts:install', lang: 'ja', voiceId: 'ja-hi-fi-captain-medium-1' }));
  });

  it('keeps a single-voice language as it was: no choice, no terms', async () => {
    const b = backend(statusOf());
    render(<VoicesSettings deps={{ call: b.call, systemVoices: () => [] }} />);
    const row = (await screen.findByText('Chinese: 超文 (Chaowen)')).closest('li')!;
    expect(within(row).queryByRole('radiogroup')).toBeNull();
    expect(within(row).queryByRole('checkbox')).toBeNull();
    expect(within(row).queryByText(/^Credit:/)).toBeNull();
  });
});
