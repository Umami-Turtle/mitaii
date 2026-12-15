// @vitest-environment jsdom
import './setup-dom.ts';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { AudioClip } from '../lib/capture/clip.ts';
import { adjustRange } from '../lib/capture/clip.ts';
import { ClipAdjust } from '../entrypoints/review/ClipAdjust.tsx';

const clip: AudioClip = { data: 'data:audio/ogg;base64,', mime: 'audio/ogg', durationMs: 5200, clipStartMs: 1000, clipEndMs: 4200, lineStartMs: 1200, lineEndMs: 4000, speech: true, gainDb: 0, loudness: -20, playbackRate: 1, origin: 'element' };

/** The review page's part: it keeps the clip and saves each change. */
function Holder({ save }: { save: (start: number, end: number) => Promise<boolean> }) {
  const [c, setC] = useState(clip);
  return (
    <ClipAdjust
      clip={c}
      onAdjust={async (start, end) => {
        if (!(await save(start, end))) return undefined;
        const next = { ...c, ...adjustRange(c, start, end) };
        setC(next);
        return next;
      }}
    />
  );
}

describe('adjusting a card’s sound afterwards (MINE-04)', () => {
  it('moves the start and the end by 200 ms, saves each change and says what plays', async () => {
    const save = vi.fn(async () => true);
    render(<Holder save={save} />);
    expect(screen.getByRole('group', { name: 'Adjust the sound' })).toBeTruthy();
    expect(screen.getByRole('status').textContent).toBe('Plays 1.0 s to 4.2 s of the 5.2 s recorded.');
    await userEvent.click(screen.getByRole('button', { name: 'Start earlier' }));
    expect(save).toHaveBeenLastCalledWith(800, 4200);
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('Saved. Plays 0.8 s to 4.2 s of the 5.2 s recorded.'));
    await userEvent.click(screen.getByRole('button', { name: 'End later' }));
    expect(save).toHaveBeenLastCalledWith(800, 4400);
    await userEvent.click(screen.getByRole('button', { name: 'End earlier' }));
    expect(save).toHaveBeenLastCalledWith(800, 4200);
    await userEvent.click(screen.getByRole('button', { name: 'Start later' }));
    expect(save).toHaveBeenLastCalledWith(1000, 4200);
  });

  it('stops at the ends of the recording, keeping the button focusable', async () => {
    const save = vi.fn(async () => true);
    render(<Holder save={save} />);
    const earlier = screen.getByRole('button', { name: 'Start earlier' });
    for (let i = 0; i < 5; i++) await userEvent.click(earlier);
    expect(save).toHaveBeenLastCalledWith(0, 4200);
    await waitFor(() => expect(earlier.getAttribute('aria-disabled') === 'true' || (earlier as HTMLButtonElement).disabled).toBe(true));
    earlier.focus();
    expect(document.activeElement).toBe(earlier);
    const calls = save.mock.calls.length;
    await userEvent.click(earlier);
    expect(save.mock.calls.length).toBe(calls);
  });

  it('says so when the change could not be saved', async () => {
    render(<Holder save={async () => false} />);
    await userEvent.click(screen.getByRole('button', { name: 'End later' }));
    expect((await screen.findByText('The change could not be saved.')).className).toContain('error');
  });
});
