/**
 * AI-12 (W72): an easier version of the passage chosen in the reader, beside the original, in a panel at the
 * foot of the page. Esc or Close puts it away; Stop ends a request on its way. The passage is all that is sent.
 */
import { Button } from '@ui-sdk/react/button';
import { useEffect, useRef, useState } from 'react';
import { useT } from '../i18n/react.tsx';
import { unavailableText } from './chat-view.ts';
import { callAi } from './client.ts';
import { AiTag, Levelled, messageOf } from './parts.tsx';
import type { LevelledText } from './writing.ts';

export function EasierPanel({ lang, text, onClose }: { lang: string; text: string; onClose: () => void }) {
  const t = useT();
  const [easier, setEasier] = useState<LevelledText>();
  const [problem, setProblem] = useState('');
  const close = useRef<HTMLButtonElement>(null);
  const closing = useRef(onClose);
  closing.current = onClose;
  useEffect(() => {
    let alive = true;
    setEasier(undefined);
    setProblem('');
    close.current?.focus();
    void callAi({ type: 'ai:easier', lang, text }).then(
      (a) => {
        if (!alive) return;
        if (a.state === 'ok') setEasier(a.easier);
        else setProblem(unavailableText(a));
      },
      (e) => alive && setProblem(messageOf(e)),
    );
    const key = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      closing.current();
    };
    document.addEventListener('keydown', key, true);
    return () => {
      alive = false;
      document.removeEventListener('keydown', key, true);
      // Closed before the answer came: nobody waits for it any more.
      void callAi({ type: 'ai:stop', task: `easier:${text.trim()}` }).catch(() => {});
    };
  }, [lang, text]);
  return (
    <aside className="easier-panel" aria-labelledby="easier-title">
      <header>
        <h2 id="easier-title">{t('aiWriting.easier.title')}</h2>
        <Button ref={close} onClick={onClose}>
          {t(easier || problem ? 'aiWriting.easier.close' : 'aiWriting.stop')}
        </Button>
      </header>
      <div className="easier-sides">
        <section>
          <h3>{t('aiWriting.easier.original')}</h3>
          <p className="original" lang={lang}>
            {text}
          </p>
        </section>
        <section aria-live="polite">
          <h3>
            {t('aiWriting.easier.version')} <AiTag />
          </h3>
          {easier ? <Levelled lang={lang} value={easier} /> : <p className={problem ? undefined : 'muted'}>{problem || t('aiWriting.easier.writing')}</p>}
        </section>
      </div>
    </aside>
  );
}
