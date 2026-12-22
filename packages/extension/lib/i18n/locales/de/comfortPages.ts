import type { comfortPages as en } from '../../en/comfortPages.ts';
import type { Translation } from '../../types.ts';

export const comfortPages: Translation<typeof en> = {
  'comfortPages.lang.font': 'Untertitelschrift für diese Sprache',
  'comfortPages.lang.fontHint': 'Schriften, die für die Sprache gemacht sind, kommen zuerst, damit jedes Zeichen die richtige Form hat.',
  'comfortPages.lang.same': 'Wie alle Sprachen ({value})',
  'comfortPages.font.textbook': 'Lehrbuch (wie von Hand geschrieben)',
  'comfortPages.lang.fontName': 'Eine andere Schrift auf diesem Computer',
  'comfortPages.lang.fontNameHint': 'Schreib ihren Namen so, wie dein Textprogramm ihn zeigt. Ist sie nicht installiert, gilt die Schrift darüber.',
  'comfortPages.lang.fontNameNone': 'Name der Schrift',
  'comfortPages.lang.size': 'Textgröße für diese Sprache',
  'comfortPages.lang.sizeHint': 'Im Vergleich zu deinen anderen Sprachen. Zeichen mit vielen Strichen liest man größer leichter.',
  'comfortPages.lang.autoPause': 'Für diese Sprache automatisch anhalten',
  'comfortPages.lang.hoverDelay': 'Warten, bevor ein Wort aufgeht, für diese Sprache',
  'comfortPages.syn.language': 'Schrift, Schriftart, Größe, CJK, Kanji, Hanzi, japanische Schrift, chinesische Schrift, Mincho, Gothic, Kaiti, größer',
  'comfortPages.panelText': 'Textgröße im Wortfenster',
  'comfortPages.panelTextHint': 'Überall, wo ein Wort aufgeht: über Videos, im Leser, auf Manga und auf Webseiten.',
  'comfortPages.syn.panelText': 'größer, Zoom, Popup, kleine Schrift, Barrierefreiheit, Sehschwäche',
  'comfortPages.slowDense': 'Schwere Zeilen etwas langsamer abspielen',
  'comfortPages.slowDenseHint': 'Zeilen voller neuer Wörter oder sehr schnell gesprochene laufen 10 bis 15 % langsamer, der Rest bleibt wie er ist. Das ist angenehmer; dass man mehr versteht, haben Studien nicht gefunden.',
  'comfortPages.syn.slowDense': 'Tempo, Geschwindigkeit, langsamer, schnell gesprochen, anpassen',
  'comfortPages.hideKnown': 'Bekannte Zeilen verbergen (Experiment)',
  'comfortPages.hideKnownHint': 'Eine Zeile bleibt unscharf, wenn du jedes Wort kennst und es wahrscheinlich auch hörst. Zeigen oder <kbd>{key}</kbd> macht sie sichtbar. mitaii schätzt, was du hörst, und liegt manchmal falsch.',
  'comfortPages.hideKnownShort': 'Zeilen bleiben unscharf, wenn du jedes Wort kennst und es wahrscheinlich auch hörst.',
  'comfortPages.syn.hideKnown': 'anpassen, Hören, unscharf, Untertitel ausblenden, Experiment, Beta',
  // UX-12
  'comfortPages.about.font': 'die Schrift für „Leichter lesbar“',
  // UX-06
  'comfortPages.touch.keys': 'Wort antippen: Bedeutung. Gedrückt halten: mehr.',
  // PLAT-20
  'comfortPages.access.title': 'mitaii hat keinen Zugriff mehr',
  'comfortPages.access.why': 'Der Zugriff wurde im Browser ausgeschaltet. Deshalb zeigt mitaii keine Untertitel auf:',
  'comfortPages.access.all': 'allen Seiten, auf denen es eingeschaltet war',
  'comfortPages.access.allow': 'Wieder erlauben',
  'comfortPages.access.leave': 'Ausgeschaltet lassen',
};
