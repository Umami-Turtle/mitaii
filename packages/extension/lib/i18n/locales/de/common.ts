import type { common as en } from '../../en/common.ts';
import type { Translation } from '../../types.ts';

export const common: Translation<typeof en> = {
  'common.loading': 'Wird geladen …',
  'common.tryAgain': 'Erneut versuchen',
  'common.cancel': 'Abbrechen',
  'common.save': 'Speichern',
  'common.close': 'Schließen',
  'common.edit': 'Bearbeiten',
  'common.delete': 'Löschen',
  'common.download': 'Herunterladen',
  'common.reset': 'Zurücksetzen',
  'common.show': 'Zeigen',
  'common.hide': 'Ausblenden',
  'common.none': 'Keine',
  'common.language': 'Sprache',
  'common.somethingWrong': 'Etwas ist schiefgelaufen',
  'common.separator': ' · ',
  'common.percent': '{n} %',

  'i18n.setting.label': 'Sprache der Oberfläche',
  'i18n.setting.description': 'Die Sprache der Menüs, Schaltflächen und Meldungen von mitaii. Bedeutungen von Wörtern richten sich stattdessen nach „Deine Sprache“.',
  'i18n.setting.browser': 'Wie im Browser ({language})',

  'manifest.name': 'mitaii',
  'manifest.description': 'Lerne Sprachen mit den Videos, die du sowieso schaust: interaktive Untertitel, Nachschlagen mit einem Klick, Wortschatz im Blick.',
};
