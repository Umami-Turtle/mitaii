/** Words used on many pages. */
export const common = {
  'common.loading': 'Loading…',
  'common.tryAgain': 'Try again',
  'common.cancel': 'Cancel',
  'common.save': 'Save',
  'common.close': 'Close',
  'common.edit': 'Edit',
  'common.delete': 'Delete',
  'common.download': 'Download',
  'common.reset': 'Reset',
  'common.show': 'Show',
  'common.hide': 'Hide',
  'common.none': 'None',
  'common.language': 'Language',
  'common.somethingWrong': 'Something went wrong',
  /** Joins details on one line: "German · 120 lines". */
  'common.separator': ' · ',
  'common.percent': '{n}%',

  /** The interface language setting (lib/i18n/LanguageSetting.tsx). */
  'i18n.setting.label': 'Interface language',
  'i18n.setting.description': 'The language of mitaii’s menus, buttons and messages. Meanings of words follow “Your language” instead.',
  'i18n.setting.browser': 'Same as the browser ({language})',

  /** The extension's name and description in the browser and the add-on stores (public/_locales). */
  'manifest.name': 'mitaii',
  'manifest.description': 'Learn languages from the videos you already watch: interactive subtitles, instant lookups, word tracking.',
} as const;
