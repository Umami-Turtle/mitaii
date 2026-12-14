// @vitest-environment jsdom
import '../../test/setup-dom.ts';
import 'fake-indexeddb/auto';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeFakeBrowser } from './testing.ts';

const fake = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof makeFakeBrowser> }));
vi.mock('wxt/browser', () => ({
  get browser() {
    return fake.current.browser;
  },
}));

const { AiSection } = await import('../../entrypoints/options/sections/Ai.tsx');
const { aiHandler } = await import('./handler.ts');
const { AI_TEXT } = await import('./strings.ts');
const { json, stubFetch } = await import('./testing.ts');

const saved = () => fake.current.store.get('ai') as { enabled: boolean; provider: string; providers: Record<string, { apiKey: string; baseUrl: string }> } | undefined;

beforeEach(() => {
  fake.current = makeFakeBrowser();
  // The page's messages go through the real background handler.
  fake.current.browser.runtime.sendMessage.mockImplementation(async (message: never) => {
    try {
      return { ok: true, value: await aiHandler(message, {}) };
    } catch (error) {
      return { ok: false, error: String(error) };
    }
  });
});
afterEach(() => vi.unstubAllGlobals());

describe('AI help settings', () => {
  it('is off by default and asks for access to the provider when turned on', async () => {
    const user = userEvent.setup();
    render(<AiSection />);
    const toggle = await screen.findByRole('switch', { name: 'Use AI help' });
    expect(toggle).toHaveProperty('ariaChecked', 'false');
    await user.click(toggle);
    expect(fake.current.browser.permissions.request).toHaveBeenCalledWith({ origins: ['https://api.anthropic.com/*'] });
    await waitFor(() => expect(saved()?.enabled).toBe(true));
  });

  it('keeps the pasted key in local storage and tests the connection', async () => {
    const user = userEvent.setup();
    const { calls } = stubFetch(() => json({ id: 'model' }));
    fake.current.granted.add('https://api.anthropic.com/*');
    render(<AiSection />);
    const key = await screen.findByLabelText('API key');
    expect(screen.getByRole('status').textContent).toBe(AI_TEXT.noKey);
    await user.click(key);
    await user.paste('sk-ant-pasted');
    await waitFor(() => expect(saved()?.providers.anthropic!.apiKey).toBe('sk-ant-pasted'));
    await user.click(screen.getByRole('button', { name: 'Test connection' }));
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe(AI_TEXT.testOk));
    expect(calls.every((c) => c.url.startsWith('https://api.anthropic.com/') && c.headers['x-api-key'] === 'sk-ant-pasted')).toBe(true);
  });

  it('switches to Ollama: an address, no key, and a way to grant access', async () => {
    const user = userEvent.setup();
    fake.current.store.set('ai', { enabled: true });
    render(<AiSection />);
    await user.click(await screen.findByRole('radio', { name: 'Ollama (on this computer)' }));
    expect((screen.getByLabelText('Address') as HTMLInputElement).value).toBe('http://localhost:11434');
    expect(screen.queryByLabelText('API key')).toBeNull();
    await waitFor(() => expect(saved()?.provider).toBe('ollama'));
    const allow = await screen.findByRole('button', { name: 'Allow access to localhost:11434' });
    await user.click(allow);
    expect(fake.current.browser.permissions.request).toHaveBeenLastCalledWith({ origins: ['http://localhost/*'] });
    await waitFor(() => expect(screen.queryByRole('button', { name: /Allow access/ })).toBeNull());
  });
});
