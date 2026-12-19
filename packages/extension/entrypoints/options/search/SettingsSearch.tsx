/**
 * UX-10: the search field at the top of the settings page. It finds settings in every section by
 * their label, their one-line explanation and a few other words people use (in the interface
 * language), and going to one opens its section and moves the focus to the control.
 */
import { Command, CommandEmpty, CommandGroup, CommandGroupLabel, CommandInput, CommandItem, CommandList } from '@ui-sdk/react/command';
import { useMemo, useState } from 'react';
import { t, type Key } from '../../../lib/i18n/index.ts';
import { useLocale } from '../../../lib/i18n/react.tsx';
import { searchSettings, type SearchHit, type SectionSettings, type SettingEntry } from './registry.ts';

const say = (key: Key) => (t as (key: Key) => string)(key);

export interface SettingsSearchProps {
  index: readonly SectionSettings[];
  /** A section's title, in the interface language. */
  titleOf: (section: string) => string;
  /** Go to a setting: open its section and reveal it. */
  onGo: (section: string, entry: SettingEntry) => void;
}

export function SettingsSearch({ index, titleOf, onGo }: SettingsSearchProps) {
  const locale = useLocale();
  const [query, setQuery] = useState('');
  const hits = useMemo(() => searchSettings(index, query, say), [index, query, locale]);
  const groups = useMemo(() => {
    const out = new Map<string, SearchHit[]>();
    for (const hit of hits) out.set(hit.section, [...(out.get(hit.section) ?? []), hit]);
    return [...out];
  }, [hits]);
  const asked = query.trim().length >= 2;
  return (
    <Command
      className="settings-search"
      query={query}
      onQueryChange={(next) => setQuery(next)}
      filter={false}
      announcement={(change) => (change.type === 'results' && asked ? t('setup.search.count', { count: change.count }) : null)}
      onAction={(value) => {
        const hit = hits.find((h) => h.entry.id === value);
        if (!hit) return;
        setQuery('');
        onGo(hit.section, hit.entry);
      }}
    >
      <CommandInput aria-label={t('setup.search.label')} placeholder={t('setup.search.placeholder')} />
      {asked && <CommandEmpty>{t('setup.search.empty', { query: query.trim() })}</CommandEmpty>}
      <CommandList className="settings-search-results" aria-label={t('setup.search.results')} hidden={!asked || !hits.length}>
        {groups.map(([section, sectionHits]) => (
          <CommandGroup key={section}>
            <CommandGroupLabel>{titleOf(section)}</CommandGroupLabel>
            {sectionHits.map(({ entry }) => (
              <CommandItem key={entry.id} value={entry.id} label={say(entry.label)}>
                <span className="hit-label">{say(entry.label)}</span>
                <span className="hit-hint">{say(entry.hint)}</span>
              </CommandItem>
            ))}
          </CommandGroup>
        ))}
      </CommandList>
    </Command>
  );
}
