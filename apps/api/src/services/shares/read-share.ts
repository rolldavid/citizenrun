import type { ShareType } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { recordContextReader, resolveRecordContext } from '../records/context.ts';
import { resolveTarget } from '../records/targets.ts';
import { loadShared } from './load-shared.ts';
import type { ShareRef, SharedRead } from './load-shared.ts';

const ASKED = 'asked';

/**
 * What a key names now, for a card about to be shared; null for a key nobody made and for a thing
 * whose page does not show it. A vote is asked of the resolver of the record's own reports as well,
 * so what cannot be opened and reported cannot be shared.
 */
export async function readShare(
  deps: Deps,
  viewerId: string | null,
  asked: { type: ShareType; key: string },
  now: Date,
): Promise<SharedRead | null> {
  const record = await resolveRecordContext(deps, now);
  const read = (
    await loadShared(deps.db, {
      refs: [{ id: ASKED, ...asked, personId: null, digest: null }],
      viewerId,
      now,
      ctx: { media: deps.storage.media, log: deps.logger },
      record: () => Promise.resolve(record),
    })
  ).get(ASKED);
  if (read === undefined || (read.thing.state === 'gone' && read.refusal === null)) {
    return null;
  }
  if (asked.type === 'vote') {
    const target = await resolveTarget(deps.db, record, {
      targetType: 'member_vote',
      targetKey: read.thing.key,
    });
    if (target?.exists !== true || !target.shows) {
      return null;
    }
  }
  return read;
}

/** Whether the thing of a stored share is no longer in the record, so that its share is not shown. */
export async function shareIsGone(deps: Deps, ref: ShareRef): Promise<boolean> {
  const now = deps.clock.now();
  const read = await loadShared(deps.db, {
    refs: [ref],
    viewerId: null,
    now,
    ctx: { media: deps.storage.media, log: deps.logger },
    record: await recordContextReader(deps, now),
  });
  return read.get(ref.id)?.thing.state === 'gone';
}
