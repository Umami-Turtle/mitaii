/**
 * UX-08: one field for everything that does not deserve a button. It finds mitaii's pages, what can
 * be done now (turn subtitles off, learn another language, the vocabulary check, …), words in the
 * dictionary, and every setting by its name or other words for it. Typing anywhere in the popup, or
 * `/`, starts it; while something is asked, the results take the place of the rest of the popup.
 */
import { Command, CommandEmpty, CommandGroup, CommandGroupLabel, CommandInput, CommandItem, CommandList } from '@ui-sdk/react/command';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { DictionarySearch, DictionarySearchHit } from '../../lib/dictionaries/search.ts';
import { t, type Key } from '../../lib/i18n/index.ts';
import { useLocale } from '../../lib/i18n/react.tsx';
import { callModule } from '../../lib/modules/types.ts';
import { PLACES } from '../../lib/places.ts';
import { normalize, searchSettings } from '../options/search/registry.ts';
import { SECTION_LIST, SETTINGS_INDEX } from '../options/search/sections.ts';
import { PLACE_ICONS, SearchIcon } from './icons.tsx';
import { extensionUrl, openPlace, openTab } from './open.ts';

const say = (key: Key) => (t as (key: Key) => string)(key);

/** Something the search can do: `words` are other words for it, comma-separated. */
export interface Action {
  id: string;
  label: string;
  words?: string;
  run: () => unknown;
}

const MAX_WORDS = 3;
const MAX_SETTINGS = 4;
const DEBOUNCE_MS = 120;

const split = (text: string) => normalize(text).split(/[\s,.;:/–-]+/).filter(Boolean);

/** Actions matching every word asked, best first: the start of a word of the label, then of its other words. */
export function searchActions<T extends Pick<Action, 'label' | 'words'>>(actions: readonly T[], query: string): T[] {
  const asked = split(query);
  if (!asked.length) return [];
  const scored = actions.map((action, order) => {
    const label = split(action.label);
    const words = split(action.words ?? '');
    let score = 0;
    for (const w of asked) {
      const s = label[0]?.startsWith(w) ? 3 : label.some((l) => l.startsWith(w)) ? 2 : words.some((l) => l.startsWith(w)) ? 1 : 0;
      if (!s) return { action, order, score: 0 };
      score += s;
    }
    return { action, order, score };
  });
  return scored
    .filter((s) => s.score)
    .sort((a, b) => b.score - a.score || a.order - b.order)
    .map((s) => s.action);
}

/** The dictionary's first words for what is typed, a moment after typing stops. */
function useWords(lang: string, query: string): DictionarySearchHit[] {
  const [found, setFound] = useState<{ query: string; hits: DictionarySearchHit[] }>({ query: '', hits: [] });
  useEffect(() => {
    if (!query) return;
    let live = true;
    const timer = setTimeout(() => {
      callModule<DictionarySearch>({ type: 'dict:search', lang, query, limit: MAX_WORDS }).then(
        (r) => live && setFound({ query, hits: r?.hits?.slice(0, MAX_WORDS) ?? [] }),
        () => live && setFound({ query, hits: [] }),
      );
    }, DEBOUNCE_MS);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [lang, query]);
  // The last answer stays while the next letter is looked up, so the list does not flicker.
  return query && query.startsWith(found.query.slice(0, 1)) ? found.hits : [];
}

export interface PaletteProps {
  lang: string;
  actions: readonly Action[];
  /** Told while something is asked, so the popup makes room. */
  onAsking: (asking: boolean) => void;
}

export function Palette({ lang, actions, onAsking }: PaletteProps) {
  const locale = useLocale();
  const [query, setQuery] = useState('');
  const box = useRef<HTMLInputElement>(null);
  const asked = query.trim();
  useEffect(() => onAsking(Boolean(asked)), [asked, onAsking]);

  // Typing anywhere starts a search; a control that uses letters itself (an open list) keeps them.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || e.isComposing || e.key.length !== 1 || e.key === ' ') return;
      if ((e.target as HTMLElement | null)?.closest?.('input, textarea, [contenteditable], [role="listbox"], [role="menu"], [role="combobox"], [data-slot="select-trigger"]')) return;
      // The key goes on to the field, which is focused now; `/` only opens it.
      if (e.key === '/') e.preventDefault();
      box.current?.focus();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  const doable = useMemo<(Action & { icon?: React.ReactNode; hint?: string })[]>(
    () => [...PLACES.map((p) => ({ id: `place:${p.id}`, label: say(p.name), hint: say(p.about), words: `${say(p.about)}, ${say(p.synonyms)}`, icon: PLACE_ICONS[p.id], run: () => openPlace(p.id, lang) })), ...actions],
    [actions, lang, locale],
  );
  const actionHits = useMemo(() => searchActions(doable, asked), [doable, asked]);
  const settingHits = useMemo(() => searchSettings(SETTINGS_INDEX, asked, say).slice(0, MAX_SETTINGS), [asked, locale]);
  const words = useWords(lang, asked);

  const lookUp = (word: string) => openTab(extensionUrl(`/dictionary.html?lang=${encodeURIComponent(lang)}&q=${encodeURIComponent(word)}`));
  const run = (value: string) => {
    if (value === 'lookup') return void lookUp(asked);
    const [kind, ...rest] = value.split(':');
    const id = rest.join(':');
    if (kind === 'word') {
      const hit = words.find((h) => String(h.id) === id);
      return void (hit && lookUp(hit.entry.headword));
    }
    if (kind === 'setting') {
      const hit = settingHits.find((h) => h.entry.id === id);
      return void (hit && openTab(extensionUrl(`/options.html#${hit.section}/${hit.entry.id}`)));
    }
    setQuery('');
    void doable.find((a) => a.id === value)?.run();
  };

  return (
    <Command
      className="palette"
      query={query}
      onQueryChange={(next) => setQuery(next)}
      filter={false}
      announcement={(change) => (change.type === 'results' && asked ? t('setup.search.count', { count: change.count }) : null)}
      onAction={run}
    >
      <div className="palette-field">
        <SearchIcon />
        <CommandInput ref={box} aria-label={t('popup.search')} placeholder={t('popup.search.placeholder')} />
        {!query && <kbd aria-hidden="true">/</kbd>}
      </div>
      {asked && <CommandEmpty>{t('popup.search.empty')}</CommandEmpty>}
      <CommandList className="palette-results" aria-label={t('popup.search.results')} hidden={!asked}>
        {actionHits.length > 0 && (
          <CommandGroup>
            <CommandGroupLabel>{t('popup.search.go')}</CommandGroupLabel>
            {actionHits.map((a) => (
              <CommandItem key={a.id} value={a.id} label={a.label}>
                <span className="hit-label">{a.label}</span>
                {a.hint && <span className="hit-hint">{a.hint}</span>}
              </CommandItem>
            ))}
          </CommandGroup>
        )}
        {asked && (
          <CommandGroup>
            <CommandGroupLabel>{t('popup.search.words')}</CommandGroupLabel>
            {words.map((h) => (
              <CommandItem key={h.id} value={`word:${h.id}`} label={h.entry.headword}>
                <span className="hit-label">
                  <span lang={lang}>{h.entry.headword}</span>
                  {h.entry.reading && h.entry.reading !== h.entry.headword && (
                    <span className="hit-reading" lang={lang}>
                      {h.entry.reading}
                    </span>
                  )}
                </span>
                <span className="hit-hint">{h.entry.senses[0]?.glosses.slice(0, 3).join('; ')}</span>
              </CommandItem>
            ))}
            {/* Always there, so Enter looks the word up even before the dictionary has answered. */}
            <CommandItem value="lookup" label={t('popup.search.lookUp', { word: asked })}>
              <span className="hit-label">{t('popup.search.lookUp', { word: asked })}</span>
            </CommandItem>
          </CommandGroup>
        )}
        {settingHits.length > 0 && (
          <CommandGroup>
            <CommandGroupLabel>{t('popup.openSettings')}</CommandGroupLabel>
            {settingHits.map(({ section, entry }) => (
              <CommandItem key={entry.id} value={`setting:${entry.id}`} label={say(entry.label)}>
                <span className="hit-label">{say(entry.label)}</span>
                <span className="hit-hint">{say(SECTION_LIST.find((s) => s.id === section)!.title)}</span>
              </CommandItem>
            ))}
          </CommandGroup>
        )}
      </CommandList>
    </Command>
  );
}
