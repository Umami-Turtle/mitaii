// Page-world probe for reading ahead (W39): the real hook and engine (lib/ocr/ahead/page.ts), driven
// from the page itself instead of the extension, so a run measures the copy without the recogniser.
// Bundled by ocr-ahead-probe.mjs into a throwaway helper extension (MAIN world, document start).
import { AHEAD_FROM_PAGE, readDetail, sendToPage, type FromPage } from '../../extension/lib/ocr/ahead/bridge.ts';
import { installAheadPage } from '../../extension/lib/ocr/ahead/page.ts';

installAheadPage();

interface Probe {
  events: string[];
  segments: { start: number; end: number; jpeg?: string; times: number }[];
  stats?: unknown;
  opened?: string;
  unavailable?: string;
  failed?: string;
  ahead: number[];
  start(window?: number, rate?: number): string;
  stop(): void;
}

const probe: Probe = {
  events: [],
  segments: [],
  ahead: [],
  start(window = 300, rate = 8) {
    const v = document.querySelector('video');
    if (!v) return 'no video';
    const id = `probe${Date.now()}`;
    let runStart = NaN;
    let runEnd = NaN;
    const covered: { start: number; end: number }[] = [];
    document.addEventListener(AHEAD_FROM_PAGE, (e) => {
      const m = readDetail<FromPage>(e);
      if (!m || m.id !== id) return;
      if (m.type === 'opened') probe.opened = m.mime;
      else if (m.type === 'unavailable') probe.unavailable = m.why;
      else if (m.type === 'engine') {
        const x = m.message;
        if (x.type === 'stats') probe.stats = x.stats;
        else if (x.type === 'failed') probe.failed = `${x.why} ${x.detail ?? ''}`;
        else if (x.type === 'jump') {
          if (Number.isFinite(runStart)) covered.push({ start: runStart, end: runEnd });
          runStart = NaN;
          probe.events.push(`jump at ${v.currentTime.toFixed(1)}`);
        } else if (x.type === 'segment') {
          const s = x.segment;
          if (!Number.isFinite(runStart)) runStart = s.start;
          runEnd = s.end;
          probe.segments.push({ start: s.start, end: s.end, times: s.times.length, ...(s.jpeg ? { jpeg: s.jpeg } : {}) });
          if (s.jpeg) setTimeout(() => sendToPage(document, { type: 'engine', id, message: { type: 'ack' } }), 50);
        }
      }
    });
    sendToPage(document, { type: 'open', id, src: v.currentSrc || v.src, options: { band: 'bottom', rate } });
    const timer = setInterval(() => {
      const spans = [...covered, ...(Number.isFinite(runStart) ? [{ start: runStart, end: Math.max(runStart, runEnd - 2) }] : [])].sort((a, b) => a.start - b.start);
      sendToPage(document, { type: 'engine', id, message: { type: 'state', now: v.currentTime, covered: spans, window } });
      const b = v.buffered;
      let end = v.currentTime;
      for (let i = 0; i < b.length; i++) if (b.start(i) <= v.currentTime + 0.5 && b.end(i) > end) end = b.end(i);
      probe.ahead.push(Math.round((end - v.currentTime) * 10) / 10);
    }, 500);
    probe.stop = () => {
      clearInterval(timer);
      sendToPage(document, { type: 'engine', id, message: { type: 'stop' } });
    };
    return id;
  },
  stop() {},
};
(window as unknown as { __aheadProbe: Probe }).__aheadProbe = probe;
