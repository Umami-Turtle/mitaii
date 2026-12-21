/** W55 (DICT-08, DICT-11): the word panel's lines about the learner's own library. Shown in content scripts. */
export const libraryPanel = {
  'libraryPanel.title': 'In what you watched and read',
  'libraryPanel.count': { one: 'Appears {count} time in your library', other: 'Appears {count} times in your library' },
  'libraryPanel.series': { one: '{count} time in {title}', other: '{count} times in {title}' },
  'libraryPanel.heardEpisode': 'You heard this in episode {episode} of {title}',
  'libraryPanel.heard': 'You heard this in {title}',
  'libraryPanel.read': 'You read this in {title}',
  'libraryPanel.readPage': 'You read this in {title}, page {page}',
} as const;
