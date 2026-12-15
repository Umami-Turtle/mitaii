import type { capture as en } from '../../en/capture.ts';
import type { Translation } from '../../types.ts';

export const capture: Translation<typeof en> = {
  'capture.blackFrame': 'Diese Seite schützt ihr Video, deshalb zeigt der Browser Erweiterungen nur schwarze Bilder. Die Karte nimmt stattdessen das Titelbild.',
  'capture.crossSiteFrame': 'Diese Seite lässt Erweiterungen keine Bilder aus ihrem Video kopieren. Die Karte nimmt stattdessen das Vorschaubild des Videos.',
  'capture.crossSiteNoFrame': 'Diese Seite lässt Erweiterungen keine Bilder aus ihrem Video kopieren, deshalb hat die Karte kein Bild.',
  'capture.noAudioYet': 'Kein Ton gespeichert: Die Zeile war noch nicht zu hören. Spiel sie einmal ab und speichere sie dann noch einmal.',
  'capture.audioOff': 'Das Aufnehmen des Tons von Zeilen ist in den Einstellungen ausgeschaltet.',
  'capture.audioWaitingForClick': 'Die Tonaufnahme beginnt, sobald du auf der Seite klickst oder eine Taste drückst.',
  'capture.audioUnavailable': 'Dieses Video lässt mitaii seinen Ton nicht aufnehmen, deshalb hat die Karte keinen Ton.',
  'capture.audioSilent': 'Die Aufnahme war stumm, deshalb hat die Karte keinen Ton. Geschützte oder seitenfremde Videos verbergen ihren Ton oft.',
  'capture.protectedNeedsTab': 'Geschütztes Video: Klick auf den mitaii-Knopf und wähle „Ton dieses Tabs für Karten aufnehmen“, um hier Ton zu speichern.',
  'capture.protectedFirefox': 'Firefox kann den Ton geschützter Videos (etwa bei Netflix) nicht aufnehmen, deshalb hat die Karte keinen Ton.',
  'capture.tabAudioUnsupported': 'Dieser Browser kann den Ton eines Tabs nicht aufnehmen.',
  'capture.tabAudioNotInvoked': 'Klick zuerst auf den mitaii-Knopf in diesem Tab und versuch es dann noch einmal.',
  'capture.noTab': 'Es gibt keinen Tab zum Aufnehmen.',
  'capture.fastPlayback': 'Der Ton wurde mit {rate}-facher Geschwindigkeit aufgenommen.',
  'capture.saveFailed': 'Der Ton ließ sich nicht speichern: {detail}',
  'capture.replaying': 'Die Zeile wird noch einmal abgespielt, um ihren Ton aufzunehmen …',
};
