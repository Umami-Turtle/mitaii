/** What each of the app's own pages begins with: the shared styles, and the interface language before the first draw. */
import '../../extension/ui/global.css';
import '@ui-sdk/core/web.css';
import { StrictMode, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { bindDocumentLanguage, ensureI18n } from '../../extension/lib/i18n/index.ts';

export function draw(page: () => ReactNode): void {
  void ensureI18n().finally(() => {
    bindDocumentLanguage();
    createRoot(document.getElementById('root')!).render(<StrictMode>{page()}</StrictMode>);
  });
}
