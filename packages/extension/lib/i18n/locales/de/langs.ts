import type { langs as en } from '../../en/langs.ts';
import type { Translation } from '../../types.ts';

export const langs: Translation<typeof en> = {
  'langChoice.withDownload': '{tier} nach dem Herunterladen',
  'langSwitch.yours': 'Deine Sprachen',
  'langSwitch.choose': '{language} lernen',
  'langSwitch.due': '{count} fällig',
  'langSwitch.shortcut': '{key} wechselt zur nächsten deiner Sprachen.',
  'langSwitch.offer': 'Das sieht nach {language} aus. Wechseln?',
  'langSwitch.switch': 'Zu {language} wechseln',
  'langSwitch.notNow': 'Nicht jetzt',
};
