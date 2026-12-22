import type { watchMorePages as en } from '../../en/watchMorePages.ts';
import type { Translation } from '../../types.ts';

export const watchMorePages: Translation<typeof en> = {
  'watchMorePages.signs': 'Schilder und Lieder dort zeigen, wo die Datei sie hinsetzt',
  'watchMorePages.signsNote': 'Für gestaltete Untertitel (ASS): Schrift im Bild und Liedtexte. Sie mischen sich nie mit der gesprochenen Zeile. Aus: Sie werden weggelassen.',
  'watchMorePages.saying': 'Das gerade gesprochene Wort markieren',
  'watchMorePages.sayingNote': 'Wo die Untertitel die Zeit jedes Wortes kennen, wie die automatischen von YouTube.',

  'watchMorePages.ready': 'Vor einem Video zwei Minuten Vorbereitung anbieten',
  'watchMorePages.readyNote': 'Am Anfang, bei Videos über vier Minuten mit neuen Wörtern. Hält das Video nie an.',
  'watchMorePages.readyHere': 'Bei dieser Serie anbieten',
  'watchMorePages.ready.back': 'Zurück zum Video',

  // SUB-79
  'watchMorePages.listen.songs': 'Erst hören: Lieder sofort zeigen',
  'watchMorePages.listen.songsNote': 'Nur Gesprochenes wartet, bis es gesagt ist. Hinweise auf Geräusche warten nie.',
  'watchMorePages.listen.holdTranslation': 'Erst hören: auch die Übersetzung zurückhalten',
  'watchMorePages.listen.holdTranslationNote': 'Aus: Die Übersetzung steht schon beim Hören da, die Zeile, sobald sie gesagt ist.',

  // ACQ-25
  'watchMorePages.os.heading': 'Dein OpenSubtitles-Konto',
  'watchMorePages.os.why': 'Freiwillig. Ohne Konto erlaubt OpenSubtitles etwa 5 Downloads am Tag, mit einem kostenlosen bis zu 20.',
  'watchMorePages.os.password': 'Dein Passwort geht einmal an OpenSubtitles und wird nicht gespeichert. Nach etwa einem Tag meldet OpenSubtitles dich ab.',
  'watchMorePages.os.name': 'Benutzername',
  'watchMorePages.os.passwordLabel': 'Passwort',
  'watchMorePages.os.signIn': 'Anmelden',
  'watchMorePages.os.signingIn': 'Wird angemeldet …',
  'watchMorePages.os.signOut': 'Abmelden',
  'watchMorePages.os.create': 'Kostenloses Konto anlegen',
  'watchMorePages.os.signedIn': { one: 'Angemeldet als {name}: {count} Download am Tag.', other: 'Angemeldet als {name}: {count} Downloads am Tag.' },
  'watchMorePages.os.expired': 'OpenSubtitles hat dich abgemeldet. Melde dich wieder an, um deine eigenen Downloads zu nutzen.',
  'watchMorePages.os.wrong': 'OpenSubtitles kennt diesen Namen mit diesem Passwort nicht.',
  'watchMorePages.os.noKey': 'OpenSubtitles braucht zuerst einen Schlüssel (siehe die Zeile oben).',
  'watchMorePages.os.notAllowed': 'Zum Anmelden braucht mitaii deine Erlaubnis, OpenSubtitles zu erreichen.',
  'watchMorePages.os.left': { one: 'Heute noch {count} Download bei OpenSubtitles.', other: 'Heute noch {count} Downloads bei OpenSubtitles.' },
  'watchMorePages.os.leftUntil': { one: 'Noch {count} Download bei OpenSubtitles; neue gibt es: {time}.', other: 'Noch {count} Downloads bei OpenSubtitles; neue gibt es: {time}.' },
  'watchMorePages.os.usedUp': 'Die Downloads bei OpenSubtitles sind für heute aufgebraucht.',
  'watchMorePages.os.usedUpUntil': 'Die Downloads bei OpenSubtitles sind für heute aufgebraucht. Neue gibt es: {time}.',
  'watchMorePages.os.moreWithAccount': 'Mit einem kostenlosen Konto sind es mehr (Untertitelquellen und Schlüssel).',
  'watchMorePages.os.wantsAccount': 'OpenSubtitles gibt Dateien nur nach einer Anmeldung (Untertitelquellen und Schlüssel).',
};
