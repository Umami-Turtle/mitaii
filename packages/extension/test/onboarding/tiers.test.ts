/**
 * LANG-02: the support tier shown where the learner picks a language comes from the engine
 * (`languageInfo`) and from what is installed: Full with a dedicated analyser and its pack, Good
 * with the generic tokeniser and a pack, Basic without a pack (and what a download would bring).
 */
import { readFile } from 'node:fs/promises';
import { initEngine } from '@mitaii/engine';
import { beforeAll, describe, expect, it, vi } from 'vitest';

const installed = new Map<string, { source: 'bundled' | 'installed' | 'none'; latest?: string }>();
vi.mock('../../lib/languages.ts', () => ({
  engineReady: async () => {},
  packInfo: async (lang: string) => ({ lang, glossLangs: [], install: { state: 'idle', received: 0, total: 0 }, ...(installed.get(lang) ?? { source: 'none' }) }),
}));
vi.mock('../../lib/packs/handler.ts', () => ({ PACK_LANGUAGES: ['de', 'ja', 'zh'] }));

const { tiers, onboardingHandler } = await import('../../lib/onboarding/handler.ts');
const { languageSupport } = await import('../../lib/onboarding/tiers.ts');

beforeAll(async () => {
  await initEngine(await readFile(new URL('../../../engine/pkg/mitaii_wasm_bg.wasm', import.meta.url)));
});

describe('support tiers', () => {
  it('follows what is installed, using the engine’s tiers', async () => {
    installed.clear();
    installed.set('de', { source: 'bundled' });
    installed.set('fr', { source: 'installed' });
    installed.set('es', { source: 'none', latest: '2026-12-01' });
    expect(await tiers(['de', 'ja', 'fr', 'es', 'ko'])).toEqual([
      // A dedicated analyser with its pack.
      { lang: 'de', tier: 'full' },
      // Japanese has a pack to download; until then words are only split.
      { lang: 'ja', tier: 'basic', withPack: 'full' },
      // The generic tokeniser with a (Wiktionary) pack.
      { lang: 'fr', tier: 'good' },
      { lang: 'es', tier: 'basic', withPack: 'good' },
      // No pack anywhere: basic, and nothing to promise.
      { lang: 'ko', tier: 'basic' },
    ]);
  });

  it('answers the pages’ message and checks it', async () => {
    installed.clear();
    expect(await onboardingHandler({ type: 'onboarding:tiers', langs: ['zh'] }, {} as never)).toEqual([{ lang: 'zh', tier: 'basic', withPack: 'full' }]);
    await expect(onboardingHandler({ type: 'onboarding:tiers', langs: 'zh' }, {} as never)).rejects.toThrow(/langs/);
  });

  it('says Basic, not an error, when the pack store cannot be read', async () => {
    const support = await languageSupport('de', { tierOf: (_lang, hasPack) => (hasPack ? 'full' : 'basic'), pack: () => Promise.reject(new Error('no IndexedDB')) });
    expect(support).toEqual({ lang: 'de', tier: 'basic' });
  });
});
