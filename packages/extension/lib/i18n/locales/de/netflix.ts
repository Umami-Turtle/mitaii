import type { netflix as en } from '../../en/netflix.ts';
import type { Translation } from '../../types.ts';

export const netflix: Translation<typeof en> = {
  'netflix.track': 'Netflix: {name}',
  'netflix.kind.cc': '{name} (für Hörgeschädigte)',
  'netflix.kind.forced': '{name} (nur eingeblendeter Text)',
  'netflix.hidden': '{name}, in Netflix’ Menü verborgen',
  'netflix.pictures': '{name} (Text als Bilder)',
  'netflix.imageOnly': 'Netflix hat diese Spur nur als Bilder von Text. mitaii kann sie noch nicht lesen, und auch Netflix’ geschütztes Bild lässt sich nicht lesen.',
  'netflix.noList': 'mitaii: Netflix’ Untertitelliste ließ sich nicht lesen (Netflix hat vielleicht etwas geändert; ein Update von mitaii behebt das). Du kannst trotzdem mit {key} eine Untertiteldatei laden oder eine auf das Video ziehen.',
  'netflix.reloadForHidden': 'mitaii: Netflix bietet hier keine Untertitel auf {language} an. Lade die Seite neu, dann kann mitaii Netflix nach den Sprachen fragen, die sein Menü verbirgt.',
};
