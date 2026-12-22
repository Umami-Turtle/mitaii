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
import { MiningSection } from './sections/Mining.tsx'; // W51
import { KnowingSection } from './sections/Knowing.tsx'; // W54
import { jumpToLabel } from './search/jump.ts';
import { findEntry, type SectionSettings, type SettingEntry } from './search/registry.ts';
import { SECTION_LIST, SETTINGS_INDEX, type SectionId } from './search/sections.ts';
import { SettingsSearch } from './search/SettingsSearch.tsx';

/** Each section's component; its tab, title and searchable settings are in `search/sections.ts`. */
const COMPONENTS: Record<SectionId, ComponentType> = {
  general: GeneralSection,
  review: ReviewSection,
  mining: MiningSection, // W51
  dictionaries: DictionariesSection,
  picture: PictureSection, // W31
  ai: AiSection,
  data: DataSection,
  level: LevelSection, // W47
  knowing: KnowingSection, // W54
  about: AboutSection,
};

export const SECTIONS: { id: SectionId; title: Key; Component: ComponentType; settings: SectionSettings }[] = SECTION_LIST.map((s) => ({ ...s, Component: COMPONENTS[s.id] }));
export { SETTINGS_INDEX };

/** A catalogue text by a key known only as a `Key` (section titles and registry labels take no parameters). */
const say = (key: Key) => (t as (key: Key) => string)(key);

/** The setting an address names (`options.html#general/watching.autoPause`), as the toolbar popup's search links to it. */
const settingInHash = () => findEntry(SETTINGS_INDEX, location.hash.split('/')[1] ?? '');

/** The open section follows the address (`options.html#data`), so other pages can link to one. */
function useHashSection(): [string, (id: string) => void] {
  const read = () => {
    const id = location.hash.slice(1).split('/')[0];
    return SECTIONS.some((s) => s.id === id) ? id! : SECTIONS[0]!.id;
  };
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
    const open = () => {
      const found = settingInHash();
      if (found) go(found.section, found.entry);
    };
    open();
    addEventListener('hashchange', open);
    return () => removeEventListener('hashchange', open);
  }, [go]);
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
