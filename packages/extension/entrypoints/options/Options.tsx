/**
 * The settings page. Each area is a section in its own file under `sections/`, owned by the
 * feature it configures; this file only lists them. A section keeps its settings in its own
 * storage key (or the shared `settings` for what the overlay and popup read).
 */
import { Button } from '@ui-sdk/react/button';
import { Tabs, TabsList, TabsPanel, TabsTab } from '@ui-sdk/react/tabs';
import { useCallback, useEffect, useState, type ComponentType } from 'react';
import { t, type Key } from '../../lib/i18n/index.ts';
import { useLocale } from '../../lib/i18n/react.tsx';
import { AboutSection } from './sections/About.tsx';
import { AiSection } from './sections/Ai.tsx';
import { DataSection } from './sections/Data.tsx';
import { DictionariesSection } from './sections/Dictionaries.tsx';
import { GeneralSection } from './sections/General.tsx';
import { ReviewSection } from './sections/Review.tsx';
import { PictureSection } from './sections/Picture.tsx'; // W31
import { LevelSection } from './sections/Level.tsx';
import { ABOUT_SETTINGS } from './sections/About.search.ts';
import { AI_SETTINGS } from './sections/Ai.search.ts';
import { DATA_SETTINGS } from './sections/Data.search.ts';
import { DICTIONARIES_SETTINGS } from './sections/Dictionaries.search.ts';
import { GENERAL_SETTINGS } from './sections/General.search.ts';
import { LEVEL_SETTINGS } from './sections/Level.search.ts';
import { PICTURE_SETTINGS } from './sections/Picture.search.ts';
import { REVIEW_SETTINGS } from './sections/Review.search.ts';
import { MiningSection } from './sections/Mining.tsx'; // W51
import { MINING_SETTINGS } from './sections/Mining.search.ts'; // W51
import { KnowingSection } from './sections/Knowing.tsx'; // W54
import { KNOWING_SETTINGS } from './sections/Knowing.search.ts'; // W54
import { jumpToLabel } from './search/jump.ts';
import { findEntry, type SectionSettings, type SettingEntry } from './search/registry.ts';
import { SettingsSearch } from './search/SettingsSearch.tsx';

/** Each section: its tab, its component, and the settings it declares for the search (UX-10). */
export const SECTIONS: { id: string; title: Key; Component: ComponentType; settings: SectionSettings }[] = [
  { id: 'general', title: 'settings.section.general', Component: GeneralSection, settings: GENERAL_SETTINGS },
  { id: 'review', title: 'settings.section.review', Component: ReviewSection, settings: REVIEW_SETTINGS },
  { id: 'mining', title: 'mining.settings.section', Component: MiningSection, settings: MINING_SETTINGS }, // W51 (MINE-08, MINE-09, SUB-78, MINE-21)
  { id: 'dictionaries', title: 'settings.section.dictionaries', Component: DictionariesSection, settings: DICTIONARIES_SETTINGS },
  { id: 'picture', title: 'settings.section.picture', Component: PictureSection, settings: PICTURE_SETTINGS }, // W31 (SUB-44)
  { id: 'ai', title: 'settings.section.ai', Component: AiSection, settings: AI_SETTINGS },
  { id: 'data', title: 'settings.section.data', Component: DataSection, settings: DATA_SETTINGS },
  { id: 'level', title: 'setup.section.level', Component: LevelSection, settings: LEVEL_SETTINGS }, // W47 (ONB-08, ONB-11)
  { id: 'knowing', title: 'knowingPages.settings.section', Component: KnowingSection, settings: KNOWING_SETTINGS }, // W54 (KNOW-08, KNOW-26, SRS-15/16/17)
  { id: 'about', title: 'settings.section.about', Component: AboutSection, settings: ABOUT_SETTINGS },
];

export const SETTINGS_INDEX: readonly SectionSettings[] = SECTIONS.map((s) => s.settings);

/** A catalogue text by a key known only as a `Key` (section titles and registry labels take no parameters). */
const say = (key: Key) => (t as (key: Key) => string)(key);

/** The open section follows the address (`options.html#data`), so other pages can link to one. */
function useHashSection(): [string, (id: string) => void] {
  const read = () => (SECTIONS.some((s) => `#${s.id}` === location.hash) ? location.hash.slice(1) : SECTIONS[0]!.id);
  const [id, setId] = useState(read);
  useEffect(() => {
    const onHash = () => setId(read());
    addEventListener('hashchange', onHash);
    return () => removeEventListener('hashchange', onHash);
  }, []);
  return [
    id,
    (next) => {
      history.replaceState(null, '', `#${next}`);
      setId(next);
    },
  ];
}

export function Options() {
  const [section, setSection] = useHashSection();
  const locale = useLocale();
  const titleOf = useCallback((id: string) => say(SECTIONS.find((s) => s.id === id)?.title ?? 'settings.heading'), [locale]);
  const go = useCallback(
    (id: string, entry: SettingEntry) => {
      setSection(id);
      // The setting's own label, then (while it is hidden behind another switch) its parent's.
      const labels: string[] = [];
      for (let e: SettingEntry | undefined = entry; e; e = e.parent ? findEntry(SETTINGS_INDEX, e.parent)?.entry : undefined) labels.push(say(e.label));
      void jumpToLabel(() => document.querySelector(`[data-section-panel="${id}"]`), labels);
    },
    [setSection],
  );
  useEffect(() => {
    document.title = t('settings.documentTitle');
  }, [locale]);
  return (
    <main className="options">
      <header className="options-head">
        <h1>{t('settings.heading')}</h1>
        <Button data-variant="ghost" render={<a href="/onboarding.html?step=check" target="_blank" rel="noopener" />}>
          {t('settings.vocabCheck')}
        </Button>
        {/* W24 (MINE-07): the player page for video files. */}
        <Button data-variant="ghost" render={<a href="/player.html" target="_blank" rel="noopener" />}>
          {t('player.settingsLink')}
        </Button>
        {/* W45 (DICT-18): the dictionary page. */}
        <Button data-variant="ghost" render={<a href="/dictionary.html" target="_blank" rel="noopener" />}>
          {t('dictPage.settingsLink')}
        </Button>
      </header>
      <SettingsSearch index={SETTINGS_INDEX} titleOf={titleOf} onGo={go} />
      <Tabs className="sections" orientation="vertical" value={section} onValueChange={(v) => v && setSection(String(v))}>
        <TabsList aria-label={t('settings.sections')}>
          {SECTIONS.map((s) => (
            <TabsTab key={s.id} value={s.id}>
              {say(s.title)}
            </TabsTab>
          ))}
        </TabsList>
        {SECTIONS.map(({ id, title, Component }) => (
          <TabsPanel key={id} value={id} data-section-panel={id}>
            <h2>{say(title)}</h2>
            <Component />
          </TabsPanel>
        ))}
      </Tabs>
    </main>
  );
}
