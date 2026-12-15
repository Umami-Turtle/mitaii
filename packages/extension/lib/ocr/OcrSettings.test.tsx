// @vitest-environment jsdom
import '../../test/setup-dom.ts';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createAgent } from '@ui-sdk/react/agent';
import { describe, expect, it, vi } from 'vitest';

vi.mock('wxt/browser', () => ({ browser: { storage: { local: { get: async () => ({}), set: async () => {} } }, runtime: { sendMessage: vi.fn() }, permissions: { request: vi.fn(async () => true) } } }));

const { OcrSettings } = await import('./OcrSettings.tsx');
import type { OcrStatus } from './handler.ts';
import type { OcrSettings as Choices } from './settings.ts';
import type { ModuleMessage } from '../modules/types.ts';

const agent = createAgent();

function backend(start: Partial<OcrStatus> = {}, hold = false) {
  let finish = () => {};
  const s: OcrStatus = { reads: { count: 0, ms: 0, failed: 0 }, hostOpen: false, settings: { enabled: false, auto: true, band: 'auto' }, modelId: 'ppocr-v6-small', size: 23_090_547, installed: false, progress: { state: 'idle', received: 0, total: 0 }, licence: 'Apache-2.0', langSupported: true, ...start };
  const calls: ModuleMessage[] = [];
  const call = vi.fn(async (m: ModuleMessage) => {
    calls.push(m);
    if (m.type === 'ocr:status') return structuredClone(s);
    if (m.type === 'ocr:install') {
      if (hold) {
        s.progress = { state: 'downloading', received: 11_545_000, total: s.size };
        await new Promise<void>((r) => (finish = r));
        s.progress = { state: 'idle', received: 0, total: 0 };
      }
      s.installed = true;
      return true;
    }
    if (m.type === 'ocr:remove') {
      s.installed = false;
      return true;
    }
    return true;
  });
  const update = vi.fn(async (c: Partial<Choices>) => void (s.settings = { ...s.settings, ...c }));
  return { s, call, calls, update, finish: () => finish() };
}

const deps = (b: ReturnType<typeof backend>, over: Record<string, unknown> = {}) => ({ call: b.call, update: b.update, targetLang: async () => 'zh', requestAccess: vi.fn(async () => true), ...over });

describe('Settings → Reading from the picture', () => {
  it('asks for the host from the click, downloads with progress, then reading is on', async () => {
    const b = backend({}, true);
    const d = deps(b);
    render(<OcrSettings deps={d} />);
    const sw = await screen.findByRole('switch', { name: 'Read subtitles from the picture' });
    expect(screen.getByText(/Downloads a text reader once \(23 MB\)/)).toBeTruthy();
    expect(screen.getByText('Your language, Chinese, can be read.')).toBeTruthy();
    await userEvent.click(sw);
    expect(d.requestAccess).toHaveBeenCalled();
    await waitFor(() => expect(screen.getByRole('progressbar')).toBeTruthy());
    b.finish();
    await waitFor(() => expect(screen.getByText(/The text reader is downloaded \(23 MB\)/)).toBeTruthy());
    expect(b.update).toHaveBeenCalledWith({ enabled: true });
    expect(screen.getByRole('switch', { name: 'Read subtitles from the picture' }).getAttribute('aria-checked')).toBe('true');
    for (const entry of agent.snapshot().filter((e) => !e.offPage && e.component !== 'closed')) expect(entry.label, `${entry.component} has no name`).toBeTruthy();
  });

  it('does not download without permission, and says why', async () => {
    const b = backend();
    render(<OcrSettings deps={deps(b, { requestAccess: async () => false })} />);
    await userEvent.click(await screen.findByRole('switch', { name: 'Read subtitles from the picture' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/permission to reach Hugging Face/);
    expect(b.calls.some((c) => c.type === 'ocr:install')).toBe(false);
  });

  it('switches off, removes the download, changes where the subtitles are, and forgets what was read', async () => {
    const b = backend({ installed: true, settings: { enabled: true, auto: true, band: 'auto' } });
    render(<OcrSettings deps={deps(b)} />);
    const sw = await screen.findByRole('switch', { name: 'Read subtitles from the picture' });
    expect(sw.getAttribute('aria-checked')).toBe('true');
    await userEvent.click(screen.getByRole('switch', { name: 'Start by itself when a video has no subtitles' }));
    expect(b.update).toHaveBeenCalledWith({ auto: false });
    await userEvent.click(screen.getByRole('combobox', { name: 'Where the subtitles are' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Top of the picture' }));
    expect(b.update).toHaveBeenCalledWith({ band: 'top' });
    await userEvent.click(screen.getByRole('button', { name: 'Forget what was read' }));
    expect(b.calls).toContainEqual({ type: 'ocr:clearReadings' });
    await userEvent.click(screen.getByRole('button', { name: 'Remove the text reader' }));
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('The text reader was removed.'));
    expect(b.update).toHaveBeenCalledWith({ enabled: false });
    expect(screen.queryByRole('button', { name: 'Remove the text reader' })).toBeNull();
  });

  it('says when the learner’s language cannot be read', async () => {
    const b = backend({ langSupported: false });
    render(<OcrSettings deps={{ ...deps(b), targetLang: async () => 'ko' }} />);
    expect(await screen.findByText('Reading Korean from the picture isn’t available yet.')).toBeTruthy();
  });
});
