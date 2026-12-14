/**
 * The last few tens of seconds of heard audio, as mono samples stamped with wall-clock time
 * (see `wallNow` in timeline.ts). Only audio heard while the video played is pushed, so a
 * long pause does not push the line being studied out of the buffer.
 */

interface Chunk {
  wallStart: number;
  samples: Float32Array;
}

export class SampleRing {
  private readonly chunks: Chunk[] = [];
  private total = 0;
  private readonly capacity: number;
  /** Chunks this close to the previous one's end are taken as continuing it (callback jitter). */
  private readonly joinMs: number;

  constructor(
    readonly sampleRate: number,
    capacitySeconds = 40,
    joinMs = 40,
  ) {
    this.capacity = Math.round(capacitySeconds * sampleRate);
    this.joinMs = joinMs;
  }

  /** Adds samples whose last one was heard at `wallEnd`. */
  push(samples: Float32Array, wallEnd: number): void {
    if (!samples.length) return;
    let wallStart = wallEnd - (samples.length / this.sampleRate) * 1000;
    const last = this.chunks[this.chunks.length - 1];
    if (last) {
      const lastEnd = this.endOf(last);
      if (Math.abs(wallStart - lastEnd) <= this.joinMs) wallStart = lastEnd;
      else if (wallStart < lastEnd) wallStart = lastEnd; // never overlap the past
    }
    this.chunks.push({ wallStart, samples });
    this.total += samples.length;
    while (this.total - (this.chunks[0]?.samples.length ?? 0) >= this.capacity && this.chunks.length > 1) {
      this.total -= this.chunks.shift()!.samples.length;
    }
  }

  get earliest(): number | undefined {
    return this.chunks[0]?.wallStart;
  }

  get latest(): number | undefined {
    const last = this.chunks[this.chunks.length - 1];
    return last && this.endOf(last);
  }

  /** Samples heard from `wallFrom` to `wallTo`; silence where nothing was buffered. */
  read(wallFrom: number, wallTo: number): { samples: Float32Array; covered: number } {
    const rate = this.sampleRate;
    const length = Math.max(0, Math.round(((wallTo - wallFrom) * rate) / 1000));
    const out = new Float32Array(length);
    let covered = 0;
    for (const chunk of this.chunks) {
      const chunkEnd = this.endOf(chunk);
      if (chunkEnd <= wallFrom || chunk.wallStart >= wallTo) continue;
      const outStart = Math.round(((chunk.wallStart - wallFrom) * rate) / 1000);
      const from = Math.max(0, -outStart);
      const to = Math.min(chunk.samples.length, length - outStart);
      if (to <= from) continue;
      out.set(chunk.samples.subarray(from, to), outStart + from);
      covered += to - from;
    }
    return { samples: out, covered: length ? Math.min(1, covered / length) : 0 };
  }

  clear(): void {
    this.chunks.length = 0;
    this.total = 0;
  }

  private endOf(chunk: Chunk): number {
    return chunk.wallStart + (chunk.samples.length / this.sampleRate) * 1000;
  }
}
