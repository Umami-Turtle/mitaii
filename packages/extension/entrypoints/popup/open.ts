/** Opening a page from the popup: a new tab, then the popup closes. */
import { browser } from 'wxt/browser';
import { countPlace, placeUrl, type PlaceId } from '../../lib/places.ts';

export const extensionUrl = (path: string) => (browser.runtime.getURL as (path: string) => string)(path);

export async function openTab(url: string): Promise<void> {
  await browser.tabs.create({ url });
  window.close();
}

/** One of mitaii's pages, counted for the order of the tiles. */
export async function openPlace(id: PlaceId, lang: string): Promise<void> {
  // Counted first: closing the popup would cut a later write short.
  await countPlace(id);
  await openTab(placeUrl(id, lang));
}
