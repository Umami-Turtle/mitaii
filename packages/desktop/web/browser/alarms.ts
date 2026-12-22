/**
 * `browser.alarms`, kept by the background page, which runs as long as the app does. As in Firefox,
 * alarms do not outlive the app: whoever needs one makes it at the start.
 *
 * One look at the clock every half minute, not one long timer per alarm: a timer does not count the
 * time the computer slept, and a hidden page's timers may come late.
 */
import { event, type HostEvent } from './event.ts';

export interface Alarm {
  name: string;
  scheduledTime: number;
  periodInMinutes?: number;
}
export interface AlarmInfo {
  when?: number;
  delayInMinutes?: number;
  periodInMinutes?: number;
}
export interface Alarms {
  create(name: string | AlarmInfo, info?: AlarmInfo): Promise<void>;
  get(name?: string): Promise<Alarm | undefined>;
  getAll(): Promise<Alarm[]>;
  clear(name?: string): Promise<boolean>;
  clearAll(): Promise<boolean>;
  onAlarm: HostEvent<[Alarm]>;
}

const MINUTE = 60_000;

export function alarms(lookMs = 30_000): Alarms {
  const set = new Map<string, Alarm>();
  const onAlarm = event<[Alarm]>();
  let timer: ReturnType<typeof setTimeout> | undefined;

  const plan = () => {
    clearTimeout(timer);
    if (!set.size) return;
    const next = Math.min(...[...set.values()].map((a) => a.scheduledTime));
    timer = setTimeout(look, Math.max(0, Math.min(next - Date.now(), lookMs)));
  };
  function look(): void {
    const now = Date.now();
    for (const alarm of [...set.values()]) {
      if (alarm.scheduledTime > now || set.get(alarm.name) !== alarm) continue;
      if (alarm.periodInMinutes) {
        // After a sleep the missed ones fire once, not one after the other.
        const period = alarm.periodInMinutes * MINUTE;
        const missed = Math.floor((now - alarm.scheduledTime) / period);
        set.set(alarm.name, { ...alarm, scheduledTime: alarm.scheduledTime + (missed + 1) * period });
      } else set.delete(alarm.name);
      onAlarm.fire({ ...alarm });
    }
    plan();
  }

  return {
    onAlarm,
    async create(name, info) {
      const [id, about] = typeof name === 'string' ? [name, info ?? {}] : ['', name];
      const delay = about.delayInMinutes ?? about.periodInMinutes ?? 0;
      set.set(id, { name: id, scheduledTime: about.when ?? Date.now() + delay * MINUTE, ...(about.periodInMinutes && { periodInMinutes: about.periodInMinutes }) });
      plan();
    },
    get: async (name = '') => (set.has(name) ? { ...set.get(name)! } : undefined),
    getAll: async () => [...set.values()].map((a) => ({ ...a })),
    async clear(name = '') {
      const had = set.delete(name);
      plan();
      return had;
    },
    async clearAll() {
      const had = set.size > 0;
      set.clear();
      plan();
      return had;
    },
  };
}
