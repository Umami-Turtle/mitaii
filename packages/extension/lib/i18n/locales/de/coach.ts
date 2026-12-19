import type { coach as en } from '../../en/coach.ts';
import type { Translation } from '../../types.ts';

export const coach: Translation<typeof en> = {
  'coach.label': 'Tipp',
  'coach.announce': 'Tipp: {text}',
  'coach.hover': 'Zeig auf ein Wort, um zu sehen, was es bedeutet. Klick darauf, damit es offen bleibt.',
  'coach.save': 'Drück {key}, um dieses Wort als Karteikarte zu speichern, mit der Zeile, aus der es kommt.',
  'coach.lines': '{play} spielt und hält an. {prev} und {next} gehen zur vorigen und nächsten Zeile.',
  'coach.hide': 'Drück {key}, um die Zeile zu verbergen und erst zuzuhören. Noch einmal drücken zeigt sie wieder.',
  'coach.keys': 'Drück {key}, um alle Tasten zu sehen.',
  'coach.gotIt': 'Verstanden',
  'coach.noMore': 'Keine Tipps mehr',
};
