import { posts } from '@citizenrun/db';
import { ApiError } from '@citizenrun/shared';
import type { CreateShareBody, CreateShareResponse, SharedThing } from '@citizenrun/shared';
import { eq } from 'drizzle-orm';
import type { Deps } from '../../deps.ts';
import type { Viewer } from '../../middleware/session.ts';
import { normalizeSocialText } from '../moderation/normalize-text.ts';
import { requireFeedOpen, requireSwitch } from '../moderation/switches.ts';
import { checkClientId } from '../posts/client-id.ts';
import { insertRepostRow, ownView } from '../posts/repost.ts';
import type { RepostWrite } from '../posts/repost.ts';
import { earlierShare } from './earlier-share.ts';
import type { EarlierShare } from './earlier-share.ts';
import type { SharedRead } from './load-shared.ts';
import { readShare } from './read-share.ts';

// E-SHR-01 (D-1160): a thing of the app shared to the viewer's followers with a client-generated id. The
// body names a kind and a key and nothing else is believed. The note goes through the gate, the limit
// and the screening of a repost's note. The note and the key are never logged.

export type CreateShareResult = CreateShareResponse & { stored: boolean };

/** Whether the body names the thing this share is about, under any key it has had. */
async function sameThing(
  deps: Deps,
  viewerId: string,
  body: CreateShareBody,
  shared: SharedThing | null,
  now: Date,
): Promise<boolean> {
  if (shared === null || shared.type !== body.type) {
    return false;
  }
  if (shared.key === body.key) {
    return true;
  }
  const read = await readShare(deps, viewerId, { type: body.type, key: body.key }, now);
  return read?.thing.key === shared.key;
}

/**
 * The author's repeat of a request that was already answered: `existing` when it brings other words,
 * so that they are not taken for stored. 409 for an id that names anything else.
 */
async function repeated(
  deps: Deps,
  viewerId: string,
  id: string,
  body: CreateShareBody,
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
  if (row.authorId !== viewerId) {
    // Without the feed the answer is that of a free id: none tells that a post has this one.
    requireFeedOpen('posting_paused');
  }
  if (row.authorId !== viewerId || (row.kind !== 'share' && row.sharedOfficeId === null)) {
    throw new ApiError('id_conflict');
  }
  const post = await ownView(deps, viewerId, id, now);
  if (!(await sameThing(deps, viewerId, body, post.shared ?? null, now))) {
    throw new ApiError('id_conflict');
  }
  const words = normalizeSocialText(body.note ?? null);
  return {
    outcome: words === post.caption ? 'created' : 'existing',
    replaceable: false,
    stored: false,
    post,
  };
}

/** The earlier share as it stands; nothing is stored or taken away. */
async function existing(
  deps: Deps,
  viewerId: string,
  earlier: EarlierShare,
  now: Date,
): Promise<CreateShareResult> {
  return {
    outcome: 'existing',
    replaceable: earlier.replaceable,
    stored: false,
    post: await ownView(deps, viewerId, earlier.postId, now),
  };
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
  const repeat = await repeated(deps, viewerId, id, body, now);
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
  // 4. The same thing again: the earlier share stands, unless it is older than 7 days and the person
  //    was shown it and chose to replace it. Any other id is refused, whatever it names.
  const earlier = await earlierShare(deps, viewerId, read.thing, now);
  if (earlier?.postId === id) {
    // This very request, sent twice at once and stored a moment ago.
    const twice = await repeated(deps, viewerId, id, body, now);
    if (twice !== null) {
      return twice;
    }
  }
  const replaces = body.replaces ?? null;
  if (replaces !== null && replaces !== earlier?.postId) {
    throw new ApiError('invalid_request', { fields: { replaces: 'not_allowed' } });
  }
  if (earlier !== null && (replaces === null || !earlier.replaceable)) {
    return existing(deps, viewerId, earlier, now);
  }
  // 5. The note's gate, the daily limit and the row.
  let stored: string | null;
  try {
    stored = await insertRepostRow(deps, viewer, writeOf(read), body.note ?? null, now, {
      id,
      replacesId: earlier?.postId ?? null,
    });
  } catch (error) {
    // This very request may have come twice at once and its twin have taken the day's last place.
    if (error instanceof ApiError && error.code === 'daily_limit_reached') {
      const twin = await repeated(deps, viewerId, id, body, now);
      if (twin !== null) {
        return twin;
      }
    }
    throw error;
  }
  if (stored === null) {
    // The same request came twice at once, or the id was taken meanwhile for something else (409); or
    // another request shared the same thing first.
    const twice = await repeated(deps, viewerId, id, body, now);
    if (twice !== null) {
      return twice;
    }
    const raced = await earlierShare(deps, viewerId, read.thing, now);
    if (raced === null) {
      throw new Error('A share that conflicted on insert is gone.');
    }
    return existing(deps, viewerId, raced, now);
  }
  return {
    outcome: earlier === null ? 'created' : 'replaced',
    replaceable: false,
    stored: true,
    post: await ownView(deps, viewerId, stored, now),
  };
}
