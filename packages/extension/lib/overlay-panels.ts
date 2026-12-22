/**
 * Panels the overlay opens over the video: the transcript (SUB-11), the shortcut cheat
 * sheet (UX-03), the end-of-episode word sweep (KNOW-13), "explain this line" (AI-02) and the
 * end card with how much of the video the learner understood (DISC-01). Framework-free like the
 * overlay itself: they live in its shadow root and must not rely on the page's CSS.
 *
 * Text is in the interface language (UX-01); `retranslate()` redraws a panel when it changes.
 */
import type { Cue } from '@mitaii/engine/view';
import { h } from './dom.ts';
import { t } from './i18n/core.ts';
import { displayKey, groupLabel, sameKey, SHORTCUTS, type ShortcutAction, type ShortcutGroup } from './shortcuts.ts';
import { soundOnly, speakerLabel } from './overlay/lines.ts'; // W44 (SUB-20)
import { findCueIndex } from '@mitaii/engine/view'; // W53

/** W53: what the transcript offers beyond jumping: fixing a line (SUB-70), saving the track (SUB-71), the notes (SUB-72). */
export interface TranscriptTools {
  /** ✎ on a row: fix that line. */
  onEdit(index: number, row: HTMLElement): void;
  onExport(format: 'srt' | 'vtt'): void;
  /** A row of the track as written (with its notes) was chosen: go to its time on the video's clock. */
  onJumpMs(ms: number): void;
}

/** "1:02:03" or "2:03". */
export function clock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const mm = String(Math.floor((s % 3600) / 60));
  const ss = String(s % 60).padStart(2, '0');
  return s >= 3600 ? `${Math.floor(s / 3600)}:${mm.padStart(2, '0')}:${ss}` : `${mm}:${ss}`;
}

function closeButton(label: string, onClick: () => void): HTMLElement {
  const b = h('button', 'panel-close', '×');
  b.setAttribute('aria-label', label);
  b.addEventListener('click', onClick);
  return b;
}

/**
 * All lines, the current one followed, click to jump, searchable. W44: who says each line (SUB-20), lines
 * that are only a sound dimmed, and the bookmarked lines marked, with a switch to list only those (SUB-18).
 */
export class Transcript {
  readonly el = h('aside', 'panel transcript');
  private readonly list = h('ol', 'transcript-list');
  private readonly search = h('input', 'transcript-search') as HTMLInputElement;
  private readonly savedOnly = h('button', 'transcript-saved');
  private readonly noSaved = h('p', 'panel-note transcript-none');
  private bookmarks = new Set<number>();
  private readonly follow = h('button', 'transcript-follow');
  private readonly title = h('b');
  private readonly close: HTMLElement;
  private cues: Cue[] = [];
  private current = -1;
  private following = true;
  /** Set while we scroll the list ourselves, so it is not taken for the learner scrolling. */
  private autoScroll = false;
  // W53
  /** Where the map of hard parts goes (SUB-15). */
  readonly mapSlot = h('div', 'transcript-map');
  private readonly notesButton = h('button', 'transcript-notes');
  private readonly saveSrt = h('button', 'transcript-export');
  private readonly saveVtt = h('button', 'transcript-export');
  /** SUB-72: the track as written behind the lines shown, when cleaning changed it. */
  private written: readonly Cue[] | undefined;
  private at: (cue: Cue) => number = (c) => c.startMs;

  constructor(
    private readonly onJump: (index: number) => void,
    onClose: () => void,
    private readonly tools?: TranscriptTools, // W53
  ) {
    this.el.hidden = true;
    this.search.type = 'search';
    this.close = closeButton('', onClose);
    this.retranslate();
    this.search.addEventListener('input', () => this.filter());
    this.savedOnly.setAttribute('aria-pressed', 'false');
    this.savedOnly.addEventListener('click', () => {
      this.savedOnly.setAttribute('aria-pressed', String(this.savedOnly.getAttribute('aria-pressed') !== 'true'));
      this.filter();
    });
    this.noSaved.hidden = true;
    this.follow.hidden = true;
    this.follow.addEventListener('click', () => {
      this.following = true;
      this.follow.hidden = true;
      this.scrollToCurrent();
    });
    this.list.addEventListener('scroll', () => {
      if (this.autoScroll) return;
      this.following = false;
      this.follow.hidden = false;
    });
    this.list.addEventListener('click', (e) => {
      const target = e.target as HTMLElement;
      // W53 (SUB-70): ✎ fixes the line rather than going to it.
      const edit = target.closest('.transcript-edit');
      const row = target.closest('li');
      if (edit && row) return this.tools?.onEdit(Number(row.dataset.index), row);
      if (row) this.choose(row);
    });
    this.list.addEventListener('keydown', (e) => {
      const target = e.target as HTMLElement;
      // W53: keys in the line editor and on ✎ are theirs.
      if (target.closest('.line-editor') || target.tagName === 'BUTTON') return;
      const row = target.closest('li');
      if (row && (e.key === 'Enter' || e.key === ' ')) {
        e.preventDefault();
        e.stopPropagation();
        this.choose(row);
      }
    });
    // W53: saving the track (SUB-71) and the track as written with its notes (SUB-72).
    this.notesButton.setAttribute('aria-pressed', 'false');
    this.notesButton.hidden = true;
    this.notesButton.addEventListener('click', () => {
      this.notesButton.setAttribute('aria-pressed', String(!this.showingNotes));
      this.redraw();
    });
    this.saveSrt.textContent = 'SRT';
    this.saveVtt.textContent = 'VTT';
    this.saveSrt.addEventListener('click', () => this.tools?.onExport('srt'));
    this.saveVtt.addEventListener('click', () => this.tools?.onExport('vtt'));
    this.saveSrt.hidden = this.saveVtt.hidden = !tools;
    const extra = h('div', 'transcript-tools', this.notesButton, this.saveSrt, this.saveVtt);
    this.el.append(h('header', 'panel-head', this.title, this.close), h('div', 'transcript-tools', this.search, this.savedOnly), extra, this.mapSlot, this.noSaved, this.follow, this.list);
  }

  /** W53: a row was chosen: its line, or with the notes showing its time. */
  private choose(row: HTMLElement): void {
    if (this.showingNotes) this.tools?.onJumpMs(Number(row.dataset.ms));
    else this.onJump(Number(row.dataset.index));
  }

  /** W53 (SUB-72): the track as written is showing, with the notes the line leaves out. */
  private get showingNotes(): boolean {
    return Boolean(this.written) && this.notesButton.getAttribute('aria-pressed') === 'true';
  }

  /** W53 (SUB-72): the track as written behind the lines (none: cleaning changed nothing), and whether the notes may show. */
  setWritten(written: readonly Cue[] | undefined, allowed: boolean): void {
    const shown = Boolean(written && allowed);
    const was = this.showingNotes;
    this.written = shown ? written : undefined;
    this.notesButton.hidden = !shown;
    if (was || this.showingNotes) this.redraw();
  }

  private retranslateTools(): void {
    this.notesButton.textContent = t('subTools.notes.show');
    this.notesButton.title = t('subTools.notes.hint');
    this.saveSrt.setAttribute('aria-label', t('subTools.export.srt'));
    this.saveVtt.setAttribute('aria-label', t('subTools.export.vtt'));
    this.saveSrt.title = this.saveVtt.title = t('subTools.export.label');
    for (const b of this.list.querySelectorAll('.transcript-edit')) b.setAttribute('aria-label', t('subTools.edit.button'));
    for (const m of this.list.querySelectorAll('.transcript-fixed')) m.setAttribute('aria-label', t('subTools.fixedMark'));
  }

  /** Put the labels in the interface language. */
  retranslate(): void {
    this.el.setAttribute('aria-label', t('overlay.transcript'));
    this.title.textContent = t('overlay.transcript');
    this.close.setAttribute('aria-label', t('overlay.transcript.close'));
    this.follow.textContent = t('overlay.transcript.follow');
    this.search.placeholder = t('overlay.transcript.search');
    this.search.setAttribute('aria-label', t('overlay.transcript.searchLabel'));
    this.savedOnly.textContent = t('watchTools.transcript.saved');
    this.noSaved.textContent = t('watchTools.transcript.noSaved');
    for (const mark of this.list.querySelectorAll('.transcript-mark')) mark.setAttribute('aria-label', t('watchTools.bookmarkMark'));
    this.retranslateTools(); // W53
  }

  get open(): boolean {
    return !this.el.hidden;
  }

  toggle(force?: boolean): void {
    this.el.hidden = !(force ?? this.el.hidden);
    if (this.open) {
      this.following = true;
      this.follow.hidden = true;
      this.scrollToCurrent();
    }
  }

  /** `at`: start time of each line on the video's clock, for the time column. */
  setCues(cues: Cue[], at: (cue: Cue) => number): void {
    this.cues = cues;
    this.at = at; // W53
    this.bookmarks = new Set();
    this.redraw();
  }

  /** W53: the rows again: the lines shown (✎ on each), or the track as written with its notes. */
  private redraw(): void {
    // A line being fixed keeps its editor across a redraw (lines read from the picture come again and again).
    const editor = this.list.querySelector('.line-editor');
    const editing = editor?.closest('li')?.dataset.index;
    const notes = this.showingNotes;
    const list = notes ? this.written! : this.cues;
    const at = this.at;
    const editable = Boolean(this.tools) && !notes;
    const editLabel = t('subTools.edit.button');
    this.current = -1;
    this.list.replaceChildren(
      ...list.map((cue, i) => {
        const speaker = notes ? undefined : speakerLabel(cue);
        const row = h('li', soundOnly(cue.text) ? 'sound' : undefined, h('time', undefined, clock(at(cue))), speaker ? h('b', 'transcript-speaker', t('watchTools.speaker', { name: speaker })) : null, h('span', 'transcript-text', cue.text.replace(/\n/g, ' ')));
        row.dataset.index = String(i);
        row.dataset.ms = String(Math.round(at(cue)));
        row.tabIndex = 0;
        if ((cue as { fixed?: boolean }).fixed && !notes) {
          row.classList.add('fixed');
          const mark = h('span', 'transcript-fixed', '•');
          mark.setAttribute('role', 'img');
          mark.setAttribute('aria-label', t('subTools.fixedMark'));
          mark.title = t('subTools.fixedMark');
          row.querySelector('time')!.after(mark);
        }
        if (editable) {
          const edit = h('button', 'transcript-edit', '✎');
          edit.type = 'button';
          edit.setAttribute('aria-label', editLabel);
          edit.title = editLabel;
          row.append(edit);
        }
        return row;
      }),
    );
    if (editor && editing !== undefined && !notes) (this.list.children[Number(editing)] as HTMLElement | undefined)?.append(editor);
    if (!notes) this.setBookmarks(this.bookmarks);
    else this.filter();
  }

  /** W44 (SUB-18): which lines are bookmarked. */
  setBookmarks(lines: ReadonlySet<number>): void {
    this.bookmarks = new Set(lines);
    if (this.showingNotes) return; // W53: the rows are the track as written
    [...this.list.children].forEach((row, i) => {
      const marked = this.bookmarks.has(i);
      row.classList.toggle('bookmarked', marked);
      const mark = row.querySelector('.transcript-mark');
      if (marked && !mark) {
        const star = h('span', 'transcript-mark', '★');
        star.setAttribute('role', 'img');
        star.setAttribute('aria-label', t('watchTools.bookmarkMark'));
        row.querySelector('time')!.after(star);
      } else if (!marked) mark?.remove();
    });
    this.filter();
  }

  setCurrent(index: number): void {
    // W53 (SUB-72): with the notes showing, the written line at the same time.
    if (this.showingNotes) {
      const cue = this.cues[index];
      index = cue ? findCueIndex(this.written as Cue[], cue.startMs + 1) : -1;
    }
    if (index === this.current) return;
    this.list.children[this.current]?.classList.remove('current');
    this.current = index;
    this.list.children[index]?.classList.add('current');
    // W53: not while a line is being fixed: the editor stays where the learner is typing.
    const editing = Boolean(this.list.querySelector('.line-editor:not([hidden])'));
    if (this.open && this.following && !editing) this.scrollToCurrent();
  }

  private scrollToCurrent(): void {
    const row = this.list.children[this.current] as HTMLElement | undefined;
    if (!row || row.hidden) return;
    this.autoScroll = true;
    this.list.scrollTop = row.offsetTop - this.list.clientHeight / 3;
    requestAnimationFrame(() => (this.autoScroll = false));
  }

  private filter(): void {
    const q = this.search.value.trim().toLowerCase();
    const notes = this.showingNotes; // W53
    const saved = this.savedOnly.getAttribute('aria-pressed') === 'true' && !notes;
    const list = notes ? this.written! : this.cues;
    [...this.list.children].forEach((row, i) => {
      (row as HTMLElement).hidden = (Boolean(q) && !list[i]?.text.toLowerCase().includes(q)) || (saved && !this.bookmarks.has(i));
    });
    this.noSaved.hidden = !saved || this.bookmarks.size > 0;
  }
}

/** Every shortcut in effect, grouped; opened with one key. */
export class CheatSheet {
  readonly el = h('aside', 'panel cheatsheet');
  private shown: { keys: Map<ShortcutAction, string>; siteOff: ShortcutAction[]; siteKeys: readonly string[] } | null = null;

  constructor(private readonly onClose: () => void) {
    this.el.setAttribute('aria-label', t('overlay.cheat.title'));
    this.el.hidden = true;
  }

  /** Redraw in the interface language. */
  retranslate(): void {
    this.el.setAttribute('aria-label', t('overlay.cheat.title'));
    if (this.open && this.shown) this.show(this.shown.keys, this.shown.siteOff, this.shown.siteKeys);
  }

  get open(): boolean {
    return !this.el.hidden;
  }

  /** `siteKeys`: keys the site uses itself (W71, SUB-65); mitaii's come first, and the learner may want to know. */
  show(keys: Map<ShortcutAction, string>, siteOff: ShortcutAction[], siteKeys: readonly string[] = []): void {
    this.shown = { keys, siteOff, siteKeys };
    let shared = false;
    const groups = new Map<ShortcutGroup, HTMLElement>();
    for (const s of SHORTCUTS) {
      let list = groups.get(s.group);
      if (!list) groups.set(s.group, (list = h('dl', 'shortcut-list')));
      const key = keys.get(s.action);
      const off = siteOff.includes(s.action);
      // Space plays and pauses in both: nothing to tell.
      const both = Boolean(key) && s.action !== 'playPause' && siteKeys.some((k) => sameKey(k, key!));
      shared ||= both;
      list.append(h('dt', undefined, h('kbd', undefined, key ? displayKey(key) : off ? t('overlay.cheat.offHere') : t('overlay.cheat.off'))), h('dd', undefined, s.label, ...(both ? [' ', h('span', 'shared-key', '*')] : [])));
    }
    this.el.replaceChildren(
      h('header', 'panel-head', h('b', undefined, t('overlay.cheat.title')), closeButton(t('overlay.cheat.close'), this.onClose)),
      h('div', 'cheat-groups', ...[...groups].map(([group, list]) => h('section', undefined, h('h3', undefined, groupLabel(group)), list))),
      ...(shared ? [h('p', 'panel-note', t('sites.sharedKeys'))] : []),
      h('p', 'panel-note', t('overlay.cheat.note')),
    );
    this.el.hidden = false;
  }

  hide(): void {
    this.el.hidden = true;
  }
}

export interface SweepWord {
  key: string;
  text: string;
  gloss?: string;
}

/**
 * At the end of an episode: the words met in it that are still new, with "mark the rest
 * as known". Only ever offered once playback has ended, never in the middle.
 */
export class Sweep {
  readonly el = h('aside', 'panel sweep');
  private kept = new Set<string>();
  private words: SweepWord[] = [];

  constructor(
    private readonly onMark: (keys: string[]) => void,
    private readonly onClose: () => void,
  ) {
    this.el.setAttribute('aria-label', t('overlay.sweep.label'));
    this.el.hidden = true;
  }

  get open(): boolean {
    return !this.el.hidden;
  }

  /** Redraw in the interface language. */
  retranslate(): void {
    this.el.setAttribute('aria-label', t('overlay.sweep.label'));
    if (this.open) this.render();
  }

  show(words: SweepWord[]): void {
    this.words = words;
    this.kept = new Set();
    this.render();
    this.el.hidden = false;
  }

  hide(): void {
    this.el.hidden = true;
  }

  private render(): void {
    const marking = this.words.filter((w) => !this.kept.has(w.key));
    const list = h(
      'ul',
      'sweep-list',
      ...this.words.map((w) => {
        const kept = this.kept.has(w.key);
        const b = h('button', `sweep-word${kept ? ' kept' : ''}`, h('b', undefined, w.text), w.gloss && h('span', undefined, w.gloss));
        b.setAttribute('aria-pressed', String(kept));
        b.title = kept ? t('overlay.sweep.kept') : t('overlay.sweep.marking');
        b.addEventListener('click', () => {
          if (kept) this.kept.delete(w.key);
          else this.kept.add(w.key);
          this.render();
        });
        return h('li', undefined, b);
      }),
    );
    const mark = h('button', 'primary', t('overlay.sweep.mark', { count: marking.length }));
    mark.addEventListener('click', () => {
      this.onMark(marking.map((w) => w.key));
      this.hide();
    });
    (mark as HTMLButtonElement).disabled = !marking.length;
    const later = h('button', undefined, t('overlay.sweep.later'));
    later.addEventListener('click', this.onClose);
    this.el.replaceChildren(
      h('header', 'panel-head', h('b', undefined, t('overlay.sweep.title', { count: this.words.length })), closeButton(t('overlay.close'), this.onClose)),
      h('p', 'panel-note', t('overlay.sweep.note')),
      list,
      h('div', 'panel-actions', later, mark),
    );
  }
}

/** "Explain this line" (AI-02): the model's reading of the line, labelled as AI. */
export class ExplainPanel {
  readonly el = h('aside', 'panel explain');
  /** What is shown, to draw it again in another language. */
  private redraw: (() => void) | null = null;
  /** W58 (AI-06, AI-14): the follow-up chat and "prepare the whole video", kept under whatever is shown. */
  private tail: Node | null = null;

  constructor(private readonly onClose: () => void) {
    this.el.setAttribute('aria-label', t('overlay.explain.label'));
    this.el.hidden = true;
  }

  get open(): boolean {
    return !this.el.hidden;
  }

  /** Redraw in the interface language (the model's answer stays as it came). */
  retranslate(): void {
    this.el.setAttribute('aria-label', t('overlay.explain.label'));
    if (this.open) this.redraw?.();
  }

  loading(line: string): void {
    this.redraw = () => this.fill(line, [h('p', 'panel-note', t('overlay.explain.asking'))]);
    this.redraw();
  }

  show(line: string, meaning: string, notes: { phrase: string; note: string }[], cached: boolean): void {
    this.redraw = () =>
      this.fill(line, [
        h('p', undefined, meaning),
        notes.length ? h('dl', 'explain-notes', ...notes.flatMap((n) => [h('dt', undefined, n.phrase), h('dd', undefined, n.note)])) : null,
        h('p', 'panel-note', cached ? t('overlay.explain.noteCached') : t('overlay.explain.note')),
      ]);
    this.redraw();
  }

  /** `message`: a sentence for the learner, or a function giving it (redrawn in another language). */
  error(line: string, message: string | (() => string)): void {
    this.redraw = () => this.fill(line, [h('p', 'panel-note', typeof message === 'string' ? message : message())]);
    this.redraw();
  }

  hide(): void {
    this.el.hidden = true;
  }

  /** W58: what goes under the explanation (the follow-up chat, "prepare the whole video"). */
  setTail(node: Node | null): void {
    this.tail = node;
  }

  private fill(line: string, body: (Node | null)[]): void {
    this.el.replaceChildren(h('header', 'panel-head', h('b', undefined, h('span', 'ai-label', t('ai.label')), ' ', line), closeButton(t('overlay.explain.close'), this.onClose)), ...body.filter((n): n is Node => Boolean(n)), ...(this.tail ? [this.tail] : []));
    this.el.hidden = false;
  }
}

/** Shares of known words at the start of a video and at its end (DISC-01), as percentages. */
export interface EndCardFigures {
  before: number;
  now: number;
  /** W35 (DISC-04): what happened in this video session. */
  summary?: { minutes: number; newWords: number; mined: number; nowKnown: number };
}

/**
 * DISC-01 at the end of a video: how much of it the learner understands now, and how much when
 * they started watching. Small and dismissible; it never pauses or stops anything.
 */
export class EndCard {
  readonly el = h('aside', 'panel endcard');
  private figures: EndCardFigures | null = null;

  constructor(
    private readonly onClose: () => void,
    /** W35: opens the progress page at this session's summary. */
    private readonly onProgress?: () => void,
    /** W51 (MINE-13): opens the after-watching page: the words worth learning from this video. */
    private readonly onEpisode?: () => void,
  ) {
    this.el.setAttribute('role', 'status');
    this.el.setAttribute('aria-label', t('overlay.end.label'));
    this.el.hidden = true;
  }

  get open(): boolean {
    return !this.el.hidden;
  }

  show(figures: EndCardFigures): void {
    this.figures = figures;
    this.render();
    this.el.hidden = false;
  }

  hide(): void {
    this.el.hidden = true;
  }

  /** Redraw in the interface language. */
  retranslate(): void {
    this.el.setAttribute('aria-label', t('overlay.end.label'));
    if (this.open) this.render();
  }

  private render(): void {
    const f = this.figures;
    if (!f) return;
    const change = f.now === f.before ? t('overlay.end.same') : t('overlay.end.change', { before: f.before, now: f.now });
    this.el.replaceChildren(
      h('header', 'panel-head', h('b', undefined, t('overlay.end.title', { now: f.now })), closeButton(t('overlay.end.close'), this.onClose)),
      h('p', `panel-note endcard-change${f.now > f.before ? ' up' : ''}`, change),
    );
    // W35 (DISC-04): the post-watch summary, and a way to the progress page.
    const s = f.summary;
    if (!s) return;
    const items = [
      s.minutes > 0 && t('know.end.time', { count: s.minutes }),
      s.newWords > 0 && t('know.end.newWords', { count: s.newWords }),
      s.mined > 0 && t('know.end.mined', { count: s.mined }),
      s.nowKnown > 0 && t('know.end.nowKnown', { count: s.nowKnown }),
    ].filter((x): x is string => Boolean(x));
    if (items.length) this.el.append(h('ul', 'endcard-summary', ...items.map((text) => h('li', undefined, text))));
    if (this.onProgress) {
      const open = h('button', 'endcard-progress', t('know.end.progress'));
      open.type = 'button';
      open.addEventListener('click', () => this.onProgress?.());
      this.el.append(open);
    }
    if (this.onEpisode) {
      const words = h('button', 'endcard-progress endcard-episode', t('miningContent.endWords'));
      words.type = 'button';
      words.addEventListener('click', () => this.onEpisode?.());
      this.el.append(words);
    }
  }
}
