import {
  activeOffices,
  activePeople,
  feedOpen,
  follows,
  offices,
  ownPost,
  people,
  postTags,
  posts,
  users,
  visiblePost,
  visibleTo,
} from '@citizenrun/db';
import type { Db, Tx } from '@citizenrun/db';
import { ApiError, canTagUser } from '@citizenrun/shared';
import { and, eq, or, sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import type { Deps } from '../../deps.ts';
import type { Viewer } from '../../middleware/session.ts';

// The tags of E-POST-01, and E-POST-06 (L-tag-policy, PC3C-19, CTL-49). The block tests are
// visibleTo; tag_policy applies to user tags only.

export type TagInput = { targetType: 'office' | 'person' | 'user'; targetId: string };

type TagPolicy = 'everyone' | 'following' | 'none';

function isTagPolicy(value: string): value is TagPolicy {
  return value === 'everyone' || value === 'following' || value === 'none';
}

function uuidArray(ids: readonly string[]) {
  return sql`${sql.param([...ids])}::uuid[]`;
}

function idsOf(tags: readonly TagInput[], type: TagInput['targetType']): string[] {
  return [...new Set(tags.filter((tag) => tag.targetType === type).map((tag) => tag.targetId))];
}

async function liveOfficeIds(tx: Db | Tx, ids: readonly string[]): Promise<Set<string>> {
  if (ids.length === 0) {
    return new Set();
  }
  // index: offices primary key
  const rows = await tx
    .select({ id: offices.id })
    .from(offices)
    .where(and(sql`${offices.id} = any(${uuidArray(ids)})`, activeOffices(offices)));
  return new Set(rows.map((row) => row.id));
}

async function livePeople(
  tx: Db | Tx,
  viewerId: string,
  ids: readonly string[],
): Promise<Map<string, { blocked: boolean }>> {
  if (ids.length === 0) {
    return new Map();
  }
  // index: people primary key
  const rows = await tx
    .select({
      id: people.id,
      blocked: sql<boolean>`(${people.claimedBy} is not null and not ${visibleTo(viewerId, people.claimedBy)})`,
    })
    .from(people)
    .where(and(sql`${people.id} = any(${uuidArray(ids)})`, activePeople(people)));
  return new Map(rows.map((row) => [row.id, { blocked: row.blocked }]));
}

type TaggedUser = { status: string; tagPolicy: string; blocked: boolean; followsAuthor: boolean };

async function taggedUsers(
  tx: Db | Tx,
  viewerId: string,
  ids: readonly string[],
): Promise<Map<string, TaggedUser>> {
  if (ids.length === 0) {
    return new Map();
  }
  // index: users primary key; follows primary key
  const rows = await tx
    .select({
      id: users.id,
      status: users.status,
      tagPolicy: users.tagPolicy,
      blocked: sql<boolean>`not ${visibleTo(viewerId, users.id)}`,
      followsAuthor: sql<boolean>`exists (select 1 from ${follows} where ${follows.followerId} = ${users.id} and ${follows.targetType} = 'user' and ${follows.targetId} = ${viewerId})`,
    })
    .from(users)
    .where(sql`${users.id} = any(${uuidArray(ids)})`);
  return new Map(rows.map(({ id, ...rest }) => [id, rest]));
}

/** Checks every tag in request order; the first failure throws 422 tag_target_not_found or tag_not_allowed. */
export async function checkTags(
  tx: Db | Tx,
  viewerId: string,
  tags: readonly TagInput[],
): Promise<void> {
  if (tags.length === 0) {
    return;
  }
  const officeIds = await liveOfficeIds(tx, idsOf(tags, 'office'));
  const personRows = await livePeople(tx, viewerId, idsOf(tags, 'person'));
  const userRows = await taggedUsers(tx, viewerId, idsOf(tags, 'user'));
  for (const tag of tags) {
    switch (tag.targetType) {
      case 'office':
        if (!officeIds.has(tag.targetId)) {
          throw new ApiError('tag_target_not_found');
        }
        break;
      case 'person': {
        const person = personRows.get(tag.targetId);
        if (person === undefined) {
          throw new ApiError('tag_target_not_found');
        }
        // A person's owner who blocks or is blocked by the author; tag_policy never applies here.
        if (person.blocked) {
          throw new ApiError('tag_not_allowed');
        }
        break;
      }
      case 'user': {
        const user = userRows.get(tag.targetId);
        if (user === undefined) {
          throw new ApiError('tag_target_not_found');
        }
        if (!isTagPolicy(user.tagPolicy)) {
          throw new Error('A users row has an unknown tag_policy');
        }
        const allowed = canTagUser({
          blockedEitherWay: user.blocked,
          targetTagPolicy: user.tagPolicy,
          targetFollowsAuthor: user.followsAuthor,
          targetActive: user.status === 'active',
          self: tag.targetId === viewerId,
        });
        if (!allowed) {
          throw new ApiError('tag_not_allowed');
        }
        break;
      }
    }
  }
}

// The viewer's own user tag, and the tags of the person the viewer owns. Tags of unclaimed people
// are left for an admin.
function tagOfViewer(viewerId: string): SQL {
  // index: post_tags primary key; people_one_owner
  return sql`((${postTags.targetType} = 'user' and ${postTags.targetId} = ${viewerId}) or (${postTags.targetType} = 'person' and ${postTags.targetId} = (select ${people.id} from ${people} where ${people.claimedBy} = ${viewerId} and ${people.retiredAt} is null and ${people.mergedInto} is null)))`;
}

/** E-POST-06. Without the feed only a post that tags the viewer, or their own, is there to take a tag from. */
export async function removeMyTag(deps: Deps, viewer: Viewer, postId: string): Promise<void> {
  const viewerId = viewer.userId;
  const tagged = sql`exists (select 1 from ${postTags} where ${postTags.postId} = ${posts.id} and ${tagOfViewer(viewerId)})`;
  // index: posts primary key
  const [post] = await deps.db
    .select({ id: posts.id })
    .from(posts)
    .innerJoin(users, eq(users.id, posts.authorId))
    .where(
      and(
        eq(posts.id, postId),
        or(
          and(visiblePost(viewerId, posts, users), feedOpen() ? undefined : tagged),
          ownPost(viewerId, posts),
        ),
      ),
    );
  if (post === undefined) {
    throw new ApiError('not_found');
  }
  await deps.db.delete(postTags).where(and(eq(postTags.postId, postId), tagOfViewer(viewerId)));
}
