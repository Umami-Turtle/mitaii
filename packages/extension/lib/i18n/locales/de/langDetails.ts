import type { langDetails as en } from '../../en/langDetails.ts';
import type { Translation } from '../../types.ts';

export const langDetails: Translation<typeof en> = {
  'langDetails.forms': 'Formen',
  'langDetails.conjugation.strong': 'starkes Verb',
  'langDetails.conjugation.weak': 'schwaches Verb',
  'langDetails.conjugation.mixed': 'gemischtes Verb',
  'langDetails.conjugation.irregular': 'unregelmäßiges Verb',
  'langDetails.conjugation.both': 'starkes oder schwaches Verb',
  'langDetails.measure': { one: 'Zählwort', other: 'Zählwörter' },
  'langDetails.said': 'gesprochen {reading}',
  'langDetails.saidLabel': 'gesprochen',
  'langDetails.name.surname': 'Familienname',
  'langDetails.name.given': 'Vorname',
  'langDetails.name.masc': 'männlicher Vorname',
  'langDetails.name.fem': 'weiblicher Vorname',
  'langDetails.name.place': 'Ortsname',
  'langDetails.toneColours': 'Chinesische und thailändische Töne einfärben',
  'langDetails.toneColoursHint':
    'Jedes Zeichen bekommt die Farbe seines Tons: Koralle für den ersten Ton, Gelb für den zweiten, Grün für den dritten, Blau für den vierten. Der neutrale Ton bleibt weiß. Im Thailändischen gilt das für jede Silbe: Koralle für hoch, Gelb für steigend, Grün für tief, Blau für fallend, Weiß für den mittleren Ton. Die Unterstreichung zeigt weiter, wie gut du das Wort kennst.',
  'langDetails.toneChanges': 'Töne so zeigen, wie sie gesprochen werden',
  'langDetails.toneChangesHint':
    'Manche Töne ändern sich neben anderen: 你好 spricht man ní hǎo, 不是 bú shì, 一起 yì qǐ. Lesungen und Tonfarben in der Zeile folgen der Aussprache; das Wortfenster zeigt beides.',
};
