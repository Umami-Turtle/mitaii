/**
 * The popup for one word: a quick look on hover, the full panel when pinned by a click.
 *
 * Framework-free, drawn inside a shadow root (the overlay's over a video, or the page lookup's on any
 * web page): it gets the word, its state and an anchor to sit next to, and fetches what it shows itself.
 * What a word's popup shows is decided here; when it opens and closes is the caller's business.
 *
 * The full panel (DICT-02) stacks every dictionary the learner keeps for the language in their order,
 * each foldable (DICT-03): the bundled pack's entries with the sense the line uses highlighted, German
 * noun grammar, frequency, examples; then imported Yomitan dictionaries (DICT-05) with pitch accent and
 * frequency lists; the character breakdown for Japanese and Chinese; the learner's note; and word audio
 * (DICT-09) labelled with what is playing.
 *
 * Wave 2 (W10): the word's state comes with its reason and, for automatic changes, an Undo
 * (KNOW-14); the meaning AI help picked for this line is shown next to the dictionary, labelled
 * as AI (AI-01); English fallback meanings can be translated by AI, labelled (LANG-04); the
 * popup keeps clear of the line being read and of the face area, and stays on screen (UX-07,
 * `word-popup-placement.ts`); light and dark themes from one stylesheet (UX-02,
 * `overlay-appearance.ts`).
 *
 * Wave 3 (W13, UX-01): every text in the interface language. The popup redraws when the language
 * changes; the reason for a word's state is said in it too (`overlay/explain-text.ts`).
 *
 * Wave 9 (W45): usage tags as translated chips (DICT-21, `dictionaries/usage-tags.ts`; the quick popup
 * shows only vulgar, slang, insulting and old words), links out to other dictionaries and pictures
 * (DICT-20, `dictionaries/links.ts`), "Open in dictionary" (DICT-18), and nested lookup of the
 * learned language's words inside definitions and examples (DICT-17, `dictionaries/nested-lookup.ts`).
 *
 * Wave 13 (W70): the pinned panel answers first: the headword, then the meaning in this line, then the
 * rest. How often the word was met, its rank and the links out are under "More" at the end, which
 * remembers being opened. On a touch screen (UX-06) the quick popup opens the panel with a tap, and the
 * panel's last line has buttons where it otherwise names keys.
 */
import { browser } from 'wxt/browser'; // W70
import { pinyinMarks, type Entry, type Explanation, type KnowledgeRecord, type KnowledgeState, type Token } from '@mitaii/engine/view';
import { AI_TRANSLATION_LABEL, callAi } from './ai/client.ts';
import { isAiTranslated, senseSource } from './ai/translated-sense.ts';
import type { TranslateGlossResponse } from './ai/types.ts';
import { h, type Child } from './dom.ts';
import { activeSense, bandChip, charactersBody, grammarLine, hanCharacters, hitBody, nounGrammar, PANEL_TEXT, pitchView, rankText } from './dictionaries/render.ts';
import { DEFAULT_DICTIONARY_SETTINGS, loadDictionarySettings, updateDictionarySettings, watchDictionarySettings, type DictionarySettings } from './dictionaries/settings.ts';
import { entryAudioFiles, WordAudio } from './dictionaries/audio-player.ts';
import { audioLine, audioMenu, audioOffer, menuButton, playButton } from './dictionaries/audio-view.ts';
import { PACK_ID, type DictionaryHit } from './dictionaries/types.ts';
import { toHiragana } from './dictionaries/yomitan.ts';
import { loadGlossSettings, ownLanguage } from './gloss-language.ts';
import { explainWord, undoChange } from './knowledge/messages.ts';
import { englishText, getLocale, onLocaleChange, SOURCE_LOCALE, t } from './i18n/core.ts';
import { explanationText } from './overlay/explain-text.ts';
import { ensureOverlayI18n, languageNameOf } from './overlay/i18n.ts';
import { keyHint } from './shortcuts.ts';
import { DETAIL_FACTS, detailLines, quickDetails } from './lang-details/popup.ts'; // W37
import { accentView, characterLinks, DEPTH_FACTS, governs, governsChip, otherReadings, withoutGoverns } from './lang-details/depth.ts'; // W57
import { callModule } from './modules/types.ts';
import { panelThemeCss, type PanelTheme } from './overlay-appearance.ts';
import { loadWatching, normalizeWatching, type WatchSettings } from './watching.ts'; // W70 (UX-04)
import { getNote, saveNote, type Note } from './portability/notes.ts';
import { send } from './protocol.ts';
import { faceArea, placeBeside, placePopup, type Rect } from './word-popup-placement.ts';
import css from './word-popup.css?inline';
import { DEFAULT_LINKS, loadLinks, watchLinks, type LinkOut } from './dictionaries/links.ts'; // W45
import { markNested, NestedLookup, nestedText } from './dictionaries/nested-lookup.ts'; // W45
import { linksLine, openInDictionaryButton, reportButton } from './dictionaries/panel-extras.ts'; // W45
import { importantUsage, splitUsage, usageChips } from './dictionaries/usage-tags.ts'; // W45
import type { GuessView } from './overlay/guess.ts'; // W64
import { loadWordUses, wordUsesBody } from './library/panel.ts'; // W55 (DICT-08, DICT-11)
import type { WordUses } from './library/service.ts'; // W55
import { knowingBlock, loadKnowingPanel, type KnowingPanel } from './knowledge/panel.ts'; // W54 (KNOW-19, KNOW-20)
import { germanLines, loadGermanFacts, quickGerman, type GermanFacts } from './lang-details/german.ts'; // W60
import { lensBlock } from './knowledge/grammar/lens.ts'; // W73 (KNOW-17)
import { formLine, GRAMMAR_FACTS, grammarLineIn, grammarLines, markedHeadword, nounGrammarIn, partLabel, quickGrammar, romanReading } from './lang-details/grammar.ts'; // W62
import { CJK_FACTS, cjkLines, quickCjk } from './lang-details/cjk.ts'; // W61

/** The popup's stylesheet: its theme variables (both themes) and the rules that use them. */
export const WORD_POPUP_CSS = panelThemeCss() + nestedThemeCss() + css;

/** W45: the same theme variables for the small nested lookup, which sits beside the popup, not in it. */
function nestedThemeCss(): string {
  return panelThemeCss().replaceAll('.popup', '.nested-popup');
}

/** Everything the popup itself says (besides PANEL_TEXT and STATE_LABEL), in the interface language (`word.*`). */
export const POPUP_TEXT = {
  get notInDictionary() {
    return t('word.notInDictionary');
  },
  get aiPick() {
    return t('word.aiPick');
  },
  aiPickSense: (n: number) => t('word.aiPickSense', { n }),
  get aiLabel() {
    return t('ai.label');
  },
  get aiTranslation() {
    return t('ai.translationLabel');
  },
  get translate() {
    return t('word.translate');
  },
  translateLabel: (language: string) => t('word.translateLabel', { language }),
  get translating() {
    return t('word.translating');
  },
  original: (language: string) => t('word.original', { language }),
  get aiOff() {
    return t('ai.off');
  },
  get aiLimit() {
    return t('ai.limit');
  },
  get undo() {
    return t('word.undo');
  },
  get undoLabel() {
    return t('word.undoLabel');
  },
  get undoing() {
    return t('word.undoing');
  },
  get undoFailed() {
    return t('word.undoFailed');
  },
};

/** A word's state as the popup's chip says it. */
export const STATE_LABEL: Readonly<Record<KnowledgeState, string>> = {
  get new() {
    return t('word.state.new');
  },
  get seen() {
    return t('word.state.seen');
  },
  get lookedUp() {
    return t('word.state.lookedUp');
  },
  get learning() {
    return t('word.state.learning');
  },
  get known() {
    return t('word.state.known');
  },
  get ignored() {
    return t('word.state.ignored');
  },
};

/** The popup's last line when the caller gives no key hints: the default keys. */
export function defaultKeyHints(pinned: boolean): string {
  const parts = pinned
    ? [keyHint('E', t('overlay.hint.save')), keyHint('K', t('overlay.hint.known')), keyHint('I', t('overlay.hint.ignore')), keyHint('U', t('overlay.hint.unknown')), keyHint('Escape', t('overlay.hint.close'))]
    : [t('overlay.hint.more'), keyHint('E', t('overlay.hint.save')), keyHint('K', t('overlay.hint.known'))];
  return parts.join(t('common.separator'));
}

export interface WordView {
  token: Token;
  /** The state to show: the caller keeps it as it was before this very look changed it. */
  state: KnowledgeState;
  pinned: boolean;
  /** A note to show when the popup cannot load the learner's own (it loads and edits those itself). */
  note?: string;
  /** Replaces the key hints in the popup's last line (a function is asked again when the language changes). */
  keys?: string | (() => string);
  /**
   * The meaning AI help chose for this word in this line (AI-01), when it is on and has answered:
   * the overlay's `AiLookahead.choice(line, token)`. Shown labelled as AI, next to the dictionary.
   */
  ai?: { entryId: number; sense: number; gloss: string };
  /** W58 (AI-06): the follow-up chat under the AI's pick (lib/ai/chat-view.ts), owned by the overlay. */
  aiChat?: HTMLElement;
  /** W64 (DICT-13): the meanings to choose from before the word's own shows, or how the guess went (lib/overlay/guess.ts). */
  guess?: GuessView;
  /** The key that undoes an automatic change while pinned, shown on the Undo button ('' or absent: none). */
  undoKey?: string;
  /** W70 (UX-06): opened with a finger: buttons for what the keys do (in the panel) and a tap for more (in the quick popup). */
  touch?: { actions: () => readonly PanelAction[] };
}

/** W70 (UX-06): a button of the panel opened with a finger. */
export interface PanelAction {
  label: string;
  run: () => void;
  /** The one a learner wants most often. */
  primary?: boolean;
}

/** Something to sit next to: a word's element, or a range of page text. */
export type PopupAnchor = Element | Range;

export interface WordPopupOptions {
  /** The quick popup takes the pointer too (page lookup: the learner moves onto it and clicks to pin). */
  interactive?: boolean;
  /** Called when the learner clicks a quick popup that is `interactive`. */
  onRequestPin?: () => void;
  /** Called after the popup changed a word's state itself (Undo, KNOW-14), so the caller can recolour the word. */
  onStateChange?: (itemKey: string, state: KnowledgeState) => void;
  /** Keep out of the face area of a video (default true; the page lookup has no video). */
  avoidFace?: boolean;
  /** W45: drawn on the dictionary page itself, so it offers no "Open in dictionary". */
  onDictionaryPage?: boolean;
  /** W46 (READ-05): the word is set in a vertical column; the popup goes beside the column, not above or below the word. */
  beside?: () => boolean;
}

/** What the full panel loads beyond the bundled entries. */
interface PanelData {
  /** The dictionary lookups have been started. */
  requested?: boolean;
  hits?: DictionaryHit[];
  chars?: Record<string, Entry[]>;
  /** W57 (LANG-36): how many known words use each of the word's characters. */
  charsKnown?: Record<string, number>;
  /** Word audio (DICT-09): what plays, the menu of recordings. */
  audio?: WordAudio;
  /** The learner's note: undefined until loaded, null when there is none. */
  note?: Note | null;
  /** The note is being written. */
  editing?: boolean;
  noteError?: string;
  /** Why the word is in its state (KNOW-14), refreshed on each redraw while pinned. */
  explanation?: Explanation;
  /** The word's record with it, so the reason can be said in the interface language. */
  record?: KnowledgeRecord;
  explainSeq?: number;
  undoing?: boolean;
  /** W70: something was undone in this panel: what is true now stays in sight. */
  undone?: boolean;
  undoError?: string;
  /** AI translations asked for in this popup, per entry id (LANG-04). */
  translations?: Map<number, Translation>;
  /** W55 (DICT-08, DICT-11): how often the word is in the learner's library, and lines they met it in. */
  library?: WordUses;
  /** W54: read and by ear (KNOW-19), and the word's known relatives (KNOW-20). */
  knowing?: KnowingPanel;
  /** W60: what the German pack knows about the word's use, and whether the confusable words are unfolded. */
  german?: GermanFacts;
  confusedOpen?: boolean;
  /** W60: the item all this is about: the sense key can turn the line's word into another one (KNOW-15). */
  item?: string;
}

interface Translation {
  loading: boolean;
  /** Per sense index. */
  senses: (string | undefined)[];
  error?: string;
}

const languageName = languageNameOf;
/** Entries the full panel lists from the bundled pack. */
const MAX_ENTRIES = 6;
/** Senses of one entry translated by one click. */
const MAX_TRANSLATED = 8;

/**
 * Marks a button or link pressed with the mouse (`data-pointer`) until it loses the focus, so that keys
 * reach it only when the keyboard put the focus there: after a click on ▶, Space still pauses the video,
 * while Tab then Enter presses the button. Used by the popup and by the overlay around it.
 */
export function trackPointerFocus(root: HTMLElement | ShadowRoot): void {
  root.addEventListener(
    'pointerdown',
    (event) => (event.target as Element | null)?.closest?.('button, a')?.setAttribute('data-pointer', ''),
    true,
  );
  root.addEventListener('focusout', (event) => (event.target as Element | null)?.removeAttribute?.('data-pointer'), true);
}

/** The element got the focus from a mouse press (see `trackPointerFocus`). */
export const focusedByPointer = (el: Element): boolean => el.hasAttribute('data-pointer');

export class WordPopup {
  readonly el = h('div', 'popup');
  private readonly entries = new Map<number, Entry>();
  private readonly panels = new WeakMap<Token, PanelData>();
  private view: WordView | null = null;
  private anchor: PopupAnchor | null = null;
  private settings: DictionarySettings = DEFAULT_DICTIONARY_SETTINGS;
  private settingsLoaded = false;
  private unwatch: (() => void) | undefined;
  private readonly stopTranslating: () => void;
  /** When the current word was first shown: changes after this are this very look's own. */
  private since = 0;
  /** AI help is on and usable, as last asked (LANG-04's offer). */
  private aiOn = false;
  /** The learner's own language for meanings, once read. */
  private ownLang: string | undefined;
  /** W75 (LANG-13): the language this one is learned through, whose words in the meanings can be looked up too. */
  private through: string | undefined;
  /** W45 (DICT-20): links out, the learner's list. */
  private links: readonly LinkOut[] = DEFAULT_LINKS;
  private linksLoaded = false;
  private unwatchLinks: (() => void) | undefined;
  /** W45 (DICT-17): the small lookup of words inside definitions and examples. */
  private readonly nested: NestedLookup;
  /** The learner's "click only" setting (UX-05), for the nested lookup too. */
  private clickOnly = false;

  /** `bounds`: the element the popup must stay inside (the overlay's host). */
  constructor(
    private readonly lang: string,
    private readonly bounds: HTMLElement,
    private readonly options: WordPopupOptions = {},
  ) {
    this.el.classList.toggle('interactive', Boolean(options.interactive));
    // UX-01: texts come in the interface language; redraw when it changes.
    void ensureOverlayI18n();
    this.stopTranslating = onLocaleChange(() => this.render());
    this.el.setAttribute('role', 'dialog');
    this.el.setAttribute('aria-live', 'polite');
    trackPointerFocus(this.el);
    this.nested = new NestedLookup(this.el, { lang: () => this.lang, clickOnly: () => this.clickOnly });
    // Clicks inside the panel (fold a dictionary, play audio) are the popup's own business.
    this.el.addEventListener('click', (event) => {
      event.stopPropagation();
      if (this.view && !this.view.pinned && (this.options.interactive || this.view.touch)) this.options.onRequestPin?.();
    });
  }

  get isOpen(): boolean {
    return this.view !== null;
  }

  /** Show (or redraw) the popup for a word next to `anchor`, loading what it needs. */
  show(view: WordView, anchor: PopupAnchor): void {
    const token = view.token;
    const changed = this.view?.token !== token || this.view.pinned !== view.pinned;
    if (this.view?.token !== token) this.since = Date.now();
    this.view = view;
    this.anchor = anchor;
    this.render();
    // The state may have just changed (a mark, a card, an undo): ask again why it is what it is.
    if (view.pinned) void this.explain(token);
    // W35 (KNOW-10): a hover is only a glance and keeps an assumption, so the quick popup says why a word is taken as known.
    else if (view.state === 'known' && !this.panels.get(token)?.explanation) void this.explain(token);
    if (!changed) return;
    void this.load(token, view.pinned);
  }

  /** Follow the "Panel theme" setting (UX-02) when the shadow host does not carry it already. */
  setTheme(theme: PanelTheme): void {
    this.el.dataset.theme = theme;
  }

  /** The pinned popup offers to undo an automatic change (KNOW-14). */
  get canUndo(): boolean {
    const view = this.view;
    return Boolean(view?.pinned && this.undoOf(view.token) !== undefined && !this.panels.get(view.token)?.undoing);
  }

  /**
   * Take back the automatic change the popup offers to undo: sends `knowledge:undo`, then shows the
   * new state and reason and tells the caller (`onStateChange`). False when there is nothing to undo.
   */
  async undo(): Promise<boolean> {
    const view = this.view;
    const token = view?.token;
    const key = token?.itemKey;
    const of = token ? this.undoOf(token) : undefined;
    if (!view?.pinned || !token || !key || of === undefined) return false;
    const panel = this.panelFor(token);
    if (panel.undoing) return false;
    panel.undoing = true;
    panel.undoError = undefined;
    this.render();
    try {
      const { record, explanation } = await undoChange(this.lang, key, of);
      panel.undone = true;
      panel.explanation = explanation;
      panel.record = record;
      panel.explainSeq = (panel.explainSeq ?? 0) + 1;
      if (this.view?.token === token) this.view = { ...this.view, state: record.state };
      this.options.onStateChange?.(key, record.state);
    } catch {
      panel.undoError = POPUP_TEXT.undoFailed;
    } finally {
      panel.undoing = false;
    }
    if (this.view?.token === token) this.render();
    return true;
  }

  /** The change an Undo would take back: automatic, and made before this look. */
  private undoOf(token: Token): number | undefined {
    const ex = this.panels.get(token)?.explanation;
    if (ex?.undoOf === undefined) return undefined;
    // The glance or lookup this very popup caused is not offered: it would be on every new word.
    return ex.at !== undefined && ex.at >= this.since ? undefined : ex.undoOf;
  }

  private async explain(token: Token): Promise<void> {
    const key = token.itemKey;
    if (!key) return;
    const panel = this.panelFor(token);
    const seq = (panel.explainSeq ?? 0) + 1;
    panel.explainSeq = seq;
    try {
      // The engine says why in English; in another language the record lets it be said there (explain-text.ts).
      const [explanation, record, knowing] = await Promise.all([
        explainWord(this.lang, key),
        getLocale() === SOURCE_LOCALE ? undefined : callModule<KnowledgeRecord | null>({ type: 'overlay:record', lang: this.lang, key }).catch(() => null),
        this.view?.pinned ? loadKnowingPanel(this.lang, token).catch(() => undefined) : undefined, // W54
      ]);
      if (panel.explainSeq !== seq) return;
      panel.explanation = explanation;
      panel.record = record ?? undefined;
      if (knowing) panel.knowing = knowing; // W54
    } catch {
      return;
    }
    if (this.view?.token === token) this.render();
  }

  /** W45 (DICT-17): closes the small lookup of a word inside the panel; true when one was open (Esc closes it first). */
  closeNested(): boolean {
    return this.nested.close();
  }

  hide(): void {
    this.nested.close();
    this.view = null;
    this.anchor = null;
    this.el.classList.remove('open', 'pinned');
  }

  /** Stop listening for setting changes; the popup must not be used afterwards. */
  destroy(): void {
    this.unwatch?.();
    this.unwatchLinks?.();
    this.unfollowTextSize?.(); // W70
    this.nested.destroy();
    this.stopTranslating();
    this.hide();
    this.el.remove();
  }

  /** The best entry for a word, once loaded (for the card a key press saves). */
  entryFor(token: Token): Entry | undefined {
    return token.entryIds?.[0] != null ? this.entries.get(token.entryIds[0]) : undefined;
  }

  // ---------------------------------------------------------------- loading

  private async load(token: Token, pinned: boolean): Promise<void> {
    // W60: a German word the line leaves open is named with its twin at once.
    const wanted = token.entryIds?.slice(0, pinned || token.homograph === 'unsure' ? MAX_ENTRIES : 1) ?? [];
    const missing = wanted.filter((id) => !this.entries.has(id));
    const settingsReady = pinned ? this.ensureSettings() : Promise.resolve();
    if (pinned) void this.ensureLinks(token);
    if (missing.length) {
      try {
        for (const e of await send({ type: 'entries', lang: this.lang, ids: missing })) this.entries.set(e.id, e);
      } catch {
        // Shown without them.
      }
      if (this.view?.token === token) this.render();
    }
    if (!pinned) return;
    const panel = this.panelFor(token);
    if (panel.requested) return;
    panel.requested = true;
    await settingsReady;
    const loaded = wanted.map((id) => this.entries.get(id)).filter((e): e is Entry => Boolean(e));
    void this.checkTranslation(token, loaded);
    const chars = this.lang === 'ja' || this.lang === 'zh' ? hanCharacters(token.lemma ?? loaded[0]?.headword ?? token.text) : [];
    const keys = lookupKeys(token, loaded);
    const redraw = () => {
      if (this.view?.token === token) this.render();
    };
    await Promise.all([
      callModule<DictionaryHit[]>({ type: 'dict:lookup', lang: this.lang, keys, chars }).then(
        (hits) => {
          panel.hits = hits;
          redraw();
        },
        () => {},
      ),
      chars.length
        ? callModule<Record<string, Entry[]>>({ type: 'dict:chars', lang: this.lang, chars }).then(
            (found) => {
              panel.chars = found;
              redraw();
            },
            () => {},
          )
        : undefined,
      // W57 (LANG-36): which of its characters the learner knows from other words.
      chars.length
        ? callModule<Record<string, number>>({ type: 'depth:charsKnown', lang: this.lang, chars }).then(
            (known) => {
              panel.charsKnown = known;
              redraw();
            },
            () => {},
          )
        : undefined,
      // W60: words said with it, English relatives, words it is confused with.
      this.lang === 'de' && token.itemKey
        ? loadGermanFacts(this.lang, token.itemKey).then(
            (facts) => {
              panel.german = facts;
              redraw();
            },
            () => {},
          )
        : undefined,
      // W55 (DICT-08, DICT-11): the learner's own library.
      token.itemKey
        ? loadWordUses(this.lang, token.itemKey).then(
            (uses) => {
              panel.library = uses;
              redraw();
            },
            () => {},
          )
        : undefined,
      token.itemKey
        ? getNote(this.lang, token.itemKey).then(
            (note) => {
              panel.note = note;
              redraw();
            },
            () => {},
          )
        : undefined,
    ]);
  }

  /** LANG-04: whether to offer AI translation of English fallback meanings (needs the own language and AI help on). */
  private async checkTranslation(token: Token, loaded: Entry[]): Promise<void> {
    const foreign = loaded.some((e) => e.glossLang && e.glossLang !== this.lang);
    if (!foreign) return;
    try {
      const settings = await loadGlossSettings();
      this.ownLang = ownLanguage(settings, this.lang);
      const through = settings.through?.[this.lang];
      if (through !== this.through) {
        this.through = through;
        if (this.view?.token === token) this.render();
      }
    } catch {
      return;
    }
    if (!loaded.some((e) => this.isFallback(e))) return;
    try {
      const status = await callAi({ type: 'ai:status' });
      this.aiOn = status.enabled && !status.problem;
    } catch {
      this.aiOn = false;
    }
    if (this.view?.token === token) this.render();
  }

  /** Meanings shown in another language (English) because the learner's own has none for this entry. */
  private isFallback(e: Entry): boolean {
    return Boolean(e.glossLang && this.ownLang && e.glossLang !== this.lang && e.glossLang !== this.ownLang);
  }

  private loadedEntries(token: Token): Entry[] {
    return (token.entryIds ?? []).flatMap((id) => this.entries.get(id) ?? []);
  }

  private async translate(token: Token, e: Entry): Promise<void> {
    const own = this.ownLang;
    if (!own) return;
    const panel = this.panelFor(token);
    const translations = (panel.translations ??= new Map());
    if (translations.get(e.id)?.loading) return;
    const t: Translation = { loading: true, senses: [] };
    translations.set(e.id, t);
    this.render();
    const answers = await Promise.all(
      e.senses.slice(0, MAX_TRANSLATED).map((s, sense) =>
        isAiTranslated(s)
          ? undefined
          : callAi({ type: 'ai:translateGloss', lang: this.lang, headword: e.headword, entryId: e.id, sense, gloss: senseSource(s), glossLang: e.glossLang, learnerLang: own }).catch(
              (error: unknown): TranslateGlossResponse => ({ state: 'error', error: error instanceof Error ? error.message : String(error) }),
            ),
      ),
    );
    answers.forEach((answer, i) => {
      if (answer?.state === 'ok') t.senses[i] = answer.gloss;
      else if (answer && !t.error) t.error = answer.state === 'off' ? POPUP_TEXT.aiOff : answer.state === 'limit' ? POPUP_TEXT.aiLimit : answer.state === 'unconfigured' ? answer.reason : answer.error;
    });
    t.loading = false;
    if (this.view?.token === token) this.render();
  }

  private panelFor(token: Token): PanelData {
    let panel = this.panels.get(token);
    if (!panel || panel.item !== token.itemKey) {
      panel = { item: token.itemKey };
      this.panels.set(token, panel);
    }
    return panel;
  }

  /** W45: the learner's links (DICT-20) and "click only" setting, read when a panel is first pinned. */
  private async ensureLinks(token: Token): Promise<void> {
    void loadWatching().then(
      (w) => (this.clickOnly = Boolean((w as { clickOnly?: boolean }).clickOnly)),
      () => {},
    );
    if (this.linksLoaded) return;
    this.linksLoaded = true;
    try {
      this.links = await loadLinks();
      this.unwatchLinks = watchLinks((links) => {
        this.links = links;
        this.render();
      });
    } catch {
      return;
    }
    if (this.view?.token === token) this.render();
  }

  /** W70 (UX-04): the "Text size in the word panel" setting, wherever the panel opens. */
  private unfollowTextSize?: () => void;
  private async followTextSize(): Promise<void> {
    const apply = (w: WatchSettings) => {
      this.el.style.setProperty('--mitaii-panel-text', String(w.panelText));
      this.replace();
    };
    const onChange = (changes: Record<string, { newValue?: unknown }>, area: string) => {
      if (area === 'local' && changes.watching) apply(normalizeWatching(changes.watching.newValue as Partial<WatchSettings> | undefined));
    };
    browser.storage.onChanged.addListener(onChange);
    this.unfollowTextSize = () => browser.storage.onChanged.removeListener(onChange);
    apply(await loadWatching());
  }

  private async ensureSettings(): Promise<void> {
    if (this.settingsLoaded) return;
    this.settingsLoaded = true;
    try {
      this.settings = await loadDictionarySettings();
      void this.followTextSize(); // W70 (UX-04)
      this.unwatch = watchDictionarySettings((s) => {
        this.settings = s;
        this.render();
      });
    } catch {
      // Defaults: every dictionary shown, in import order.
    }
  }

  // -------------------------------------------------------------- rendering

  private render(): void {
    const view = this.view;
    if (!view || !this.anchor) return;
    const { token, pinned, state } = view;
    // Redrawing while the learner writes a note would throw away the focus (and what IME is composing).
    // W58: nor while a question to AI help is being typed.
    const typingQuestion = (this.el.getRootNode() as Document | ShadowRoot).activeElement?.classList?.contains('ai-chat-input') && this.el.contains((this.el.getRootNode() as Document | ShadowRoot).activeElement);
    if (pinned && ((this.panels.get(token)?.editing && this.el.querySelector('.note-input')) || typingQuestion)) {
      this.place(this.anchor);
      return;
    }
    const best = this.entryFor(token);
    const body: Child[] = pinned ? this.fullPanel(view, best) : this.quickLook(token, best);
    body.push(this.foot(view));
    const focused = this.focusedControl();
    this.el.replaceChildren(...body.filter((c): c is Node => Boolean(c)));
    // W45 (DICT-17): the learned language's words in definitions and examples can be looked up.
    if (pinned) markNested(this.el, this.lang);
    if (focused) this.restoreFocus(focused);
    this.el.classList.add('open');
    this.el.classList.toggle('pinned', pinned);
    this.el.classList.toggle('touch', Boolean(view.touch)); // W70
    this.el.setAttribute('aria-label', token.lemma ?? token.text);
    this.place(this.anchor);
  }

  /** The word's state and the keys, or with a finger (W70, UX-06) the buttons that do the same. */
  private foot(view: WordView): HTMLElement {
    const chip = h('span', `chip ${view.state}`, STATE_LABEL[view.state]);
    if (view.touch && !view.guess) {
      if (!view.pinned) return h('div', 'foot', chip, h('span', 'keys', t('comfort.touch.more')));
      const buttons = view.touch.actions().map((action) => {
        const b = h('button', `panel-action${action.primary ? ' primary' : ''}`, action.label);
        b.type = 'button';
        b.addEventListener('click', () => action.run());
        return b;
      });
      return h('div', 'foot actions', chip, ...buttons);
    }
    return h('div', 'foot', chip, h('span', 'keys', (typeof view.keys === 'function' ? view.keys() : view.keys) ?? defaultKeyHints(view.pinned)));
  }

  /** W70: something else on screen moved (a message under it): sit next to the word again. */
  replace(): void {
    if (this.view && this.anchor) this.place(this.anchor);
  }

  /** At most four lines: headword, meaning, form breakdown, status. */
  private quickLook(token: Token, best: Entry | undefined): Child[] {
    const guess = this.view?.guess;
    if (guess && guess.picked === undefined) return this.guessBody(token, guess.options); // W64
    const grammar = nounGrammarIn(this.lang, best);
    const head = h(
      'div',
      'head',
      grammar?.article && h('span', `article ${grammar.gender}`, grammar.article),
      h('span', 'headword', markedHeadword(this.lang, best) ?? token.lemma ?? token.text),
      token.reading && token.reading !== token.lemma && ((this.lang === 'ja' && best?.reading && toHiragana(best.reading) === toHiragana(token.reading) && accentView(token.reading, best)) || h('span', 'reading', token.reading)),
      token.pos && h('span', 'pos', token.pos),
      grammar?.plural && h('span', 'forms', `${PANEL_TEXT.plural} ${grammar.plural}`),
      // W37: verb forms, a measure word, the reading as said.
      ...quickDetails(token, best),
      romanReading(this.lang, token, best), // W62
      ...quickGrammar(this.lang, token, best),
      bandChip(best?.freq),
      // W45 (DICT-21): only the usage a learner must not miss, of the meaning shown.
      usageChips(importantUsage(best?.senses[best ? activeSense(token, best) : 0]?.tags)),
      // A small play button where the quick popup takes clicks (page lookup); it does not make the popup taller.
      this.options.interactive && token.entryIds?.length ? playButton(this.audioFor(token, best), true) : null,
    );
    const quickAudio = this.options.interactive ? this.panels.get(token)?.audio : undefined;
    const out: Child[] = [head, h('div', 'gloss', token.gloss ?? (token.entryIds ? '' : POPUP_TEXT.notInDictionary))];
    if (guess?.options) out.splice(1, 0, h('div', guess.right ? 'guess-verdict right' : 'guess-verdict', guess.right ? t('practiceContent.guess.right') : t('practiceContent.guess.wrong', { meaning: guess.options[guess.picked!]! }))); // W64
    if (this.lang === 'de') out.push(quickGerman(token, best, this.loadedEntries(token))); // W60
    if (this.lang === 'ja' || this.lang === 'zh') out.push(quickCjk(token, best, this.lang)); // W61
    out.push(formLine(this.lang, token)); // W62
    if (this.view?.ai) out.push(aiPickLine(this.view.ai.gloss));
    if (token.parts?.length) out.push(partsLine(token, this.lang));
    // What played, kept to one line so the quick popup stays four lines (DICT-01).
    if (quickAudio?.line && quickAudio.line.kind !== 'loading') out.push(audioLine(quickAudio));
    // W35 (KNOW-10): why a word is taken as known, on one more line only for such words.
    const why = this.view?.state === 'known' ? this.panels.get(token)?.explanation : undefined;
    if (why?.state === 'known' && (why.cause === 'seenOften' || why.cause === 'assumedKnown')) {
      out.push(h('div', 'wp-reason wp-reason-quick', h('span', 'wp-reason-text', explanationText(why, this.panels.get(token)?.record))));
    }
    return out;
  }

  /** W64 (DICT-13): the word alone, with the meanings to choose from (numbered as their keys). */
  private guessBody(token: Token, options: readonly string[] | undefined): Child[] {
    const head = h('div', 'head', h('span', 'headword', token.lemma ?? token.text), token.reading && token.reading !== token.lemma && h('span', 'reading', token.reading), token.pos && h('span', 'pos', token.pos));
    if (!options) return [head, h('div', 'gloss guess-wait', t('practiceContent.guess.loading'))];
    const list = h('ol', 'guess-list', ...options.map((option, i) => h('li', '', h('kbd', '', String(i + 1)), h('span', '', option))));
    list.setAttribute('aria-label', t('practiceContent.guess.label'));
    return [head, h('div', 'guess-ask', t('practiceContent.guess.label')), list];
  }

  private fullPanel(view: WordView, best: Entry | undefined): Child[] {
    const { token } = view;
    const panel = this.panelFor(token);
    const hits = panel.hits ?? [];
    // W70: the word, then its meaning in this line, then the rest; counts and links are under "More" at the end.
    const reason = this.stateReason(token, panel);
    const act = Boolean(reason && this.reasonMatters(token, panel));
    const out: Child[] = [this.panelHead(token, best, hits, panel), this.meaningHere(token, best), view.ai ? this.aiBlock(token, view.ai) : null, act ? reason : null];
    const grammar = grammarLineIn(this.lang, best);
    if (grammar) out.push(grammar);
    // W37: verb forms and auxiliary, measure words, tones as said, kind of name.
    out.push(...detailLines(token, best));
    if (this.lang === 'ja' || this.lang === 'zh') out.push(...cjkLines(token, best, this.lang)); // W61
    out.push(...grammarLines(this.lang, token, best)); // W62
    out.push(lensBlock(token)); // W73 (KNOW-17): with the grammar lens on
    if (this.lang === 'de') {
      // W60: words written alike, old and short spellings, phrases, English relatives, confusable words.
      out.push(
        ...germanLines(token, best, this.loadedEntries(token), panel.german, Boolean(panel.confusedOpen), () => {
          panel.confusedOpen = !panel.confusedOpen;
          this.render();
        }),
      );
    }
    if (token.parts?.length) out.push(partsLine(token, this.lang));
    // W55 (DICT-11): the learner's own examples first, then the dictionaries'.
    const own = wordUsesBody(panel.library, this.lang);
    if (own.length) out.push(this.section('library', t('libraryPanel.title'), own));

    const order = this.sectionOrder(hits);
    for (const id of order) {
      if (id === PACK_ID) {
        const entries = this.packEntries(token);
        if (entries.length) out.push(this.section(PACK_ID, PANEL_TEXT.pack, entries));
        else if (!token.entryIds?.length) out.push(h('div', 'gloss', POPUP_TEXT.notInDictionary));
        continue;
      }
      const hit = hits.find((x) => x.id === id);
      if (hit) out.push(this.section(hit.id, hit.title, hitBody(hit, this.lang)));
    }

    const chars = this.lang === 'ja' || this.lang === 'zh' ? hanCharacters(token.lemma ?? best?.headword ?? token.text) : [];
    if (chars.length && (panel.chars || hits.some((x) => x.kanji.length))) {
      const kanji = hits.flatMap((x) => x.kanji);
      out.push(this.section('chars', PANEL_TEXT.characters, characterLinks(charactersBody(chars, this.lang, panel.chars ?? {}, kanji), chars, this.lang, panel.charsKnown)));
    }

    // An empty note is only a button: it goes in the last line, with the others.
    const note = this.noteSection(view, best, panel);
    const empty = note.classList.contains('empty');
    if (!empty) out.push(note);
    out.push(...this.panelEnd(token, best, panel, empty ? note : null, act ? null : reason));
    return out;
  }

  /** W70: what the word means in this line, right under it: the answer a lookup is for. */
  private meaningHere(token: Token, best: Entry | undefined): HTMLElement | null {
    const sense = best?.senses[activeSense(token, best)];
    const text = sense?.glosses.join('; ') || token.gloss;
    if (!text) return null;
    const el = h('div', 'gloss here', h('span', 'here-text', text), sense ? usageChips(importantUsage(sense.tags)) : null);
    if (best?.glossLang) el.lang = best.glossLang;
    return el;
  }

  /**
   * W70: whether the reason for the word's state belongs near the top: there is something to do about it
   * (Undo), or it was just done. A plain count ("Looked up once.") waits under "More".
   */
  private reasonMatters(token: Token, panel: PanelData): boolean {
    const ex = panel.explanation;
    // "It was taken as known, but you looked it up": this look changed what mitaii takes for granted.
    const noLongerKnown = (['word.why.lookedUpKnown', 'word.why.glancedKnown'] as const).some((key) => ex?.text.startsWith(englishText(key))); // the engine's reason is English always
    return Boolean(panel.undoing || panel.undone || panel.undoError || noLongerKnown || this.undoOf(token) !== undefined || ex?.cause === 'undo');
  }

  /**
   * W70: the panel's last line: a note, "Open in dictionary" (DICT-18), and "More": how common the word is,
   * how often it was met, how well it is known by ear, the links out (DICT-20) and the report (DICT-25).
   */
  private panelEnd(token: Token, best: Entry | undefined, panel: PanelData, note: HTMLElement | null, reason: HTMLElement | null): HTMLElement[] {
    const word = best?.headword ?? token.lemma ?? token.text;
    const reading = best?.reading ?? token.reading;
    const rank = best?.freq;
    const rest = [
      rank != null ? h('div', 'rank', rankText(rank)) : null,
      reason,
      knowingBlock(panel.knowing, this.view?.state, this.lang), // W54
      linksLine(this.links, this.lang, word, this.lang === 'ja' ? reading : undefined),
      best?.id != null ? reportButton(this.lang, best.id, word) : null, // W75 (DICT-25)
    ].filter((c): c is HTMLElement => Boolean(c));
    const open = this.settings.moreOpen;
    const more = rest.length ? h('button', 'text-button panel-more-toggle', t('comfort.panel.more')) : null;
    if (more) {
      more.type = 'button';
      more.setAttribute('aria-expanded', String(open));
      more.addEventListener('click', () => {
        this.settings = { ...this.settings, moreOpen: !open };
        this.render();
        void updateDictionarySettings(() => ({ moreOpen: !open })).catch(() => {});
      });
    }
    const line = h('div', 'panel-tools', this.options.onDictionaryPage ? null : openInDictionaryButton(this.lang, word), note, more);
    const out = [line];
    if (rest.length) {
      const box = h('div', 'panel-more', ...rest);
      box.hidden = !open;
      out.push(box);
    }
    return out;
  }

  /** KNOW-14: why the word is in its state, with Undo for an automatic change made before this look. */
  private stateReason(token: Token, panel: PanelData): HTMLElement | null {
    const ex = panel.explanation;
    if (!ex?.cause || !ex.text) return null;
    const undoable = this.undoOf(token) !== undefined;
    let undo: HTMLElement | null = null;
    if (undoable || panel.undoing) {
      const key = this.view?.undoKey;
      const kbd = key ? h('kbd', 'wp-kbd', key) : null;
      // The name is the visible word ("Undo"), so speech control finds it by what it shows (WCAG 2.5.3);
      // the longer wording is the description and the key is announced as a shortcut, not as text.
      kbd?.setAttribute('aria-hidden', 'true');
      const b = h('button', 'text-button wp-undo', panel.undoing ? POPUP_TEXT.undoing : POPUP_TEXT.undo, kbd);
      b.type = 'button';
      b.disabled = Boolean(panel.undoing);
      b.title = POPUP_TEXT.undoLabel;
      if (key) b.setAttribute('aria-keyshortcuts', key);
      b.addEventListener('click', () => void this.undo());
      undo = b;
    }
    return h('div', 'wp-reason', h('span', 'wp-reason-text', explanationText(ex, panel.record)), undo, panel.undoError ? h('small', 'wp-error', panel.undoError) : null);
  }

  /** AI-01: the meaning AI help chose for this line, labelled as AI, above the dictionary that stays visible. */
  private aiBlock(token: Token, ai: NonNullable<WordView['ai']>): HTMLElement {
    const at = token.entryIds?.slice(0, MAX_ENTRIES).indexOf(ai.entryId) ?? -1;
    const entry = at >= 0 ? this.entries.get(ai.entryId) : undefined;
    const where = entry && ai.sense >= 0 && ai.sense < entry.senses.length && !this.settings.disabled.includes(PACK_ID) ? POPUP_TEXT.aiPickSense(ai.sense + 1) : null;
    return h('div', 'wp-ai-block', h('div', 'wp-ai-head', h('span', 'wp-ai-badge', POPUP_TEXT.aiLabel), POPUP_TEXT.aiPick), h('div', 'wp-ai-gloss', ai.gloss), where && h('small', 'wp-ai-where', where), this.view?.aiChat ?? null); // W58: aiChat
  }

  /** LANG-04: the offer to translate English fallback meanings, or how it went. */
  private translationControl(token: Token, e: Entry): HTMLElement | null {
    if (!this.isFallback(e)) return null;
    const t = this.panels.get(token)?.translations?.get(e.id);
    if (t?.loading) return h('div', 'wp-translate', h('small', 'wp-muted', POPUP_TEXT.translating));
    if (t?.error) return h('div', 'wp-translate', h('small', 'wp-error', t.error));
    if (t || !this.aiOn || e.senses.every((s) => isAiTranslated(s))) return null;
    const b = h('button', 'text-button wp-translate-button', h('span', 'wp-ai-badge', POPUP_TEXT.aiLabel), POPUP_TEXT.translate);
    b.type = 'button';
    b.setAttribute('aria-label', POPUP_TEXT.translateLabel(languageName(this.ownLang!)));
    b.addEventListener('click', () => void this.translate(token, e));
    return h('div', 'wp-translate', b);
  }

  /** The learner's note on the word (KNOW-23, stored by lib/portability/notes.ts): shown, added and edited here. */
  private noteSection(view: WordView, best: Entry | undefined, panel: PanelData): HTMLElement {
    const { token } = view;
    const note = panel.note ?? (view.note ? { text: view.note, tags: [] as string[] } : panel.note);
    const key = token.itemKey;
    const button = (label: string, cls: string, run: () => void) => {
      const b = h('button', cls, label);
      b.type = 'button';
      b.addEventListener('click', run);
      return b;
    };
    if (panel.editing && key) {
      const input = h('textarea', 'note-input');
      input.value = note?.text ?? '';
      input.rows = 2;
      input.setAttribute('aria-label', PANEL_TEXT.noteLabel);
      const save = () => void this.saveNote(token, key, best?.headword ?? token.lemma ?? token.text, input.value, note?.tags ?? [], panel);
      const cancel = () => {
        panel.editing = false;
        panel.noteError = undefined;
        this.render();
      };
      input.addEventListener('keydown', (event) => {
        // Typing is not a shortcut, for mitaii or for the site.
        event.stopPropagation();
        if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
          event.preventDefault();
          save();
        } else if (event.key === 'Escape') {
          event.preventDefault();
          cancel();
        }
      });
      queueMicrotask(() => input.focus());
      return h(
        'div',
        'note editing',
        input,
        h('div', 'note-actions', button(PANEL_TEXT.save, 'text-button', save), button(PANEL_TEXT.cancel, 'text-button', cancel), h('small', undefined, panel.noteError ?? PANEL_TEXT.noteHint)),
      );
    }
    const edit = key && panel.note !== undefined ? button(note ? PANEL_TEXT.editNote : PANEL_TEXT.addNote, 'text-button', () => {
      panel.editing = true;
      this.render();
    }) : null;
    if (!note) return h('div', 'note empty', edit);
    return h('div', 'note', h('small', undefined, PANEL_TEXT.note), h('div', 'note-text', note.text), note.tags.length ? h('div', 'note-tags', note.tags.map((t) => `#${t}`).join(' ')) : null, edit);
  }

  private async saveNote(token: Token, key: string, word: string, text: string, tags: string[], panel: PanelData): Promise<void> {
    try {
      panel.note = await saveNote({ lang: this.lang, key, word, text: text.trim(), tags });
      panel.editing = false;
      panel.noteError = undefined;
    } catch (error) {
      panel.noteError = error instanceof Error ? error.message : String(error);
      const hint = this.el.querySelector('.note-actions small');
      if (hint) hint.textContent = panel.noteError;
      return;
    }
    if (this.view?.token === token) this.render();
  }

  /** Headword, reading with pitch, frequency, and the audio button. */
  private panelHead(token: Token, best: Entry | undefined, hits: DictionaryHit[], panel: PanelData): HTMLElement {
    const grammar = nounGrammarIn(this.lang, best);
    const headword = markedHeadword(this.lang, best) ?? best?.headword ?? token.lemma ?? token.text; // W62: with its marks
    const reading = best?.reading ?? token.reading;
    const readingKana = reading && this.lang === 'ja' ? toHiragana(reading) : undefined;
    // The first pitch any dictionary gives for this reading.
    const pitch = readingKana ? hits.flatMap((x) => x.pitches).find((p) => p.reading === readingKana || p.term === readingKana) : undefined;
    const packAccent = !pitch && this.lang === 'ja' && reading !== headword ? accentView(reading, best) : null;
    const rank = best?.freq;
    const audio = this.audioFor(token, best);
    // The pinned panel is open: the built-in voice starts loading if it is what will speak.
    void audio.warm();
    const head = h(
      'div',
      'panel-head',
      h(
        'div',
        'head',
        grammar?.article && h('span', `article ${grammar.gender}`, grammar.article),
        h('span', 'headword', headword),
        romanReading(this.lang, token, best), // W62
        reading && !pitch && !packAccent && reading !== headword && h('span', 'reading', this.lang === 'zh' ? pinyinMarks(reading) : reading),
        pitch && pitchView(pitch.reading, pitch.pitches[0]!),
        // W57 (LANG-34): the pack's own accent, when no imported dictionary gives one.
        packAccent,
        h('span', 'play-group', playButton(audio), menuButton(audio, best?.headword ?? token.lemma ?? token.text)),
        bandChip(rank),
      ),
      this.readingChoice(token, best),
      audioLine(audio),
      audioOffer(audio),
      audioMenu(audio, best?.headword ?? token.lemma ?? token.text),
    );
    return head;
  }

  /**
   * W57 (LANG-37): a word written the same and read differently (生 なま, せい): the reading chosen for
   * this place, and the others; the sense key steps through them after the meanings.
   */
  private readingChoice(token: Token, best: Entry | undefined): HTMLElement | null {
    if (this.lang !== 'ja' || !best?.reading) return null;
    const loaded = (token.entryIds ?? []).map((id) => this.entries.get(id)).filter((e): e is Entry => Boolean(e));
    const others = otherReadings(best, loaded);
    if (!others.length) return null;
    // The readings are Japanese inside the learner's sentence: each carries its own lang.
    const ja = (text: string) => Object.assign(h('span', 'rc-reading', text), { lang: 'ja' });
    const fill = (template: string, value: string) => template.split('\u0000').flatMap((part, i) => (i ? [ja(value), part] : [part]));
    return h('div', 'reading-choice', ...fill(t('depth.readingHere', { reading: '\u0000' }), best.reading), ' · ', ...fill(t('depth.readingOthers', { readings: '\u0000' }), others.join('、')));
  }

  /**
   * The panel's button that has the keyboard focus, named by its class and label, so a redraw (the audio
   * menu opening, a recording starting) puts the focus back on the same control instead of dropping it.
   */
  private focusedControl(): { key: string; inMenu: boolean } | undefined {
    const root = this.el.getRootNode() as Document | ShadowRoot;
    const active = root.activeElement as HTMLElement | null;
    // Only focus the keyboard gave: after a mouse click the page's keys (Space to pause) stay the overlay's.
    if (!active || active.tagName !== 'BUTTON' || !this.el.contains(active) || focusedByPointer(active)) return undefined;
    return { key: `${active.className.replace(/\bcurrent\b/, '').trim()}\u0000${active.getAttribute('aria-label') ?? active.textContent}`, inMenu: Boolean(active.closest('.audio-menu')) };
  }

  private restoreFocus(focused: { key: string; inMenu: boolean }): void {
    const buttons = [...this.el.querySelectorAll<HTMLButtonElement>('button')];
    const same = buttons.find((b) => `${b.className.replace(/\bcurrent\b/, '').trim()}\u0000${b.getAttribute('aria-label') ?? b.textContent}` === focused.key);
    // A menu item was chosen and the menu closed: back to the button that opens it.
    const target = same ?? (focused.inMenu ? this.el.querySelector<HTMLButtonElement>('button.play-more') : null);
    target?.focus({ preventScroll: true });
  }

  /** The word's audio (DICT-09), made once per word: the pack's recordings of the entry, then whatever the search finds. */
  private audioFor(token: Token, best: Entry | undefined): WordAudio {
    const panel = this.panelFor(token);
    const headword = best?.headword ?? token.lemma ?? token.text;
    const loaded = (token.entryIds ?? []).map((id) => this.entries.get(id)).filter((e): e is Entry => Boolean(e));
    const files = entryAudioFiles(best).length ? entryAudioFiles(best) : entryAudioFiles(loaded.find((e) => e.headword === headword && entryAudioFiles(e).length));
    // Entries load after the first draw: start again once the pack's recordings are known.
    if (!panel.audio || (panel.audio.term !== headword && !panel.audio.tried) || (!panel.audio.hasBundled && files.length && !panel.audio.tried)) {
      const reading = this.lang === 'ja' || this.lang === 'zh' ? (best?.reading ?? token.reading) : undefined;
      panel.audio = new WordAudio(this.lang, headword, reading, files, () => {
        if (this.view?.token === token) this.render();
      });
    }
    return panel.audio;
  }

  /** Dictionary ids in the learner's order: the pack, then any imported ones that answered. */
  private sectionOrder(hits: DictionaryHit[]): string[] {
    const ids = [PACK_ID, ...hits.map((x) => x.id)];
    const rank = (id: string) => {
      const at = this.settings.order.indexOf(id);
      return at < 0 ? this.settings.order.length + ids.indexOf(id) : at;
    };
    return ids.filter((id) => !this.settings.disabled.includes(id)).sort((a, b) => rank(a) - rank(b));
  }

  /** A dictionary's block with a header that folds it away. */
  private section(id: string, title: string, body: Node[]): HTMLElement {
    const collapsed = this.settings.collapsed.includes(id);
    // W75: drawn in capitals, which on a Turkish page would be Turkish ones ("BUİLT-İN"). On the text, since the button's `all: unset` drops its language too.
    const text = h('span', '', title);
    text.lang = getLocale();
    const toggle = h('button', 'section-head', h('span', 'caret', collapsed ? '▸' : '▾'), text);
    toggle.type = 'button';
    toggle.setAttribute('aria-expanded', String(!collapsed));
    toggle.setAttribute('aria-label', collapsed ? PANEL_TEXT.expand(title) : PANEL_TEXT.collapse(title));
    toggle.addEventListener('click', () => this.toggleSection(id));
    return h('section', `dict${collapsed ? ' collapsed' : ''}`, toggle, collapsed ? null : h('div', 'section-body', ...body));
  }

  private toggleSection(id: string): void {
    const collapsed = this.settings.collapsed.includes(id) ? this.settings.collapsed.filter((c) => c !== id) : [...this.settings.collapsed, id];
    this.settings = { ...this.settings, collapsed };
    this.render();
    void updateDictionarySettings(() => ({ collapsed })).catch(() => {});
  }

  /** The bundled pack's entries, the sense the line uses marked in the best one. */
  private packEntries(token: Token): Node[] {
    const out: Node[] = [];
    const ids = token.entryIds?.slice(0, MAX_ENTRIES) ?? [];
    ids.forEach((id, n) => {
      const e = this.entries.get(id);
      if (!e) return;
      const facts = Object.entries(e.info ?? {})
        .filter(([k]) => !['gender', 'usuallyKana', 'plural', 'genitive', 'audio', ...DETAIL_FACTS, ...DEPTH_FACTS, ...CJK_FACTS, ...GRAMMAR_FACTS].includes(k))
        .map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(', ') : v}`);
      const grammar = nounGrammarIn(this.lang, e);
      const active = n === 0 ? activeSense(token, e) : -1;
      const ai = this.view?.ai?.entryId === e.id ? this.view.ai.sense : -1;
      const asked = this.panels.get(token)?.translations?.get(e.id);
      // The gloss layer marks meanings not in the learner's own language: monolingual ones (DICT-12), or the pack's fallback.
      const glossLang = e.glossLang;
      // W70: the panel's own head says the first entry's word; it is not said again right under it.
      const said = n === 0 && e === this.entryFor(token);
      out.push(
        h(
          'div',
          'entry',
          h(
            'div',
            'entry-head',
            !said && grammar?.article && h('span', `article ${grammar.gender}`, grammar.article),
            !said && h('b', undefined, e.headword),
            !said && e.reading && ((this.lang === 'ja' && accentView(e.reading, e)) || h('span', 'reading', this.lang === 'zh' ? pinyinMarks(e.reading) : e.reading)),
            h('span', 'pos', e.pos.join(', ')),
            e.forms?.length ? h('span', 'forms', e.forms.slice(0, 4).join(' · ')) : null,
            n > 0 ? bandChip(e.freq) : null,
          ),
          n > 0 && grammar ? grammarLineIn(this.lang, e) : null,
          facts.length ? h('div', 'facts', facts.join(' · ')) : null,
          glossLang ? h('div', `facts${glossLang === this.lang ? ' mono' : ''}`, PANEL_TEXT.monolingual(languageName(glossLang))) : null,
          this.translationControl(token, e),
          h(
            'ol',
            undefined,
            ...e.senses.map((s, i) => {
              const examples = (s as typeof s & { examples?: { text: string; translation?: string }[] }).examples ?? [];
              // W45 (DICT-21): usage as translated chips; other tags (parts of speech, fields) as before.
              const { usage, other: tags } = splitUsage(withoutGoverns((s.tags ?? []).filter((t) => t !== AI_TRANSLATION_LABEL)));
              // W57 (LANG-24): the case or preposition this meaning takes.
              const gov = governsChip(governs(s.tags));
              const translated = isAiTranslated(s);
              const fresh = asked?.senses[i];
              const cls = [i === active ? 'active' : '', i === ai ? 'wp-ai-sense' : ''].filter(Boolean).join(' ');
              return h(
                'li',
                cls || undefined,
                // W45 (DICT-17): learned-language words inside it can be looked up (all of a monolingual definition).
                glossLang && glossLang === this.through ? nestedText(s.glosses.join('; '), 'all', undefined, glossLang) : nestedText(s.glosses.join('; '), glossLang === this.lang ? 'all' : 'script'),
                usage.length ? ' ' : null,
                usageChips(usage),
                gov ? ' ' : null,
                gov,
                i === ai ? h('span', 'wp-ai-badge wp-inline', POPUP_TEXT.aiLabel) : null,
                tags.length ? h('small', undefined, ` ${tags.join(', ')}`) : null,
                translated ? aiTranslationLine(s.glosses.join('; '), s.aiSource, true) : null,
                fresh ? aiTranslationLine(fresh) : null,
                examples.length ? h('div', 'examples', ...examples.slice(0, 2).map((x) => h('div', 'example', nestedText(x.text, 'all'), x.translation && h('small', undefined, x.translation)))) : null,
              );
            }),
          ),
        ),
      );
    });
    return out;
  }

  private place(anchor: PopupAnchor): void {
    const el = this.el;
    const style = el.style;
    // Docked in the overlay's side drawer (SUB-03): its stylesheet lays the panel out.
    if (el.closest('.drawer')) {
      style.left = style.top = style.bottom = style.maxHeight = style.maxWidth = '';
      return;
    }
    style.maxHeight = '';
    style.maxWidth = '';
    const bounds = rectOf(this.bounds);
    const anchorEl = anchor instanceof Element ? anchor : null;
    const line = anchorEl?.closest('.stack') ?? anchorEl?.closest('.line');
    const p = (this.options.beside?.() ? placeBeside : placePopup)({
      bounds,
      viewport: { left: 0, top: 0, right: (el.ownerDocument.defaultView ?? window).innerWidth, bottom: (el.ownerDocument.defaultView ?? window).innerHeight },
      anchor: rectOf(anchor),
      line: line ? rectOf(line) : undefined,
      size: { width: el.offsetWidth, height: el.offsetHeight },
      avoid: this.options.avoidFace === false ? null : faceArea(bounds),
    });
    style.left = `${p.left}px`;
    style.top = p.top === undefined ? '' : `${p.top}px`;
    style.bottom = p.bottom === undefined ? '' : `${p.bottom}px`;
    style.maxHeight = `${p.maxHeight}px`;
    style.maxWidth = `min(440px, 80%, ${p.maxWidth}px)`;
  }
}

function rectOf(target: Element | Range): Rect {
  const r = target.getBoundingClientRect();
  return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
}

/** "AI's pick for this line: …", for the quick look. */
function aiPickLine(gloss: string): HTMLElement {
  return h('div', 'wp-ai-pick', h('span', 'wp-ai-badge', POPUP_TEXT.aiLabel), h('span', 'wp-muted', `${POPUP_TEXT.aiPick}:`), ' ', h('span', 'wp-ai-gloss', gloss));
}

/** An AI translation of a meaning, labelled; `source` is the original when the translation replaced it. */
function aiTranslationLine(text: string, source?: string, replaced = false): HTMLElement {
  return h(
    'div',
    'wp-ai-translation',
    h('span', 'wp-ai-badge', POPUP_TEXT.aiTranslation),
    replaced ? null : h('span', undefined, text),
    source ? h('small', 'wp-muted', `${POPUP_TEXT.original(languageName('en'))} ${source}`) : null,
  );
}

function partsLine(token: Token, lang: string): HTMLElement {
  // W62: what a piece does comes as a code for the languages whose words are taken apart by rule.
  return h('div', 'parts', ...(token.parts ?? []).flatMap((p, i) => {
    const label = partLabel(lang, token, p);
    return [i > 0 && h('span', 'plus', '+'), h('span', 'part', p.text, label && h('small', undefined, label))];
  }));
}

/** Every written form worth asking the imported dictionaries about, best first. */
export function lookupKeys(token: Token, entries: Entry[]): string[] {
  const keys = [token.lemma, ...entries.flatMap((e) => [e.headword, ...(e.forms ?? [])]), token.text, token.reading, ...entries.map((e) => e.reading)];
  // Readings that are pronunciations (IPA, pinyin with numbers) find nothing in a dictionary of words.
  return [...new Set(keys.filter((k): k is string => Boolean(k) && !/^[/[]/.test(k!) && !/\d/.test(k!)))];
}
