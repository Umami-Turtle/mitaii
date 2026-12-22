import { Button } from '@ui-sdk/react/button';
import { browser } from 'wxt/browser';
import { leaveAccess, siteName } from '../../lib/access.ts';
import { useT } from '../../lib/i18n/react.tsx';
import { ALL_HOSTS } from '../../lib/sites.ts';

const popup = () => location.replace('/popup.html');

export function AccessPage({ missing }: { missing: string[] }) {
  const t = useT();
  const allow = () => {
    // Straight from the click (Firefox refuses it after an await, and closes this popup when its prompt
    // opens): the background hears of the new access by itself.
    void browser.permissions.request({ origins: missing }).then((granted) => {
      if (granted) popup();
    });
  };
  return (
    <main className="access">
      <h1>{t('comfortPages.access.title')}</h1>
      <p>{t('comfortPages.access.why')}</p>
      <ul>
        {missing.map((p) => (
          <li key={p}>{p === ALL_HOSTS ? t('comfortPages.access.all') : siteName(p)}</li>
        ))}
      </ul>
      <div className="actions">
        <Button onClick={allow}>{t('comfortPages.access.allow')}</Button>
        <Button data-variant="outline" onClick={() => void leaveAccess(missing).then(popup)}>
          {t('comfortPages.access.leave')}
        </Button>
      </div>
    </main>
  );
}
