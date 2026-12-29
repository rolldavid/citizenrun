import { feedEvents, feedOpen, feedSeen } from '@citizenrun/db';
import type { NewFeedEventRow } from '@citizenrun/db';
import type { AffinityEvent, FeedEventInput, RecordFeedEventsBody } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { Deps } from '../../deps.ts';
import { flagsOf } from '../../deps.ts';
import type { Platform, Viewer } from '../../middleware/session.ts';
import { nudgeAffinities } from './affinity.ts';
import { loadSnapshotItems, matchesItem, snapshotItemRefKey } from './match-items.ts';
import type { MatchedItem } from './match-items.ts';

// E-FEED-02: stores what happened to feed items with the arm, model version and session of each
// event, marks impressions as seen and nudges the viewer's affinities. An event
// that does not name one of the viewer's live items is dropped and counted, never an error.
// Event values, keys, positions and the session id are never logged.

type Accepted = { input: FeedEventInput; matched: MatchedItem };

function byText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** E-FEED-02 behaviour 1 to 6, in one transaction. */
export async function recordFeedEvents(
  deps: Deps,
  viewer: Viewer,
  body: RecordFeedEventsBody,
  platform: Platform,
): Promise<{ accepted: number; dropped: number }> {
  if (!feedOpen()) {
    // Events of a feed that is gone: taken without an error, so the app does not send them again.
    return { accepted: 0, dropped: body.events.length };
  }
  const eventsOn = await flagsOf(deps).isOn('feed_events_on');
  const accepted = await deps.db.transaction(async (tx) => {
    // 1 and 2.
    const items = await loadSnapshotItems(tx, viewer.userId, body.events);
    const kept: Accepted[] = [];
    for (const input of body.events) {
      const matched = items.get(snapshotItemRefKey(input));
      if (matched !== undefined && matchesItem(matched.item, input.itemKey)) {
        kept.push({ input, matched });
      }
    }

    // 3. With the switch off nothing is written to feed_events (PC3C-24).
    if (eventsOn && kept.length > 0) {
      const rows: NewFeedEventRow[] = kept.map(({ input, matched }) => ({
        userId: viewer.userId,
        snapshotId: matched.snapshotId,
        sessionId: body.sessionId,
        itemKey: input.itemKey,
        cardType: matched.item.type,
        position: input.position,
        event: input.event,
        value: input.value ?? null,
        explore: matched.item.explore,
        arm: matched.arm,
        modelVersion: matched.modelVersion,
        platform,
      }));
      await tx.insert(feedEvents).values(rows);
    }

    // 4. Whatever personalize and the switch say (PC3C-24); keys sorted so two batches
    // of one user lock the same rows in the same order.
    const seen = [
      ...new Set(
        kept.filter(({ input }) => input.event === 'impression').map(({ input }) => input.itemKey),
      ),
    ].sort(byText);
    if (seen.length > 0) {
      await tx
        .insert(feedSeen)
        .values(seen.map((itemKey) => ({ userId: viewer.userId, itemKey })))
        .onConflictDoUpdate({
          target: [feedSeen.userId, feedSeen.itemKey],
          set: { lastShownAt: sql`now()` },
        });
    }

    // 5. Every accepted event but an impression, in batch order, with its item's ids.
    const nudges: AffinityEvent[] = kept
      .filter(({ input }) => input.event !== 'impression')
      .map(({ input, matched }) => ({
        event: input.event,
        value: input.value ?? null,
        cardType: matched.item.type,
        issueId: matched.item.issue_id,
        officeTypeId: matched.item.office_type_id,
      }));
    if (nudges.length > 0) {
      await nudgeAffinities(tx, { id: viewer.userId }, nudges);
    }
    return kept.length;
  });

  // 6.
  return { accepted, dropped: body.events.length - accepted };
}
