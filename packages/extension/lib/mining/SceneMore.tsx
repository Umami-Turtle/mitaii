/**
 * W51: what a card's scene shows beyond its sentence, behind a tap, for the review page and the card
 * browser: the whole line when the card shows only the clause around the word (MINE-20), the lines before
 * and after with their sound when kept (MINE-08), and the short clip instead of the still (MINE-09).
 */
import { Button } from '@ui-sdk/react/button';
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from '@ui-sdk/react/collapsible';
import { useEffect, useRef, useState } from 'react';
import type { AudioClip } from '../capture/clip.ts';
import { playClip, type ClipPlayback } from '../capture/player.ts';
import type { StoredClip } from '../capture/store.ts';
import { markedRuns, type Scene } from '../cards.ts';
import { useT } from '../i18n/react.tsx';
import { callModule } from '../modules/types.ts';
import { shownPart } from './trim.ts';
import './mining.css';

function Marked({ text, marks }: { text: string; marks: [number, number][] }) {
  return (
    <>
      {markedRuns(text, marks).map((run, i) => (run.marked ? <mark key={i}>{run.text}</mark> : <span key={i}>{run.text}</span>))}
    </>
  );
}

/** The sentence a card shows: its clause, with "…" where the line goes on (MINE-20). */
export function shownSentence(scene: Pick<Scene, 'sentence' | 'marks' | 'clause'>): { text: string; marks: [number, number][] } {
  const part = shownPart(scene);
  if (!part.trimmed) return { text: part.text, marks: part.marks };
  const lead = part.before ? '… ' : '';
  return { text: `${lead}${part.text}${part.after ? ' …' : ''}`, marks: part.marks.map(([s, e]): [number, number] => [s + lead.length, e + lead.length]) };
}

/** The scene's clip, playing from the line's start (MINE-09). */
export function SceneClip({ scene, fallback }: { scene: Pick<Scene, 'id' | 'hasClip'>; fallback?: string }) {
  const t = useT();
  const [clip, setClip] = useState<StoredClip | null>(null);
  const video = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    setClip(null);
    if (!scene.hasClip) return;
    let alive = true;
    void callModule<StoredClip | null>({ type: 'mining:clip', sceneId: scene.id }).then((c) => alive && setClip(c), () => {});
    return () => {
      alive = false;
    };
  }, [scene.id, scene.hasClip]);
  if (!clip) return fallback ? <img src={fallback} alt="" /> : null;
  return (
    <video
      ref={video}
      className="scene-clip"
      src={clip.data}
      controls
      preload="metadata"
      aria-label={t('mining.scene.clip')}
      onLoadedMetadata={() => {
        if (video.current) video.current.currentTime = clip.lineStartMs / 1000;
      }}
    />
  );
}

export function SceneMore({ scene, lang }: { scene: Scene; lang: string }) {
  const t = useT();
  const [around, setAround] = useState<AudioClip | null>(null);
  const playing = useRef<ClipPlayback | null>(null);
  const trimmed = shownPart(scene).trimmed;
  const lines = scene.around;
  const hasLines = Boolean(lines?.before || lines?.after);
  useEffect(() => {
    setAround(null);
    playing.current?.stop();
    if (!scene.hasAroundAudio) return;
    let alive = true;
    void callModule<AudioClip | null>({ type: 'mining:around', sceneId: scene.id }).then((c) => alive && setAround(c), () => {});
    return () => {
      alive = false;
      playing.current?.stop();
    };
  }, [scene.id, scene.hasAroundAudio]);
  if (!trimmed && !hasLines) return null;
  const play = () => {
    if (!around) return;
    playing.current?.stop();
    // The whole stretch recorded, from the line before to the line after.
    playing.current = playClip(around, { startMs: Math.min(around.clipStartMs, around.lineStartMs), endMs: Math.max(around.clipEndMs, around.lineEndMs) });
  };
  return (
    <div className="scene-more">
      {trimmed && (
        <Collapsible className="scene-more-part">
          <CollapsibleTrigger className="scene-more-trigger">{t('mining.scene.wholeLine')}</CollapsibleTrigger>
          <CollapsiblePanel>
            <p className="sentence whole-line" lang={lang}>
              <Marked text={scene.sentence} marks={scene.marks} />
            </p>
          </CollapsiblePanel>
        </Collapsible>
      )}
      {hasLines && (
        <Collapsible className="scene-more-part">
          <CollapsibleTrigger className="scene-more-trigger">{t('mining.scene.around')}</CollapsibleTrigger>
          <CollapsiblePanel>
            <ol className="around-lines" lang={lang}>
              {lines?.before && <li className="muted">{lines.before}</li>}
              <li>
                <Marked text={scene.sentence} marks={scene.marks} />
              </li>
              {lines?.after && <li className="muted">{lines.after}</li>}
            </ol>
            {around && <Button onClick={play}>{t('mining.scene.playAround')}</Button>}
          </CollapsiblePanel>
        </Collapsible>
      )}
    </div>
  );
}
