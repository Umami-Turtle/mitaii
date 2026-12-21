/**
 * DISC-08 (W55): every line, paragraph or bubble where a word (in any of its forms), a phrase or a
 * pattern occurred, across everything watched and read, grouped by where it was, each playable or
 * openable at its moment.
 */
import { Button } from '@ui-sdk/react/button';
import { Field, FieldDescription, FieldLabel } from '@ui-sdk/react/field';
import { Input } from '@ui-sdk/react/input';
import { useEffect, useState } from 'react';
import { useT } from '../../lib/i18n/react.tsx';
import { library } from '../../lib/library/client.ts';
import type { SearchResult } from '../../lib/library/service.ts';
import { SceneLine } from '../../lib/library/ui.tsx';

export function SearchView({ lang, refresh, query, onQuery }: { lang: string; refresh: number; query?: string; onQuery: (query: string) => void }) {
  const t = useT();
  const [text, setText] = useState(query ?? '');
  const [result, setResult] = useState<SearchResult>();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!query?.trim()) return setResult(undefined);
    setText(query);
    setBusy(true);
    let live = true;
    void library
      .search(lang, query)
      .then((r) => live && setResult(r), () => live && setResult({ query, words: [], total: 0, groups: [] }))
      .finally(() => live && setBusy(false));
    return () => {
      live = false;
    };
  }, [lang, query, refresh]);

  const shown = result?.groups.reduce((n, g) => n + g.hits.length, 0) ?? 0;
  return (
    <section className="lib-search" aria-label={t('library.tab.search')}>
      <form
        className="lib-search-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (text.trim()) onQuery(text.trim());
        }}
      >
        <Field className="lib-search-field">
          <FieldLabel>{t('library.search.label')}</FieldLabel>
          <Input value={text} onValueChange={(v: string) => setText(v)} type="search" lang={lang} autoComplete="off" />
          <FieldDescription>{t('library.search.hint')}</FieldDescription>
        </Field>
        <Button type="submit" data-variant="solid">
          {t('library.search.go')}
        </Button>
      </form>
      <p role="status" className="muted">
        {busy
          ? t('library.search.searching')
          : result
            ? result.total
              ? result.words[0]
                ? t('library.search.foundWord', { word: result.words[0], count: result.total })
                : t('library.search.found', { count: result.total })
              : t('library.search.none')
            : ''}
      </p>
      {result && result.total > shown && <p className="muted">{t('library.search.more', { shown, count: result.total - shown })}</p>}
      {result?.groups.map((g) => (
        <section key={g.source} className="lib-search-group">
          <h3 lang={lang}>{g.seriesTitle && g.seriesTitle !== g.title ? `${g.seriesTitle} · ${g.title}` : g.title}</h3>
          <ul className="lib-hits">
            {g.hits.map((hit) => (
              <li key={`${hit.source}:${hit.unit}`}>
                <SceneLine view={hit} lang={lang} />
              </li>
            ))}
          </ul>
        </section>
      ))}
    </section>
  );
}
