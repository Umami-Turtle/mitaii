/**
 * LEGAL-08: searching subtitle sites sends what is playing (a title read from the page, or
 * words the learner typed) to those sites. Firefox 140+ asks the learner's consent for
 * that through its built-in data-collection permissions; the manifest declares
 * `websiteContent` and `searchTerms` as optional, and nothing is searched until they are
 * granted. Browsers without the feature (Chromium, older Firefox) have no such consent and
 * rely on the host permissions the search asks for already.
 */
import { browser } from 'wxt/browser';

export const SEARCH_DATA = ['websiteContent', 'searchTerms'] as const;

interface DataPermissions {
  data_collection?: string[];
}

/** Whether this browser has built-in data-collection consent at all. */
export async function hasDataConsentFeature(): Promise<boolean> {
  const all = (await browser.permissions.getAll()) as DataPermissions;
  return Array.isArray(all.data_collection);
}

/** Whether searching may send titles and search words to subtitle sites. */
export async function searchConsented(): Promise<boolean> {
  const all = (await browser.permissions.getAll()) as DataPermissions;
  if (!Array.isArray(all.data_collection)) return true;
  return SEARCH_DATA.every((d) => all.data_collection!.includes(d));
}

/** What to add to a `permissions.request` made from a click, when consent is still missing. */
export async function consentRequest(): Promise<{ data_collection?: string[] }> {
  return (await searchConsented()) ? {} : { data_collection: [...SEARCH_DATA] };
}
