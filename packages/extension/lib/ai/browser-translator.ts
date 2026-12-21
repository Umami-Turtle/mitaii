/**
 * W58 (AI-07): the browser's own on-device translator, where it has one.
 *
 * Chromium (138 and later, desktop) has the Translator API (**Documented**: developer.chrome.com/docs/ai/
 * translator-api): `Translator.availability({ sourceLanguage, targetLanguage })` says whether a language
 * pair can be translated (`available`, `downloadable`, `downloading` or `unavailable`) and
 * `Translator.create(…)` makes a translator, downloading its model the first time a pair is used. It
 * runs on the computer: nothing is sent anywhere. It exists in windows (the page's content scripts
 * included) and same-origin frames, not in workers (so not in the background service worker), and a
 * download needs a click or key press from the learner (user activation). For privacy, Chromium reports
 * every pair as `downloadable` until a site has created a translator for it.
 *
 * Firefox has no Translator API, and its built-in translations are not open to extensions: the
 * experimental `browser.trial.ml` API's translation task is not implemented (**Documented**: Firefox
 * source docs, "WebExtensions AI API", and ext-trial-ml.js). There, lines are translated by the
 * learner's AI service, if they chose one.
 */
export type TranslatorState = 'none' | 'unavailable' | 'downloadable' | 'downloading' | 'available';

interface TranslatorLike {
  translate(text: string, options?: { signal?: AbortSignal }): Promise<string>;
  destroy?(): void;
}

interface DownloadMonitor {
  addEventListener(type: 'downloadprogress', listener: (event: Event & { loaded?: number }) => void): void;
}

export interface TranslatorApi {
  availability(options: { sourceLanguage: string; targetLanguage: string }): Promise<string>;
  create(options: { sourceLanguage: string; targetLanguage: string; monitor?: (m: DownloadMonitor) => void; signal?: AbortSignal }): Promise<TranslatorLike>;
}

/** The base language code the API takes ("de" from "de-DE"); Chinese keeps its script ("zh-Hant"). */
export function apiLanguage(code: string): string {
  const parts = code.trim().split(/[-_]/);
  const base = parts[0]!.toLowerCase();
  if (base === 'zh' && parts.some((p) => /^(hant|tw|hk|mo)$/i.test(p))) return 'zh-Hant';
  return base;
}

export class BrowserTranslator {
  private readonly open = new Map<string, Promise<TranslatorLike | undefined>>();

  constructor(private readonly api: TranslatorApi | undefined = (globalThis as { Translator?: TranslatorApi }).Translator) {}

  /** The browser has the API at all. */
  get exists(): boolean {
    return Boolean(this.api);
  }

  /** Whether the pair can be translated here, and whether a download is needed first. */
  async state(from: string, to: string): Promise<TranslatorState> {
    if (!this.api) return 'none';
    if (apiLanguage(from) === apiLanguage(to)) return 'unavailable';
    if (this.open.has(pairKey(from, to))) return 'available';
    try {
      const state = await this.api.availability({ sourceLanguage: apiLanguage(from), targetLanguage: apiLanguage(to) });
      return state === 'available' || state === 'downloadable' || state === 'downloading' ? state : 'unavailable';
    } catch {
      return 'unavailable';
    }
  }

  /**
   * A translator for the pair. When its model must be downloaded first, call this straight from the
   * learner's click (the browser asks for that); `onProgress` gets 0–1 while it downloads.
   */
  translator(from: string, to: string, onProgress?: (loaded: number) => void): Promise<TranslatorLike | undefined> {
    if (!this.api) return Promise.resolve(undefined);
    const key = pairKey(from, to);
    let made = this.open.get(key);
    if (!made) {
      made = this.api
        .create({
          sourceLanguage: apiLanguage(from),
          targetLanguage: apiLanguage(to),
          monitor: (m) => m.addEventListener('downloadprogress', (e) => onProgress?.(typeof e.loaded === 'number' ? e.loaded : 0)),
        })
        .catch(() => undefined);
      this.open.set(key, made);
      void made.then((t) => {
        if (!t) this.open.delete(key);
      });
    }
    return made;
  }

  /** The text translated, or undefined when the pair has no translator ready. */
  async translate(from: string, to: string, text: string): Promise<string | undefined> {
    const key = pairKey(from, to);
    const translator = this.open.has(key) ? await this.open.get(key) : (await this.state(from, to)) === 'available' ? await this.translator(from, to) : undefined;
    if (!translator) return undefined;
    try {
      const out = (await translator.translate(text)).trim();
      return out || undefined;
    } catch {
      return undefined;
    }
  }
}

const pairKey = (from: string, to: string) => `${apiLanguage(from)}>${apiLanguage(to)}`;
