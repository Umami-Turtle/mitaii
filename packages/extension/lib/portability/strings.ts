/**
 * Every text the "Your data" section shows. The words live in the interface catalogue
 * (lib/i18n/en/data.ts, translated under lib/i18n/locales); this table keeps the panels' call
 * sites short. Getters, so each read follows the current interface language.
 */
import { formatDate, formatNumber } from '../i18n/format.ts';
import { t } from '../i18n/index.ts';
import type { BackupReason } from './backups.ts';
import type { ImportState } from './words.ts';

const REASON_KEY = { auto: 'data.backup.reason.auto', manual: 'data.backup.reason.manual', 'before-restore': 'data.backup.reason.beforeRestore', 'before-import': 'data.backup.reason.beforeImport', 'before-sync': 'sync.backupReason' } as const satisfies Record<BackupReason, string>;

export const T = {
  get intro() { return t('data.intro'); },

  get importTitle() { return t('data.importTitle'); },
  get ankiTitle() { return t('data.anki.title'); },
  get ankiHint() { return t('data.anki.hint'); },
  get ankiChoose() { return t('data.anki.choose'); },
  get ankiDrop() { return t('data.anki.drop'); },
  get ankiReading() { return t('data.anki.reading'); },
  ankiSummary: (notes: number, cards: number, reviews: number, media: number) =>
    t('data.anki.summary', {
      notes: t('data.count.notes', { count: notes }),
      cards: t('data.count.cards', { count: cards }),
      reviews: t('data.count.answers', { count: reviews }),
      media: t('data.count.media', { count: media }),
    }),
  get decks() { return t('data.anki.decks'); },
  noteType: (name: string, notes: number) => t('data.anki.noteType', { name, notes: t('data.count.notes', { count: notes }) }),
  get noteKind() { return t('data.anki.noteKind'); },
  get kindWord() { return t('data.anki.kindWord'); },
  get kindSentence() { return t('data.anki.kindSentence'); },
  get kindSkip() { return t('data.anki.kindSkip'); },
  get noField() { return t('data.anki.noField'); },
  get preview() { return t('data.anki.preview'); },
  ankiImport: (n: number) => t('data.anki.import', { count: n }),
  get stepWords() { return t('data.step.words'); },
  get stepBackup() { return t('data.step.backup'); },
  get stepCards() { return t('data.step.cards'); },
  ankiDone: (added: number, existing: number, reviews: number, pictures: number, sounds: number) =>
    t('data.anki.done', {
      cards: t('data.count.cards', { count: added }),
      reviews: t('data.count.pastAnswers', { count: reviews }),
      pictures: t('data.count.pictures', { count: pictures }),
      sounds: t('data.count.sounds', { count: sounds }),
    }) + (existing ? ` ${t('data.anki.existing', { count: existing })}` : ''),
  skippedNoKey: (n: number) => t('data.anki.skippedNoKey', { count: n }),
  skippedEmpty: (n: number) => t('data.anki.skippedEmpty', { count: n }),
  knowledgeDone: (changed: Record<ImportState, number>, unchanged: number) =>
    t('data.knowledgeDone', changed) + (unchanged ? ` ${t('data.knowledgeUnchanged', { count: unchanged })}` : ''),
  get undoHint() { return t('data.undoHint'); },

  get listTitle() { return t('data.list.title'); },
  get listHint() { return t('data.list.hint'); },
  get listChoose() { return t('data.list.choose'); },
  get listDrop() { return t('data.list.drop'); },
  get listPaste() { return t('data.list.paste'); },
  get listFormat() { return t('data.list.format'); },
  get listFallback() { return t('data.list.fallback'); },
  listCounts: (known: number, learning: number, ignored: number, skipped: number) =>
    skipped ? t('data.list.countsSkipped', { known, learning, ignored, skipped }) : t('data.list.counts', { known, learning, ignored }),
  listImport: (n: number) => t('data.list.import', { count: n }),
  listUnmatched: (n: number) => t('data.list.unmatched', { count: n }),
  state: (state: ImportState) => t(`data.state.${state}`),
  get language() { return t('common.language'); },

  get exportTitle() { return t('data.export.title'); },
  get exportHint() { return t('data.export.hint'); },
  get exportAll() { return t('data.export.all'); },
  get exportAnki() { return t('data.export.anki'); },
  get exportWords() { return t('data.export.words'); },
  get allLanguages() { return t('data.allLanguages'); },
  get exportWorking() { return t('data.export.working'); },
  exportDone: (name: string) => t('data.export.done', { name }),

  get backupTitle() { return t('data.backup.title'); },
  get backupHint() { return t('data.backup.hint'); },
  get backupAuto() { return t('data.backup.auto'); },
  get backupKeep() { return t('data.backup.keep'); },
  get backupNow() { return t('data.backup.now'); },
  get backupNone() { return t('data.backup.none'); },
  get backupFromFile() { return t('data.backup.fromFile'); },
  get backupFileHint() { return t('data.backup.fileHint'); },
  reason: (reason: BackupReason) => t(REASON_KEY[reason]),
  backupCounts: (counts: Record<string, number>) =>
    t('data.backup.counts', {
      words: t('data.count.words', { count: counts.knowledge ?? 0 }),
      cards: t('data.count.cards', { count: counts.cards ?? 0 }),
      media: t('data.count.media', { count: counts.media ?? 0 }),
    }),
  get restore() { return t('data.backup.restore'); },
  get download() { return t('common.download'); },
  get delete() { return t('common.delete'); },
  get restoreTitle() { return t('data.restore.title'); },
  restoreBody: (when: string) => t('data.restore.body', { when }),
  get restoreConfirm() { return t('data.restore.confirm'); },
  get restoreDone() { return t('data.restore.done'); },
  get deleteTitle() { return t('data.delete.title'); },
  get deleteBody() { return t('data.delete.body'); },
  get cancel() { return t('common.cancel'); },

  get notesTitle() { return t('data.notes.title'); },
  get notesHint() { return t('data.notes.hint'); },
  get notesSearch() { return t('data.notes.search'); },
  get notesTag() { return t('data.notes.tag'); },
  get notesAllTags() { return t('data.notes.allTags'); },
  get notesNone() { return t('data.notes.none'); },
  get notesNoMatch() { return t('data.notes.noMatch'); },
  get noteText() { return t('data.notes.text'); },
  get noteTags() { return t('data.notes.tags'); },
  get edit() { return t('common.edit'); },
  get save() { return t('common.save'); },
  noteAction: (action: string, word: string) => t('data.notes.action', { action, word }),
  deleteNoteTitle: (word: string) => t('data.notes.deleteTitle', { word }),
  get deleteNoteBody() { return t('data.notes.deleteBody'); },

  get mediaTitle() { return t('data.media.title'); },
  get mediaRule() { return t('data.media.rule'); },

  error: (message: string) => t('data.error', { message }),
  number: (n: number) => formatNumber(n),
};

export function formatWhen(ms: number): string {
  return formatDate(ms, { dateStyle: 'medium', timeStyle: 'short' });
}
