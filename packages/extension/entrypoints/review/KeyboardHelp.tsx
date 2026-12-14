import { Dialog, DialogBackdrop, DialogClose, DialogContent, DialogDescription, DialogTitle } from '@ui-sdk/react/dialog';
import { formatShortcut } from '@ui-sdk/react/shortcuts';
import { useT } from '../../lib/i18n/react.tsx';

export interface ShortcutHelp {
  keys: string;
  description: string;
}

/** Every key the review page answers to (SRS-24). */
export function KeyboardHelp({ open, onOpenChange, shortcuts }: { open: boolean; onOpenChange: (open: boolean) => void; shortcuts: ShortcutHelp[] }) {
  const t = useT();
  return (
    <Dialog open={open} onOpenChange={(next) => onOpenChange(next)}>
      <DialogBackdrop />
      <DialogContent className="keys-dialog">
        <DialogTitle>{t('review.shortcuts')}</DialogTitle>
        <DialogDescription>{t('review.help.description')}</DialogDescription>
        <dl className="keys">
          {shortcuts.map((s) => (
            <div key={s.keys}>
              <dt>
                {s.keys.split(' ').map((k, i) => (
                  <kbd key={k}>
                    {i > 0 && <span className="visually-hidden">{t('review.help.or')}</span>}
                    {formatShortcut(k)}
                  </kbd>
                ))}
              </dt>
              <dd>{s.description}</dd>
            </div>
          ))}
        </dl>
        <div className="dialog-actions">
          <DialogClose data-variant="solid">{t('common.close')}</DialogClose>
        </div>
      </DialogContent>
    </Dialog>
  );
}
