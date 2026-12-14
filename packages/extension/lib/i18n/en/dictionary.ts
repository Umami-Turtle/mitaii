/**
 * Dictionary data in the word panel (lib/dictionaries/render.ts), word audio (speak.ts), frequency
 * bands (lib/frequency.ts) and importing Yomitan dictionaries (yomitan.ts, importer.ts).
 */
export const dictionary = {
  'dict.pack': 'Built-in dictionary',
  'dict.characters': 'Characters',
  'dict.note': 'Your note',
  'dict.frequency': 'Frequency',
  'dict.pitch': 'Pitch accent',
  'dict.formOf': 'form of {base}',
  'dict.formOfRules': 'form of {base} ({rules})',
  'dict.monolingual': 'Meanings in {language}',
  /** `ordinal` is the rank written as an ordinal in the language: "412th", "412.". */
  'dict.rank': 'the {ordinal} most frequent word',
  'dict.rankFirst': 'the most frequent word',
  'dict.rankDetail': '{band}: {rank}',
  'dict.addNote': 'Add a note',
  'dict.editNote': 'Edit note',
  'dict.noteLabel': 'Your note on this word',
  'dict.noteHint': 'Enter saves · Esc cancels',
  'dict.save': 'Save',
  'dict.cancel': 'Cancel',
  'dict.plural': 'plural',
  'dict.genitive': 'genitive',
  'dict.noPlural': 'no plural',
  'dict.collapse': 'Fold {title} away',
  'dict.expand': 'Show {title}',
  'dict.examples': 'Examples',
  'dict.pitchLabel': '{reading}, pitch accent {pitch}',
  'dict.band.very-common': 'Very common',
  'dict.band.common': 'Common',
  'dict.band.rare': 'Rare',

  // Word audio (DICT-09).
  'dict.audio.play': 'Play the word',
  'dict.audio.recording': 'Recording by {author} · {license} · Lingua Libre',
  'dict.audio.voice': 'Computer voice, not a recording',
  'dict.audio.voiceNamed': 'Computer voice ({name}), not a recording',
  'dict.audio.none': 'No recording, and no computer voice for this language on this device',

  // Importing a Yomitan dictionary (DICT-05).
  'dict.import.noIndex': 'This zip has no index.json, so it is not a Yomitan dictionary.',
  'dict.import.badIndex': 'The index.json in this zip could not be read.',
  'dict.import.noTitle': 'The dictionary has no title or revision in its index.json.',
  'dict.import.format': 'This dictionary uses data format {format}, which mitaii cannot read (formats 1 to 3 are supported).',
  'dict.import.badBank': 'The file {name} in this dictionary is damaged or not in the expected format.',
  'dict.import.empty': 'This dictionary has no words, frequencies or characters in it.',
  'dict.import.already': '“{title}” is already imported. Remove it first to import it again.',
  'dict.import.cancelled': 'The import was cancelled.',
  'dict.store.busy': 'The dictionary database is busy in another tab. Close other mitaii pages and try again.',
} as const;
