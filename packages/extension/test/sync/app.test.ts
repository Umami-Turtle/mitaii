// PLAT-05, PLAT-07 (W84): the mitaii app as a place, over a port that answers as the app's program does
// (packages/desktop/src-tauri/src/bridge.rs has the real one's tests; packages/e2e/wave14-bridge.mjs both together).
import { describe, expect, it, vi } from 'vitest';

vi.mock('wxt/browser', () => ({ browser: { runtime: {} } }));
import { appRemote, PIECE, type AppPort } from '../../lib/sync/app.ts';

function program({ protocol = 1, full = false } = {}) {
  const files = new Map<string, Uint8Array>();
  const parts = new Map<string, number[]>();
  const state = { starts: 0, open: 0, sent: 0, largest: 0 };
  let hang: (() => void) | undefined;
  const connect = (): AppPort => {
    state.starts++;
    state.open++;
    const heard: ((m: unknown) => void)[] = [];
    const gone: (() => void)[] = [];
    hang = () => gone.forEach((g) => g());
    return {
      onMessage: { addListener: (l) => heard.push(l) },
      onDisconnect: { addListener: (l) => gone.push(l) },
      disconnect: () => void state.open--,
      postMessage(message) {
        const m = message as { id: number; op: string; name: string; dir: string; from: number; size: number; bytes: string; part: string; create?: boolean };
        state.sent++;
        const act = (): object => {
          if (m.op === 'hello') return { ok: { protocol } };
          if (m.op === 'list') return { ok: [...files].filter(([n]) => n.startsWith(`${m.dir}/`)).map(([name, b]) => ({ name, size: b.length })) };
          if (m.op === 'get') {
            const file = files.get(m.name);
            return { ok: file ? { size: file.length, bytes: Buffer.from(file.subarray(m.from, m.from + PIECE)).toString('base64') } : null };
          }
          if (m.op === 'remove') return files.delete(m.name), { ok: null };
          if (full) return { error: 'full', message: 'no space' };
          const got = m.from ? parts.get(m.part)! : [];
          for (const b of Buffer.from(m.bytes, 'base64')) got.push(b);
          parts.set(m.part, got);
          if (got.length < m.size) return { ok: true };
          if (m.create && files.has(m.name)) return { ok: false };
          files.set(m.name, Uint8Array.from(got));
          return { ok: true };
        };
        const answer = JSON.stringify({ ...act(), id: m.id });
        state.largest = Math.max(state.largest, answer.length, JSON.stringify(m).length);
        queueMicrotask(() => heard.forEach((l) => l(JSON.parse(answer))));
      },
    };
  };
  return { files, state, connect, hang: () => hang?.() };
}

describe('the app as a place', () => {
  it('keeps files, in pieces a browser lets through', async () => {
    const app = program();
    const remote = appRemote(app.connect);
    const big = Uint8Array.from({ length: PIECE * 2 + 5 }, (_, i) => i % 251);
    expect(await remote.get('ops/a.mts')).toBeUndefined();
    expect(await remote.put('ops/a.mts', big)).toBe(true);
    expect(await remote.get('ops/a.mts')).toEqual(big);
    expect(await remote.put('ops/empty.mts', new Uint8Array())).toBe(true);
    expect(await remote.get('ops/empty.mts')).toEqual(new Uint8Array());
    expect(await remote.list('ops')).toEqual([{ name: 'ops/a.mts', size: big.length }, { name: 'ops/empty.mts', size: 0 }]);
    await remote.remove('ops/a.mts');
    expect(await remote.list('ops')).toHaveLength(1);
    expect(app.state.largest).toBeLessThan(1_000_000);
    expect(app.state.starts).toBe(1);
  });

  it('says when another was first', async () => {
    const remote = appRemote(program().connect);
    expect(await remote.put('mitaii-sync.json', Uint8Array.of(1), { create: true })).toBe(true);
    expect(await remote.put('mitaii-sync.json', Uint8Array.of(2), { create: true })).toBe(false);
    expect(await remote.get('mitaii-sync.json')).toEqual(Uint8Array.of(1));
  });

  it('lets the program end when nothing is asked, and starts it again', async () => {
    const app = program();
    const remote = appRemote(app.connect, 10);
    await remote.list('ops');
    await vi.waitFor(() => expect(app.state.open).toBe(0));
    await remote.list('ops');
    expect(app.state.starts).toBe(2);
  });

  it('names what went wrong: no app, no answer, a full disk, another version', async () => {
    const none = appRemote(() => {
      const gone: (() => void)[] = [];
      return { onMessage: { addListener: () => {} }, onDisconnect: { addListener: (l) => gone.push(l) }, disconnect: () => {}, postMessage: () => queueMicrotask(() => gone.forEach((g) => g())) };
    });
    await expect(none.list('ops')).rejects.toMatchObject({ kind: 'app' });
    await expect(none.list('ops')).rejects.toMatchObject({ kind: 'app' });
    await expect(appRemote(() => { throw new Error('no permission'); }).list('ops')).rejects.toMatchObject({ kind: 'app' });
    await expect(appRemote(program({ full: true }).connect).put('a', Uint8Array.of(1))).rejects.toMatchObject({ kind: 'full' });
    await expect(appRemote(program({ protocol: 2 }).connect).list('ops')).rejects.toMatchObject({ kind: 'newer' });
    const app = program();
    const remote = appRemote(app.connect);
    await remote.list('ops');
    app.hang();
    expect(await remote.list('ops')).toEqual([]);
    expect(app.state.starts).toBe(2);
  });
});
