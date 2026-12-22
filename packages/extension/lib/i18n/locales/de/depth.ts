import type { depth as en } from '../../en/depth.ts';
import type { Translation } from '../../types.ts';

export const depth: Translation<typeof en> = {
  'depth.case.acc': 'Akkusativ',
  'depth.case.acc.short': 'Akk.',
  'depth.case.dat': 'Dativ',
  'depth.case.dat.short': 'Dat.',
  'depth.case.gen': 'Genitiv',
  'depth.case.gen.short': 'Gen.',
  'depth.governsLabel': 'mit',
  'depth.governsHint': 'Der Fall oder die Präposition, die diese Bedeutung verlangt',
  'depth.accentLabel': 'Tonhöhe',
  'depth.openCharacter': 'Seite zu {char} öffnen',
  'depth.readingHere': 'hier {reading} gelesen',
  'depth.readingOthers': 'auch gelesen: {readings}',
  'depth.readingFromSource': '{reading} gelesen, wie die Furigana zeigen',
  'depth.knownChars': { one: 'du kennst es aus {count} Wort', other: 'du kennst es aus {count} Wörtern' },
  'depth.newChar': 'neu für dich',
  'depth.allCharsKnown': 'du kennst alle seine Zeichen',
  'depth.spacing': 'Abstände zwischen Wörtern',
  'depth.spacingHint':
    'Schmale Lücken zwischen japanischen oder chinesischen Wörtern machen Zeilen anfangs leichter lesbar. Bei „Mit dem Lernen ausblenden“ werden sie schmaler, je mehr Wörter du in dem kennst, was du schaust oder liest, und verschwinden, sobald du neun von zehn Wörtern kennst. Nur in Kana geschriebenes Japanisch behält sie.',
  'depth.spacing.auto': 'Mit dem Lernen ausblenden',
  'depth.spacing.on': 'Immer',
  'depth.spacing.off': 'Nie',
  'depth.spacingSyn': 'Abstände, Lücken, Wortgrenzen, Segmentierung, Japanisch, Chinesisch, Anfänger',
};
