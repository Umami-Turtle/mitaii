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
    storage: 0,
    voices: VOICES.map((v) => ({
      lang: v.lang,
      id: v.id,
      name: v.name,
      size: voiceSize(v),
      licence: v.licence,
      source: v.source,
      installed: false,
      inUse: false,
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

const japanese = async () => (await screen.findByRole('heading', { name: 'Japanese' })).closest('section') as HTMLElement;
const row = (block: HTMLElement, name: string) => within(block).getByRole('listitem', { name });

describe('Settings → computer voices, a language with several voices', () => {
  it('lists the Japanese voices, the recommended one first, and waits for “I accept” before downloading it', async () => {
    const b = backend(statusOf());
    const acceptTerms = vi.fn(async () => undefined);
    const requestAccess = vi.fn(async () => true);
    render(<VoicesSettings deps={{ call: b.call, acceptTerms, requestAccess, systemVoices: () => [] }} />);
    const block = await japanese();
    // The recommended voice is listed first (found in a real browser: it came second, after Kokoro).
    expect(within(block).getAllByRole('listitem').filter((li) => li.hasAttribute('data-voice-row')).map((li) => li.getAttribute('aria-labelledby') && document.getElementById(li.getAttribute('aria-labelledby')!)?.textContent)).toEqual(['Hi-Fi-CAPTAIN', 'Alpha (Kokoro)', 'Supertonic 3 (F1)']);
    const captain = row(block, 'Hi-Fi-CAPTAIN');
    expect(captain.textContent).toContain('Recommended');
    expect(captain.textContent).toContain('Quick, with Tokyo pitch accent. Non-commercial use only. · 77 MB');
    // The full credit stays (a licence requirement), behind “About this voice”.
    await userEvent.click(within(captain).getByRole('button', { name: 'About this voice: Hi-Fi-CAPTAIN, Japanese' }));
    expect(within(captain).getByText(/^Credit: Voice “ja_JP-hi_fi_captain-medium”.*Hi-Fi-CAPTAIN corpus by the National Institute/)).toBeTruthy();
    expect(within(captain).getByRole('link', { name: 'Hi-Fi-CAPTAIN corpus (NICT)' }).getAttribute('href')).toBe('https://ast-astrec.nict.go.jp/en/release/hi-fi-captain/');
    expect(within(captain).getByRole('link', { name: 'CC BY 4.0' })).toBeTruthy();
    expect(within(captain).getByText(/Free for non-commercial use only \(CC BY-NC-SA 4\.0\)/)).toBeTruthy();
    expect(within(captain).getByRole('link', { name: 'Read the full licence (CC BY-NC-SA 4.0)' }).getAttribute('href')).toContain('creativecommons.org/licenses/by-nc-sa/4.0');

    const download = within(captain).getByRole('button', { name: /^Download the Japanese voice Hi-Fi-CAPTAIN/ });
    expect(download.getAttribute('aria-disabled') ?? String((download as HTMLButtonElement).disabled)).toBe('true');
    await userEvent.click(download);
    expect(b.calls.some((m) => m.type === 'tts:install')).toBe(false);
    expect(within(captain).getByText('Accept the terms below to download this voice.')).toBeTruthy();

    await userEvent.click(within(captain).getByRole('checkbox', { name: 'I accept the terms of the Hi-Fi-CAPTAIN voice' }));
    expect(acceptTerms).toHaveBeenCalledWith('ja-hi-fi-captain-medium-1', true);
    await userEvent.click(within(captain).getByRole('button', { name: /^Download the Japanese voice Hi-Fi-CAPTAIN/ }));
    expect(requestAccess).toHaveBeenCalled();
    expect(b.calls).toContainEqual({ type: 'tts:install', lang: 'ja', voiceId: 'ja-hi-fi-captain-medium-1' });
    for (const entry of agent.snapshot().filter((e) => !e.offPage && e.component !== 'closed')) expect(entry.label, `${entry.component} has no name`).toBeTruthy();
  });

  it('lists OpenRAIL-M’s restrictions for Supertonic behind a toggle, and needs no acceptance for Kokoro', async () => {
    const b = backend(statusOf());
    render(<VoicesSettings deps={{ call: b.call, systemVoices: () => [] }} />);
    const block = await japanese();
    const supertonic = row(block, 'Supertonic 3 (F1)');
    expect(within(supertonic).getByText(/OpenRAIL-M licence, which does not allow/)).toBeTruthy();
    const toggle = within(supertonic).getByRole('button', { name: 'What the licence does not allow (12): Supertonic 3 (F1), Japanese' });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    await userEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(within(supertonic).getByText('to pretend to be someone else without their consent (deepfakes);')).toBeTruthy();
    expect(within(supertonic).getByText('to publish what it says without saying clearly that it was made by a machine;')).toBeTruthy();
    expect(within(supertonic).getByRole('link', { name: 'Read the full licence (OpenRAIL-M)' }).getAttribute('href')).toContain('supertonic-3/blob/main/LICENSE');
    expect(within(supertonic).getByText('Credit: Supertonic 3 by Supertone Inc.')).toBeTruthy();
    expect(within(supertonic).getByRole('button', { name: /^Download the Japanese voice Supertonic 3 \(F1\) \(39\d MB\)/ })).toBeTruthy();

    const kokoro = row(block, 'Alpha (Kokoro)');
    expect(within(kokoro).queryByRole('checkbox')).toBeNull();
    await userEvent.click(within(kokoro).getByRole('button', { name: /^Download the Japanese voice Alpha \(Kokoro\) \(93 MB\)/ }));
    expect(b.calls).toContainEqual({ type: 'tts:install', lang: 'ja', voiceId: 'ja-kokoro-jf-alpha-1' });
  });

  it('remembers terms accepted before; another downloaded voice of the language stays', async () => {
    const b = backend(statusOf({ 'ja-kokoro-jf-alpha-1': { installed: true, inUse: true }, 'ja-hi-fi-captain-medium-1': { accepted: true } }));
    render(<VoicesSettings deps={{ call: b.call, systemVoices: () => [] }} />);
    const block = await japanese();
    expect(row(block, 'Alpha (Kokoro)').getAttribute('data-state')).toBe('inUse');
    expect(within(block).getByRole('button', { name: 'Test the Japanese voice (Alpha (Kokoro))' })).toBeTruthy();
    expect(within(block).getByText('Plays: the built-in voice (Alpha (Kokoro))')).toBeTruthy();
    const captain = row(block, 'Hi-Fi-CAPTAIN');
    expect(within(captain).getByRole('checkbox', { name: 'I accept the terms of the Hi-Fi-CAPTAIN voice' }).getAttribute('aria-checked')).toBe('true');
    expect(within(block).queryByText(/replaces/)).toBeNull();
    await userEvent.click(within(captain).getByRole('button', { name: /^Download the Japanese voice Hi-Fi-CAPTAIN/ }));
    await waitFor(() => expect(b.calls).toContainEqual({ type: 'tts:install', lang: 'ja', voiceId: 'ja-hi-fi-captain-medium-1' }));
  });

  it('a voice whose files another language brought is downloaded, but waits for its own “I accept” before Use', async () => {
    const b = backend(statusOf({ 'ja-supertonic3-f1-1': { installed: true, inUse: true, accepted: true }, 'de-supertonic3-f1-1': { installed: true } }));
    render(<VoicesSettings deps={{ call: b.call, systemVoices: () => [] }} />);
    const german = (await screen.findByRole('heading', { name: 'German' })).closest('section') as HTMLElement;
    const supertonic = row(german, 'Supertonic 3 (F1)');
    expect(supertonic.getAttribute('data-state')).toBe('downloaded');
    const use = within(supertonic).getByRole('button', { name: 'Use Supertonic 3 (F1) as the German voice' });
    expect(use.getAttribute('aria-disabled') ?? String((use as HTMLButtonElement).disabled)).toBe('true');
    expect(within(supertonic).getByText('Accept the terms below to use this voice.')).toBeTruthy();
    await userEvent.click(within(supertonic).getByRole('checkbox', { name: 'I accept the terms of the Supertonic 3 (F1) voice' }));
    await userEvent.click(within(supertonic).getByRole('button', { name: 'Use Supertonic 3 (F1) as the German voice' }));
    expect(b.calls).toContainEqual({ type: 'tts:use', voiceId: 'de-supertonic3-f1-1' });
  });

  it('gives a single-voice language the same row: no terms, no credit', async () => {
    const b = backend(statusOf());
    render(<VoicesSettings deps={{ call: b.call, systemVoices: () => [] }} />);
    const chinese = (await screen.findByRole('heading', { name: 'Chinese' })).closest('section') as HTMLElement;
    const chaowen = row(chinese, '超文 (Chaowen)');
    expect(within(chaowen).queryByRole('checkbox')).toBeNull();
    expect(within(chaowen).queryByText(/^Credit:/)).toBeNull();
    expect(within(chaowen).getByRole('button', { name: 'About this voice: 超文 (Chaowen), Chinese' })).toBeTruthy();
  });
});
