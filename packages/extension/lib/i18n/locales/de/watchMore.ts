import type { watchMore as en } from '../../en/watchMore.ts';
import type { Translation } from '../../types.ts';

export const watchMore: Translation<typeof en> = {
  // DISC-03
  'watchMore.ready.label': 'Auf dieses Video vorbereiten',
  'watchMore.ready.text': 'Zwei Minuten für die wichtigsten Wörter hier, bevor es losgeht?',
  'watchMore.ready.open': 'Vorbereiten',
  'watchMore.ready.notNow': 'Jetzt nicht',
  'watchMore.ready.never': 'Bei dieser Serie nicht anbieten',
  'watchMore.ready.neverDone': 'Bei dieser Serie nicht mehr angeboten. Im Untertitel-Manager lässt es sich wieder einschalten.',
  'watchMore.ready.failed': 'Die Vorbereitung ließ sich nicht öffnen',
  // SUB-68
  'watchMore.video.again': 'Untertitel beim Video, das du hier zuletzt gewählt hast',
  // ACQ-23
  'watchMore.sync.heard': 'Mit dem verglichen, was im Video gesagt wird',
  'watchMore.sync.cut': 'Ab hier waren die Untertitel {how}; korrigiert',
  'watchMore.sync.unrelated': 'Diese Untertitel passen wohl nicht zu diesem Video',
  'watchMore.sync.unrelatedHint': 'Sie passen nicht dazu, wann gesprochen wird. {key} zeigt andere.',
  // ACQ-14
  'watchMore.sound.other': 'Der Ton ist gerade {playing}, die Untertitel sind {language}',
  'watchMore.sound.otherHint': 'Dieses Video hat auch Ton auf {language}. Wähl ihn im Player, um zu hören, was du liest.',
  'watchMore.sound.dubbed': 'Der Ton ist synchronisiert: Die Untertitel sagen es vielleicht anders',
  'watchMore.sound.dubbedHint': 'Synchronfassung und Untertitel werden oft getrennt übersetzt. Besser passen der Originalton oder Untertitel für Gehörlose (CC).',
  'watchMore.sound.dubbedBetter': 'Dieses Video hat auch Untertitel, die nach dem Ton geschrieben sind.',
  'watchMore.sound.use': 'Diese nehmen',
  // PLAT-12
  'watchMore.site.stopped': 'Keine Untertitel von {site}, obwohl sonst welche kamen',
  'watchMore.site.stoppedHint': 'Wahrscheinlich unser Fehler, nicht deiner: Websites ändern sich, und ein Update von mitaii behebt das. Lade bis dahin die Seite neu, oder {key} zum Suchen oder Laden einer Datei.',
};
