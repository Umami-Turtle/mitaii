// Test helper, runs in every frame's page world before the page's own scripts (packages/e2e/drm-spy).
// It only watches: which copy-protection (EME) key systems the page asks for and gets, whether a
// licence arrives, the videos (with their text tracks), subtitle-like requests, whether a video frame
// can be read back through a canvas (protected video often reads as black), and mitaii's overlay.
// Every frame reports to the top frame, which keeps the lot in `window.__e2eDrm`.
(() => {
  if (window.__e2eDrmInstalled) return;
  window.__e2eDrmInstalled = true;
  const keySystems = [];
  const events = [];
  const subtitles = new Set();
  const manifests = new Set();
  const note = (what) => { if (events.length < 60) events.push(`${Math.round(performance.now())}ms ${what}`); };

  const rmksa = Navigator.prototype.requestMediaKeySystemAccess;
  if (rmksa) {
    Navigator.prototype.requestMediaKeySystemAccess = function (keySystem, configs) {
      const entry = { keySystem, robustness: [], result: 'pending' };
      try {
        for (const c of configs ?? []) for (const cap of [...(c.videoCapabilities ?? []), ...(c.audioCapabilities ?? [])]) if (cap.robustness && !entry.robustness.includes(cap.robustness)) entry.robustness.push(cap.robustness);
      } catch { /* odd config */ }
      if (keySystems.length < 40) keySystems.push(entry);
      const p = rmksa.call(this, keySystem, configs);
      p.then(() => { entry.result = 'granted'; }, (e) => { entry.result = `refused: ${e?.name ?? e}`; });
      return p;
    };
  }
  const setMediaKeys = HTMLMediaElement.prototype.setMediaKeys;
  if (setMediaKeys) {
    HTMLMediaElement.prototype.setMediaKeys = function (keys) {
      note(keys ? 'setMediaKeys' : 'setMediaKeys(null)');
      return setMediaKeys.call(this, keys);
    };
  }
  if (window.MediaKeySession) {
    const update = MediaKeySession.prototype.update;
    MediaKeySession.prototype.update = function (response) {
      const p = update.call(this, response);
      p.then(() => note('licence accepted'), (e) => note(`licence refused: ${e?.name}`));
      return p;
    };
    const generate = MediaKeySession.prototype.generateRequest;
    MediaKeySession.prototype.generateRequest = function (type, data) {
      note(`licence requested (${type})`);
      return generate.call(this, type, data);
    };
  }
  addEventListener('encrypted', (e) => note(`encrypted (${e.initDataType})`), true);

  const SUBTITLE = /\.(vtt|webvtt|srt|ass|ssa|ttml|dfxp|stl)(\?|$)|subtitle|caption|texttrack|timedtext|\/text[-_/]|\.xml(\?|$)/i;
  const MANIFEST = /\.(m3u8|mpd|ism\/manifest)(\?|$)|manifest/i;
  try {
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) {
        const u = e.name;
        if (SUBTITLE.test(u) && !/\.(js|css|png|jpe?g|webp|svg|woff2?)(\?|$)/i.test(u) && subtitles.size < 40) subtitles.add(u.slice(0, 200));
        else if (MANIFEST.test(u) && !/\.(js|json|webmanifest)(\?|$)/i.test(u) && manifests.size < 20) manifests.add(u.slice(0, 200));
      }
    }).observe({ type: 'resource', buffered: true });
  } catch { /* no resource timing */ }

  const videos = () => {
    const found = [];
    const walk = (root) => root.querySelectorAll('*').forEach((el) => { if (el.tagName === 'VIDEO') found.push(el); if (el.shadowRoot) walk(el.shadowRoot); });
    walk(document);
    return found;
  };
  const canvas = document.createElement('canvas');
  canvas.width = 32; canvas.height = 18;
  /** What a canvas copy of the video looks like: black, a picture, or refused (cross-origin). */
  const readFrame = (v) => {
    if (v.readyState < 2 || !v.videoWidth) return 'no frame yet';
    try {
      const g = canvas.getContext('2d', { willReadFrequently: true });
      g.drawImage(v, 0, 0, canvas.width, canvas.height);
      const d = g.getImageData(0, 0, canvas.width, canvas.height).data;
      let sum = 0, max = 0;
      for (let i = 0; i < d.length; i += 4) { const y = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]; sum += y; if (y > max) max = y; }
      const mean = sum / (d.length / 4);
      return max < 12 ? `black (max ${Math.round(max)})` : `picture (mean ${Math.round(mean)})`;
    } catch (e) {
      return `unreadable: ${e?.name ?? e}`;
    }
  };
  const overlay = () => {
    const find = (root) => { const hit = root.querySelector('[data-mitaii="overlay"]'); if (hit) return hit; for (const el of root.querySelectorAll('*')) if (el.shadowRoot) { const x = find(el.shadowRoot); if (x) return x; } return null; };
    const host = find(document);
    if (!host) return null;
    const r = host.shadowRoot;
    return { line: r?.querySelector('.line')?.textContent?.slice(0, 100) ?? '', words: r?.querySelectorAll('.word').length ?? 0, message: r?.querySelector('.message:not([hidden])')?.textContent?.slice(0, 160) ?? '' };
  };
  const report = () => ({
    url: location.href.slice(0, 160),
    keySystems,
    events,
    videos: videos().map((v) => {
      const b = v.getBoundingClientRect();
      return {
        w: Math.round(b.width), h: Math.round(b.height), t: Math.round(v.currentTime * 10) / 10, paused: v.paused, readyState: v.readyState,
        protected: !!v.mediaKeys, error: v.error?.code ?? null, src: (v.currentSrc || v.src || '').slice(0, 60), poster: !!v.getAttribute('poster'),
        tracks: [...v.textTracks].map((t) => `${t.kind}:${t.language || '?'}:${t.mode}:${t.cues?.length ?? '-'}`),
        frame: readFrame(v),
      };
    }),
    subtitles: [...subtitles],
    manifests: [...manifests],
    overlay: overlay(),
  });
  window.__e2eDrmNow = report;
  const isTop = window === window.top;
  if (isTop) {
    window.__e2eDrm = { frames: {} };
    addEventListener('message', (e) => { const r = e.data?.__mitaiiE2eDrm; if (r) window.__e2eDrm.frames[r.url] = r; });
  }
  setInterval(() => {
    try {
      const r = report();
      if (isTop) window.__e2eDrm.frames[r.url] = r;
      else window.top.postMessage({ __mitaiiE2eDrm: r }, '*');
    } catch { /* the frame is going away */ }
  }, 2000);
})();
