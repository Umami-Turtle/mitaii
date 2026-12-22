/** The popup's icons: plain strokes in the text's colour, always beside or under a name. */
import type { ReactNode } from 'react';
import type { PlaceId } from '../../lib/places.ts';

function Icon({ children, size = 20 }: { children: ReactNode; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {children}
    </svg>
  );
}

export const PLACE_ICONS: Record<PlaceId, ReactNode> = {
  // A book with an A.
  dictionary: (
    <Icon>
      <path d="M5 4.5A1.5 1.5 0 0 1 6.5 3H19v18H6.5A1.5 1.5 0 0 1 5 19.5z" />
      <path d="M5 18h14M9.5 13.5 12 7l2.5 6.5M10.3 11.5h3.4" />
    </Icon>
  ),
  // An open book.
  reader: (
    <Icon>
      <path d="M12 6.5C10 5 7 4.5 3 4.5v13c4 0 7 .5 9 2 2-1.5 5-2 9-2v-13c-4 0-7 .5-9 2zM12 6.5v13" />
    </Icon>
  ),
  video: (
    <Icon>
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <path d="m10 9 5 3-5 3z" />
    </Icon>
  ),
  // Books on a shelf.
  library: (
    <Icon>
      <path d="M4 4v16M9 4v16M4 4h5M4 20h5M4 8h5M13 5l4-1 4 15-4 1z" />
    </Icon>
  ),
  // A comic page's panels.
  manga: (
    <Icon>
      <rect x="4" y="3" width="16" height="18" rx="1.5" />
      <path d="M4 10h16M11 10l-2 11M13 3v7" />
    </Icon>
  ),
  cards: (
    <Icon>
      <rect x="3" y="8" width="14" height="12" rx="2" />
      <path d="M7 4h12a2 2 0 0 1 2 2v10M7 12.5h6M7 15.5h4" />
    </Icon>
  ),
  progress: (
    <Icon>
      <path d="M4 20h16M7 16v-4M12 16V7M17 16v-6" />
    </Icon>
  ),
};

export const MoreIcon = () => (
  <Icon>
    <path d="M5 12h.01M12 12h.01M19 12h.01" strokeWidth="3" />
  </Icon>
);
export const LessIcon = () => (
  <Icon>
    <path d="m6 15 6-6 6 6" />
  </Icon>
);
export const DotsIcon = () => (
  <Icon size={16}>
    <path d="M5 12h.01M12 12h.01M19 12h.01" strokeWidth="3.5" />
  </Icon>
);
export const SearchIcon = () => (
  <Icon size={16}>
    <circle cx="11" cy="11" r="6.5" />
    <path d="m16 16 4.5 4.5" />
  </Icon>
);
export const GearIcon = () => (
  <Icon size={18}>
    <circle cx="12" cy="12" r="3" />
    <path d="M12 3v2.5M12 18.5V21M3 12h2.5M18.5 12H21M5.6 5.6l1.8 1.8M16.6 16.6l1.8 1.8M5.6 18.4l1.8-1.8M16.6 7.4l1.8-1.8" />
  </Icon>
);

export const CloseIcon = () => (
  <Icon size={16}>
    <path d="M6 6l12 12M18 6 6 18" />
  </Icon>
);
