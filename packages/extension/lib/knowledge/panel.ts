/**
 * W54: what the pinned word panel says about knowing a word beyond its state, in the word popup:
 * - reading and listening apart (KNOW-19): "You read it well; by ear, not yet.";
 * - its family (KNOW-20): "You know entscheiden." for a word not known itself.
 *
 * Framework-free and without the engine (the popup runs in video pages); the figures come from the
 * background (`knowledge:channels`, `knowledge:family`).
 */
import type { EarChannels, KnowLevel, Token } from '@mitaii/engine/view';
import { h } from '../dom.ts';
import { getLocale, t } from '../i18n/core.ts';
import { callModule } from '../modules/types.ts';
import type { FamilyHint } from './family.ts';
import { wordOf } from './watch.ts';

export interface KnowingPanel {
  channels: EarChannels | null;
  family: FamilyHint | null;
}

/** The compound parts of a token, as the family hint takes them. */
export function partsOf(token: Pick<Token, 'parts'>): { key: string; lemma: string }[] {
  return (token.parts ?? []).filter((p) => p.itemKey).map((p) => ({ key: p.itemKey!, lemma: p.lemma ?? p.text }));
}

export async function loadKnowingPanel(lang: string, token: Pick<Token, 'itemKey' | 'parts'>): Promise<KnowingPanel | undefined> {
  const key = token.itemKey;
  if (!key) return undefined;
  const [channels, family] = await Promise.all([
    callModule<EarChannels | null>({ type: 'knowledge:channels', lang, key }).catch(() => null),
    callModule<FamilyHint>({ type: 'knowledge:family', lang, key, parts: partsOf(token) }).catch(() => null),
  ]);
  return { channels, family };
}

const READ: Record<KnowLevel, () => string> = {
  well: () => t('knowing.read.well'),
  some: () => t('knowing.read.some'),
  notYet: () => t('knowing.read.notYet'),
};
const EAR: Record<KnowLevel, () => string> = {
  well: () => t('knowing.ear.well'),
  some: () => t('knowing.ear.some'),
  notYet: () => t('knowing.ear.notYet'),
};

/** The sentence about reading and listening, or undefined when there is nothing to tell apart yet. */
export function channelsText(c: EarChannels | null | undefined): string | undefined {
  if (!c) return undefined;
  // A word neither read well nor heard says nothing new: its state already does.
  if (!c.measured && c.readingLevel === 'notYet') return undefined;
  const line = t('knowing.channels', { reading: READ[c.readingLevel](), ear: EAR[c.earLevel]() });
  return c.measured ? line : `${line} ${t('knowing.ear.guess')}`;
}

/** The panel's lines, or null. */
export function knowingBlock(data: KnowingPanel | undefined, state: string | undefined, lang: string): HTMLElement | null {
  if (!data) return null;
  const ear = channelsText(data.channels);
  const family = data.family?.known.length && state !== 'known' && state !== 'ignored' ? data.family : undefined;
  if (!ear && !family) return null;
  const out = h('div', 'wp-knowing');
  if (ear) out.append(h('div', 'wp-knowing-ear', ear));
  if (family) {
    // "You know {words}." with the words marked as the learned language (the list in the interface language's way).
    const words = family.known.slice(0, 2).map((r) => r.lemma || wordOf(r.key));
    const [before, after] = t('knowing.family', { words: '\u0000' }).split('\u0000');
    const line = h('div', 'wp-knowing-family', before ?? '');
    for (const part of new Intl.ListFormat(getLocale(), { type: 'conjunction' }).formatToParts(words)) {
      if (part.type === 'element') {
        const span = h('span', undefined, part.value);
        span.lang = lang;
        line.append(span);
      } else line.append(part.value);
    }
    line.append(after ?? '');
    out.append(line);
  }
  return out;
}
