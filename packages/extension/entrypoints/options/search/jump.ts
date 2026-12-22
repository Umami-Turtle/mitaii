/**
 * UX-10: going to a setting the search found. The section is opened first; then the control is
 * found on the page by its label's text (what the registry names), scrolled to, focused and marked
 * for a moment (`data-found`, styled in options.css).
 */
import { normalize } from './registry.ts';

const LABELS = '[data-slot="field-label"], [data-slot="field-legend"], label, h3, h4, caption, legend';
/** The control that holds the value, preferred to the buttons beside it (a number's − and +). */
const VALUE = 'input:not([type="hidden"]):not([disabled]), textarea:not([disabled]), [role="spinbutton"], [role="switch"], [role="slider"], [role="combobox"], [role="radio"][tabindex="0"], [role="radio"][aria-checked="true"]';
const FOCUSABLE = 'input:not([type="hidden"]):not([disabled]), textarea:not([disabled]), [role="switch"], [role="slider"], [role="combobox"], [role="radio"][tabindex="0"], [role="radio"][aria-checked="true"], button:not([disabled]), [href], [tabindex="0"]';

/** How long a found setting stays marked. */
export const MARK_MS = 4000;

/** The element whose own text is this label, inside `root`. */
export function findLabel(root: ParentNode, label: string): HTMLElement | undefined {
  const want = normalize(label).trim();
  return [...root.querySelectorAll<HTMLElement>(LABELS)].find((el) => normalize(el.textContent ?? '').trim() === want);
}

/** The setting's whole row and the control to focus in it. */
export function targetOf(label: HTMLElement): { row: HTMLElement; control: HTMLElement } {
  const field = label.closest<HTMLElement>('[data-slot="field"], [data-slot="field-set"]');
  if (field) {
    const control = field.querySelector<HTMLElement>(VALUE) ?? field.querySelector<HTMLElement>(FOCUSABLE) ?? label;
    return { row: field, control };
  }
  // A table of keys is found by its caption: mark the table, focus its first button.
  const table = label.matches('caption') ? label.closest<HTMLElement>('table') : null;
  const first = table?.querySelector<HTMLElement>(FOCUSABLE);
  if (table && first) return { row: table, control: first };
  // A heading names a group: mark and focus the heading, so reading goes on from there.
  if (!label.hasAttribute('tabindex')) label.tabIndex = -1;
  return { row: label, control: label };
}

let marked: { el: HTMLElement; timer: number } | undefined;

/** Scroll to the row, focus its control and mark it for a moment. */
export function reveal(row: HTMLElement, control: HTMLElement): void {
  if (marked) {
    clearTimeout(marked.timer);
    delete marked.el.dataset.found;
  }
  row.dataset.found = '';
  row.scrollIntoView?.({ block: 'center', behavior: globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  control.focus({ preventScroll: true });
  marked = { el: row, timer: window.setTimeout(() => delete row.dataset.found, MARK_MS) };
}

/**
 * Waits (up to `timeoutMs`) for one of `labels` to appear in the open section, tried in order (the
 * setting's own label, then its parent's), and reveals it. False when none appeared.
 */
export async function jumpToLabel(root: () => ParentNode | null, labels: readonly string[], timeoutMs = 3000): Promise<boolean> {
  const until = performance.now() + timeoutMs;
  for (;;) {
    const scope = root();
    if (scope) {
      for (const text of labels) {
        const label = findLabel(scope, text);
        if (label) {
          const { row, control } = targetOf(label);
          reveal(row, control);
          return true;
        }
      }
    }
    if (performance.now() > until) return false;
    await new Promise((r) => setTimeout(r, 60));
  }
}
