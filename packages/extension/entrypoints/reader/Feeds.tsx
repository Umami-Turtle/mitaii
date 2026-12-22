/** W65 (READ-15): articles from the learner's feeds, on the start screen, those they know most words of first. */
import { Button } from '@ui-sdk/react/button';
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from '@ui-sdk/react/collapsible';
import { Field, FieldDescription, FieldLabel } from '@ui-sdk/react/field';
import { Input } from '@ui-sdk/react/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@ui-sdk/react/select';
import { useEffect, useMemo, useState } from 'react';
import { formatDate, formatPercent, languageName } from '../../lib/i18n/format.ts';
import { useT } from '../../lib/i18n/react.tsx';
import { send } from '../../lib/protocol.ts';
import { siteOf } from '../../lib/reader/article.ts';
import { addFeed, FeedError, findFeed, loadFeeds, measureArticles, refreshFeed, removeFeed, saveFeeds, sortArticles, type Feed, type RankedArticle } from '../../lib/reader/feeds.ts';
import { addressIn, askAccess } from '../../lib/reader/fetch-page.ts';
import type { ReaderDoc } from '../../lib/reader/types.ts';
import { addressProblem } from './FromAddress.tsx';

/** Articles shown at first; "Show more" adds as many again. */
const PAGE = 10;

/** An address as someone types it: a site's name alone counts here. */
const feedAddress = (text: string) => addressIn(text) ?? addressIn(`https://${text.trim()}`);

export function Feeds({ learning, docs, onOpen, onRead }: { learning: string; docs: readonly ReaderDoc[]; onOpen: (id: string) => void; /** Opens an article's address (called in the click, so the site can be asked for). */ onRead: (url: string) => void }) {
  const t = useT();
  const [feeds, setFeeds] = useState<Feed[]>();
  const [open, setOpen] = useState(false);
  const [ranked, setRanked] = useState<RankedArticle[]>();
  const [by, setBy] = useState<'known' | 'newest'>('known');
  const [limit, setLimit] = useState(PAGE);
  const [address, setAddress] = useState('');
  const [busy, setBusy] = useState<'adding' | 'looking'>();
  const [problem, setProblem] = useState('');
  /** The feed a page named is on another site, which has to be allowed first. */
  const [next, setNext] = useState<string>();
  const [said, setSaid] = useState('');

  useEffect(() => {
    void loadFeeds().then(
      (all) => {
        setFeeds(all);
        setOpen(all.length > 0);
      },
      () => setFeeds([]),
    );
  }, []);

  const here = useMemo(() => (feeds ?? []).filter((f) => f.lang === learning), [feeds, learning]);
  useEffect(() => {
    if (!open || !here.length) return setRanked(undefined);
    let stopped = false;
    void measureArticles(here, {
      analyze: (lang, lines) => send({ type: 'analyze', lang, lines }),
      states: (lang, keys) => send({ type: 'states', lang, keys }),
      stopped: () => stopped,
    }).then(
      (all) => !stopped && setRanked(all),
      // Without the words' states the articles are still there, newest first.
      () => !stopped && setRanked(here.flatMap((feed) => feed.articles.map((article) => ({ article, feed })))),
    );
    return () => {
      stopped = true;
    };
  }, [open, here]);

  const add = async (url: string, allowed: Promise<boolean>) => {
    setBusy('adding');
    setProblem('');
    setNext(undefined);
    try {
      await allowed;
      const feed = await findFeed(url, learning);
      setFeeds(await addFeed(feed));
      setAddress('');
      setSaid(t('readMore.feeds.added', { title: feed.title }));
    } catch (error) {
      const at = (error as { next?: string }).next;
      if (at && (error as { problem?: string }).problem === 'access') setNext(at);
      else setProblem(error instanceof FeedError ? t(`readMore.feeds.problem.${error.problem}`) : addressProblem(error, t));
    } finally {
      setBusy(undefined);
    }
  };
  const look = async () => {
    setBusy('looking');
    try {
      const fresh = await Promise.all((feeds ?? []).map((f) => refreshFeed(f)));
      await saveFeeds(fresh);
      setFeeds(fresh);
      setSaid(t('readMore.feeds.looked'));
    } finally {
      setBusy(undefined);
    }
  };

  const articles = useMemo(() => sortArticles(ranked ?? [], by), [ranked, by]);
  const kept = useMemo(() => new Map(docs.flatMap((d) => (d.source ? [[d.source.url, d.id] as const] : []))), [docs]);
  const checked = Math.max(0, ...here.map((f) => f.checked ?? 0));
  const failed = here.filter((f) => f.failed);
  if (!feeds) return null;

  const form = (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        const url = feedAddress(address);
        // (the site is asked for in this very click)
        if (url) void add(url, askAccess(url));
        else setProblem(t('readMore.link.problem.address'));
      }}
    >
      <Field>
        <FieldLabel>{t('readMore.feeds.address')}</FieldLabel>
        <Input value={address} onValueChange={(v: string) => setAddress(v)} inputMode="url" autoComplete="off" spellCheck={false} />
        <FieldDescription>{t('readMore.feeds.addressHint')}</FieldDescription>
      </Field>
      <div className="row-buttons">
        <Button type="submit" disabled={Boolean(busy) || !address.trim()} focusableWhenDisabled>
          {busy === 'adding' ? t('readMore.feeds.adding') : t('readMore.feeds.add')}
        </Button>
      </div>
      {next && (
        <div className="feed-next" role="group" aria-label={t('readMore.feeds.elsewhere', { site: siteOf(next) })}>
          <p>{t('readMore.feeds.elsewhere', { site: siteOf(next) })}</p>
          <Button data-variant="solid" onClick={() => void add(next, askAccess(next))}>
            {t('readMore.link.allow')}
          </Button>
        </div>
      )}
      {problem && (
        <p role="alert" className="error">
          {problem}
        </p>
      )}
    </form>
  );

  return (
    <section className="feeds" aria-labelledby="feeds-heading">
      <Collapsible open={open} onOpenChange={(o: boolean) => setOpen(o)}>
        <h2 id="feeds-heading">
          <CollapsibleTrigger>{t('readMore.feeds.heading')}</CollapsibleTrigger>
        </h2>
        <CollapsiblePanel>
          {!here.length && <p className="muted">{t('readMore.feeds.intro')}</p>}
          {here.length > 0 && (
            <>
              <div className="feeds-bar">
                <Button disabled={Boolean(busy)} focusableWhenDisabled onClick={() => void look()}>
                  {busy === 'looking' ? t('readMore.feeds.looking') : t('readMore.feeds.look')}
                </Button>
                {checked > 0 && <span className="muted">{t('readMore.feeds.checked', { date: formatDate(checked) })}</span>}
                <Select value={by} onValueChange={(v) => v && setBy(v as 'known' | 'newest')}>
                  <SelectTrigger aria-label={t('readMore.feeds.order')}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="known">{t('readMore.feeds.byKnown')}</SelectItem>
                    <SelectItem value="newest">{t('readMore.feeds.byNewest')}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              {failed.length > 0 && <p className="muted">{t('readMore.feeds.failed', { titles: failed.map((f) => f.title).join(', ') })}</p>}
              {!ranked && (
                <p role="status" className="muted">
                  {t('readMore.feeds.measuring')}
                </p>
              )}
              {ranked && !articles.length && <p className="muted">{t('readMore.feeds.none')}</p>}
              <ul className="articles">
                {articles.slice(0, limit).map(({ article, feed, known }) => {
                  const id = kept.get(article.url);
                  const facts = [known === undefined ? t('readMore.feeds.tooShort') : t('readMore.feeds.known', { percent: formatPercent(Math.round(known * 100) / 100) }), feed.title, article.at !== undefined && formatDate(article.at, { dateStyle: 'medium' })].filter(Boolean);
                  return (
                    <li key={article.url} className="doc" data-known={known === undefined ? undefined : Math.round(known * 100)}>
                      <div className="doc-text">
                        <span className="doc-title" lang={feed.lang}>
                          {article.title}
                        </span>
                        <span className="muted">{facts.join(t('common.separator'))}</span>
                      </div>
                      <div className="row-buttons">
                        <Button aria-label={t(id ? 'readMore.feeds.againName' : 'readMore.feeds.readName', { title: article.title })} onClick={() => (id ? onOpen(id) : onRead(article.url))}>
                          {id ? t('readMore.feeds.again') : t('reader.library.read')}
                        </Button>
                      </div>
                    </li>
                  );
                })}
              </ul>
              {articles.length > 0 && <p className="muted">{t('readMore.feeds.preview')}</p>}
              {articles.length > limit && (
                <Button data-variant="ghost" onClick={() => setLimit((n) => n + PAGE)}>
                  {t('readMore.feeds.more')}
                </Button>
              )}
            </>
          )}
          {feeds.length === 0 ? (
            form
          ) : (
            <Collapsible defaultOpen={!here.length} className="feeds-yours">
              <CollapsibleTrigger>{t('readMore.feeds.yours', { count: feeds.length })}</CollapsibleTrigger>
              <CollapsiblePanel>
                <ul>
                  {feeds.map((f) => (
                    <li key={f.url} className="doc">
                      <div className="doc-text">
                        <span lang={f.lang}>{f.title}</span>
                        <span className="muted">{[languageName(f.lang), siteOf(f.url)].join(t('common.separator'))}</span>
                      </div>
                      <Button data-variant="ghost" aria-label={t('readMore.feeds.removeName', { title: f.title })} onClick={() => void removeFeed(f.url).then(setFeeds)}>
                        {t('reader.library.remove')}
                      </Button>
                    </li>
                  ))}
                </ul>
                {form}
              </CollapsiblePanel>
            </Collapsible>
          )}
        </CollapsiblePanel>
      </Collapsible>
      <p className="visually-hidden" role="status" aria-live="polite">
        {said}
      </p>
    </section>
  );
}
