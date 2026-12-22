/** Wave 10 (W52): the reader's right-click menu, articles, PDFs, pages, word cursor, marks, word lists, reading aloud. */
export const readerTools = {
  // READ-20: the right-click menu (made by the background).
  'readerMenu.selection': 'Read selection in mitaii',
  'readerMenu.page': 'Open this page in mitaii’s reader',

  // Kinds of text and opening problems (`reader.kind.*`, `reader.problem.*` like wave 9's).
  'reader.kind.article': 'Web article',
  'reader.kind.pdf': 'PDF',
  'reader.problem.noTextLayer': 'This PDF has no text in it, only pictures of its pages (a scan). mitaii reads PDFs that have text; a scan needs text recognition first.',
  'reader.problem.locked': 'This PDF is locked with a password. Save a copy without the password in a PDF viewer, then open that.',
  'reader.problem.damaged': 'This file is damaged, or it is not really a PDF.',

  // The hand-over from the right-click menu.
  'readerTools.inbox.opening': 'Opening the page in the reader …',
  'readerTools.inbox.blocked': 'The browser does not let extensions read this page (its own pages and the add-on stores are closed to them). Select the text and copy it into the reader instead.',
  'readerTools.inbox.empty': 'There was no text to read on that page.',
  'readerTools.inbox.gone': 'This page was already opened, or it was left too long. Open it again from the right-click menu.',
  'readerTools.inbox.toStart': 'Go to your texts',
  'readerTools.source': 'From {site}',
  'readerTools.sourceName': 'Open the original page on {site}',

  // PDFs.
  'readerTools.pdf.pages': 'Pages {first}–{last}',
  'readerTools.pdf.page': 'Page {n}',

  // The start screen: totals and per-text facts.
  'readerTools.totals': 'In all: {time} of reading, {words}',
  'readerTools.time.underMinute': 'less than a minute',
  'readerTools.time.minutes': { one: '{count} minute', other: '{count} minutes' },
  'readerTools.time.hours': '{hours} h {minutes} min',
  'readerTools.time.read': '{time} of reading',
  'readerTools.known': '{percent} of its words known',

  // READ-05: pages.
  'readerTools.look.paged': 'Pages',
  'readerTools.look.pagedHint': 'Turn pages instead of scrolling: Page Down, Space and the arrow keys, the mouse wheel, or the edges of the page.',
  'readerTools.page.previous': 'Previous page',
  'readerTools.page.next': 'Next page',
  'readerTools.page.count': 'Page {page} of {pages}',

  // The tools row.
  'readerTools.tools': 'Reading tools',
  'readerTools.panel.marks': 'Bookmarks and notes',
  'readerTools.panel.words': 'Words in this text',

  // READ-07: bookmarks, highlights and notes.
  'readerTools.bookmark.add': 'Bookmark',
  'readerTools.bookmark.addName': 'Bookmark this place',
  'readerTools.bookmark.remove': 'Remove bookmark',
  'readerTools.bookmark.added': 'Bookmark added',
  'readerTools.bookmark.removed': 'Bookmark removed',
  'readerTools.highlight.bar': 'Highlight the selected text',
  'readerTools.highlight.in': 'Highlight in {colour}',
  'readerTools.highlight.withNote': 'Highlight with a note',
  'readerTools.highlight.added': 'Highlighted',
  'readerTools.highlight.removed': 'Highlight removed',
  'readerTools.colour.yellow': 'yellow',
  'readerTools.colour.green': 'green',
  'readerTools.colour.blue': 'blue',
  'readerTools.colour.pink': 'pink',
  'readerTools.colour': 'Colour',
  'readerTools.marks.empty': 'No bookmarks or highlights yet. Press B to bookmark the place you are at, or select words to highlight them.',
  'readerTools.marks.bookmark': 'Bookmark',
  'readerTools.marks.highlight': 'Highlight',
  'readerTools.marks.where': '{chapter}',
  'readerTools.marks.go': 'Go there',
  'readerTools.marks.goName': 'Go there: “{text}”',
  'readerTools.marks.remove': 'Remove',
  'readerTools.marks.removeName': 'Remove “{text}”',
  'readerTools.marks.note': 'Note',
  'readerTools.marks.noteHint': 'Saved as you type.',
  'readerTools.stats': 'This text: {time} of reading, {words}',

  // READ-08, READ-09: what is in the text.
  'readerTools.words.analysing': 'Looking through the whole text … {percent}',
  'readerTools.words.waiting': 'The words of this text are looked through in the background, a chapter at a time.',
  'readerTools.words.failed': 'The words of this text could not be looked through: {error}',
  'readerTools.words.known': 'You know {percent} of the words in this text.',
  'readerTools.words.running': '{running} words in all, {distinct} different (names and numbers left out).',
  'readerTools.words.level.easy': 'Easy reading for you.',
  'readerTools.words.level.comfortable': 'Comfortable: a few new words now and then.',
  'readerTools.words.level.stretch': 'A stretch: new words in most paragraphs.',
  'readerTools.words.level.hard': 'Hard for now: many words are new.',
  'readerTools.words.chapter': 'This chapter: {percent} known',
  'readerTools.words.before': 'Words worth learning before this chapter',
  'readerTools.words.beforeEmpty': 'No word comes up often enough in this chapter to learn first.',
  'readerTools.words.recurring': 'New words that come up most in the whole text',
  'readerTools.words.recurringEmpty': 'No new word comes up more than once.',
  'readerTools.words.count': { one: '{count} time', other: '{count} times' },
  'readerTools.words.mine': 'Make a card',
  'readerTools.words.mineName': 'Make a card for {word}',
  'readerTools.words.mined': 'Card made',
  'readerTools.words.chapters': 'Each chapter',
  'readerTools.words.chapterRow': '{chapter}: {percent} known',

  // READ-11: reading aloud.
  'readerTools.aloud.start': 'Read aloud',
  'readerTools.aloud.startHint': 'Reads from the word cursor, or from the top of the page. Click a word to go on from there.',
  'readerTools.aloud.pause': 'Pause',
  'readerTools.aloud.resume': 'Go on',
  'readerTools.aloud.previous': 'Previous sentence',
  'readerTools.aloud.next': 'Next sentence',
  'readerTools.aloud.stop': 'Stop reading aloud',
  'readerTools.aloud.speed': 'Speed',
  'readerTools.aloud.loading': 'Getting the voice ready …',
  'readerTools.aloud.voice': 'Voice: {name}',
  'readerTools.aloud.estimated': 'word timing estimated',
  'readerTools.aloud.noVoice': 'There is no voice for {language} on this computer. Add one in Settings, under Voices.',
  'readerTools.aloud.failed': 'Reading aloud stopped: {error}',
  'readerTools.aloud.end': 'End of the chapter.',
} as const;
