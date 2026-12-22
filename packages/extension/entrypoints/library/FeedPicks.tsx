/**
 * W73 (DISC-17): up to three articles from the feeds the learner follows (READ-15) that they would
 * understand, their subjects first. Only what the last look at the feeds brought: nothing is fetched here,
 * and nothing shows without feeds or when none fits. An article opens in the reader, which fetches it.
 */
import { Button } from '@ui-sdk/react/button';
import { useEffect, useState } from 'react';
import { browser } from 'wxt/browser';
import { formatDate } from '../../lib/i18n/format.ts';
import { useT } from '../../lib/i18n/react.tsx';
import type { LibraryEntry } from '../../lib/library/catalog.ts';
import { library } from '../../lib/library/client.ts';
import { pageKey } from '../../lib/library/plans.ts';
import { MAX_AGE, pickArticles, type ArticleFacts } from '../../lib/library/topics.ts';
import { percent } from '../../lib/library/ui.tsx';
import { send } from '../../lib/protocol.ts';
import type { FeedArticle } from '../../lib/reader/feeds.ts';
import { askAccess } from '../../lib/reader/fetch-page.ts';
import { putInbox } from '../../lib/reader/inbox.ts';

/** The newest articles looked at: enough to choose from without a wait. */
const LOOKED_AT = 60;

interface Offer extends ArticleFacts {
  article: FeedArticle;
  feed: string;
}

export async function feedOffers(lang: string, entries: readonly LibraryEntry[], stopped: () => boolean = () => false): Promise<{ offers: Offer[]; checked?: number }> {
  const { loadFeeds, measureArticles } = await import('../../lib/reader/feeds.ts');
  const feeds = (await loadFeeds()).filter((f) => f.lang === lang);
  if (!feeds.length) return { offers: [] };
  const have = new Set(entries.flatMap((e) => (e.url ? [pageKey(e.url)] : [])));
  const newest = new Set(
    feeds
      .flatMap((f) => f.articles)
      .filter((a) => !have.has(pageKey(a.url)) && (a.at === undefined || Date.now() - a.at <= MAX_AGE))
      .sort((a, b) => (b.at ?? 0) - (a.at ?? 0))
      .slice(0, LOOKED_AT),
  );
  if (!newest.size) return { offers: [] };
  const words = new Map<string, string[]>();
  const ranked = await measureArticles(
    feeds.map((f) => ({ ...f, articles: f.articles.filter((a) => newest.has(a)) })),
    {
      analyze: async (l, lines) => {
        const result = await send({ type: 'analyze', lang: l, lines });
        // The same lines name their article's words, for its subject.
        lines.forEach((text, i) => words.set(text, (result.lines[i] ?? []).flatMap((x) => (x.isWord && x.itemKey ? [x.itemKey] : []))));
        return result;
      },
      states: (l, keys) => send({ type: 'states', lang: l, keys }),
      stopped,
    },
  );
  const topics = await library.topics(lang).catch(() => ({}));
  const offers = ranked.map(({ article, feed, known }) => ({
    article,
    feed: feed.title,
    ...(known !== undefined && { known }),
    ...(article.at !== undefined && { at: article.at }),
    keys: [article.title, ...article.text.split('\n')].flatMap((l) => words.get(l) ?? []),
  }));
  return { offers: pickArticles(offers, topics ?? {}), checked: Math.max(0, ...feeds.map((f) => f.checked ?? 0)) };
}

export function FeedPicks({ lang, entries }: { lang: string; entries: readonly LibraryEntry[] }) {
  const t = useT();
  const [found, setFound] = useState<{ offers: Offer[]; checked?: number }>();
  useEffect(() => {
    let live = true;
    void feedOffers(lang, entries, () => !live).then((f) => live && setFound(f), () => {});
    return () => {
      live = false;
    };
  }, [lang, entries]);
  if (!found?.offers.length) return null;
  const read = (url: string) => {
    // The site is asked for in this very click; the reader asks again when it is not allowed.
    const allowed = askAccess(url);
    void (async () => {
      await allowed;
      const id = await putInbox({ kind: 'link', url, at: Date.now() });
      await browser.tabs.create({ url: `${(browser.runtime.getURL as (p: string) => string)('/reader.html')}?inbox=${id}` });
    })();
  };
  return (
    <section className="lib-feeds" aria-labelledby="feed-picks-heading">
      <h2 id="feed-picks-heading">{t('next.feeds.title')}</h2>
      <ul className="next-list">
        {found.offers.map(({ article, feed, known }) => (
          <li key={article.url} className="next-pick">
            <div className="next-pick-text">
              <h3 className="lib-entry-title" lang={lang}>
                {article.title}
              </h3>
              <p className="lib-entry-where muted">{[t('next.feeds.known', { percent: percent(known!) }), feed, article.at !== undefined && formatDate(article.at, { dateStyle: 'medium' })].filter(Boolean).join(' · ')}</p>
            </div>
            <Button onClick={() => read(article.url)} aria-label={t('next.feeds.readName', { title: article.title })}>
              {t('next.feeds.read')}
            </Button>
          </li>
        ))}
      </ul>
      <p className="muted lib-note">
        {found.checked ? t('next.feeds.checked', { date: formatDate(found.checked, { dateStyle: 'medium' }) }) : ''} <a href="reader.html">{t('next.feeds.more')}</a>
      </p>
    </section>
  );
}
