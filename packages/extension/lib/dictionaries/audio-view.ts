/**
 * The word panel's audio controls (DICT-09), framework-free DOM for the popup's shadow root: the play
 * button, the menu button beside it, the line saying what plays (source, speaker, licence; a computer
 * voice labelled as one), the menu of other recordings, and the offer to turn recordings on.
 * Styles are in lib/word-popup.css (`.play`, `.audio-*`).
 */
import { h } from '../dom.ts';
import { t } from '../i18n/core.ts';
import { clipLabel, sourceName, type AudioChoice, type WordAudio } from './audio-player.ts';

function button(className: string, text: string, label: string, onClick: () => void): HTMLButtonElement {
  const b = h('button', className, text);
  b.type = 'button';
  b.setAttribute('aria-label', label);
  b.title = label;
  b.addEventListener('click', (event) => {
    // The popup must not pin or close because of it.
    event.stopPropagation();
    onClick();
  });
  return b;
}

function link(href: string, text: string): HTMLElement {
  const a = h('a', undefined, text);
  a.href = href;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  return a;
}

/** The round play button (`small` for the quick popup). */
export function playButton(audio: WordAudio, small = false): HTMLButtonElement {
  const b = button(small ? 'play small' : 'play', '▶', t('audio.play'), () => void audio.play());
  if (audio.busy) b.setAttribute('aria-busy', 'true');
  return b;
}

/** The ▾ button that opens the list of other recordings. */
export function menuButton(audio: WordAudio, word: string): HTMLButtonElement {
  const b = button('play-more', '▾', t('audio.moreOf', { word }), () => void audio.toggleMenu());
  b.setAttribute('aria-haspopup', 'true');
  b.setAttribute('aria-expanded', String(audio.menuOpen));
  return b;
}

/** What the line under the head says, or null before anything was played. */
export function audioLine(audio: WordAudio): HTMLElement | null {
  const line = audio.line;
  if (!line) return null;
  switch (line.kind) {
    case 'clip': {
      const text = clipLabel(line.clip);
      return h('div', 'audio-label recording', line.clip.page ? link(line.clip.page, text) : text);
    }
    case 'voice':
      return h('div', 'audio-label voice', line.label);
    case 'loading':
      return h('div', 'audio-label loading', t('audio.loading'));
    case 'noVoice':
      // The voice's own note says where to download the built-in voice, or why it could not speak.
      return h('div', 'audio-label none', audio.voiceNote ?? t('audio.noVoice'));
    case 'blocked':
      return h('div', 'audio-label none', t('audio.notPlayable'));
    case 'enableFailed':
      return h('div', 'audio-label none', t('audio.enableFailed'));
    case 'none':
      if (!line.online) return h('div', 'audio-label none', audio.voiceNote ?? t('audio.noVoice'));
      return h('div', 'audio-label none', audio.voiceNote ? `${t('audio.noneOnline')}. ${audio.voiceNote}` : t('audio.none'));
  }
}

/** The offer to turn recordings on, after a play while they are off. */
export function audioOffer(audio: WordAudio): HTMLElement | null {
  if (!audio.offer) return null;
  return h(
    'div',
    'audio-offer',
    h('span', undefined, audio.hasBundled ? t('audio.offKnown') : t('audio.off')),
    ' ',
    button('text-button audio-on', t('audio.turnOn'), t('audio.turnOn'), () => void audio.enable()),
    h('small', undefined, t('audio.offNote')),
  );
}

function choiceText(choice: AudioChoice): string {
  return choice.kind === 'voice' ? `${sourceName('voice')} · ${t('audio.voiceItem')}` : clipLabel(choice.clip);
}

/** The list of recordings and the voice, each playable; the one playing is marked. */
export function audioMenu(audio: WordAudio, word: string): HTMLElement | null {
  if (!audio.menuOpen) return null;
  const current = audio.line?.kind === 'clip' ? audio.line.clip.url : audio.line?.kind === 'voice' ? 'voice' : undefined;
  const items = audio.choices();
  const list = h('ul', 'audio-menu');
  list.setAttribute('aria-label', t('audio.moreOf', { word }));
  if (!items.length || (items.length === 1 && items[0]!.kind === 'voice' && !audio.found && audio.settings.online)) {
    list.append(h('li', 'audio-empty', audio.found || !audio.settings.online ? t('audio.noneOnline') : t('audio.loading')));
  }
  for (const choice of items) {
    const id = choice.kind === 'voice' ? 'voice' : choice.clip.url;
    const text = choiceText(choice);
    const item = button(`audio-choice${id === current ? ' current' : ''}${choice.kind === 'voice' ? ' voice' : ''}`, `▶ ${text}`, text, () => void audio.choose(choice));
    if (id === current) item.setAttribute('aria-current', 'true');
    list.append(h('li', undefined, item));
  }
  return list;
}
