/** The tapped sound's lead over the video clock (packages/e2e/media.mjs measured it; see `soundLead`). */
import { describe, expect, it } from 'vitest';
import { soundLead } from '../lib/capture/audio-tap.ts';

describe('sound lead', () => {
  it('is the context output and base latency in Chromium', () => {
    expect(soundLead({ outputLatency: 0.24, baseLatency: 0.0107 }, false)).toBeCloseTo(250.7, 1);
  });

  it('is nothing in Firefox, whose captured sound follows its clock', () => {
    expect(soundLead({ outputLatency: 0.25, baseLatency: 0 }, true)).toBe(0);
  });

  it('is nothing without a context or with latencies the browser does not report', () => {
    expect(soundLead(undefined, false)).toBe(0);
    expect(soundLead({} as AudioContext, false)).toBe(0);
    expect(soundLead({ outputLatency: Number.NaN, baseLatency: 5 } as AudioContext, false)).toBe(1000);
  });
});
