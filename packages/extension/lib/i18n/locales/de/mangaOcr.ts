import type { mangaOcr as en } from '../../en/mangaOcr.ts';
import type { Translation } from '../../types.ts';

export const mangaOcr: Translation<typeof en> = {
  'mangaOcr.licence': '{models} von {by}, Lizenz {licence}',
  'mangaOcr.error.notInstalled': 'Der Seitenleser ist noch nicht heruntergeladen.',
  'mangaOcr.error.language': 'Seiten in dieser Sprache können noch nicht aus Bildern gelesen werden.',
  'mangaOcr.error.stopped': 'Der Seitenleser wurde unerwartet beendet. Bitte versuch es noch einmal.',
};
