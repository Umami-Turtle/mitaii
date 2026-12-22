/** Background side of the reviews module: answers `reviews:*` messages (see messages.ts). */
import type { ModuleHandler } from '../modules/types.ts';
import { answer, buryCard, dismissFlags, editCard, heldCards, inbox, leechAction, restoreCard, reviewPlan, setCardSense, workload } from '../reviews.ts';
import { loadState as loadFramesState, migrateFrames } from '../frames.ts';
import { loadDueCounts } from './badge.ts';
import { cardsChanged } from './changes.ts';
import { browseCards, bulk, undoDelete } from './manage.ts';
import type { ReviewMessage } from './messages.ts';
import { fitInput, fitSeen, saveFit, useFit } from './fit.ts';
import { retireCards, retiredCards, suggestRetiring, unretireCard } from './retiring.ts';
import { makePatternCard } from './pattern-cards.ts';
import { starterDeck, starterInfo } from './starter.ts';
import { writingCard } from './writing-cards.ts'; // W73 (SRS-34)
import { guessFor } from './guessing.ts'; // W64 (DICT-13)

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
      return setCardSense(m.id, m.sense, m.via === 'key' ? 'key' : 'picker'); // W58 (AI-10)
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
    case 'reviews:fitInput':
      return fitInput(m.lang, m.withHistories ?? true, Date.now(), m.quick);
    case 'reviews:fitSave':
      return saveFit(m.lang, m.fitted, m.auto);
    case 'reviews:fitUse':
      return useFit(m.lang, m.active).then((e) => e ?? null);
    case 'reviews:fitSeen':
      return fitSeen(m.lang);
    case 'reviews:retireSuggestions':
      return suggestRetiring(m.lang);
    case 'reviews:retire':
      return retireCards(m.ids, m.ignore);
    case 'reviews:unretire':
      return unretireCard(m.id);
    case 'reviews:retired':
      return retiredCards(m.lang);
    case 'reviews:makePattern':
      return makePatternCard(m.request);
    case 'reviews:starter':
      return starterInfo(m.lang);
    case 'reviews:starterDeck':
      return starterDeck(m.lang, m.count, m.level);
    case 'reviews:writing':
      return writingCard(m.lang, m.char, m.make); // W73 (SRS-34)
    case 'reviews:guess':
      return guessFor(m);
    default:
      return undefined;
  }
};
