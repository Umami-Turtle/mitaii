/** W72: small pieces AI help's page parts share: the label, a text at the learner's level, what a request costs. */
import { useEffect, useState } from 'react';
import { languageName } from '../i18n/format.ts';
import { t } from '../i18n/index.ts';
import { useT } from '../i18n/react.tsx';
import { unavailableText } from './chat-view.ts';
import { callAi } from './client.ts';
import { formatUsd } from './format.ts';
import './ai-writing.css';
import type { Estimate } from './types.ts';
import type { CostRequest, LevelledText } from './writing.ts';

export function AiTag() {
  const t = useT();
  return <span className="ai-tag">{t('ai.label')}</span>;
}

/** A text AI wrote, with the harder words in it and their meanings. */
export function Levelled({ lang, value }: { lang: string; value: LevelledText }) {
  const t = useT();
  return (
    <div className="ai-levelled">
      {value.text.split('\n\n').map((p, i) => (
        <p key={i} lang={lang}>
          {p}
        </p>
      ))}
      {value.words.length > 0 && (
        <dl aria-label={`${t('aiWriting.hardWords')}, ${languageName(lang)}`}>
          {value.words.map((w, i) => (
            <div key={i}>
              <dt lang={lang}>{w.word}</dt>
              <dd>{w.meaning}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}

/** "about $0.012", "free", "price unknown". */
export function costText(e: Pick<Estimate, 'costUsd'>): string {
  if (e.costUsd === undefined) return t('aiWriting.costUnknown');
  return e.costUsd === 0 ? t('aiWriting.costFree') : t('aiWriting.cost', { cost: formatUsd(e.costUsd) });
}

/** What a request would cost, asked when `of` changes (as JSON) and while `on`; or why it cannot be asked. */
export function useCost(of: CostRequest['of'], on = true): { estimate?: Estimate; problem?: string } {
  const [cost, setCost] = useState<{ estimate?: Estimate; problem?: string }>({});
  const key = JSON.stringify(of);
  useEffect(() => {
    if (!on) return;
    let alive = true;
    void callAi({ type: 'ai:cost', of: JSON.parse(key) as CostRequest['of'] }).then(
      (a) => {
        if (!alive) return;
        if (a.state !== 'ok') setCost({ problem: unavailableText(a) });
        else setCost({ estimate: a.estimate, ...(a.estimate.spend.level === 'over' && { problem: t('aiTools.capReached') }) });
      },
      () => {},
    );
    return () => {
      alive = false;
    };
  }, [key, on]);
  return cost;
}

export const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));
