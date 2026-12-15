/** What the Netflix adapter says (lib/adapters/netflix.ts, SUB-41): track names in the subtitle manager and notes in the overlay. */
export const netflix = {
  'netflix.track': 'Netflix: {name}',
  'netflix.kind.cc': '{name} (for the deaf)',
  'netflix.kind.forced': '{name} (on-screen text only)',
  'netflix.hidden': '{name}, hidden in Netflix’s menu',
  'netflix.pictures': '{name} (pictures of text)',
  'netflix.imageOnly': 'Netflix has this track only as pictures of text. mitaii cannot read those yet, and Netflix’s protected picture cannot be read either.',
  'netflix.noList': 'mitaii: Netflix’s subtitle list could not be read (Netflix may have changed; an update of mitaii will fix it). You can still load a subtitle file with {key} or drop one onto the video.',
  'netflix.reloadForHidden': 'mitaii: Netflix lists no {language} subtitles here. Reload the page so mitaii can ask Netflix for the languages its menu hides.',
} as const;
