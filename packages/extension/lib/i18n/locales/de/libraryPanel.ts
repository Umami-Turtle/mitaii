import type { libraryPanel as en } from '../../en/libraryPanel.ts';
import type { Translation } from '../../types.ts';

export const libraryPanel: Translation<typeof en> = {
  'libraryPanel.title': 'In dem, was du gesehen und gelesen hast',
  'libraryPanel.count': { one: 'Kommt {count}-mal in deiner Bibliothek vor', other: 'Kommt {count}-mal in deiner Bibliothek vor' },
  'libraryPanel.series': { one: '{count}-mal in {title}', other: '{count}-mal in {title}' },
  'libraryPanel.heardEpisode': 'Gehört in Folge {episode} von {title}',
  'libraryPanel.heard': 'Gehört in {title}',
  'libraryPanel.read': 'Gelesen in {title}',
  'libraryPanel.readPage': 'Gelesen in {title}, Seite {page}',
};
