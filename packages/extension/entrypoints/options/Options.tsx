/**
 * The settings page. Each area is a section in its own file under `sections/`, owned by the
 * feature it configures; this file only lists them. A section keeps its settings in its own
 * storage key (or the shared `settings` for what the overlay and popup read).
 */
import { Button } from '@ui-sdk/react/button';
import { Tabs, TabsList, TabsPanel, TabsTab } from '@ui-sdk/react/tabs';
import { useEffect, useState, type ComponentType } from 'react';
import { useT } from '../../lib/i18n/react.tsx';
import { AboutSection } from './sections/About.tsx';
import { AiSection } from './sections/Ai.tsx';
import { DataSection } from './sections/Data.tsx';
import { DictionariesSection } from './sections/Dictionaries.tsx';
import { GeneralSection } from './sections/General.tsx';
import { ReviewSection } from './sections/Review.tsx';
import { PictureSection } from './sections/Picture.tsx'; // W31

const SECTIONS: { id: string; title: `settings.section.${'general' | 'review' | 'dictionaries' | 'picture' | 'ai' | 'data' | 'about'}`; Component: ComponentType }[] = [
  { id: 'general', title: 'settings.section.general', Component: GeneralSection },
  { id: 'review', title: 'settings.section.review', Component: ReviewSection },
  { id: 'dictionaries', title: 'settings.section.dictionaries', Component: DictionariesSection },
  { id: 'picture', title: 'settings.section.picture', Component: PictureSection }, // W31 (SUB-44)
  { id: 'ai', title: 'settings.section.ai', Component: AiSection },
  { id: 'data', title: 'settings.section.data', Component: DataSection },
  { id: 'about', title: 'settings.section.about', Component: AboutSection },
];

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
  const t = useT();
  useEffect(() => {
    document.title = t('settings.documentTitle');
  }, [t]);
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
      </header>
      <Tabs className="sections" orientation="vertical" value={section} onValueChange={(v) => v && setSection(String(v))}>
        <TabsList aria-label={t('settings.sections')}>
          {SECTIONS.map((s) => (
            <TabsTab key={s.id} value={s.id}>
              {t(s.title)}
            </TabsTab>
          ))}
        </TabsList>
        {SECTIONS.map(({ id, title, Component }) => (
          <TabsPanel key={id} value={id}>
            <h2>{t(title)}</h2>
            <Component />
          </TabsPanel>
        ))}
      </Tabs>
    </main>
  );
}
