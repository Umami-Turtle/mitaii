/**
 * W57: language details in depth, in the word popup and on cards.
 *
 * - LANG-24: the cases and prepositions a German verb or adjective governs (*warten auf* + accusative,
 *   *helfen* + dative, *stolz auf*). The German pack writes them into each sense's tags as `gov:` codes,
 *   read from Wiktionary's notes on the sense (`crates/mitaii-pack/src/german.rs`, `governed`):
 *   `acc`, `dat`, `gen` (an object's case), `auf+acc` (a preposition and its case), a bare preposition
 *   (`auf`, when the note gives no case for one that takes either), `refl` and `refl-dat` ("sich").
 * - LANG-34: a Japanese word's pitch accent from the pack (`info.accent`, the mora after which the
 *   pitch falls, 0 for none; from Wiktionary, `crates/mitaii-pack/src/pitch.rs`), drawn as the usual
 *   line over the kana with `pitchView`.
 *
 * Framework-free: the popup is drawn inside video pages.
 */
import type { Entry } from '@mitaii/engine/view';
import { h } from '../dom.ts';
import { callModule } from '../modules/types.ts';
import { t } from '../i18n/core.ts';
import { pitchView } from '../dictionaries/render.ts';
import { toHiragana } from '../dictionaries/yomitan.ts';
import { governsParts, packAccents } from './facts.ts';

export { cardDepth, DEPTH_FACTS, GOV_PREFIX, governs, governsParts, governsText, nextSenseStep, otherReadings, packAccents, withoutGoverns } from './facts.ts';

/** The codes as a small chip, the German words marked as German. */
export function governsChip(codes: readonly string[], long = false): HTMLElement | null {
  if (!codes.length) return null;
  const el = h('span', 'governs');
  codes.forEach((code, i) => {
    if (i) el.append(' · ');
    const p = governsParts(code, long);
    if (p.de) {
      const de = h('span', undefined, p.de);
      de.lang = 'de';
      el.append(de);
    }
    if (p.text) el.append(p.text);
  });
  el.title = t('depth.governsHint');
  return el;
}

/** The reading with its first pitch accent drawn (and any other accents as numbers), or null. */
export function accentView(reading: string | undefined, entry: Entry | undefined): HTMLElement | null {
  const accents = packAccents(entry);
  if (!reading || !accents.length) return null;
  const el = pitchView(toHiragana(reading), { position: accents[0]! });
  el.classList.add('pack-accent');
  if (accents.length > 1) el.append(h('small', 'pitch-num pitch-other', accents.slice(1).map((a) => `[${a}]`).join('')));
  return el;
}

/**
 * LANG-35, LANG-55, LANG-36: each line of the panel's character list gets a button to the character's page
 * (stroke order, parts, words with it) and says whether the learner knows the character from other words.
 * `nodes` are `charactersBody`'s lines, one per character of `chars`.
 */
export function characterLinks(nodes: Node[], chars: string[], lang: string, known?: Record<string, number>): Node[] {
  nodes.forEach((node, i) => {
    const c = chars[i];
    if (!c || !(node instanceof HTMLElement)) return;
    const glyph = node.querySelector('.char-glyph');
    glyph?.setAttribute('lang', lang);
    const open = h('button', 'text-button char-open', '↗');
    open.type = 'button';
    open.setAttribute('aria-label', t('depth.openCharacter', { char: c }));
    open.title = t('depth.openCharacter', { char: c });
    open.addEventListener('click', (e) => {
      e.stopPropagation();
      void callModule({ type: 'depth:openCharacter', lang, char: c }).catch(() => {});
    });
    node.append(open);
    const count = known?.[c];
    if (known && glyph) {
      const info = node.querySelector('.char-info');
      const line = h('div', `char-known${count ? ' known' : ''}`, count ? t('depth.knownChars', { count }) : t('depth.newChar'));
      info?.append(line);
    }
  });
  return nodes;
}
