/**
 * DICT-13 (W64): "Guess first" while watching in Study mode. A word not known yet opens with three or
 * four meanings instead of its own; keys 1 to 4 choose, and opening the full entry (its key or a click)
 * shows the answer without a guess. Never in Watch mode, never for known words, and once per word and
 * page: a word looked at again shows its meaning. A guess is not evidence and changes nothing the
 * learner knows.
 *
 * When the choices are not there quickly (the first word reads the dictionary's word list) the meaning
 * is shown as always: waiting for a question would be worse than none.
 */
import type { KnowledgeState } from '@mitaii/engine/view';
import type { Guess } from '../review/guess.ts';
import type { GuessRequest } from '../review/guessing.ts';

/** What the popup draws: nothing chosen yet (`options` absent while they load), or the result. */
export interface GuessView {
  options?: readonly string[];
  picked?: number;
  right?: boolean;
}

/** The longest wait for the choices before the meaning shows. **Assumed.** */
export const GUESS_WAIT_MS = 700;

const GUESSED: ReadonlySet<KnowledgeState> = new Set(['new', 'seen', 'lookedUp']);

export class StudyGuess {
  private word: string | undefined;
  private guess: Guess | undefined;
  private picked: number | undefined;
  private phase: 'waiting' | 'asking' | 'done' = 'done';
  private readonly asked = new Set<string>();
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private readonly ask: (request: GuessRequest) => Promise<Guess | null>,
    private readonly redraw: () => void,
  ) {}

  /** What to draw for the word whose popup is open, or undefined for its meaning as always. */
  view(on: boolean, state: KnowledgeState, pinned: boolean, request: GuessRequest | undefined): GuessView | undefined {
    const id = request && (request.key ?? request.headword);
    if (id !== this.word || !id) this.close();
    if (!id || !on || pinned) {
      // The full entry shows the answer, so there is nothing left to guess.
      if (id && pinned && this.phase !== 'done') this.finish();
      return undefined;
    }
    if (this.word !== id) {
      if (!GUESSED.has(state) || this.asked.has(id)) return undefined;
      this.start(id, request!);
    }
    if (this.phase === 'waiting') return {};
    if (this.phase === 'asking') return { options: this.guess!.options };
    return this.picked === undefined ? undefined : { options: this.guess!.options, picked: this.picked, right: this.picked === this.guess!.answer };
  }

  /** Choices are on screen and wait for a key. */
  get asking(): boolean {
    return this.phase === 'asking';
  }

  /** A digit pressed: true when it chose a meaning. */
  choose(n: number): boolean {
    if (this.phase !== 'asking' || !Number.isInteger(n) || n < 1 || n > this.guess!.options.length) return false;
    this.picked = n - 1;
    this.phase = 'done';
    this.redraw();
    return true;
  }

  close(): void {
    clearTimeout(this.timer);
    this.word = undefined;
    this.guess = undefined;
    this.picked = undefined;
    this.phase = 'done';
  }

  private finish(): void {
    clearTimeout(this.timer);
    this.phase = 'done';
  }

  private start(id: string, request: GuessRequest): void {
    this.word = id;
    this.phase = 'waiting';
    const current = () => this.word === id && this.phase === 'waiting';
    this.timer = setTimeout(() => {
      if (!current()) return;
      this.finish();
      this.redraw();
    }, GUESS_WAIT_MS);
    void this.ask(request).then(
      (guess) => {
        if (!current()) return;
        clearTimeout(this.timer);
        if (guess) {
          this.guess = guess;
          this.phase = 'asking';
          // Counted once the choices were seen, so a slow first word may still be asked later.
          this.asked.add(id);
        } else this.phase = 'done';
        this.redraw();
      },
      () => {
        if (!current()) return;
        this.finish();
        this.redraw();
      },
    );
  }
}
