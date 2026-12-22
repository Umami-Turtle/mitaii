/**
 * The character page (W57: LANG-35 kanji view, LANG-55 character view): a Japanese kanji or Chinese
 * character with its stroke order drawn, the parts it is built from, its readings and meanings, the
 * words the learner knows that use it (LANG-36) and common words with it still to learn. Opened from
 * the word panel's character list (in videos and on the dictionary page) and the progress page
 * (`?lang=ja&c=生`).
 */
import { pinyinMarks } from '@mitaii/engine/view';
import { Button } from '@ui-sdk/react/button';
import { Field, FieldLabel } from '@ui-sdk/react/field';
import { Input } from '@ui-sdk/react/input';
import { SegmentedControl, SegmentedControlIndicator, SegmentedControlItem } from '@ui-sdk/react/segmented-control';
import { useEffect, useState } from 'react';
import { formatList } from '../../lib/i18n/format.ts';
import { useLocale, useT } from '../../lib/i18n/react.tsx';
import { hanOf, readingAndMeaning, type CharacterInfo } from '../../lib/lang-details/characters.ts';
import { callModule } from '../../lib/modules/types.ts';
import { loadSettings } from '../../lib/protocol.ts';
import { StrokeOrder } from './StrokeOrder.tsx';
import { WritingCardButton } from './WritingCardButton.tsx'; // W73 (SRS-34)
import { WritingPractice } from './WritingPractice.tsx';

const CHARACTER_LANGS = ['ja', 'zh'];

/** "かた-る" for KANJIDIC's "かた.る". */
const kunText = (kun: string) => kun.replace('.', '-');

const dictionaryLink = (lang: string, word: string) => `dictionary.html?${new URLSearchParams({ lang, q: word })}`;

function initial(): { lang?: string; char: string } {
  const params = new URLSearchParams(location.search);
  const lang = params.get('lang') ?? undefined;
  return { lang: lang && CHARACTER_LANGS.includes(lang) ? lang : undefined, char: hanOf(params.get('c') ?? '')[0] ?? '' };
}

export function CharacterPage() {
  const t = useT();
  const locale = useLocale();
  const [lang, setLang] = useState<string | undefined>(() => initial().lang);
  const [char, setChar] = useState(() => initial().char);
  const [typed, setTyped] = useState(char);
  const [info, setInfo] = useState<CharacterInfo>();
  const [problem, setProblem] = useState('');
  // Kept from one character to the next: whoever practises writing goes on writing.
  const [mode, setMode] = useState('watch');

  useEffect(() => {
    if (lang) return;
    void loadSettings().then((s) => setLang(CHARACTER_LANGS.includes(s.targetLang) ? s.targetLang : 'ja'));
  }, [lang]);

  useEffect(() => {
    document.title = char ? t('character.pageTitle', { char }) : t('character.title');
  }, [char, locale]);

  useEffect(() => {
    if (!lang || !char) return;
    let live = true;
    setInfo(undefined);
    setProblem('');
    callModule<CharacterInfo>({ type: 'depth:character', lang, char }).then(
      (found) => live && setInfo(found),
      (e: unknown) => live && setProblem(e instanceof Error ? e.message : String(e)),
    );
    history.replaceState(null, '', `?${new URLSearchParams({ lang, c: char })}`);
    return () => {
      live = false;
    };
  }, [lang, char]);

  const show = (next: string) => {
    const [c] = hanOf(next);
    if (c) {
      setChar(c);
      setTyped(c);
    }
  };

  const nothing = info && !info.strokes && !info.kanji && !info.word;
  return (
    <main className="character-page">
      <header>
        <h1>{t('character.title')}</h1>
        <form
          className="character-search"
          onSubmit={(e) => {
            e.preventDefault();
            show(typed);
          }}
        >
          <Field>
            <FieldLabel>{t('character.search')}</FieldLabel>
            <Input value={typed} lang={lang} onChange={(e) => setTyped(e.currentTarget.value)} maxLength={8} autoComplete="off" />
          </Field>
          <Button type="submit">{t('character.show')}</Button>
        </form>
      </header>
      {problem && <p role="alert">{problem}</p>}
      {info && !info.pack && <p role="status">{t('character.noPack')}</p>}
      {info && info.pack && nothing && <p role="status">{t('character.notFound', { char: info.char })}</p>}
      {info && lang && (info.strokes || info.kanji || info.word) && (
        <div className="character-body" data-char={info.char}>
          <section className="glyph-column" aria-labelledby="strokes-title">
            <h2 id="strokes-title">{t('character.strokeOrder')}</h2>
            {info.strokes ? (
              <>
                <SegmentedControl className="stroke-mode" value={mode} onValueChange={(v) => v && setMode(v)} aria-label={t('cjk.write.mode')}>
                  <SegmentedControlIndicator />
                  <SegmentedControlItem value="watch">{t('cjk.write.watch')}</SegmentedControlItem>
                  <SegmentedControlItem value="write">{t('cjk.write.write')}</SegmentedControlItem>
                </SegmentedControl>
                {mode === 'write' ? <WritingPractice char={info.char} lang={lang} data={info.strokes} /> : <StrokeOrder char={info.char} lang={lang} data={info.strokes} />}
                {mode === 'write' && <WritingCardButton lang={lang} char={info.char} />} {/* W73 (SRS-34) */}
              </>
            ) : (
              <p className="muted">{t('character.noStrokes')}</p>
            )}
          </section>
          <section className="facts-column" aria-label={info.char}>
            <p className="big-glyph" lang={lang}>
              {info.char}
            </p>
            {info.strokes && info.strokes.parts.length > 0 && (
              <div className="fact">
                <h2>{t('character.parts')}</h2>
                <ul className="parts">
                  {info.strokes.parts.map((p) => (
                    <li key={p}>
                      {hanOf(p).length ? (
                        <Button data-variant="outline" className="part" lang={lang} aria-label={t('depth.openCharacter', { char: p })} onClick={() => show(p)}>
                          {p}
                        </Button>
                      ) : (
                        <span lang={lang}>{p}</span>
                      )}
                    </li>
                  ))}
                </ul>
                {info.strokes.hint && <p className="muted hint" lang="en">{info.strokes.hint}</p>}
              </div>
            )}
            {(info.kanji?.on.length || info.kanji?.kun.length || info.word?.reading) && (
              <div className="fact">
                <h2>{t('character.readings')}</h2>
                {info.kanji?.on.length ? (
                  <p>
                    <small className="muted">{t('character.on')} </small>
                    <span lang={lang}>{info.kanji.on.join('、')}</span>
                  </p>
                ) : null}
                {info.kanji?.kun.length ? (
                  <p>
                    <small className="muted">{t('character.kun')} </small>
                    <span lang={lang}>{info.kanji.kun.map(kunText).join('、')}</span>
                  </p>
                ) : null}
                {lang === 'zh' && info.word?.reading && (
                  <p>
                    <small className="muted">{t('character.pinyin')} </small>
                    <span>{pinyinMarks(info.word.reading)}</span>
                  </p>
                )}
              </div>
            )}
            {(info.kanji?.meanings.length || info.word?.meanings.length) && (
              <div className="fact">
                <h2>{t('character.meanings')}</h2>
                <p>{formatList((info.kanji?.meanings.length ? info.kanji.meanings : info.word!.meanings).slice(0, 6))}</p>
              </div>
            )}
            {info.alike.length > 0 && (
              <div className="fact alike">
                <h2 id="alike-title">{t('cjk.alike')}</h2>
                <p className="muted hint">{t('cjk.alikeHint')}</p>
                <ul className="alike-list" aria-labelledby="alike-title">
                  {[{ char: info.char, ...readingAndMeaning(info) }, ...info.alike].map((a) => (
                    <li key={a.char} data-self={a.char === info.char || undefined}>
                      {a.char === info.char ? (
                        <span className="alike-char" lang={lang}>
                          {a.char}
                        </span>
                      ) : (
                        <Button data-variant="outline" className="alike-char" lang={lang} aria-label={t('depth.openCharacter', { char: a.char })} onClick={() => show(a.char)}>
                          {a.char}
                        </Button>
                      )}
                      <span className="alike-reading" lang={lang === 'zh' ? 'zh-Latn' : lang}>
                        {a.reading && (lang === 'zh' ? pinyinMarks(a.reading) : a.reading)}
                      </span>
                      <span className="alike-meaning">{a.meaning}</span>
                      {a.char === info.char && <small className="muted">{t('cjk.thisOne')}</small>}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <div className="fact known" data-known={info.knownWords.length}>
              <h2>{t('character.knownWords')}</h2>
              <p className="known-summary">{info.knownWords.length ? t('character.knownFrom', { count: info.knownWords.length }) : t('character.notKnown')}</p>
              {info.knownWords.length > 0 && (
                <ul className="word-list">
                  {info.knownWords.slice(0, 30).map((w) => (
                    <li key={w.key}>
                      <a href={dictionaryLink(lang, w.word)} lang={lang}>
                        {w.word}
                      </a>
                      {w.reading && w.reading !== w.word && (
                        <small className="muted" lang={lang}>
                          {' '}
                          {w.reading}
                        </small>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
            {info.otherWords.length > 0 && (
              <div className="fact">
                <h2>{t('character.otherWords')}</h2>
                <ul className="word-list other">
                  {info.otherWords.map((w) => (
                    <li key={w.word}>
                      <a href={dictionaryLink(lang, w.word)} lang={lang}>
                        {w.word}
                      </a>
                      {w.reading && <small className="muted"> {lang === 'zh' ? pinyinMarks(w.reading) : w.reading}</small>}
                      {w.gloss && <span className="gloss"> {w.gloss}</span>}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </section>
        </div>
      )}
    </main>
  );
}
