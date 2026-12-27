import { posts } from '@citizenrun/db';
import { ApiError } from '@citizenrun/shared';
import type { CreateShareBody, CreateShareResponse } from '@citizenrun/shared';
import { eq } from 'drizzle-orm';
import type { Deps } from '../../deps.ts';
import type { Viewer } from '../../middleware/session.ts';
import { requireSwitch } from '../moderation/switches.ts';
import { checkClientId } from '../posts/client-id.ts';
import { insertRepostRow, ownView } from '../posts/repost.ts';
import type { RepostWrite } from '../posts/repost.ts';
import { earlierShare } from './earlier-share.ts';
import type { SharedRead } from './load-shared.ts';
import { readShare } from './read-share.ts';

// E-SHR-01 (D-1160): a thing of the app shared to the viewer's followers with a client-generated id. The
// body names a kind and a key and nothing else is believed. The note goes through the gate, the limit
// and the screening of a repost's note. The note and the key are never logged.

export type CreateShareResult = CreateShareResponse & { stored: boolean };

/** The author's repeat of a request that was already answered; 409 for an id that names anything else. */
async function repeated(
  deps: Deps,
  viewerId: string,
  id: string,
  now: Date,
): Promise<CreateShareResult | null> {
  // index: posts primary key
  const [row] = await deps.db
    .select({ authorId: posts.authorId, kind: posts.kind, sharedOfficeId: posts.sharedOfficeId })
    .from(posts)
    .where(eq(posts.id, id));
  if (row === undefined) {
    return null;
  }
  if (row.authorId !== viewerId || (row.kind !== 'share' && row.sharedOfficeId === null)) {
    throw new ApiError('id_conflict');
  }
  return { outcome: 'created', stored: false, post: await ownView(deps, viewerId, id, now) };
}

/** What the row stores; an office keeps the row every client knows (E-POST-09). */
function writeOf(read: SharedRead): RepostWrite {
  const { type, key } = read.thing;
  if (type === 'office') {
    return { kind: 'share', officeId: key };
  }
  if (read.digest === null) {
    throw new Error('A share that may be stored has no digest.');
  }
  return {
    kind: 'thing',
    type,
    key,
    personId: read.personId,
    officeId: read.officeId,
    digest: read.digest,
  };
}

/** E-SHR-01. */
export async function createShare(
  deps: Deps,
  viewer: Viewer,
  body: CreateShareBody,
): Promise<CreateShareResult> {
  const now = deps.clock.now();
  const viewerId = viewer.userId;
  // 1. The id, and a repeat answered before any switch or limit.
  const id = checkClientId(body.id, now);
  const repeat = await repeated(deps, viewerId, id, now);
  if (repeat !== null) {
    return repeat;
  }
  // 2. The switch; the one for all posts is asked with the row.
  await requireSwitch(deps, 'shares_open', 'posting_paused');
  // 3. What the key names now: 404 for a key nobody made, 422 for a thing that may not be shared.
  const read = await readShare(deps, viewerId, { type: body.type, key: body.key }, now);
  if (read === null) {
    throw new ApiError('not_found');
  }
  if (read.refusal !== null) {
    throw new ApiError('shared_item_unavailable');
  }
  // 4. The same thing again: the earlier share for 7 days, then this one in its place.
  const earlier = await earlierShare(deps, viewerId, read.thing, now);
  if (earlier !== null && !earlier.replaceable) {
    const post = await ownView(deps, viewerId, earlier.postId, now);
    return { outcome: 'existing', stored: false, post };
  }
  // 5. The note's gate, the daily limit and the row.
  const stored = await insertRepostRow(deps, viewer, writeOf(read), body.note ?? null, now, {
    id,
    replacesId: earlier?.postId ?? null,
  });
  if (stored === null) {
    // A concurrent share of the same thing came first.
    const raced = await earlierShare(deps, viewerId, read.thing, now);
    if (raced === null) {
      throw new Error('A share that conflicted on insert is gone.');
    }
    const post = await ownView(deps, viewerId, raced.postId, now);
    return { outcome: 'existing', stored: false, post };
  }
  return {
    outcome: earlier === null ? 'created' : 'replaced',
    stored: true,
    post: await ownView(deps, viewerId, stored, now),
  };
}
