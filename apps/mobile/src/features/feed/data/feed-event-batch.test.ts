import { describe, expect, it, vi } from 'vitest';

import { takeBatch } from './feed-event-batch';
import type { QueuedFeedEvent } from './feed-event-batch';

// Fixture ids: version 7 uuids made up for these tests.
const SESSION_A = '01900000-0000-7000-8000-00000000000a';
const SESSION_B = '01900000-0000-7000-8000-00000000000b';
const snapshot = (n: number): string => `01900000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const OFFICE_KEY = 'office:01900000-0000-7000-8000-0000000000f1';

function queued(overrides: Partial<QueuedFeedEvent> = {}): QueuedFeedEvent {
  return {
    snapshotId: snapshot(1),
    position: 0,
    itemKey: OFFICE_KEY,
    event: 'impression',
    value: null,
    sessionId: SESSION_A,
    ...overrides,
  };
}

describe('takeBatch', () => {
  it('gives nothing for an empty queue', () => {
    expect(takeBatch([], 100, 5)).toEqual({ batch: null, rest: [] });
  });

  it('takes at most 100 events', () => {
    const queue = Array.from({ length: 101 }, (_, i) => queued({ position: i }));
    const { batch, rest } = takeBatch(queue, 100, 5);
    expect(batch?.body.events).toHaveLength(100);
    expect(batch?.taken).toEqual(queue.slice(0, 100));
    expect(rest).toEqual([queue[100]]);
  });

  it('takes at most 5 snapshots and keeps the rest in order', () => {
    const queue: QueuedFeedEvent[] = [];
    for (let round = 0; round < 2; round += 1) {
      for (let s = 1; s <= 7; s += 1) {
        queue.push(queued({ snapshotId: snapshot(s), position: round * 10 + s }));
      }
    }
    const { batch, rest } = takeBatch(queue, 100, 5);
    const named = new Set(batch?.body.events.map((event) => event.snapshotId));
    expect([...named]).toEqual([1, 2, 3, 4, 5].map(snapshot));
    expect(batch?.body.events).toHaveLength(10);
    expect(rest.map((event) => [event.snapshotId, event.position])).toEqual([
      [snapshot(6), 6],
      [snapshot(7), 7],
      [snapshot(6), 16],
      [snapshot(7), 17],
    ]);
  });

  it('one session per batch', () => {
    const queue = [
      queued({ position: 1 }),
      queued({ position: 2, sessionId: SESSION_B }),
      queued({ position: 3 }),
      queued({ position: 4, sessionId: SESSION_B }),
    ];
    const { batch, rest } = takeBatch(queue, 100, 5);
    expect(batch?.body.sessionId).toBe(SESSION_A);
    expect(batch?.body.events.map((event) => event.position)).toEqual([1, 3]);
    expect(rest.map((event) => event.position)).toEqual([2, 4]);
    expect(rest.every((event) => event.sessionId === SESSION_B)).toBe(true);
  });

  it('dwell carries value and other events carry no value key', () => {
    const { batch } = takeBatch(
      [
        queued({ event: 'dwell', value: 4200 }),
        queued({ event: 'impression' }),
        queued({ event: 'follow' }),
      ],
      100,
      5,
    );
    const events = batch?.body.events ?? [];
    expect(events[0]).toEqual({
      snapshotId: snapshot(1),
      position: 0,
      itemKey: OFFICE_KEY,
      event: 'dwell',
      value: 4200,
    });
    expect(Object.hasOwn(events[1] ?? {}, 'value')).toBe(false);
    expect(Object.hasOwn(events[2] ?? {}, 'value')).toBe(false);
    expect(Object.hasOwn(events[0] ?? {}, 'sessionId')).toBe(false);
  });

  it('the body parses with RecordFeedEventsBodySchema', async () => {
    // The unit project loads the shared package's Node entry, which carries the schema the API
    // validates with; the app entry the compiler reads here holds its type only.
    const { RecordFeedEventsBodySchema } = await vi.importActual<{
      RecordFeedEventsBodySchema: { safeParse: (body: unknown) => { success: boolean } };
    }>('@citizenrun/shared');
    const queue = Array.from({ length: 130 }, (_, i) =>
      queued({
        snapshotId: snapshot((i % 6) + 1),
        position: i,
        event: i % 3 === 0 ? 'dwell' : i % 3 === 1 ? 'impression' : 'open',
        value: i % 3 === 0 ? i * 100 : null,
      }),
    );
    const { batch } = takeBatch(queue, 100, 5);
    expect(batch?.body.events).toHaveLength(100);
    expect(new Set(batch?.body.events.map((event) => event.snapshotId)).size).toBe(5);
    expect(RecordFeedEventsBodySchema.safeParse(batch?.body).success).toBe(true);
  });
});
