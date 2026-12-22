import { Button } from '@ui-sdk/react/button';
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from '@ui-sdk/react/collapsible';
import { Field, FieldDescription, FieldLabel } from '@ui-sdk/react/field';
import { Input } from '@ui-sdk/react/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@ui-sdk/react/select';
import { useEffect, useRef, useState } from 'react';
import { browser } from 'wxt/browser';
import { send, type SessionState, type Settings, type SubtitleRole } from '../../lib/protocol.ts';
import { consentRequest } from '../../lib/sources/consent.ts';
import { PROVIDERS } from '../../lib/sources/providers.ts';
import { BUILT_IN_KEYS, originsFor, type SearchOutcome, type SourceKeys } from '../../lib/sources/search.ts';
import type { SubtitleResult } from '../../lib/sources/types.ts';
import { formatList } from '../../lib/i18n/format.ts';
import { useT } from '../../lib/i18n/react.tsx';
import { guessFromText, type TitleGuess } from '../../lib/title-guess.ts';
// W34 (ACQ-20, ACQ-21)
import { sameLanguage } from '../../lib/language-guess.ts';
import { callModule } from '../../lib/modules/types.ts';
import { scoreResult, type RankContext } from '../../lib/sources/rank.ts';
import type { RememberedTitle } from '../../lib/subtitle-memory/store.ts';
import { rankText } from './Memory.tsx';
import { DownloadsLeftNote, OpenSubtitlesAccount, SourceCredits } from './Account.tsx'; // W63 (ACQ-25, LEGAL-05)

const formatTime = (ms: number) => `${Math.floor(ms / 60000)}:${String(Math.floor((ms % 60000) / 1000)).padStart(2, '0')}`;
const providerName = (id: string) => PROVIDERS.find((p) => p.id === id)?.name ?? id;

interface Props {
  tabId: number;
  state: SessionState;
  isTopFrame: boolean;
  settings: Settings;
  languageName: (code?: string) => string;
  /** `from` says which result it is, so the session remembers it for the title (W34, ACQ-21). */
  load: (role: SubtitleRole, label: string, parsed: Awaited<ReturnType<typeof downloadResult>>, from: { result: SubtitleResult; query: { title: string; year?: number; season?: number } }) => Promise<void>;
}

const downloadResult = (result: SubtitleResult, at: { season?: number; episode?: number }) =>
  send({ type: 'downloadSubtitle', result, season: at.season, episode: at.episode });

function useKeys(): [SourceKeys, (id: string, key: string) => void] {
  const [keys, setKeys] = useState<SourceKeys>({});
  useEffect(() => {
    void browser.storage.local.get('sourceKeys').then((r) => setKeys((r.sourceKeys as SourceKeys | undefined) ?? {}));
  }, []);
  const save = (id: string, key: string) => {
    setKeys((k) => {
      const next = { ...k, [id]: key.trim() || undefined };
      void browser.storage.local.set({ sourceKeys: next });
      return next;
    });
  };
  return [keys, save];
}

export function OnlineSearch({ tabId, state, isTopFrame, settings, languageName, load }: Props) {
  const t = useT();
  const skipReason = (reason: SearchOutcome['skipped'][number]['reason']) => (reason === 'key' ? t('subtitles.search.needsKey') : reason === 'permission' ? t('subtitles.search.notAllowed') : '');
  const sep = t('common.separator');
  const [keys, saveKey] = useKeys();
  const [query, setQuery] = useState<TitleGuess>({ title: '' });
  const [lang, setLang] = useState(settings.targetLang);
  const [missing, setMissing] = useState<string[]>([]);
  const [consent, setConsent] = useState<{ data_collection?: string[] }>({});
  const [outcome, setOutcome] = useState<SearchOutcome>();
  const [busy, setBusy] = useState<string>();
  const [error, setError] = useState('');
  /** Results already downloaded (for a preview), so using one never downloads it twice. */
  const [downloaded, setDownloaded] = useState<Map<string, Awaited<ReturnType<typeof downloadResult>>>>(new Map());
  const [preview, setPreview] = useState<string>();
  const rankContext = useRef<RankContext>({}); // W34 (ACQ-20)

  useEffect(() => setLang(settings.targetLang), [settings.targetLang]);

  // Start from the page's own guess; a player in an iframe only knows its frame, so use the tab's title then.
  useEffect(() => {
    let alive = true;
    void (async () => {
      let guess = state.guess;
      if (!isTopFrame || !guess?.title) {
        const tab = await browser.tabs.get(tabId).catch(() => undefined);
        if (tab?.title) guess = guessFromText(tab.title);
      }
      if (alive && guess) setQuery((q) => (q.title ? q : guess!));
    })();
    return () => {
      alive = false;
    };
  }, [state.guess?.title, isTopFrame]);

  // Which source hosts still need the learner's permission, worked out ahead of the click:
  // Firefox only shows a permission prompt straight from a click, before any await.
  useEffect(() => {
    // Lyrics sites are asked for songs only, the others for everything else.
    const usable = PROVIDERS.filter((p) => Boolean(p.songs) === Boolean(query.song) && (p.key === 'none' || keys[p.id] || BUILT_IN_KEYS[p.id]));
    void Promise.all(usable.map(async (p) => ((await browser.permissions.contains({ origins: originsFor([p]) })) ? [] : originsFor([p])))).then((lists) => setMissing(lists.flat()));
    void consentRequest().then(setConsent);
  }, [keys, Boolean(query.song)]);

  const search = async () => {
    setError('');
    setBusy('search');
    try {
      // W34 (ACQ-20): ranked against the video's length and the source used for this title before.
      const remembered = state.memory ? await callModule<{ title?: RememberedTitle }>({ type: 'subs:recall', ids: state.memory }).then((r) => r.title, () => undefined) : undefined;
      const before = remembered?.sources[sameLanguage(lang, settings.targetLang) ? 'subtitles' : 'translation'];
      const rank = { durationMs: state.durationMs, release: before?.release, provider: before?.provider };
      rankContext.current = rank;
      setOutcome(await send({ type: 'searchSubtitles', query: { ...query, lang, rank } }));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(undefined);
    }
  };

  const onSearch = () => {
    if (!missing.length && !consent.data_collection) return void search();
    // One prompt for the sites' hosts and, in Firefox, consent to send them the title.
    void browser.permissions.request({ ...(missing.length && { origins: missing }), ...consent } as Parameters<typeof browser.permissions.request>[0]).then((granted) => {
      if (granted) {
        setMissing([]);
        setConsent({});
      }
      void search();
    });
  };

  const fetchResult = async (result: SubtitleResult) => {
    const key = `${result.provider}:${result.id}`;
    const cached = downloaded.get(key);
    if (cached) return cached;
    const parsed = await downloadResult(result, query);
    setDownloaded((m) => new Map(m).set(key, parsed));
    // W34 (ACQ-20): now the file's length is known; say if it does not fit the video.
    const last = parsed.cues[parsed.cues.length - 1];
    if (last && state.durationMs) setOutcome((o) => o && { ...o, results: o.results.map((r) => (`${r.provider}:${r.id}` === key ? scoreResult({ ...r, durationMs: last.endMs }, rankContext.current) : r)) });
    return parsed;
  };

  const showPreview = async (result: SubtitleResult) => {
    const key = `${result.provider}:${result.id}`;
    if (preview === key) return setPreview(undefined);
    setError('');
    setBusy(`preview:${result.id}`);
    try {
      await fetchResult(result);
      setPreview(key);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(undefined);
    }
  };

  const use = async (result: SubtitleResult) => {
    setError('');
    setBusy(result.id);
    try {
      const parsed = await fetchResult(result);
      const role: SubtitleRole = result.lang.startsWith(settings.targetLang) ? 'subtitles' : 'translation';
      await load(role, `${providerName(result.provider)}: ${result.name}`, parsed, { result, query: { title: query.title, year: query.year, season: query.season } });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(undefined);
    }
  };

  const number = (v: string) => (v.trim() && Number.isFinite(Number(v)) ? Number(v) : undefined);
  const skipped = outcome?.skipped.filter((s) => s.reason !== 'unsupported') ?? [];

  return (
    <>
      <form
        className="search"
        onSubmit={(e) => {
          e.preventDefault();
          onSearch();
        }}
      >
        <Field className="search-title">
          <FieldLabel>{t('subtitles.search.title')}</FieldLabel>
          <Input value={query.title} onChange={(e) => setQuery({ ...query, title: e.currentTarget.value })} />
        </Field>
        <div className="search-row">
          {/* W71 (SUB-50): a song has an artist, and no season, episode or year. */}
          {query.song && (
            <Field>
              <FieldLabel>{t('sitesPages.artist')}</FieldLabel>
              <Input value={query.song.artist} onChange={(e) => setQuery({ ...query, song: { ...query.song!, artist: e.currentTarget.value } })} />
            </Field>
          )}
          {!query.song && <>
          <Field>
            <FieldLabel>{t('subtitles.search.season')}</FieldLabel>
            <Input inputMode="numeric" value={query.season != null ? String(query.season) : ''} onChange={(e) => setQuery({ ...query, season: number(e.currentTarget.value) })} />
          </Field>
          <Field>
            <FieldLabel>{t('subtitles.search.episode')}</FieldLabel>
            <Input inputMode="numeric" value={query.episode != null ? String(query.episode) : ''} onChange={(e) => setQuery({ ...query, episode: number(e.currentTarget.value) })} />
          </Field>
          <Field>
            <FieldLabel>{t('subtitles.search.year')}</FieldLabel>
            <Input inputMode="numeric" value={query.year != null ? String(query.year) : ''} onChange={(e) => setQuery({ ...query, year: number(e.currentTarget.value) })} />
          </Field>
          </>}
          <Field>
            <FieldLabel>{t('common.language')}</FieldLabel>
            <Select value={lang} onValueChange={(v) => v && setLang(v)}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {[...new Set([settings.targetLang, settings.nativeLang])].map((code) => (
                  <SelectItem key={code} value={code}>
                    {languageName(code)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
        </div>
        <Button type="submit" data-variant="solid" disabled={!query.title.trim() || busy === 'search'}>
          {busy === 'search' ? t('subtitles.search.searching') : t('subtitles.search.button')}
        </Button>
      </form>

      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {outcome && (
        <div className="results" aria-live="polite">
          <p className="muted">
            {outcome.needsConsent ? t('subtitles.search.needsConsent') : outcome.results.length ? t('subtitles.search.found', { count: outcome.results.length }) : t('subtitles.search.nothing')}
            {outcome.errors.map((e) => `${sep}${providerName(e.provider)}: ${e.error}`).join('')}
            {skipped.map((s) => `${sep}${providerName(s.provider)} ${skipReason(s.reason)}`).join('')}
          </p>
          <SourceCredits providers={outcome.results.map((r) => r.provider)} />
          <ul aria-label={t('subtitles.search.results')}>
            {outcome.results.slice(0, 40).map((r) => {
              const key = `${r.provider}:${r.id}`;
              const parsed = preview === key ? downloaded.get(key) : undefined;
              return (
                <li key={key} className="result">
                  <div className="result-row">
                    <span className="track-text">
                      <span>{r.name}</span>
                      <span className="muted">
                        {[r.title, providerName(r.provider), languageName(r.lang), r.downloads != null && t('subtitles.search.downloads', { count: r.downloads }), r.hearingImpaired && t('subtitles.search.hearingImpaired'), r.format].filter(Boolean).join(sep)}
                      </span>
                      {rankText(t, r.reasons) && <span className="muted rank-reasons">{rankText(t, r.reasons)}</span>}
                    </span>
                    <Button data-variant="ghost" disabled={busy != null} aria-expanded={preview === key} onClick={() => void showPreview(r)} aria-label={t('subtitles.search.previewName', { name: r.name })} title={r.provider === 'opensubtitles' && !downloaded.has(key) ? t('subtitles.search.usesDownload') : undefined}>
                      {busy === `preview:${r.id}` ? t('common.loading') : preview === key ? t('common.hide') : t('subtitles.search.preview')}
                    </Button>
                    <Button disabled={busy != null} onClick={() => void use(r)} aria-label={t('subtitles.search.useName', { name: r.name })}>
                      {busy === r.id ? t('common.loading') : t('subtitles.search.use')}
                    </Button>
                  </div>
                  {parsed && (
                    <div className="preview" aria-label={t('subtitles.search.firstLines', { name: r.name })}>
                      <p className="muted">
                        {t('subtitles.lines', { count: parsed.cues.length })}
                        {parsed.encoding ? `${sep}${parsed.encoding}` : ''}
                        {parsed.notes?.length ? `${sep}${parsed.notes.join(sep)}` : ''}
                      </p>
                      <ol>
                        {parsed.cues.slice(0, 8).map((c, i) => (
                          <li key={i}>
                            <span className="muted">{formatTime(c.startMs)}</span> {c.text.replace(/\n/g, ' ')}
                          </li>
                        ))}
                      </ol>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}

      <DownloadsLeftNote />
      <Collapsible className="sources">
        <CollapsibleTrigger>{t('subtitles.sources.title')}</CollapsibleTrigger>
        <CollapsiblePanel>
          <div className="keys">
            {PROVIDERS.map((p) => (
              <Field key={p.id}>
                <FieldLabel>{p.name}</FieldLabel>
                {p.key === 'none' ? (
                  <FieldDescription>
                    {t('subtitles.sources.noKey')}
                    {p.languages ? ` ${t('subtitles.sources.only', { languages: formatList(p.languages.map(languageName)) })}` : ''}
                  </FieldDescription>
                ) : (
                  <>
                    <Input type="password" autoComplete="off" defaultValue={keys[p.id] ?? ''} key={keys[p.id] ? 'set' : 'unset'} onBlur={(e) => saveKey(p.id, e.currentTarget.value)} />
                    <FieldDescription>
                      {p.key === 'app' ? (BUILT_IN_KEYS[p.id] ? t('subtitles.sources.builtIn') : t('subtitles.sources.needsAppKey')) : t('subtitles.sources.ownKey')}{' '}
                      {p.languages ? `${t('subtitles.sources.only', { languages: formatList(p.languages.map(languageName)) })} ` : ''}
                      {p.keyUrl && (
                        <a href={p.keyUrl} target="_blank" rel="noreferrer">
                          {t('subtitles.sources.getKey')}
                        </a>
                      )}
                    </FieldDescription>
                  </>
                )}
              </Field>
            ))}
            <p className="muted">{t('subtitles.sources.keysStay')}</p>
          </div>
          <OpenSubtitlesAccount />
        </CollapsiblePanel>
      </Collapsible>
    </>
  );
}
