import type { german as en } from '../../en/german.ts';
import type { Translation } from '../../types.ts';

export const german: Translation<typeof en> = {
  'german.alsoWritten': 'Gleich geschrieben: {words}',
  'german.unsure': 'Diese Zeile zeigt nicht, welches Wort gemeint ist. Möglich ist auch {words}',
  'german.written.short': 'kurz für {word}',
  'german.written.old': 'alte Schreibung von {word}',
  'german.written.swiss': 'Schweizer Schreibung von {word}',
  'german.written.umlaut': '{word}, ohne Umlaut geschrieben',
  'german.phrase': 'Wendung hier',
  'german.together': 'oft mit',
  'german.cognate': 'wie englisch „{word}“',
  'german.falseFriend': 'Heißt nicht „{english}“. Das ist {german}.',
  'german.confused': 'Leicht zu verwechseln mit',
  'usage.southern': 'süddeutsch',
  'usage.northern': 'norddeutsch',
  'usage.western': 'westdeutsch',
  'usage.eastern': 'ostdeutsch',
  'usage.central': 'mitteldeutsch',
  'usage.bavaria': 'bairisch',
  'usage.berlin': 'Berlin',
  'usage.liechtenstein': 'Liechtenstein',
  'usage.luxembourg': 'Luxemburg',
  'usage.namibia': 'Namibia',
  'usage.gdr': 'DDR',
  'usage.proscribed': 'nicht Standard',
};
