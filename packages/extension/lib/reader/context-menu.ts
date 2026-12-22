/**
 * The right-click menu (READ-20), wave 10 (W52), in the background: "Read selection in mitaii" on
 * selected text and "Open this page in mitaii's reader" on a page. A click reads the selection or
 * the page from the tab (the click itself grants that tab, as the toolbar button does: `activeTab`),
 * hands it to a new reader tab next to it (`inbox.ts`) and nothing else: pages where page lookup is
 * off are not touched until the learner picks one of the two.
 *
 * Firefox has the same menu under `browser.menus`; `contextMenus` is its other name there, so one
 * permission and one code path serve both. The items are made again when the browser starts and
 * when mitaii is installed or updated, and renamed when the interface language changes.
 */
import { browser, type Browser } from 'wxt/browser';
import { ensureI18n, onLocaleChange, t } from '../i18n/index.ts';
import type { ModuleHandler } from '../modules/types.ts';
import { askAccess } from './fetch-page.ts';
import { MENU_LATER, saveForLater } from '../library/later-menu.ts'; // W73 (DISC-06)
import { putInbox, sweepInbox, type InboxItem } from './inbox.ts';

export const MENU_SELECTION = 'mitaii-read-selection';
export const MENU_PAGE = 'mitaii-read-page';
/** W65 (READ-26): the page a link leads to, read without opening it first. */
export const MENU_LINK = 'mitaii-read-link';

/** Pages and selections larger than this many characters are cut there. */
const MAX_HTML = 8_000_000;

/** What the end-to-end test can read back (titles as made). */
let made: { id: string; title: string; contexts: string[] }[] = [];

const menus = () => (browser as unknown as { contextMenus?: typeof browser.contextMenus }).contextMenus;

async function makeItems(): Promise<void> {
  const api = menus();
  if (!api) return;
  await ensureI18n();
  await api.removeAll();
  const items = [
    { id: MENU_SELECTION, title: t('readerMenu.selection'), contexts: ['selection'] },
    { id: MENU_PAGE, title: t('readerMenu.page'), contexts: ['page'], documentUrlPatterns: ['http://*/*', 'https://*/*', 'file:///*'] },
    { id: MENU_LINK, title: t('readMore.link.menu'), contexts: ['link'], targetUrlPatterns: ['http://*/*', 'https://*/*'] },
    { id: MENU_LATER, title: t('next.menu'), contexts: ['page', 'link', 'video'], documentUrlPatterns: ['http://*/*', 'https://*/*'] }, // W73
  ];
  for (const item of items) {
    await new Promise<void>((resolve) => {
      api.create(item as Browser.contextMenus.CreateProperties, () => {
        // An item already there (a second start) is no error worth showing.
        void browser.runtime.lastError;
        resolve();
      });
    });
  }
  made = items.map(({ id, title, contexts }) => ({ id, title, contexts }));
}

/** Run in the tab: the selection, as HTML (paragraphs, headings and furigana kept) and as text. */
function grabSelection(max: number) {
  const selection = getSelection();
  const box = document.createElement('div');
  for (let i = 0; selection && i < selection.rangeCount; i++) box.append(selection.getRangeAt(i).cloneContents());
  for (const el of box.querySelectorAll('script, style, noscript, template, iframe, object, embed, svg, canvas')) el.remove();
  return { text: (selection?.toString() ?? '').slice(0, max), html: box.innerHTML.slice(0, max), url: location.href, title: document.title, lang: document.documentElement.lang || '' };
}

/** Run in the tab: the page's HTML without scripts, styles and embedded things. */
function grabPage(max: number) {
  const root = document.documentElement.cloneNode(true) as HTMLElement;
  for (const el of root.querySelectorAll('script, style, noscript, template, iframe, object, embed, canvas, video, audio, link')) el.remove();
  return { html: root.outerHTML.slice(0, max), url: location.href, title: document.title, lang: document.documentElement.lang || '' };
}

/** Reads the selection or the page and opens it in a reader tab. Returns the new tab's inbox id. */
export async function readFromTab(menuItemId: string, info: Partial<Browser.contextMenus.OnClickData>, tab: Browser.tabs.Tab | undefined): Promise<string | undefined> {
  if (menuItemId === MENU_LINK) {
    if (!info.linkUrl) return undefined;
    // This very click may ask for the site (before anything is waited for); declined or not possible
    // here, the reader page asks again with a button and says what it is for.
    await askAccess(info.linkUrl);
    return openInReader({ kind: 'link', url: info.linkUrl, at: Date.now() }, tab);
  }
  if (menuItemId === MENU_LATER) return (await saveForLater(info, tab))?.id; // W73
  if (menuItemId !== MENU_SELECTION && menuItemId !== MENU_PAGE) return undefined;
  const kind: InboxItem['kind'] = menuItemId === MENU_SELECTION ? 'selection' : 'page';
  const at = Date.now();
  let item: InboxItem;
  try {
    if (tab?.id == null) throw new Error('no tab');
    const [result] = await browser.scripting.executeScript({
      target: { tabId: tab.id, ...(info.frameId != null && { frameIds: [info.frameId] }) },
      func: kind === 'selection' ? grabSelection : grabPage,
      args: [MAX_HTML],
    });
    const read = result?.result as Partial<InboxItem> | undefined;
    if (!read) throw new Error('nothing read');
    item = { kind, ...read, at };
    if (kind === 'selection' && !item.text?.trim()) item = { ...item, text: info.selectionText ?? '', html: undefined };
  } catch {
    // A page the browser keeps extensions out of (its own pages, the add-on stores), or a frame of
    // another site: the selection as the menu gives it (without line breaks), else a message.
    item = { kind, text: info.selectionText, url: info.frameUrl ?? info.pageUrl ?? tab?.url, title: tab?.title, at, ...(kind === 'page' || !info.selectionText?.trim() ? { problem: 'blocked' as const } : {}) };
  }
  if (!item.problem && !(item.text?.trim() || item.html?.trim())) item.problem = 'empty';
  return openInReader(item, tab);
}

/** Hands an item to a new reader tab beside this one. */
async function openInReader(item: InboxItem, tab: Browser.tabs.Tab | undefined): Promise<string> {
  const id = await putInbox(item);
  const url = `${(browser.runtime.getURL as (path: string) => string)('/reader.html')}?inbox=${id}`;
  await browser.tabs.create({ url, ...(tab?.index != null && { index: tab.index + 1 }), ...(tab?.id != null && { openerTabId: tab.id }) });
  return id;
}

/** Called once from the background's start. */
export function startReaderMenu(): void {
  const api = menus();
  if (!api) return;
  api.onClicked.addListener((info, tab) => void readFromTab(String(info.menuItemId), info, tab).catch((error) => console.warn('[mitaii] could not open the reader', error)));
  browser.runtime.onInstalled.addListener(() => void makeItems().catch((error) => console.warn('[mitaii] could not make the reader menu', error)));
  browser.runtime.onStartup.addListener(() => {
    void makeItems().catch((error) => console.warn('[mitaii] could not make the reader menu', error));
    void sweepInbox().catch(() => {});
  });
  // A background that wakes up again keeps its items; a new interface language renames them.
  void ensureI18n().then(() => onLocaleChange(() => void makeItems().catch(() => {})));
}

const E2E = Boolean(import.meta.env.WXT_E2E_HOSTS);

/**
 * Test build only (`WXT_E2E_HOSTS`): a hidden browser cannot open the right-click menu, so
 * packages/e2e/wave10-reader.mjs reads the items made (`readerMenu:items`) and clicks one on the tab
 * showing a given address (`readerMenu:click`).
 */
export const readerMenuHandler: ModuleHandler = (message) => {
  if (!E2E || !String(message.type).startsWith('readerMenu:')) return undefined;
  const request = message as unknown as { type: string; id?: string; url?: string; selectionText?: string; linkUrl?: string };
  if (request.type === 'readerMenu:items') return (async () => (made.length ? made : (await makeItems(), made)))();
  if (request.type === 'readerMenu:click')
    return (async () => {
      const [tab] = await browser.tabs.query({ url: request.url });
      return readFromTab(request.id ?? '', { menuItemId: request.id, pageUrl: tab?.url, selectionText: request.selectionText, linkUrl: request.linkUrl, frameId: 0 }, tab);
    })();
  return undefined;
};
