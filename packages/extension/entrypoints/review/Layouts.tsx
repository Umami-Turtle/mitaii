/**
 * SRS-26 (W73): choosing how a card's answer is laid out, from "More" under the card. Four finished layouts and
 * a live preview, drawn by the same component as the review itself: with the card on screen when its answer
 * is showing and it has a picture, otherwise with an example (the card's answer must not be given away). The
 * choice is kept at once; there is nothing to save.
 */
import { Dialog, DialogBackdrop, DialogClose, DialogContent, DialogDescription, DialogTitle } from '@ui-sdk/react/dialog';
import { Radio, RadioGroup, RadioIndicator } from '@ui-sdk/react/radio';
import type { CardView, Scene } from '../../lib/cards.ts';
import { useT } from '../../lib/i18n/react.tsx';
import type { ReviewKind } from '../../lib/review/kinds.ts';
import { CARD_LAYOUTS, type CardLayout } from '../../lib/review/layouts.ts';
import { Answer } from './CardAnswer.tsx';

const SAMPLES: Record<string, { sentence: string; word: string; reading?: string; gender?: string }> = {
  de: { sentence: 'Der Hund schläft im Garten.', word: 'Hund', gender: 'm' },
  ja: { sentence: '犬が庭で寝ている。', word: '犬', reading: 'いぬ' },
  zh: { sentence: '狗在花园里睡觉。', word: '狗', reading: 'gǒu' },
};

/** A garden with a sleeping dog, in a few shapes: the preview needs a picture that is nobody's. */
const PICTURE = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 180"><rect width="320" height="180" fill="#9cc9e8"/><circle cx="266" cy="40" r="20" fill="#f7dc6f"/><rect y="104" width="320" height="76" fill="#6fa45a"/><path d="M0 104h320v-22H0z" fill="#a9835c"/><path d="M20 82v22M60 82v22M100 82v22M140 82v22M180 82v22M220 82v22M260 82v22M300 82v22" stroke="#8a6844" stroke-width="3"/><ellipse cx="158" cy="142" rx="56" ry="19" fill="#7a4e2d"/><circle cx="104" cy="146" r="17" fill="#8d5c37"/><path d="M96 134l-8 18 14-4z" fill="#5d3a20"/><path d="M212 138q18-8 14-20" stroke="#7a4e2d" stroke-width="8" fill="none" stroke-linecap="round"/></svg>')}`;

function sampleView(lang: string, gloss: string, translation: string, title: string): CardView {
  const own = SAMPLES[lang] ? lang : 'de';
  const s = SAMPLES[own]!;
  const at = s.sentence.indexOf(s.word);
  const scene: Scene = { id: 'sample', sentence: s.sentence, marks: [[at, at + s.word.length]], translation, source: { site: 'web', id: 'sample', title, url: '', startMs: 83_000, endMs: 86_000 }, hasFrame: true, at: 0 };
  return {
    card: { id: 'sample', lang: own, kind: 'word', headword: s.word, ...(s.reading && { reading: s.reading }), gloss, entry: { senses: [gloss], ...(s.gender && { gender: s.gender }) }, scenes: [scene], created: 0, status: 'review', due: 0 },
    outcomes: [],
    frames: { sample: PICTURE },
  };
}

export function LayoutDialog({ open, onOpenChange, value, onChange, lang, shown }: { open: boolean; onOpenChange: (open: boolean) => void; value: CardLayout; onChange: (layout: CardLayout) => void; lang: string; shown?: { view: CardView; scene: Scene; stage: ReviewKind } }) {
  const t = useT();
  const view = shown?.view ?? sampleView(lang, t('layout.sample.gloss'), t('layout.sample.translation'), t('layout.sample.title'));
  return (
    <Dialog open={open} onOpenChange={(next) => onOpenChange(next)}>
      <DialogBackdrop />
      <DialogContent className="layout-dialog">
        <DialogTitle>{t('layout.title')}</DialogTitle>
        <DialogDescription>{t('layout.intro')}</DialogDescription>
        <div className="layout-choice">
          <RadioGroup value={value} onValueChange={(v) => v && onChange(v as CardLayout)} aria-label={t('layout.title')}>
            {CARD_LAYOUTS.map((l) => (
              <label key={l}>
                <Radio value={l}>
                  <RadioIndicator />
                </Radio>
                <span>
                  {t(`layout.${l}`)}
                  <small className="muted">{t(`layout.${l}Hint`)}</small>
                </span>
              </label>
            ))}
          </RadioGroup>
          {/* Only to look at: its buttons do nothing, and the hints beside it say the same in words. */}
          <div className="layout-preview" aria-hidden="true" inert>
            <Answer key={value} view={view} scene={shown?.scene ?? view.card.scenes[0]!} stage={shown?.stage ?? 'recall'} onPickSense={() => {}} onPlay={() => {}} canPlay layout={value} />
          </div>
        </div>
        <div className="dialog-actions">
          <DialogClose>{t('common.close')}</DialogClose>
        </div>
      </DialogContent>
    </Dialog>
  );
}
