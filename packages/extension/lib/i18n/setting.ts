/**
 * The learner's interface language, kept under its own `storage.local` key. An empty value (the
 * default) follows the browser. The browser's own `i18n.getMessage` cannot do this: it always uses
 * the browser's language (see docs/architecture.md, section 26).
 */
import { browser } from 'wxt/browser';

export const INTERFACE_LANGUAGE_KEY = 'interfaceLanguage';

/** The stored choice: a language code, or '' to follow the browser. */
export async function readInterfaceLanguage(): Promise<string> {
  const stored = await browser.storage.local.get(INTERFACE_LANGUAGE_KEY);
  const value = stored[INTERFACE_LANGUAGE_KEY];
  return typeof value === 'string' ? value : '';
}

export async function saveInterfaceLanguage(code: string): Promise<void> {
  await browser.storage.local.set({ [INTERFACE_LANGUAGE_KEY]: code });
}

/** Calls `onChange` when the choice changes in any page. Does nothing outside an extension. */
export function watchInterfaceLanguage(onChange: (code: string) => void): () => void {
  const listener = (changes: Record<string, { newValue?: unknown }>, area: string) => {
    if (area === 'local' && INTERFACE_LANGUAGE_KEY in changes) {
      const value = changes[INTERFACE_LANGUAGE_KEY]!.newValue;
      onChange(typeof value === 'string' ? value : '');
    }
  };
  try {
    browser.storage.onChanged.addListener(listener);
    return () => browser.storage.onChanged.removeListener(listener);
  } catch {
    return () => {};
  }
}

/** The browser's interface language (`en-US`, `de`), when running as an extension. */
export function browserUiLanguage(): string | undefined {
  try {
    return browser.i18n.getUILanguage();
  } catch {
    return undefined;
  }
}
