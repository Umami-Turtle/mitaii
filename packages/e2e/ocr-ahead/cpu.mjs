// CPU and memory of the test browser's processes, from /proc (as ocr.mjs measures them).
import fs from 'node:fs';

export function browserProcs(chromium) {
  const procs = [];
  for (const pid of fs.readdirSync('/proc')) {
    if (!/^\d+$/.test(pid)) continue;
    try {
      const cmd = fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0').join(' ').trim();
      const st = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
      const fields = st.slice(st.lastIndexOf(')') + 2).split(' ');
      const statusText = fs.readFileSync(`/proc/${pid}/status`, 'utf8');
      procs.push({ pid: Number(pid), ppid: Number(fields[1]), ticks: Number(fields[11]) + Number(fields[12]), rss: Number(/VmRSS:\s+(\d+)/.exec(statusText)?.[1] ?? 0), cmd });
    } catch { /* gone */ }
  }
  const mark = chromium ? '--remote-debugging-port=9333' : '--start-debugger-server 6080';
  const root = procs.find((p) => !/^(\S*\/)?(sh|timeout|flock)\s/.test(p.cmd) && p.cmd.includes(mark));
  if (!root) return [];
  const tree = [root];
  for (let i = 0; i < tree.length; i++) for (const p of procs) if (p.ppid === tree[i].pid) tree.push(p);
  const kind = (p) => {
    if (p === root) return 'browser';
    const type = /--type=(\S+)/.exec(p.cmd)?.[1];
    if (type) return p.cmd.includes('--extension-process') ? 'extension' : type;
    return p.cmd.split(' ').at(-1) || '?';
  };
  return tree.map((p) => ({ pid: p.pid, kind: kind(p), ticks: p.ticks, rss: p.rss }));
}

/** Starts a CPU measurement; the returned function gives cores used since, in total and by process kind. */
export function cpuMeter(chromium) {
  const before = new Map(browserProcs(chromium).map((p) => [p.pid, p]));
  const started = Date.now();
  return () => {
    const seconds = (Date.now() - started) / 1000;
    const byKind = {};
    let total = 0;
    for (const p of browserProcs(chromium)) {
      const d = p.ticks - (before.get(p.pid)?.ticks ?? 0);
      total += d;
      byKind[p.kind] = (byKind[p.kind] ?? 0) + d;
    }
    const cores = (ticks) => ticks / 100 / seconds;
    return { seconds, total: cores(total), byKind: Object.fromEntries(Object.entries(byKind).filter(([, d]) => d > 0).map(([k, d]) => [k, cores(d)]).sort((a, b) => b[1] - a[1])) };
  };
}
export const pct = (x) => `${(x * 100).toFixed(0)} %`;
export const cpuLine = (m) => `${pct(m.total)} of one core (${Object.entries(m.byKind).slice(0, 4).map(([k, v]) => `${k} ${pct(v)}`).join(', ')})`;
export const memLine = (chromium) => browserProcs(chromium).sort((a, b) => b.rss - a.rss).slice(0, 4).map((p) => `${p.kind} ${Math.round(p.rss / 1024)} MB`).join(', ');
