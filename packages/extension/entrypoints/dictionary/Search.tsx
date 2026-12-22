/**
 * DICT-18: the search box and its results. Each keystroke searches (debounced) in the background
 * (`dict:search`, lib/dictionaries/handler.ts); choosing a word opens it in the word panel, with
 * "I know this word" and "Make a card" beside it.
 */
import type { Entry, KnowledgeState, SearchHit, Token } from '@mitaii/engine/view';
import { Button } from '@ui-sdk/react/button';
import { Field, FieldDescription, FieldLabel } from '@ui-sdk/react/field';
import { Input } from '@ui-sdk/react/input';
import { Listbox, ListboxItem } from '@ui-sdk/react/listbox';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { MineRequest } from '../../lib/cards.ts';
import type { DictionarySearch, DictionarySearchHit } from '../../lib/dictionaries/search.ts';
import type { TermGroup } from '../../lib/dictionaries/types.ts';
import { languageName } from '../../lib/i18n/format.ts';
import { t } from '../../lib/i18n/index.ts';
import { useT } from '../../lib/i18n/react.tsx';
import { callModule } from '../../lib/modules/types.ts';
import { send } from '../../lib/protocol.ts';
import type { Wanted } from './Dictionary.tsx';
import { WordPanel } from './WordPanel.tsx';

/** Results asked for at first; "Show more" asks for this many more. */
const PAGE = 50;
const DEBOUNCE_MS = 120;

type Prepared = 'preparing' | 'ready' | 'noPack';

/** The word panel's view of a search hit: the entry as the analyser would have found it in a line. */
export function hitToken(hit: Pick<SearchHit, 'id' | 'itemKey'> & { entry: Entry }): Token {
  const e = hit.entry;
  return {
    text: e.headword,
    start: 0,
    end: e.headword.length,
    isWord: true,
    lemma: e.headword,
    reading: e.reading,
    pos: e.pos[0],
    entryIds: [hit.id],
    gloss: e.senses[0]?.glosses.slice(0, 3).join('; '),
    itemKey: hit.itemKey,
  };
}

/** How the word was found, said briefly; nothing for the word itself. */
export function howLabel(hit: Pick<SearchHit, 'how' | 'matched'>, lang?: string): string {
  if (hit.how === 'pinyin' && lang === 'yue') return t('dictPage.how.jyutping');
  switch (hit.how) {
    case 'form':
      return t('dictPage.how.form', { form: hit.matched });
    case 'reading':
    case 'romaji':
    case 'pinyin':
    case 'meaning':
      return t(`dictPage.how.${hit.how}`);
    default:
      return '';
  }
}

/** A card's sentence from the dictionary: the entry's first example holding the word, else none. */
export function exampleScene(entry: Entry): { sentence: string; translation?: string; marks: [number, number][] } {
  for (const sense of entry.senses) {
    for (const x of (sense as typeof sense & { examples?: { text: string; translation?: string }[] }).examples ?? []) {
      const at = x.text.indexOf(entry.headword);
      if (at >= 0) return { sentence: x.text, translation: x.translation, marks: [[at, at + entry.headword.length]] };
    }
  }
  return { sentence: '', marks: [] };
}

const hintFor = (lang: string) => (lang === 'ja' ? 'dictPage.hint.ja' : lang === 'zh' ? 'dictPage.hint.zh' : lang === 'yue' ? 'dictPage.hint.yue' : 'dictPage.hint.other');

export function SearchView({ lang, wanted }: { lang: string; wanted: Wanted }) {
  const t = useT();
  const [prepared, setPrepared] = useState<Prepared>('preparing');
  const [query, setQuery] = useState(wanted.query);
  const [limit, setLimit] = useState(PAGE);
  const [found, setFound] = useState<DictionarySearch>();
  const [error, setError] = useState<string>();
  const [chosen, setChosen] = useState<string>();
  const [states, setStates] = useState<Record<string, KnowledgeState>>({});
  const [status, setStatus] = useState('');
  const seq = useRef(0);
  const box = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setQuery(wanted.query);
    setLimit(PAGE);
  }, [wanted]);

  useEffect(() => {
    let live = true;
    setPrepared('preparing');
    callModule<boolean>({ type: 'dict:prepare', lang }).then(
      (ok) => live && setPrepared(ok ? 'ready' : 'noPack'),
      () => live && setPrepared('noPack'),
    );
    return () => {
      live = false;
    };
  }, [lang]);

  useEffect(() => {
    const q = query.trim();
    const mine = ++seq.current;
    if (!q) {
      setFound(undefined);
      setError(undefined);
      return;
    }
    const timer = setTimeout(() => {
      const started = performance.now();
      callModule<DictionarySearch>({ type: 'dict:search', lang, query: q, limit }).then(
        (result) => {
          if (seq.current !== mine) return;
          document.documentElement.dataset.searchMs = String(result.ms);
          document.documentElement.dataset.roundTripMs = String(Math.round(performance.now() - started));
          setFound(result);
          setError(undefined);
          setStates((s) => ({ ...s, ...Object.fromEntries(result.hits.map((h) => [h.itemKey, h.state])) }));
          setChosen((c) => (c && result.hits.some((h) => hitValue(h) === c) ? c : result.hits[0] ? hitValue(result.hits[0]) : undefined));
        },
        (e: unknown) => seq.current === mine && setError(e instanceof Error ? e.message : String(e)),
      );
    }, DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [lang, query, limit, prepared]);

  const hit = found?.hits.find((h) => hitValue(h) === chosen);
  const token = useMemo(() => (hit ? hitToken(hit) : undefined), [hit?.id, hit?.itemKey, found]);
  const state = hit ? (states[hit.itemKey] ?? hit.state) : 'new';

  const markKnown = async (h: DictionarySearchHit) => {
    try {
      const record = await send({ type: 'event', lang, key: h.itemKey, event: { type: 'mark', at: Date.now(), state: 'known' } });
      setStates((s) => ({ ...s, [h.itemKey]: record.state }));
      setStatus(t('dictPage.markedKnown'));
    } catch (e) {
      setStatus(t('dictPage.actionFailed', { error: e instanceof Error ? e.message : String(e) }));
    }
  };
  const makeCard = async (h: DictionarySearchHit) => {
    const example = exampleScene(h.entry);
    const card: MineRequest = {
      lang,
      kind: 'word',
      itemKey: h.itemKey,
      headword: h.entry.headword,
      reading: h.entry.reading,
      pos: h.entry.pos[0],
      gloss: h.entry.senses[h.sense ?? 0]?.glosses.slice(0, 3).join('; ') ?? h.entry.senses[0]?.glosses.slice(0, 3).join('; '),
      entryId: h.id,
      sense: h.sense,
      scene: {
        sentence: example.sentence,
        marks: example.marks,
        translation: example.translation,
        source: { site: 'web', id: `dictionary:${lang}`, title: t('dictPage.cardSource'), url: '', startMs: 0, endMs: 0 },
      },
    };
    try {
      const result = await send({ type: 'mine', card });
      if (result.state) setStates((s) => ({ ...s, [h.itemKey]: result.state! }));
      setStatus(result.outcome === 'duplicate' ? t('dictPage.cardExists') : t('dictPage.cardMade'));
    } catch (e) {
      setStatus(t('dictPage.actionFailed', { error: e instanceof Error ? e.message : String(e) }));
    }
  };

  const shown = found?.hits.length ?? 0;
  return (
    <section className="search-view" data-prepared={prepared}>
      <Field className="search-field">
        <FieldLabel>{t('dictPage.searchLabel')}</FieldLabel>
        <Input
          ref={box}
          type="search"
          value={query}
          onValueChange={(value: string) => {
            setQuery(value);
            setLimit(PAGE);
          }}
          autoComplete="off"
          spellCheck={false}
          autoFocus
          lang={lang}
          data-search-box=""
        />
        <FieldDescription>
          {t(hintFor(lang))}
          {found?.meaningsLang && ` ${t('dictPage.meaningsIn', { language: languageName(found.meaningsLang) })}`}
        </FieldDescription>
      </Field>

      {prepared === 'preparing' && <p className="muted">{t('dictPage.preparing')}</p>}
      {prepared === 'noPack' && (
        <p className="muted">
          {t('dictPage.noPack', { language: languageName(lang) })}{' '}
          <a href="options.html#dictionaries">{t('dictPage.openSettings')}</a>
        </p>
      )}
      {error && (
        <p className="form-error" role="alert">
          {t('dictPage.error', { error })}
        </p>
      )}
      <p className="visually-hidden" role="status" aria-live="polite">
        {status}
      </p>

      {found && (
        <div className="search-body">
          <div className="results">
            <p className="muted results-count" aria-live="polite">
              {found.total === 0 && found.imported.length === 0 ? t('dictPage.none', { query: found.query }) : t('dictPage.results', { count: found.total })}
              {found.total > shown && shown > 0 && ` · ${t('dictPage.resultsShown', { shown })}`}
            </p>
            {shown > 0 && (
              <Listbox className="result-list" aria-label={t('dictPage.resultsLabel')} value={chosen ?? null} onValueChange={(value) => value && setChosen(String(value))}>
                {found.hits.map((h) => (
                  <ListboxItem key={hitValue(h)} value={hitValue(h)} label={h.entry.headword} className="result" data-state={states[h.itemKey] ?? h.state}>
                    <ResultRow hit={h} lang={lang} state={states[h.itemKey] ?? h.state} />
                  </ListboxItem>
                ))}
              </Listbox>
            )}
            {found.total > shown && shown > 0 && (
              <Button className="more" onClick={() => setLimit((l) => Math.min(500, l + PAGE))}>
                {t('dictPage.more')}
              </Button>
            )}
            {found.imported.length > 0 && (
              <section className="imported" aria-labelledby="imported-title">
                <h2 id="imported-title">{t('dictPage.imported')}</h2>
                {found.imported.map((d) => (
                  <div key={d.id} className="imported-dict">
                    <h3>{d.title}</h3>
                    {d.terms.length > 0 && <ImportedTerms lang={lang} terms={d.terms} />}
                    {d.meanings && (
                      <>
                        {d.terms.length > 0 && <h4>{t('readMore.dict.byMeaning')}</h4>}
                        <ImportedTerms lang={lang} terms={d.meanings} />
                      </>
                    )}
                  </div>
                ))}
              </section>
            )}
          </div>
          <div className="detail">
            {hit && token ? (
              <>
                <div className="detail-actions">
                  <Button onClick={() => void markKnown(hit)} disabled={state === 'known'} data-action="known">
                    {state === 'known' ? t('dictPage.markedKnown') : t('dictPage.markKnown')}
                  </Button>
                  <Button data-variant="solid" onClick={() => void makeCard(hit)} data-action="card">
                    {t('dictPage.makeCard')}
                  </Button>
                </div>
                <WordPanel lang={lang} token={token} state={state} onStateChange={(key, s) => setStates((all) => ({ ...all, [key]: s }))} />
              </>
            ) : (
              shown > 0 && <p className="muted">{t('dictPage.pick')}</p>
            )}
          </div>
        </div>
      )}
    </section>
  );
}

const hitValue = (h: Pick<SearchHit, 'id' | 'sense'>) => `${h.id}:${h.sense ?? ''}`;

function ResultRow({ hit, lang, state }: { hit: DictionarySearchHit; lang: string; state: KnowledgeState }) {
  const t = useT();
  const e = hit.entry;
  const sense = e.senses[hit.sense ?? 0] ?? e.senses[0];
  const how = howLabel(hit, lang);
  return (
    <>
      <span className="result-main">
        <span className="result-word" lang={lang}>
          {e.headword}
        </span>
        {e.reading && e.reading !== e.headword && (
          <span className="result-reading" lang={lang}>
            {e.reading}
          </span>
        )}
        <span className="result-gloss muted">{sense?.glosses.slice(0, 3).join('; ')}</span>
      </span>
      <span className="result-side">
        {how && <span className="result-how muted">{how}</span>}
        <span className="state-chip" data-state={state}>
          {t(`word.state.${state}`)}
        </span>
      </span>
    </>
  );
}

/** Words of an imported dictionary, each with its first meanings. */
function ImportedTerms({ lang, terms }: { lang: string; terms: TermGroup[] }) {
  return (
    <ul>
      {terms.map((term) => (
        <li key={`${term.term}|${term.reading}`}>
          <b lang={lang}>{term.term}</b>
          {term.reading && term.reading !== term.term && (
            <span lang={lang} className="reading">
              {' '}
              {term.reading}
            </span>
          )}{' '}
          <span className="muted">{term.senses.flatMap((s) => s.glosses).slice(0, 3).join('; ')}</span>
        </li>
      ))}
    </ul>
  );
}
