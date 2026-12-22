/**
 * W73 (KNOW-17): the grammar lens in the lines of videos, the reader and manga: while the setting is on, the
 * words of a pattern the learner does not know yet get the class `gram` (a dotted line above, marks.css), and
 * the word panel says what the pattern means, with a button to say it is known. Off by default; while it is
 * off nothing is looked for.
 *
 * It reads its setting and the known patterns itself, once, when the first line is drawn, and follows
 * changes; the views draw their marks again then (`followLens`). Framework-free, without the engine.
 */
import type { Token } from '@mitaii/engine/view';
import { browser } from 'wxt/browser';
import { h } from '../../dom.ts';
import { t } from '../../i18n/core.ts';
import { callModule } from '../../modules/types.ts';
import { DEFAULT_SETTINGS } from '../../protocol.ts';
import { cleanKnowingSettings, KNOWING_SETTINGS_KEY } from '../settings.ts';
import { findGrammar, GRAMMAR, type GrammarItem, type GrammarMatch } from './patterns.ts';
import { GRAMMAR_KEY, type GrammarRecords } from './store.ts';

const primary = (lang: unknown) => (typeof lang === 'string' ? lang.toLowerCase().split(/[-_]/)[0]! : '');

let on = false;
/** The language learned: lines in another one have no patterns to find. */
let lang = '';
let records: GrammarRecords = {};
let woken = false;
const found = new WeakMap<readonly Token[], GrammarMatch[]>();
/** The patterns a word belongs to, for its panel. */
const ofToken = new WeakMap<Token, GrammarItem[]>();

const followers = new Set<() => void>();
/** What decides which words are marked. */
const marking = () => (on ? `${lang}:${Object.keys(records).filter((id) => records[id]!.known).sort().join()}` : '');

/** Calls back when other words are to be marked: the setting was read or changed, a pattern became known. */
export function followLens(draw: () => void): () => void {
  followers.add(draw);
  return () => void followers.delete(draw);
}

async function read(): Promise<void> {
  const before = marking();
  const stored = await browser.storage.local.get([KNOWING_SETTINGS_KEY, GRAMMAR_KEY, 'settings']);
  on = cleanKnowingSettings(stored[KNOWING_SETTINGS_KEY]).grammarLens;
  lang = primary((stored.settings as { targetLang?: unknown } | undefined)?.targetLang ?? DEFAULT_SETTINGS.targetLang);
  records = ((stored[GRAMMAR_KEY] as Record<string, GrammarRecords> | undefined) ?? {})[lang] ?? {};
  if (marking() !== before) for (const draw of followers) draw();
}

/** Reads the setting and follows it; called with the first line drawn. */
export function wakeLens(): Promise<void> {
  if (woken) return Promise.resolve();
  woken = true;
  try {
    browser.storage.onChanged.addListener((changes, area) => {
      if (area === 'local' && (changes[KNOWING_SETTINGS_KEY] || changes[GRAMMAR_KEY] || changes.settings)) void read().catch(() => {});
    });
    return read().catch(() => {});
  } catch {
    // No extension storage here (a page that was reloaded under an update).
    return Promise.resolve();
  }
}

function matches(tokens: readonly Token[]): GrammarMatch[] {
  if (!on || !GRAMMAR[lang]) return [];
  let list = found.get(tokens);
  if (!list) {
    list = findGrammar(lang, tokens);
    found.set(tokens, list);
    for (const m of list) for (const i of m.tokens) ofToken.set(tokens[i]!, [...(ofToken.get(tokens[i]!) ?? []).filter((x) => x !== m.item), m.item]);
  }
  return list;
}

/** Whether the word at `index` is part of a pattern the learner does not know yet. */
export function inGrammar(tokens: readonly Token[], index: number): boolean {
  void wakeLens();
  return matches(tokens).some((m) => !records[m.item.id]?.known && m.tokens.includes(index));
}

/** A line was watched: its patterns are met once more. */
export function lensMet(tokens: readonly Token[] | undefined, line: string, title = globalThis.document?.title ?? ''): void {
  const ids = tokens ? matches(tokens).map((m) => m.item.id) : [];
  if (ids.length) void callModule({ type: 'knowledge:grammarMet', lang, ids, line, title }).catch(() => {});
}

/** For the word panel: the patterns the word is part of, what they mean and what the learner says of them. */
export function lensBlock(token: Token): HTMLElement | null {
  const items = on ? ofToken.get(token) : undefined;
  if (!items?.length) return null;
  const out = h('div', 'wp-lens');
  for (const item of items) {
    const row = h('div', 'wp-lens-item');
    const draw = () => {
      const known = Boolean(records[item.id]?.known);
      const name = h('span', 'wp-lens-name', item.name);
      name.lang = lang;
      const button = h('button', 'wp-lens-mark', known ? t('lens.undo') : t('lens.know'));
      button.type = 'button';
      if (!known) button.setAttribute('aria-label', t('lens.knowNamed', { name: item.name }));
      button.addEventListener('click', (event) => {
        event.stopPropagation();
        button.disabled = true;
        void callModule<GrammarRecords>({ type: 'knowledge:grammarMark', lang, id: item.id, known: !known }).then(
          (now) => {
            records = now;
            draw();
            row.querySelector<HTMLElement>('button')?.focus();
          },
          () => (button.disabled = false),
        );
      });
      row.replaceChildren(h('div', 'wp-lens-label', t('lens.label')), h('div', '', name, ' ', h('span', 'wp-lens-meaning', t(`lens.${lang}.${item.id}` as 'lens.label'))), h('div', '', known ? h('span', 'wp-lens-label', `${t('lens.known')} `) : null, button));
    };
    draw();
    out.append(row);
  }
  return out;
}

/** For tests: forgets everything, as in a new page. */
export function resetLens(): void {
  on = woken = false;
  lang = '';
  records = {};
  followers.clear();
}
