/**
 * The library page (W55): everything watched and read in one place (DISC-09) with how hard each is for
 * this learner (DISC-02); word lists per series, show and book (DISC-05); search through all of it
 * (DISC-08); listening drills on lines already heard (LISTEN-03); and the two minutes of priming before
 * an episode (DISC-03). Opened from the toolbar popup and the progress page.
 *
 * The address says what is shown: `#words=<series>`, `#search=<text>`, `#drills`, `#prime=<source>`.
 */
import { Tabs, TabsList, TabsPanel, TabsTab } from '@ui-sdk/react/tabs';
import { useCallback, useEffect, useState } from 'react';
import { browser } from 'wxt/browser';
import { languageName } from '../../lib/i18n/format.ts';
import { useT } from '../../lib/i18n/react.tsx';
import { indexAll } from '../../lib/library/books.ts';
import { loadSettings } from '../../lib/protocol.ts';
import { Drills } from './Drills.tsx';
import { Entries } from './Entries.tsx';
import { Prime } from './Prime.tsx';
import { SearchView } from './Search.tsx';
import { WordLists } from './WordLists.tsx';

export type Tab = 'all' | 'words' | 'search' | 'drills';

export interface Route {
  tab: Tab;
  series?: string;
  query?: string;
  prime?: string;
}

export function parseRoute(hash: string): Route {
  const h = hash.replace(/^#/, '');
  const [name, ...rest] = h.split('=');
  const value = rest.length ? decodeURIComponent(rest.join('=')) : undefined;
  if (name === 'prime' && value) return { tab: 'all', prime: value };
  if (name === 'words') return { tab: 'words', ...(value && { series: value }) };
  if (name === 'search') return { tab: 'search', ...(value && { query: value }) };
  if (name === 'drills') return { tab: 'drills' };
  return { tab: 'all' };
}

export function routeHash(route: Route): string {
  if (route.prime) return `#prime=${encodeURIComponent(route.prime)}`;
  if (route.tab === 'words') return route.series ? `#words=${encodeURIComponent(route.series)}` : '#words';
  if (route.tab === 'search') return route.query ? `#search=${encodeURIComponent(route.query)}` : '#search';
  if (route.tab === 'drills') return '#drills';
  return '';
}

export function LibraryPage() {
  const t = useT();
  const [lang, setLang] = useState<string>();
  const [route, setRoute] = useState<Route>(() => parseRoute(location.hash));
  const [left, setLeft] = useState<{ count: number; book?: string }>();
  const [indexed, setIndexed] = useState(0);

  useEffect(() => {
    const load = () => void loadSettings().then((s) => setLang(s.targetLang), () => {});
    load();
    // The language learned can change in another tab; the library follows it.
    const onStorage = (changes: Record<string, unknown>, area: string) => {
      if (area === 'local' && 'settings' in changes) load();
    };
    browser.storage.onChanged.addListener(onStorage);
    const onHash = () => setRoute(parseRoute(location.hash));
    window.addEventListener('hashchange', onHash);
    return () => {
      browser.storage.onChanged.removeListener(onStorage);
      window.removeEventListener('hashchange', onHash);
    };
  }, []);

  // Index what is new; the views load again once it is done.
  useEffect(() => {
    let live = true;
    void indexAll((count, book) => live && setLeft(count ? { count, book } : undefined)).finally(() => {
      if (!live) return;
      setLeft(undefined);
      setIndexed((n) => n + 1);
    });
    return () => {
      live = false;
    };
  }, []);

  const go = useCallback((next: Route) => {
    const hash = routeHash(next);
    history.pushState(null, '', hash || location.pathname + location.search);
    setRoute(next);
  }, []);

  useEffect(() => {
    document.title = `${t('library.title')} · mitaii`;
  }, [t]);

  if (!lang) return <main className="library-page"><p className="muted" role="status">{t('library.loading')}</p></main>;

  if (route.prime) return <Prime lang={lang} source={route.prime} onDone={() => go({ tab: 'all' })} />;

  return (
    <main className="library-page">
      <header>
        <h1>{t('library.title')}</h1>
        <p className="muted">{t('library.intro', { language: languageName(lang) })}</p>
      </header>
      <p className="muted lib-indexing" role="status">
        {left ? (left.book ? t('library.indexingBook', { title: left.book }) : t('library.indexing', { count: left.count })) : ''}
      </p>
      <Tabs value={route.tab} onValueChange={(v) => v && go({ tab: v as Tab })}>
        <TabsList aria-label={t('library.views')}>
          <TabsTab value="all">{t('library.tab.all')}</TabsTab>
          <TabsTab value="words">{t('library.tab.words')}</TabsTab>
          <TabsTab value="search">{t('library.tab.search')}</TabsTab>
          <TabsTab value="drills">{t('library.tab.drills')}</TabsTab>
        </TabsList>
        <TabsPanel value="all">{route.tab === 'all' && <Entries lang={lang} refresh={indexed} onWords={(series) => go({ tab: 'words', series })} onPrime={(prime) => go({ tab: 'all', prime })} />}</TabsPanel>
        <TabsPanel value="words">{route.tab === 'words' && <WordLists lang={lang} refresh={indexed} series={route.series} onSeries={(series) => go({ tab: 'words', series })} />}</TabsPanel>
        <TabsPanel value="search">{route.tab === 'search' && <SearchView lang={lang} refresh={indexed} query={route.query} onQuery={(query) => go({ tab: 'search', query })} />}</TabsPanel>
        <TabsPanel value="drills">{route.tab === 'drills' && <Drills lang={lang} />}</TabsPanel>
      </Tabs>
    </main>
  );
}
