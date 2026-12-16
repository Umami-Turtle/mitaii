import { describe, expect, it } from 'vitest';
import { encryptedInit, installTee, startsInit, startsSegment, trimLog, type SourceOp } from './tee.ts';

const webmInit = () => new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 1, 2, 3, 4]);
const cluster = (n = 100) => {
  const b = new Uint8Array(n);
  b.set([0x1f, 0x43, 0xb6, 0x75]);
  return b;
};
const box = (type: string, n = 16) => {
  const b = new Uint8Array(n);
  b.set([0, 0, 0, n]);
  b.set([...type].map((c) => c.charCodeAt(0)), 4);
  return b;
};
const piece = (n = 100) => new Uint8Array(n).fill(7);

describe('stream pieces', () => {
  it('tells initialisation and media segment starts from pieces in the middle', () => {
    expect(startsInit(webmInit())).toBe(true);
    expect(startsInit(box('ftyp'))).toBe(true);
    expect(startsInit(box('moof'))).toBe(false);
    expect(startsSegment(cluster())).toBe(true);
    expect(startsSegment(box('moof'))).toBe(true);
    expect(startsSegment(box('styp'))).toBe(true);
    expect(startsSegment(piece())).toBe(false);
  });

  it('sees protected streams', () => {
    const init = new Uint8Array(64);
    init.set(box('ftyp'), 0);
    init.set([...'encv'].map((c) => c.charCodeAt(0)), 40);
    expect(encryptedInit(init)).toBe(true);
    expect(encryptedInit(box('ftyp', 64))).toBe(false);
    expect(encryptedInit(new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0, 0x47, 0xe2, 0x90, 1]))).toBe(true);
  });
});

describe('trimLog', () => {
  const append = (data: Uint8Array): SourceOp => ({ op: 'append', data, init: startsInit(data), segment: startsSegment(data) });
  it('drops the oldest whole segments, keeping the settings and the initialisation segment', () => {
    const ops: SourceOp[] = [{ op: 'offset', value: 5 }, append(webmInit()), append(cluster()), append(piece()), { op: 'offset', value: 7 }, append(cluster()), append(piece()), append(cluster())];
    const { ops: kept, bytes } = trimLog(ops, 350);
    expect(kept.map((o) => (o.op === 'append' ? (o.init ? 'init' : o.segment ? 'seg' : 'piece') : `${o.op}`))).toEqual(['offset', 'init', 'seg', 'piece', 'seg']);
    expect((kept[0] as { value: number }).value).toBe(7);
    expect(bytes).toBe(8 + 300);
  });
  it('keeps only the start with no room', () => {
    const ops: SourceOp[] = [append(webmInit()), append(cluster()), append(piece())];
    expect(trimLog(ops, 0).ops.length).toBe(1);
  });
  it('never cuts inside a segment', () => {
    const ops: SourceOp[] = [append(webmInit()), append(cluster()), append(piece()), append(piece())];
    expect(trimLog(ops, 10).ops.length).toBe(4);
  });
});

/** A stand-in for the browser's Media Source Extensions, enough for the hook. */
function fakeWindow() {
  const appended: Uint8Array[] = [];
  class SourceBuffer {
    declare timestampOffset: number;
    declare appendWindowStart: number;
    declare appendWindowEnd: number;
    appendBuffer(data: BufferSource) {
      appended.push(new Uint8Array(data instanceof ArrayBuffer ? data : data.buffer));
    }
    abort() {}
    changeType(_type: string) {}
  }
  // The real ones are accessors on the prototype.
  for (const name of ['timestampOffset', 'appendWindowStart', 'appendWindowEnd'] as const) {
    const store = new WeakMap<object, number>();
    Object.defineProperty(SourceBuffer.prototype, name, { configurable: true, get(this: object) { return store.get(this) ?? (name === 'appendWindowEnd' ? Infinity : 0); }, set(this: object, v: number) { store.set(this, v); } });
  }
  class MediaSource {
    addSourceBuffer(_type: string) {
      return new SourceBuffer();
    }
  }
  let n = 0;
  const URLish = { createObjectURL: (_o: unknown) => `blob:test/${++n}`, revokeObjectURL: (_u: string) => {} };
  const win = { MediaSource, SourceBuffer, URL: URLish } as unknown as Window & typeof globalThis;
  return { win, appended, MediaSource, SourceBuffer };
}

describe('installTee', () => {
  it('keeps the site’s video pieces in order, leaves audio alone, and still feeds the site', () => {
    const { win, appended } = fakeWindow();
    const tee = installTee(win, 1000)!;
    const ms = new win.MediaSource();
    const url = win.URL.createObjectURL(ms);
    const video = ms.addSourceBuffer('video/webm; codecs="vp9"');
    const audio = ms.addSourceBuffer('audio/webm; codecs="opus"');
    video.timestampOffset = 3;
    video.appendBuffer(webmInit());
    video.appendBuffer(cluster());
    audio.appendBuffer(cluster());
    video.abort();
    expect(appended.length).toBe(3);
    const source = tee.sourceFor(url)!;
    expect(source.video.length).toBe(1);
    expect(source.video[0]!.ops.map((o) => o.op)).toEqual(['offset', 'append', 'append', 'abort']);
    // A listener hears what comes next.
    const heard: string[] = [];
    source.video[0]!.listeners.add((o) => heard.push(o.op));
    video.appendBuffer(piece());
    expect(heard).toEqual(['append']);
    tee.uninstall();
  });

  it('keeps only starts when reading ahead is not wanted, and nothing of a protected stream', () => {
    const { win } = fakeWindow();
    const tee = installTee(win, 0)!;
    const ms = new win.MediaSource();
    const url = win.URL.createObjectURL(ms);
    const video = ms.addSourceBuffer('video/mp4');
    video.appendBuffer(box('ftyp', 32));
    video.appendBuffer(box('moof', 64));
    const t = tee.sourceFor(url)!.video[0]!;
    expect(t.ops.length).toBe(1);
    expect(t.seen).toBe(96);
    tee.setKeepBytes(1000);
    const enc = new Uint8Array(64);
    enc.set(box('ftyp'), 0);
    enc.set([...'pssh'].map((c) => c.charCodeAt(0)), 30);
    video.appendBuffer(enc);
    video.appendBuffer(box('moof', 64));
    expect(t.encrypted).toBe(true);
    expect(t.ops.length).toBe(0);
    tee.uninstall();
  });

  it('ignores media sources of its own, and installs once', () => {
    const { win } = fakeWindow();
    const tee = installTee(win)!;
    expect(installTee(win)).toBe(tee);
    const own = new win.MediaSource();
    tee.ignore(own);
    const url = win.URL.createObjectURL(own);
    own.addSourceBuffer('video/mp4').appendBuffer(box('ftyp'));
    expect(tee.sourceFor(url)!.video.length).toBe(0);
    tee.uninstall();
  });
});
