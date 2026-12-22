/**
 * W63 (DISC-03): the quiet offer to get ready before an episode starts: a small card in the corner of the
 * picture while the video waits at its start, or until its first line when it plays by itself. It never
 * stops the video, never takes the keyboard, and goes by itself. "Get ready" opens two minutes on the words
 * that matter most in the episode; the video waits meanwhile and goes on when the learner comes back, if it
 * was playing.
 */
import { h } from '../dom.ts';
import { t } from '../i18n/core.ts';

/** Shorter videos need no preparing. */
export const MIN_LENGTH_MS = 4 * 60_000;
/** Fewer new words than this are not worth two minutes. */
export const MIN_WORDS = 5;
/** "Before it starts": this share of the video, at most this long. */
const START_SHARE = 0.1;
export const START_MS = 30_000;

export interface OfferView {
  atMs: number;
  durationMs: number;
  paused: boolean;
  /** When the first line is said, on the video's clock. */
  firstLineMs: number | undefined;
  /** Words of the video the learner does not know yet, as far as its lines are analysed. */
  unknown: number;
}

/** Whether the offer is up at this moment. */
export function offers(v: OfferView): boolean {
  if (!(v.durationMs >= MIN_LENGTH_MS) || v.unknown < MIN_WORDS || v.firstLineMs === undefined) return false;
  if (v.atMs > Math.min(v.durationMs * START_SHARE, START_MS)) return false;
  return v.paused || v.atMs < v.firstLineMs;
}

export class ReadyOffer {
  readonly el = h('aside', 'panel ready');
  private closed = false;
  private words = 0;

  constructor(private readonly on: { open: () => void; never: () => void; series: () => boolean }) {
    this.el.hidden = true;
  }

  get done(): boolean {
    return this.closed;
  }

  /** Not again for this video. */
  close(): void {
    this.closed = true;
    this.el.hidden = true;
  }

  update(view: OfferView): void {
    const show = !this.closed && offers(view);
    // Once playing past its start, or moved on in the video, the moment is over.
    if (!show && !this.el.hidden) return this.close();
    if (!show || (!this.el.hidden && view.unknown === this.words)) return;
    this.words = view.unknown;
    if (this.el.hidden) this.render();
    this.el.hidden = false;
  }

  retranslate(): void {
    if (!this.el.hidden) this.render();
  }

  private render(): void {
    this.el.setAttribute('aria-label', t('watchMore.ready.label'));
    const button = (className: string, text: string, run: () => void) => {
      const b = h('button', className, text);
      b.type = 'button';
      b.addEventListener('click', run);
      return b;
    };
    this.el.replaceChildren(
      h('p', 'ready-text', t('watchMore.ready.text')),
      h(
        'div',
        'ready-actions',
        button('primary', t('watchMore.ready.open'), () => {
          this.close();
          this.on.open();
        }),
        button('', t('watchMore.ready.notNow'), () => this.close()),
        this.on.series()
          ? button('ready-never', t('watchMore.ready.never'), () => {
              this.close();
              this.on.never();
            })
          : null,
      ),
    );
  }
}
