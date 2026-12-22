/**
 * What Firefox (140 and later) asks about beside the address: sending the learner's data to a place they choose
 * is data leaving the browser, so its built-in consent is asked for in the same prompt. Other browsers have no such
 * consent. The answer is read ahead, since the prompt must open in the click itself.
 */
import { browser } from 'wxt/browser';

/** Sentences from pages, words looked up, titles and times watched, and the name and password for the place. */
export const SYNC_DATA = ['websiteContent', 'searchTerms', 'browsingActivity', 'authenticationInfo'] as const;

let missing: { data_collection?: string[] } = {};

async function read(): Promise<void> {
  const all = (await browser.permissions?.getAll?.().catch(() => undefined)) as { data_collection?: string[] } | undefined;
  const given = all?.data_collection;
  missing = Array.isArray(given) && SYNC_DATA.some((d) => !given.includes(d)) ? { data_collection: [...SYNC_DATA] } : {};
}

export const syncConsent = { missing: () => missing, read };
