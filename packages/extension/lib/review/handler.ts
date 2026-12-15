/** Background side of the reviews module: answers `reviews:*` messages (see messages.ts). */
import type { ModuleHandler } from '../modules/types.ts';
import { answer, buryCard, dismissFlags, editCard, heldCards, inbox, leechAction, restoreCard, reviewPlan, setCardSense, workload } from '../reviews.ts';
import { loadState as loadFramesState, migrateFrames } from '../frames.ts';
import { loadDueCounts } from './badge.ts';
import { cardsChanged } from './changes.ts';
import { browseCards, bulk, undoDelete } from './manage.ts';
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
    case 'reviews:browse':
      return browseCards(m.lang);
    case 'reviews:bulk':
      return bulk(m.ids, m.action, m.tag);
    case 'reviews:undoDelete':
      return undoDelete(m.token);
    case 'reviews:leech':
      return leechAction(m.id, m.action, m.mnemonic);
    case 'reviews:workload':
      return workload(m.lang, m.newPerDay);
    case 'reviews:dueCounts':
      return loadDueCounts();
    case 'reviews:frames':
      return (m.run ? migrateFrames() : Promise.resolve()).then(async () => (await loadFramesState()) ?? null);
    case 'reviews:changed':
      cardsChanged();
      return Promise.resolve(null);
    default:
      return undefined;
  }
};
