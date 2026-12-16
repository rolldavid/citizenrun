// GitHub's concurrency groups, as a deterministic model: one job or run in progress per group, and
// waiting ones held by the group's queue. `single` (the default) keeps one waiting entry and
// cancels it when a newer one arrives; `max` keeps up to 100 in arrival order and cancels only an
// arrival that finds the queue full. Cancelling in progress is never modelled: every pipeline
// group sets `cancel-in-progress: false`.
import type { QueueMode } from './workflow-facts.ts';

/** The most entries a `max` queue holds waiting. */
export const MAX_QUEUE = 100;

export type QueueEvent =
  | {
      readonly kind: 'enqueue';
      readonly id: string;
      readonly group: string;
      readonly queue: QueueMode;
    }
  | { readonly kind: 'finish'; readonly id: string };

export type QueueTrace = {
  /** Each entry as it started, in order. */
  readonly started: readonly string[];
  /** Each entry GitHub cancelled before it started, with the entry whose arrival did it. */
  readonly cancelled: readonly { readonly id: string; readonly by: string }[];
  /** What is in progress and waiting in each group at the end, by group. */
  readonly groups: Readonly<Record<string, { running: string | null; waiting: readonly string[] }>>;
};

/** Plays the events in order. An event about an entry that is not in progress throws. */
export function simulateGroups(events: readonly QueueEvent[]): QueueTrace {
  const running = new Map<string, string | null>();
  const waiting = new Map<string, string[]>();
  const groupOf = new Map<string, string>();
  const started: string[] = [];
  const cancelled: { id: string; by: string }[] = [];
  for (const event of events) {
    if (event.kind === 'enqueue') {
      groupOf.set(event.id, event.group);
      const queue = waiting.get(event.group) ?? [];
      waiting.set(event.group, queue);
      if ((running.get(event.group) ?? null) === null) {
        running.set(event.group, event.id);
        started.push(event.id);
        continue;
      }
      if (event.queue === 'single') {
        for (const replaced of queue.splice(0)) cancelled.push({ id: replaced, by: event.id });
        queue.push(event.id);
      } else if (queue.length >= MAX_QUEUE) {
        cancelled.push({ id: event.id, by: event.id });
      } else {
        queue.push(event.id);
      }
      continue;
    }
    const group = groupOf.get(event.id);
    if (group === undefined || running.get(group) !== event.id) {
      throw new Error(`${event.id} is not in progress`);
    }
    const next = waiting.get(group)?.shift() ?? null;
    running.set(group, next);
    if (next !== null) started.push(next);
  }
  const groups: Record<string, { running: string | null; waiting: readonly string[] }> = {};
  for (const group of [...new Set([...running.keys(), ...waiting.keys()])].sort()) {
    groups[group] = {
      running: running.get(group) ?? null,
      waiting: [...(waiting.get(group) ?? [])],
    };
  }
  return { started, cancelled, groups };
}
