// The wire types of E-FEED-02 as the generated client takes them; FeedEventInputEvent is
// FeedBatchEventName, which the app entry of the shared package does not carry.
import type { FeedEventInputEvent, RecordFeedEventsBody } from '@citizenrun/shared/api';

import type { FeedOrigin } from '@/lib/navigation';

export type FeedEventInput = FeedOrigin & { event: FeedEventInputEvent; value: number | null };
export type QueuedFeedEvent = FeedEventInput & { sessionId: string };
export type FeedEventBatch = { body: RecordFeedEventsBody; taken: readonly QueuedFeedEvent[] };

type BodyEvent = RecordFeedEventsBody['events'][number];

// E-FEED-02: dwell carries its milliseconds; every other event sends no value key.
function bodyEventOf(queued: QueuedFeedEvent): BodyEvent {
  const { snapshotId, position, itemKey, event } = queued;
  return event === 'dwell'
    ? { snapshotId, position, itemKey, event, value: queued.value ?? 0 }
    : { snapshotId, position, itemKey, event };
}

/** The oldest events that fit one request; everything else stays in queue order. */
export function takeBatch(
  queue: readonly QueuedFeedEvent[],
  maxEvents: number,
  maxSnapshots: number,
): { batch: FeedEventBatch | null; rest: QueuedFeedEvent[] } {
  const first = queue[0];
  if (first === undefined) {
    return { batch: null, rest: [] };
  }
  const sessionId = first.sessionId;
  const snapshots = new Set<string>();
  const taken: QueuedFeedEvent[] = [];
  const rest: QueuedFeedEvent[] = [];
  for (const queued of queue) {
    const fits =
      queued.sessionId === sessionId &&
      taken.length < maxEvents &&
      (snapshots.has(queued.snapshotId) || snapshots.size < maxSnapshots);
    if (fits) {
      snapshots.add(queued.snapshotId);
      taken.push(queued);
    } else {
      rest.push(queued);
    }
  }
  if (taken.length === 0) {
    return { batch: null, rest };
  }
  return { batch: { body: { sessionId, events: taken.map(bodyEventOf) }, taken }, rest };
}
