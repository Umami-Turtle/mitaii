/** What the manga page's screens share: addresses, stored settings, the toast, a labelled switch. */
import { Button } from '@ui-sdk/react/button';
import { Field, FieldDescription, FieldLabel } from '@ui-sdk/react/field';
import { Switch, SwitchThumb } from '@ui-sdk/react/switch';
import { useCallback, useEffect, useState } from 'react';
import { browser } from 'wxt/browser';
import { useT } from '../../lib/i18n/react.tsx';
import type { MangaToast } from '../../lib/manga/view.ts';

const url = (path: string) => (browser.runtime.getURL as (p: string) => string)(path);

export interface Place {
  /** A volume to read, at a page, a bubble shown. */
  volume?: string;
  page?: number;
  block?: number;
  /** A volume's word lists. */
  words?: string;
}

export function parsePlace(search: string): Place {
  const q = new URLSearchParams(search);
  const num = (name: string) => {
    const v = q.get(name);
    const n = v === null ? NaN : Number(v);
    return Number.isFinite(n) ? n : undefined;
  };
  const words = q.get('words') ?? undefined;
  if (words) return { words };
  const volume = q.get('v') ?? undefined;
  if (!volume) return {};
  return { volume, page: num('p'), block: num('b') };
}

/** The address of a bubble (a card's "where it was read"). */
export function placeUrl(volume: string, page: number, block?: number): string {
  return `${url('/manga.html')}?v=${encodeURIComponent(volume)}&p=${page}${block !== undefined ? `&b=${block}` : ''}`;
}

/** A stored setting, kept up to date when it changes elsewhere. */
export function useStored<T>(key: string, load: () => Promise<T>, fallback: T): T {
  const [value, setValue] = useState<T>(fallback);
  useEffect(() => {
    let alive = true;
    void load().then((v) => alive && setValue(v), () => {});
    const onChange = (changes: Record<string, unknown>, area: string) => {
      if (area === 'local' && key in changes) void load().then((v) => alive && setValue(v), () => {});
    };
    browser.storage.onChanged.addListener(onChange);
    return () => {
      alive = false;
      browser.storage.onChanged.removeListener(onChange);
    };
  }, [key, load]);
  return value;
}

/** A toast that goes by itself: 12 s with Undo, 6 s without. */
export function useToast(): [(MangaToast & { at: number }) | undefined, (toast: MangaToast) => void, () => void] {
  const [toast, setToast] = useState<MangaToast & { at: number }>();
  const show = useCallback((t: MangaToast) => setToast({ ...t, at: Date.now() }), []);
  const hide = useCallback(() => setToast(undefined), []);
  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(undefined), toast.undo ? 12000 : 6000);
    return () => clearTimeout(timer);
  }, [toast]);
  return [toast, show, hide];
}

export function Toast({ toast, onClose }: { toast: (MangaToast & { at: number }) | undefined; onClose: () => void }) {
  const t = useT();
  if (!toast) return null;
  return (
    <div className="manga-toast" role="status" key={toast.at}>
      <span>
        <strong>{toast.text}</strong>
        {toast.detail && <span className="muted"> {toast.detail}</span>}
      </span>
      {toast.undo && (
        <Button
          onClick={() => {
            toast.undo?.();
            onClose();
          }}
        >
          {t('manga.undo')}
        </Button>
      )}
      <Button data-variant="ghost" aria-label={t('manga.dismiss')} onClick={onClose}>
        ×
      </Button>
    </div>
  );
}

export function Toggle({ label, hint, checked, onChange }: { label: string; hint?: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <Field className="setting">
      <div>
        <FieldLabel>{label}</FieldLabel>
        {hint && <FieldDescription>{hint}</FieldDescription>}
      </div>
      <Switch checked={checked} onCheckedChange={onChange}>
        <SwitchThumb />
      </Switch>
    </Field>
  );
}

/** Bytes as the learner reads them ("12.5 MB"). */
export function formatBytes(bytes: number, locale: string): string {
  const units = ['B', 'KB', 'MB', 'GB'];
  let i = 0;
  let n = bytes;
  while (n >= 1000 && i < units.length - 1) {
    n /= 1000;
    i++;
  }
  return `${new Intl.NumberFormat(locale, { maximumFractionDigits: n < 10 && i > 0 ? 1 : 0 }).format(n)} ${units[i]}`;
}
