/** W63 (ACQ-25): a coming moment as the learner reads it: the time, with the day when it is not today. */
import { formatDate } from '../i18n/format.ts';

export function clockTime(at: number, now = Date.now()): string {
  const today = new Date(at).toDateString() === new Date(now).toDateString();
  return formatDate(at, { ...(!today && { weekday: 'long' }), hour: '2-digit', minute: '2-digit' });
}
