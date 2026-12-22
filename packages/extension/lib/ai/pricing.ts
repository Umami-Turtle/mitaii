/**
 * W58 (AI-14, AI-15): what a model costs, and how many tokens a prompt is, for the spend meter and the
 * cost estimate shown before a batch run.
 *
 * Prices, in US dollars per million tokens (input, output), come from, in this order:
 * 1. the learner, who may enter a price for any model (an OpenAI-compatible service's, say);
 * 2. free for Ollama (it runs on the learner's computer);
 * 3. Anthropic's published list for Claude models (**Documented**: Anthropic's pricing table, as of
 *    2026-12-10; Claude Haiku 5.5's price is for prompts up to 100K tokens, which mitaii's always are);
 * 4. OpenRouter's own model list, which gives each model's price per token (**Documented**: its API
 *    reference); its free models and the free router cost nothing.
 * Otherwise the price is unknown: tokens are still counted, the cost is not, and the meter says so.
 */
import type { ProviderId } from './types.ts';
import type { PriceSource } from './types.ts';

export interface Price {
  /** US dollars per million input tokens. */
  input: number;
  /** US dollars per million output tokens. */
  output: number;
  source: PriceSource;
}

/** Anthropic's list prices (input, output per million tokens). */
export const LIST_PRICES: Readonly<Record<string, readonly [number, number]>> = {
  'claude-haiku-5-5': [0.1, 0.5],
  'claude-sonnet-5-6': [2, 10],
  'claude-opus-5-6': [4, 20],
  'claude-sonnet-5-5': [2, 10],
  'claude-opus-5-5': [4, 20],
  'claude-fable-5-2': [8, 40],
  'claude-fable-5-1': [10, 50],
  'claude-fable-5': [10, 50],
  'claude-opus-5': [5, 25],
  'claude-sonnet-5': [2, 10],
  'claude-opus-4-8': [5, 25],
  'claude-opus-4-7': [5, 25],
  'claude-opus-4-6': [5, 25],
  'claude-sonnet-4-6': [3, 15],
  'claude-haiku-4-5': [1, 5],
};

/** What OpenRouter's model list says a model costs (per token, as it lists them). */
export interface ListedPrice {
  id: string;
  /** Dollars per input token, as a decimal string ("0.000001"); "-1" for routers whose price varies. */
  prompt?: string;
  completion?: string;
  free?: boolean;
}

const perMillion = (perToken: string | undefined): number | undefined => {
  if (typeof perToken !== 'string' || perToken.trim() === '') return undefined;
  const n = Number(perToken);
  return Number.isFinite(n) && n >= 0 ? n * 1e6 : undefined;
};

/** The price of a model, or undefined when it is not known. */
export function priceFor(
  provider: ProviderId,
  model: string,
  learnerPrices: Record<string, { input: number; output: number }> = {},
  listed: ListedPrice[] = [],
): Price | undefined {
  const own = learnerPrices[model.trim()];
  if (own && Number.isFinite(own.input) && Number.isFinite(own.output) && own.input >= 0 && own.output >= 0) return { input: own.input, output: own.output, source: 'learner' };
  if (provider === 'ollama') return { input: 0, output: 0, source: 'local' };
  if (provider === 'anthropic') {
    const list = LIST_PRICES[model.trim()];
    return list ? { input: list[0], output: list[1], source: 'list' } : undefined;
  }
  if (provider === 'openrouter') {
    if (model === 'openrouter/free' || model.endsWith(':free')) return { input: 0, output: 0, source: 'provider' };
    const entry = listed.find((m) => m.id === model);
    if (!entry) return undefined;
    if (entry.free) return { input: 0, output: 0, source: 'provider' };
    const input = perMillion(entry.prompt);
    const output = perMillion(entry.completion);
    return input !== undefined && output !== undefined ? { input, output, source: 'provider' } : undefined;
  }
  return undefined;
}

/** Dollars for a number of tokens at a price. */
export function costOf(price: Pick<Price, 'input' | 'output'>, inputTokens: number, outputTokens: number): number {
  return (Math.max(0, inputTokens) * price.input + Math.max(0, outputTokens) * price.output) / 1e6;
}

// Han, kana, hangul, and other scripts without spaces: about one token per character; other text about
// 3.5 characters per token. A rough guide (**Assumed**, close to what Claude's and OpenAI's tokenizers
// give for German, English and Japanese sentences), which is why the estimate says "about".
const DENSE = /[぀-ヿ㐀-鿿豈-﫿가-힯฀-๿က-႟]/gu;

/** About how many tokens a text is. */
export function estimateTokens(text: string): number {
  if (!text) return 0;
  const dense = text.match(DENSE)?.length ?? 0;
  const rest = text.length - dense;
  return Math.ceil(dense * 1.2 + rest / 3.5);
}
