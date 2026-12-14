/** React side of interface text: components re-render when the interface language changes. */
import { Fragment, useEffect, useSyncExternalStore, type ReactNode } from 'react';
import { ensureI18n, getLocale, onLocaleChange, t, type Locale } from './index.ts';

/**
 * Use in every component that shows text: it re-renders the component when the language changes
 * and loads the learner's choice on first use. Returns `t`.
 */
export function useT(): typeof t {
  useLocale();
  return t;
}

/** The interface language, kept current. */
export function useLocale(): Locale {
  const locale = useSyncExternalStore(onLocaleChange, getLocale, getLocale);
  useEffect(() => {
    void ensureI18n();
  }, []);
  return locale;
}

type TagRenderer = (chunk: string, index: number) => ReactNode;

/**
 * Text with simple markup from the catalogue: `<kbd>E</kbd>` becomes whatever `tags.kbd` returns,
 * so translators can move keys and links within the sentence. Tags do not nest.
 */
export function Rich({ text, tags }: { text: string; tags: Record<string, TagRenderer> }) {
  const parts: ReactNode[] = [];
  const pattern = /<(\w+)>(.*?)<\/\1>/gs;
  let last = 0;
  let index = 0;
  for (const match of text.matchAll(pattern)) {
    if (match.index > last) parts.push(text.slice(last, match.index));
    const render = tags[match[1]!];
    parts.push(<Fragment key={index}>{render ? render(match[2]!, index) : match[2]}</Fragment>);
    index++;
    last = match.index + match[0].length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return <>{parts}</>;
}

/** The usual renderer for keys in text. */
export const KBD: Record<string, TagRenderer> = { kbd: (chunk) => <kbd>{chunk}</kbd> };
