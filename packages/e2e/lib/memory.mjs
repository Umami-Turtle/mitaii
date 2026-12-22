// Memory of a running test browser, all its processes together (Linux only): the proportional set
// size (PSS: memory shared between processes counted once), sampled while something runs.
import fs from 'node:fs';

/** The browser's process and everything it started, found by the harness's own ports. */
function browserPids(browserName) {
  const mark = browserName === 'firefox' ? `start-debugger-server ${process.env.E2E_RDP_PORT || 6080}` : `remote-debugging-port=${process.env.E2E_CDP_PORT || 9333}`;
  const all = [];
  for (const pid of fs.readdirSync('/proc').filter((n) => /^\d+$/.test(n))) {
    try {
      const stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
      all.push({ pid, parent: stat.slice(stat.lastIndexOf(')') + 2).split(' ')[1], args: fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').replaceAll('\0', ' ') });
    } catch {
      // gone meanwhile
    }
  }
  const found = new Set(all.filter((p) => p.args.includes(mark)).map((p) => p.pid));
  for (let grew = true; grew; ) {
    grew = false;
    for (const p of all) if (!found.has(p.pid) && found.has(p.parent)) (found.add(p.pid), (grew = true));
  }
  return [...found];
}

/** The browser's memory now, in MB. */
export function browserMemory(browserName) {
  let kb = 0;
  for (const pid of browserPids(browserName)) {
    try {
      kb += Number(/^Pss:\s+(\d+)/m.exec(fs.readFileSync(`/proc/${pid}/smaps_rollup`, 'utf8'))?.[1] ?? 0);
    } catch {
      // gone, or not ours to read
    }
  }
  return kb / 1024;
}

/** Samples the memory until `stop()`, which answers the start and the highest value in MB. */
export function watchMemory(browserName, everyMs = 300) {
  const start = browserMemory(browserName);
  let peak = start;
  const timer = setInterval(() => (peak = Math.max(peak, browserMemory(browserName))), everyMs);
  return () => {
    clearInterval(timer);
    return { start: Math.round(start), peak: Math.round(peak), more: Math.round(peak - start) };
  };
}
