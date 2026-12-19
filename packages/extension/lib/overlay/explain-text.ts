/**
 * Why a word is in its state (KNOW-14), in the interface language. The engine writes the reason in
 * English (`crates/mitaii-core/src/knowledge/explain.rs`) and suggests translating it from
 * `Explanation.cause` and the record's counts; this does that, sentence for sentence.
 *
 * The engine's English stays the reference: the reason is rebuilt in English first, and only when
 * that matches the engine's text word for word is the translation used. Anything else (a reason
 * worded differently in a newer engine) is shown as it came.
 */
import type { Explanation, KnowledgeRecord } from '@mitaii/engine/view';
import { englishText, getLocale, SOURCE_LOCALE, t, type Key } from '../i18n/core.ts';
import { seedReason } from '../onboarding/reasons.ts'; // W47

type Say = (key: Key, params?: Record<string, string | number>) => string;

const tr: Say = (key, params) => (t as unknown as Say)(key, params);
const en: Say = (key, params) => (englishText as unknown as Say)(key, params);

/** The reason in one language, built the way explain.rs builds it. Undefined for a cause it does not know. */
export function reasonText(ex: Explanation, record: KnowledgeRecord | undefined, say: Say): string | undefined {
  const times = (n: number) => (n === 2 ? say('word.why.twice') : say('word.why.times', { count: n }));
  // Each sentence starts with a capital, also when it starts with a count ("Einmal gesehen.").
  const join = (...parts: string[]) =>
    parts
      .filter(Boolean)
      .map((p) => p.charAt(0).toLocaleUpperCase() + p.slice(1))
      .join(' ');
  const history = (r: KnowledgeRecord) => {
    const looked = r.lookups + r.glances;
    if (!r.exposures && !looked) return '';
    if (!r.exposures) return say('word.why.lookedUp', { times: times(looked) });
    if (!looked) return say('word.why.seen', { times: times(r.exposures) });
    return say('word.why.seenLookedUp', { times: times(r.exposures), looked: times(looked) });
  };
  const lapses = (r: KnowledgeRecord) => (r.lapses ? say('word.why.lapses', { times: times(r.lapses) }) : '');
  const ignored = ex.autoIgnore ? say(`word.why.${ex.autoIgnore}` as Key) : '';

  const r = record;
  if (!r) return join(say('word.why.notMet'), ignored);
  const fromKnown = r.change?.from === 'known';
  let text: string;
  switch (ex.cause) {
    case undefined:
      text = history(r) || say('word.why.notMet');
      break;
    case 'exposure':
      text = history(r);
      break;
    case 'glance':
      text = fromKnown ? join(say('word.why.glancedKnown'), history(r)) : history(r);
      break;
    case 'lookup':
      text = fromKnown ? join(say('word.why.lookedUpKnown'), history(r)) : history(r);
      break;
    case 'assumedKnown': // W35: the vocabulary check (KNOW-24) has its own reason
      text = say('know.why.vocabCheck');
      text = seedReason(ex, say) ?? text; // W47 (ONB-08, ONB-11): a level or a pasted text
      break;
    case 'seenOften': { // W35 (KNOW-10): a quick look since restarts the quiet count (8, the engine's default rule)
      if ((r.streak ?? 0) < 8) {
        text = join(say('know.why.watching'), history(r));
        break;
      }
      const params = { times: times(r.streak ?? 0), sessions: say('word.why.sessions', { count: r.streakSessions ?? 0 }) };
      text = say(r.lookups + r.glances === 0 ? 'word.why.assumed' : 'word.why.assumedSince', params);
      break;
    }
    case 'mark':
      text = join(say(r.state === 'known' ? 'word.why.markedKnown' : r.state === 'ignored' ? 'word.why.markedIgnored' : 'word.why.markedNew'), lapses(r));
      break;
    case 'cardAdded':
      text = say('word.why.cardAdded');
      break;
    case 'cardMatured':
      text = join(say('word.why.cardMatured'), lapses(r));
      break;
    case 'cardForgotten':
      text = say('word.why.cardForgotten');
      break;
    case 'cardRemoved':
      text = say('word.why.cardRemoved');
      break;
    case 'undo':
      text = say(fromKnown ? 'word.why.undoKnown' : 'word.why.undo');
      break;
    default:
      return undefined;
  }
  // W35 (KNOW-22): a word taken as known but not met for months may be fading (said last, as the engine does).
  const fading = ex.fading && ex.idleDays !== undefined ? say('know.fading', { count: Math.max(1, Math.floor(ex.idleDays / 30)) }) : '';
  return join(text, ignored, fading);
}

/** The reason to show: in the interface language when it can be said there, else the engine's own text. */
export function explanationText(ex: Explanation, record: KnowledgeRecord | undefined): string {
  if (getLocale() === SOURCE_LOCALE) return ex.text;
  // English rebuilt from the same facts must be what the engine said, or the facts were read wrong.
  if (reasonText(ex, record, en) !== ex.text) return ex.text;
  return reasonText(ex, record, tr) ?? ex.text;
}
