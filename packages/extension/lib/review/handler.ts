/** Background side of the reviews module: answers `reviews:*` messages (see messages.ts). */
import type { ModuleHandler } from '../modules/types.ts';
import { answer, buryCard, dismissFlags, editCard, heldCards, inbox, restoreCard, reviewPlan, setCardSense } from '../reviews.ts';
import type { ReviewMessage } from './messages.ts';

export const reviewsHandler: ModuleHandler = (message) => {
  const m = message as ReviewMessage;
  switch (m.type) {
    case 'reviews:queue':
      return reviewPlan(m.lang, { newCards: m.extraNew, reviews: m.extraReviews });
    case 'reviews:answer':
      return answer(m.id, m.rating, m.ms);
    case 'reviews:bury':
      return buryCard(m.id);
    case 'reviews:restore':
      return restoreCard(m.id);
    case 'reviews:held':
      return heldCards(m.lang);
    case 'reviews:edit':
      return editCard(m.id, m.changes);
    case 'reviews:setSense':
      return setCardSense(m.id, m.sense);
    case 'reviews:inbox':
      return inbox(m.lang);
    case 'reviews:dismiss':
      return dismissFlags(m.id, m.flags);
    default:
      return undefined;
  }
};
