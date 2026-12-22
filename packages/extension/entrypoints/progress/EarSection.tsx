/**
 * W64 (KNOW-27): words the learner often misses by ear ("Didn't catch that" while watching, listening
 * drills and cards asked by ear), most missed first, with one button to practise lines that have them.
 * Nothing is shown until there is such a word.
 */
import { Button } from '@ui-sdk/react/button';
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from '@ui-sdk/react/collapsible';
import type { MissedWord } from '@mitaii/engine/view';
import { useEffect, useState } from 'react';
import { useT } from '../../lib/i18n/react.tsx';
import { missedByEar } from '../../lib/knowledge/messages.ts';
import { wordOf } from '../../lib/knowledge/watch.ts';

/** Words on the first screen; the rest open below. */
const FIRST = 6;

export function EarSection({ lang }: { lang: string }) {
  const t = useT();
  const [words, setWords] = useState<MissedWord[]>([]);
  useEffect(() => {
    let live = true;
    void missedByEar(lang, 30).then((w) => live && setWords(w ?? []), () => live && setWords([]));
    return () => {
      live = false;
    };
  }, [lang]);
  if (!words.length) return null;
  const item = (w: MissedWord) => (
    <li key={w.key}>
      <span lang={lang} className="ear-word">
        {wordOf(w.key)}
      </span>{' '}
      <span className="muted">{t('practice.ear.missed', { count: w.misses + w.earFails })}</span>
    </li>
  );
  const rest = words.slice(FIRST);
  return (
    <section className="ear" aria-labelledby="ear-title">
      <h2 id="ear-title">{t('practice.ear.title')}</h2>
      <p className="muted">{t('practice.ear.intro')}</p>
      <ul className="ear-words">{words.slice(0, FIRST).map(item)}</ul>
      {rest.length > 0 && (
        <Collapsible>
          <CollapsibleTrigger>{t('practice.ear.more', { count: rest.length })}</CollapsibleTrigger>
          <CollapsiblePanel>
            <ul className="ear-words">{rest.map(item)}</ul>
          </CollapsiblePanel>
        </Collapsible>
      )}
      <p>
        <Button render={<a href="library.html#drills=missed" />}>{t('practice.ear.practise')}</Button>
      </p>
    </section>
  );
}
