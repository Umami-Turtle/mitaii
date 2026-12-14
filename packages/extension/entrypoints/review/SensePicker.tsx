import { Field, FieldLabel } from '@ui-sdk/react/field';
import { Radio, RadioGroup, RadioIndicator } from '@ui-sdk/react/radio';
import type { Card } from '../../lib/cards.ts';
import { senseIndex } from '../../lib/review/flags.ts';

/**
 * The meanings of the card's word, with the one the card uses checked (MINE-23). Picking another
 * makes the card use it from now on.
 */
export function SensePicker({ card, label, onPick }: { card: Card; label: string; onPick: (sense: number) => void }) {
  const senses = card.entry?.senses ?? [];
  if (senses.length < 2) return null;
  return (
    <Field className="sense-picker">
      <FieldLabel>{label}</FieldLabel>
      <RadioGroup
        value={String(senseIndex(card))}
        onValueChange={(value) => {
          if (value == null) return;
          // Leave the keyboard to the review: Space must not press the radio again.
          (document.activeElement as HTMLElement | null)?.blur();
          onPick(Number(value));
        }}
      >
        {senses.map((sense, i) => (
          <label data-slot="label" key={i}>
            <Radio value={String(i)}>
              <RadioIndicator />
            </Radio>
            <span>{sense}</span>
          </label>
        ))}
      </RadioGroup>
    </Field>
  );
}
