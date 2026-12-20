import type { miningContent as en } from '../../en/miningContent.ts';
import type { Translation } from '../../types.ts';

export const miningContent: Translation<typeof en> = {
  'miningContent.clip.protected': 'Dieses Video ist kopiergeschützt, deshalb bekommt die Karte ein Bild statt eines Clips.',
  'miningContent.clip.crossOrigin': 'Dieses Video kommt von einer anderen Website, die das Kopieren nicht erlaubt, deshalb bekommt die Karte ein Bild statt eines Clips.',
  'miningContent.clip.unsupported': 'Dieser Browser kann hier keinen Clip aufnehmen, deshalb bekommt die Karte ein Bild.',
  'miningContent.clip.tooLarge': 'Der Clip war zu groß, deshalb bekommt die Karte ein Bild.',
  'miningContent.clip.notHeard': 'Für einen Clip muss die Zeile von Anfang an laufen, deshalb bekommt diese Karte ein Bild.',
  'miningContent.clip.storageFull': 'Clips belegen schon den ganzen erlaubten Platz, deshalb bekommt die Karte ein Bild. Platz schaffst du unter Einstellungen → Karten und Anki.',
  'miningContent.autoMined': { one: 'Karte für das nachgeschlagene Wort erstellt', other: 'Karten für die {count} nachgeschlagenen Wörter erstellt' },
  'miningContent.autoUndone': { one: 'Karte zurückgenommen', other: '{count} Karten zurückgenommen' },
  'miningContent.endWords': 'Wörter aus diesem Video lernen',
};
