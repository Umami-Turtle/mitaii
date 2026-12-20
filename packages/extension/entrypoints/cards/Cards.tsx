import { Button } from '@ui-sdk/react/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@ui-sdk/react/select';
import { Tabs, TabsList, TabsPanel, TabsTab } from '@ui-sdk/react/tabs';
import { useEffect, useState } from 'react';
import { languageName } from '../../lib/i18n/format.ts';
import { useLocale, useT } from '../../lib/i18n/react.tsx';
import { LANGUAGES, loadSettings } from '../../lib/protocol.ts';
import { Browser } from './Browser.tsx';
import { WorkloadView } from './Workload.tsx';
import { BookmarksView } from './Bookmarks.tsx'; // W44 (SUB-18)
import { MemoryView } from './Memory.tsx'; // W50 (SRS-02, 22, 28)

type View = 'browse' | 'workload' | 'saved' | 'memory';

/** The view a page address asks for (`#workload`, `#saved`, `#memory`). */
const viewOf = (hash: string): View => (hash === '#workload' ? 'workload' : hash === '#saved' ? 'saved' : hash === '#memory' ? 'memory' : 'browse');

/** The card browser (SRS-25) and the workload forecast (SRS-23), one language at a time. */
export function Cards() {
  const t = useT();
  const locale = useLocale();
  const [lang, setLang] = useState<string>();
  const [view, setView] = useState<View>(() => viewOf(location.hash));

  useEffect(() => {
    const wanted = new URLSearchParams(location.search).get('lang');
    void loadSettings().then((s) => setLang(wanted && LANGUAGES.some((l) => l.code === wanted) ? wanted : s.targetLang));
  }, []);
  // A link to `#workload` from this page (or Back) switches the view too.
  useEffect(() => {
    const follow = () => setView(viewOf(location.hash));
    addEventListener('hashchange', follow);
    return () => removeEventListener('hashchange', follow);
  }, []);
  useEffect(() => {
    document.title = t('cards.documentTitle');
  }, [locale]);

  return (
    <div className="review cards-page">
      <header>
        <h1>{t('cards.heading')}</h1>
        {lang && (
          <Select value={lang} onValueChange={(value) => value && setLang(value)}>
            <SelectTrigger aria-label={t('common.language')}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {LANGUAGES.map((l) => (
                <SelectItem key={l.code} value={l.code}>
                  {languageName(l.code)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        <Button className="to-cards" data-variant="ghost" render={<a href="review.html" />}>
          {t('cards.toReview')}
        </Button>
      </header>
      <Tabs
        className="views"
        value={view}
        onValueChange={(v) => {
          if (!v) return;
          setView(v as View);
          history.replaceState(null, '', v === 'browse' ? location.pathname + location.search : `#${v}`);
        }}
      >
        <TabsList aria-label={t('cards.views')}>
          <TabsTab value="browse">{t('cards.tab.browse')}</TabsTab>
          <TabsTab value="workload">{t('cards.tab.workload')}</TabsTab>
          <TabsTab value="saved">{t('watchToolsPages.tab')}</TabsTab>
          <TabsTab value="memory">{t('scheduling.tab')}</TabsTab>
        </TabsList>
        <TabsPanel value="browse">{lang && view === 'browse' && <Browser lang={lang} />}</TabsPanel>
        <TabsPanel value="workload">{lang && view === 'workload' && <WorkloadView lang={lang} />}</TabsPanel>
        <TabsPanel value="saved">{lang && view === 'saved' && <BookmarksView lang={lang} />}</TabsPanel>
        <TabsPanel value="memory">{lang && view === 'memory' && <MemoryView lang={lang} />}</TabsPanel>
      </Tabs>
    </div>
  );
}
