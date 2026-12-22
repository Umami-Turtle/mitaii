/**
 * AI-16 (W72): "Read this page with AI help…" on the manga page, only for a page the reader on this computer
 * could not read. The button opens a line that says the picture is sent, to whom and about what it costs;
 * only "Send the picture" sends it.
 */
import { Button } from '@ui-sdk/react/button';
import { useEffect, useRef, useState } from 'react';
import type { MangaPageText } from '../manga/types.ts';
import { useT } from '../i18n/react.tsx';
import { unavailableText } from './chat-view.ts';
import { callAi } from './client.ts';
import { costText, messageOf, useCost } from './parts.tsx';
import type { ReadPageRequest } from './read-page.ts';
import { PROVIDER_NAMES } from './settings.ts';

export function ReadPage({ lang, volume, page, onRead }: { lang: string; volume: string; page: number; onRead: (text: MangaPageText) => void }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const main = useRef<HTMLButtonElement>(null);
  const moved = useRef(false);
  const request: ReadPageRequest = { type: 'ai:readPage', lang, volume, page };
  const cost = useCost(request, open);
  // the button pressed is gone: the focus goes to the one in its place
  useEffect(() => {
    if (moved.current) main.current?.focus();
    moved.current = true;
  }, [open]);

  if (!open)
    return (
      <Button ref={main} onClick={() => setOpen(true)}>
        {t('aiWriting.page.button')}
      </Button>
    );
  const read = async () => {
    if (busy) return void callAi({ type: 'ai:stop', task: `page:${volume}:${page}` });
    setBusy(true);
    setProblem('');
    try {
      const a = await callAi(request);
      if (a.state === 'ok') return onRead(a.text);
      setProblem(unavailableText(a));
    } catch (e) {
      setProblem(messageOf(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <span className="ai-read-page row-buttons">
      <span role="status">
        {busy ? t('aiWriting.page.reading') : problem || cost.problem || (cost.estimate && t('aiWriting.page.sends', { page: page + 1, service: PROVIDER_NAMES[cost.estimate.provider], model: cost.estimate.model, cost: costText(cost.estimate) }))}
      </span>
      <Button ref={main} data-variant="solid" disabled={!busy && (!cost.estimate || Boolean(cost.problem))} focusableWhenDisabled onClick={() => void read()}>
        {t(busy ? 'aiWriting.stop' : 'aiWriting.page.send')}
      </Button>
      {!busy && <Button onClick={() => setOpen(false)}>{t('aiWriting.page.notNow')}</Button>}
    </span>
  );
}
