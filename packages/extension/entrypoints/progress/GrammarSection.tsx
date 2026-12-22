/**
 * W73 (KNOW-17): the grammar patterns of the language, while the grammar lens is on: those met while watching,
 * most often met first, each with what it means, the last line it was in and "I know it". Known ones and ones
 * not met yet are a second level.
 */
import { Button } from '@ui-sdk/react/button';
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from '@ui-sdk/react/collapsible';
import { useEffect, useState } from 'react';
import { formatNumber } from '../../lib/i18n/format.ts';
import { useT } from '../../lib/i18n/react.tsx';
import { GRAMMAR, type GrammarItem } from '../../lib/knowledge/grammar/patterns.ts';
import type { GrammarRecords } from '../../lib/knowledge/grammar/store.ts';
import { loadKnowingSettings } from '../../lib/knowledge/settings.ts';
import { callModule } from '../../lib/modules/types.ts';

export function GrammarSection({ lang }: { lang: string }) {
  const t = useT();
  const [records, setRecords] = useState<GrammarRecords>();
  useEffect(() => {
    let live = true;
    setRecords(undefined);
    void loadKnowingSettings().then(async ({ grammarLens }) => {
      if (!grammarLens || !GRAMMAR[lang]) return;
      const now = await callModule<GrammarRecords>({ type: 'knowledge:grammar', lang });
      if (live) setRecords(now);
    }, () => {});
    return () => {
      live = false;
    };
  }, [lang]);
  if (!records) return null;
  const items = GRAMMAR[lang]!;
  const mark = (id: string, known: boolean) => void callModule<GrammarRecords>({ type: 'knowledge:grammarMark', lang, id, known }).then(setRecords, () => {});
  const known = items.filter((i) => records[i.id]?.known);
  const met = items.filter((i) => !records[i.id]?.known && records[i.id]?.met).sort((a, b) => records[b.id]!.met - records[a.id]!.met);
  const unmet = items.filter((i) => !records[i.id]?.known && !records[i.id]?.met);
  const row = (item: GrammarItem) => {
    const r = records[item.id];
    return (
      <li key={item.id} className="gram-item" data-id={item.id}>
        <div>
          <p>
            <strong lang={lang}>{item.name}</strong> {t(`lens.${lang}.${item.id}` as 'lens.label')}
          </p>
          {r?.met ? (
            <p className="muted">
              {t('lens.met', { count: r.met })}
              {r.line && (
                <>
                  {' · '}
                  <span lang={lang}>{r.line.text}</span>
                </>
              )}
            </p>
          ) : null}
        </div>
        <Button data-variant="ghost" onClick={() => mark(item.id, !r?.known)} aria-label={r?.known ? t('lensPages.undoNamed', { name: item.name }) : t('lensPages.knowNamed', { name: item.name })}>
          {r?.known ? t('lensPages.undo') : t('lensPages.know')}
        </Button>
      </li>
    );
  };
  const more = (list: GrammarItem[], title: string) =>
    list.length > 0 && (
      <Collapsible>
        <CollapsibleTrigger>{title}</CollapsibleTrigger>
        <CollapsiblePanel>
          <ul className="gram-list">{list.map(row)}</ul>
        </CollapsiblePanel>
      </Collapsible>
    );
  return (
    <section className="grammar-items" aria-labelledby="grammar-title">
      <h2 id="grammar-title">{t('lensPages.title')}</h2>
      <p className="muted">{met.length || known.length ? t('lensPages.sum', { known: formatNumber(known.length), all: formatNumber(items.length), met: formatNumber(items.filter((i) => records[i.id]?.met).length) }) : t('lensPages.none')}</p>
      {met.length > 0 && <ul className="gram-list">{met.map(row)}</ul>}
      {more(unmet, t('lensPages.unmet', { count: unmet.length }))}
      {more(known, t('lensPages.knownList', { count: known.length }))}
    </section>
  );
}
