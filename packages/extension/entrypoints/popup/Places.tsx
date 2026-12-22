/**
 * UX-14: mitaii's pages as one row of tiles, the three used most in front and the others behind
 * "More" (`lib/places.ts` keeps the order).
 */
import { Button } from '@ui-sdk/react/button';
import { useEffect, useRef, useState } from 'react';
import { t } from '../../lib/i18n/index.ts';
import { useT } from '../../lib/i18n/react.tsx';
import { FRONT, orderNow, PLACES, type PlaceId } from '../../lib/places.ts';
import { LessIcon, MoreIcon, PLACE_ICONS } from './icons.tsx';
import { openPlace } from './open.ts';

export function Places({ lang }: { lang: string }) {
  useT();
  // The order is read once: nothing moves under the pointer while the popup is open.
  const [order, setOrder] = useState<PlaceId[]>();
  const [all, setAll] = useState(false);
  const back = useRef<HTMLDivElement>(null);
  useEffect(() => {
    void orderNow().then(setOrder);
  }, []);
  const pages = order ?? PLACES.map((p) => p.id);
  const tile = (id: PlaceId) => {
    const place = PLACES.find((p) => p.id === id)!;
    return (
      <Button key={id} className="tile" data-variant="ghost" data-place={id} title={t(place.about)} onClick={() => void openPlace(id, lang)}>
        {PLACE_ICONS[id]}
        <span className="tile-name">{t(place.name)}</span>
      </Button>
    );
  };
  return (
    <nav className="places" aria-label={t('popup.places')}>
      <div className="tiles">
        {pages.slice(0, FRONT).map(tile)}
        <Button
          className="tile"
          data-variant="ghost"
          aria-expanded={all}
          aria-controls="more-places"
          onClick={() => {
            setAll(!all);
            // Keyboard users go on from the first of the pages just shown.
            if (!all) requestAnimationFrame(() => back.current?.querySelector<HTMLElement>('[data-place]')?.focus());
          }}
        >
          {all ? <LessIcon /> : <MoreIcon />}
          <span className="tile-name">{all ? t('popup.places.less') : t('popup.places.more')}</span>
        </Button>
      </div>
      <div className="tiles" id="more-places" ref={back} hidden={!all}>
        {all && pages.slice(FRONT).map(tile)}
      </div>
    </nav>
  );
}
