import type { bilibili as en } from '../../en/bilibili.ts';
import type { Translation } from '../../types.ts';

export const bilibili: Translation<typeof en> = {
  'bilibili.track.uploader': 'Bilibili: {language}',
  'bilibili.track.speech': 'Bilibili: {language} (maschinell aus der Sprache erstellt)',
  'bilibili.track.translation': 'Bilibili: {language} (maschinelle Übersetzung)',
  'bilibili.noTrack': 'Dieses Video hat auf Bilibili keine Untertitelspur. Seine Untertitel sind wahrscheinlich Teil des Bildes. Zieh eine Untertiteldatei auf das Video oder drück {key}, um online zu suchen.',
  'bilibili.noTrackInLanguage': 'Dieses Video hat auf Bilibili keine Untertitelspur auf {language}. Zieh eine Untertiteldatei auf das Video oder drück {key}, um online zu suchen.',
  'bilibili.listFailed': 'Bilibilis Liste der Untertitel ließ sich nicht lesen (Bilibili hat sich vielleicht geändert; ein Update von mitaii behebt das). Zieh eine Untertiteldatei auf das Video oder drück {key}, um online zu suchen.',
};
