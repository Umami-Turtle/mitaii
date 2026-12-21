/**
 * AI help settings, under their own `storage.local` key (`ai`), and today's usage (`aiUsage`).
 *
 * The API key stays in `storage.local` (never `storage.sync`, which would copy it to the
 * learner's browser account) and is sent only to the provider it was pasted for.
 */
import { browser } from 'wxt/browser';
import { t } from '../i18n/core.ts';
import { LIST_PRICES } from './pricing.ts';
import { AI_TEXT } from './strings.ts';
import type { AiSettings, AiUsage, DepthSetting, LiteralMode, ProviderId, ProviderSettings } from './types.ts';

export const SETTINGS_KEY = 'ai';

/** OpenRouter's OpenAI-compatible API (Documented: openrouter.ai/docs, API reference). */
export const OPENROUTER_URL = 'https://openrouter.ai/api/v1';
/** OpenRouter's Free Models Router: picks a free model for each request (Documented: OpenRouter FAQ). */
export const OPENROUTER_FREE_ROUTER = 'openrouter/free';
export const USAGE_KEY = 'aiUsage';

export const DEFAULT_PROVIDERS: Record<ProviderId, ProviderSettings> = {
  anthropic: { baseUrl: 'https://api.anthropic.com', apiKey: '', wordModel: 'claude-haiku-5-5', explainModel: 'claude-sonnet-5-5' },
  // Covers OpenAI and the many services and local servers (llama.cpp, LM Studio) that copy its API.
  openai: { baseUrl: 'https://api.openai.com/v1', apiKey: '', wordModel: '', explainModel: '' },
  ollama: { baseUrl: 'http://localhost:11434', apiKey: '', wordModel: '', explainModel: '' },
  // The owner's choice (2026-12-15): free models to start with; any OpenRouter model can be named.
  openrouter: { baseUrl: OPENROUTER_URL, apiKey: '', wordModel: OPENROUTER_FREE_ROUTER, explainModel: OPENROUTER_FREE_ROUTER },
};

export const DEFAULT_AI_SETTINGS: AiSettings = {
  enabled: false,
  provider: 'anthropic',
  providers: DEFAULT_PROVIDERS,
  precompute: true,
  dailyLimit: 1000,
  // W58 (AI-15): a safety net in money, next to the request limit; the learner can raise it or set 0.
  monthlyCapUsd: 10,
  // W58 (AI-09)
  depth: 'auto',
  explainInTarget: false,
  // W58 (AI-07, AI-08): off until the learner turns them on.
  lineTranslation: false,
  lineTranslationAi: true,
  literal: 'off',
  prices: {},
};

const DEPTHS: readonly DepthSetting[] = ['auto', 'plain', 'standard', 'terse'];
const LITERAL_MODES: readonly LiteralMode[] = ['off', 'flags', 'always'];

/** W58: the learner's prices, kept only where both are numbers of 0 or more. */
function cleanPrices(raw: unknown): AiSettings['prices'] {
  if (!raw || typeof raw !== 'object') return {};
  const out: AiSettings['prices'] = {};
  for (const [model, p] of Object.entries(raw as Record<string, { input?: unknown; output?: unknown }>)) {
    const input = Number(p?.input);
    const output = Number(p?.output);
    if (model.trim() && Number.isFinite(input) && Number.isFinite(output) && input >= 0 && output >= 0) out[model.trim()] = { input, output };
  }
  return out;
}

/** Providers' names in the interface language. */
export const PROVIDER_NAMES: Readonly<Record<ProviderId, string>> = {
  get anthropic() {
    return t('ai.provider.anthropic');
  },
  get openai() {
    return t('ai.provider.openai');
  },
  get ollama() {
    return t('ai.provider.ollama');
  },
  get openrouter() {
    return t('ai.provider.openrouter');
  },
};

export async function loadAiSettings(): Promise<AiSettings> {
  const stored = (await browser.storage.local.get(SETTINGS_KEY))[SETTINGS_KEY] as Partial<AiSettings> | undefined;
  const providers = { ...DEFAULT_PROVIDERS };
  for (const id of Object.keys(providers) as ProviderId[]) providers[id] = { ...DEFAULT_PROVIDERS[id], ...stored?.providers?.[id] };
  // Anthropic's address is fixed: a key pasted for Claude goes nowhere else.
  providers.anthropic.baseUrl = DEFAULT_PROVIDERS.anthropic.baseUrl;
  // So is OpenRouter's.
  providers.openrouter.baseUrl = DEFAULT_PROVIDERS.openrouter.baseUrl;
  const merged = { ...DEFAULT_AI_SETTINGS, ...stored, providers };
  // W58: settings added later, checked, since anything may be stored.
  const cap = Number(merged.monthlyCapUsd);
  return {
    ...merged,
    monthlyCapUsd: Number.isFinite(cap) && cap >= 0 ? cap : DEFAULT_AI_SETTINGS.monthlyCapUsd,
    depth: DEPTHS.includes(merged.depth) ? merged.depth : 'auto',
    explainInTarget: merged.explainInTarget === true,
    lineTranslation: merged.lineTranslation === true,
    lineTranslationAi: merged.lineTranslationAi !== false,
    literal: LITERAL_MODES.includes(merged.literal) ? merged.literal : 'off',
    prices: cleanPrices(merged.prices),
  };
}

let writing: Promise<unknown> = Promise.resolve();

/** Change the settings; writes are queued so two quick changes do not lose one. */
export function updateAiSettings(change: (settings: AiSettings) => AiSettings): Promise<AiSettings> {
  const run = writing.then(async () => {
    const next = change(await loadAiSettings());
    await browser.storage.local.set({ [SETTINGS_KEY]: next });
    return next;
  });
  writing = run.catch(() => {});
  return run;
}

/** The active provider's settings. */
export function activeProvider(settings: AiSettings): ProviderSettings & { id: ProviderId } {
  return { id: settings.provider, ...settings.providers[settings.provider] };
}

/** The host permission a provider address needs, e.g. `https://api.anthropic.com/*`. Ports are left out: a pattern matches every port. */
export function providerOrigin(baseUrl: string): string | undefined {
  try {
    const url = new URL(baseUrl);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return undefined;
    return `${url.protocol}//${url.hostname}/*`;
  } catch {
    return undefined;
  }
}

/** What stops the provider from being used, ignoring the site permission; undefined when ready. */
export function settingsProblem(settings: AiSettings): string | undefined {
  const p = activeProvider(settings);
  if (!p.baseUrl.trim()) return AI_TEXT.noAddress;
  if (!providerOrigin(p.baseUrl)) return AI_TEXT.badAddress;
  if ((p.id === 'anthropic' || p.id === 'openrouter') && !p.apiKey.trim()) return AI_TEXT.noKey;
  if (!p.wordModel.trim() || !p.explainModel.trim()) return AI_TEXT.noModel;
  return undefined;
}

/** Whether the browser lets mitaii reach the active provider. */
export async function providerPermitted(settings: AiSettings): Promise<boolean> {
  const origin = providerOrigin(activeProvider(settings).baseUrl);
  if (!origin) return false;
  try {
    return await browser.permissions.contains({ origins: [origin] });
  } catch {
    return false;
  }
}

// ----- usage -----

/** Prices in US dollars per million tokens (input, output), for the cost estimate shown in settings (W58: the list in pricing.ts). */
const PRICES: Readonly<Record<string, readonly [number, number]>> = LIST_PRICES;

export function today(now = new Date()): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

export async function loadUsage(): Promise<AiUsage> {
  const stored = (await browser.storage.local.get(USAGE_KEY))[USAGE_KEY] as AiUsage | undefined;
  const day = today();
  return stored?.day === day ? stored : { day, requests: 0, inputTokens: 0, outputTokens: 0, costUsd: 0 };
}

let counting: Promise<unknown> = Promise.resolve();

/**
 * Count one request and its tokens against today. `costUsd` is the cost the provider reported
 * (OpenRouter does, 0 for free models); otherwise it is estimated from the known prices.
 */
export function recordUsage(model: string, inputTokens: number, outputTokens: number, costUsd?: number): Promise<AiUsage> {
  const run = counting.then(async () => {
    const usage = await loadUsage();
    const price = PRICES[model];
    const next: AiUsage = {
      day: usage.day,
      requests: usage.requests + 1,
      inputTokens: usage.inputTokens + inputTokens,
      outputTokens: usage.outputTokens + outputTokens,
      costUsd: (usage.costUsd ?? 0) + (costUsd ?? (price ? (inputTokens * price[0] + outputTokens * price[1]) / 1e6 : 0)),
    };
    await browser.storage.local.set({ [USAGE_KEY]: next });
    return next;
  });
  counting = run.catch(() => {});
  return run;
}

/** Whether today's limit still allows a request. */
export async function underLimit(settings: AiSettings): Promise<boolean> {
  if (!settings.dailyLimit) return true;
  return (await loadUsage()).requests < settings.dailyLimit;
}
