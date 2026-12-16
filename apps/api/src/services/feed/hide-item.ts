import { feedEvents, feedHides } from '@citizenrun/db';
import type { HideFeedItemBody } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { flagsOf } from '../../deps.ts';
import type { Platform, Viewer } from '../../middleware/session.ts';
import { nudgeAffinities } from './affinity.ts';
import { loadSnapshotItems, matchesItem, snapshotItemRefKey } from './match-items.ts';

// E-FEED-03: "Not interested" for good. The hide is written first, whatever personalize says and
// even when the snapshot is gone (PC3C-25); only the event row and the nudge need the item.
// Nothing here is logged: no key, position or snapshot id.

/** E-FEED-03 behaviour 1 and 2, in one transaction; the route answers 204. */
export async function hideFeedItem(
  deps: Deps,
  viewer: Viewer,
  body: HideFeedItemBody,
  platform: Platform,
): Promise<void> {
  const eventsOn = await flagsOf(deps).isOn('feed_events_on');
  await deps.db.transaction(async (tx) => {
    // 1. index: feed_hides_pkey
    await tx
      .insert(feedHides)
      .values({ userId: viewer.userId, itemKey: body.itemKey })
      .onConflictDoNothing();

    // 2.
    const items = await loadSnapshotItems(tx, viewer.userId, [body]);
    const matched = items.get(snapshotItemRefKey(body));
    if (matched === undefined || !matchesItem(matched.item, body.itemKey)) {
      return;
    }
    if (eventsOn) {
      await tx.insert(feedEvents).values({
        userId: viewer.userId,
        snapshotId: matched.snapshotId,
        sessionId: null,
        itemKey: body.itemKey,
        cardType: matched.item.type,
        position: body.position,
        event: 'hide',
        value: null,
        explore: matched.item.explore,
        arm: matched.arm,
        modelVersion: matched.modelVersion,
        platform,
      });
    }
    await nudgeAffinities(tx, { id: viewer.userId }, [
      {
        event: 'hide',
        value: null,
        cardType: matched.item.type,
        issueId: matched.item.issue_id,
        officeTypeId: matched.item.office_type_id,
      },
    ]);
  });
}
