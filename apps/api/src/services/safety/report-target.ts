import {
  activePeople,
  candidacies,
  comments,
  declarations,
  feedOpen,
  ownPost,
  people,
  postMedia,
  posts,
  users,
  visibleComment,
  visiblePost,
  visibleUser,
} from '@citizenrun/db';
import type { Db, Tx } from '@citizenrun/db';
import { ApiError, assertNever } from '@citizenrun/shared';
import type { ReportInput } from '@citizenrun/shared';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';

// E-SAFE-01 step 1: a report target the reporter may see, by the visibility test of its type
// (03c section 4.6). A target the reporter may not see is answered as missing.

export type ResolvedTarget =
  | {
      type: 'post';
      id: string;
      caption: string | null;
      hasSlides: boolean;
      hasMedia: boolean;
      isLive: true;
    }
  | { type: 'comment'; id: string }
  | { type: 'user'; id: string; hasScreenableBio: boolean }
  | { type: 'person'; id: string }
  | { type: 'declaration'; id: string }
  | { type: 'candidacy'; id: string };

const p = alias(posts, 'p');
const au = alias(users, 'au');
const m = alias(postMedia, 'm');
const c = alias(comments, 'c');
const cu = alias(users, 'cu');
const u = alias(users, 'u');
const pe = alias(people, 'pe');
const d = alias(declarations, 'd');

function notFound(): never {
  throw new ApiError('not_found');
}

/** The reporter's own item: 422 `cannot_report_self`. */
function refuseSelf(ownerId: string | null, reporterId: string): void {
  if (ownerId === reporterId) {
    throw new ApiError('cannot_report_self');
  }
}

async function resolvePost(
  db: Db | Tx,
  reporterId: string,
  targetId: string,
): Promise<ResolvedTarget> {
  // Without the feed nobody is shown a post of somebody else, so there is none to report.
  if (!feedOpen()) {
    return notFound();
  }
  // index: posts primary key; post_media_position_key
  const [row] = await db
    .select({
      id: p.id,
      authorId: p.authorId,
      caption: p.caption,
      hasMedia: sql<boolean>`exists (select 1 from ${postMedia} ${m} where ${m.postId} = ${p.id})`,
      hasSlides: sql<boolean>`exists (select 1 from ${postMedia} ${m} where ${m.postId} = ${p.id} and ${m.slide} is not null)`,
    })
    .from(p)
    .innerJoin(au, eq(au.id, p.authorId))
    .where(and(eq(p.id, targetId), visiblePost(reporterId, p, au)));
  if (row === undefined) {
    return notFound();
  }
  refuseSelf(row.authorId, reporterId);
  const { id, caption, hasSlides, hasMedia } = row;
  return { type: 'post', id, caption, hasSlides, hasMedia, isLive: true };
}

async function resolveComment(
  db: Db | Tx,
  reporterId: string,
  targetId: string,
): Promise<ResolvedTarget> {
  // index: comments primary key
  const [row] = await db
    .select({ id: c.id, authorId: c.authorId })
    .from(c)
    .innerJoin(cu, eq(cu.id, c.authorId))
    .where(
      and(
        eq(c.id, targetId),
        visibleComment(reporterId, c, cu),
        // Without the feed a comment is shown to the author of its post alone.
        feedOpen()
          ? undefined
          : sql`exists (select 1 from ${posts} ${p} where ${p.id} = ${c.postId} and ${ownPost(reporterId, p)})`,
      ),
    );
  if (row === undefined) {
    return notFound();
  }
  refuseSelf(row.authorId, reporterId);
  return { type: 'comment', id: row.id };
}

async function resolveUser(
  db: Db | Tx,
  reporterId: string,
  targetId: string,
): Promise<ResolvedTarget> {
  // index: users_pkey
  const [row] = await db
    .select({
      id: u.id,
      screenable: sql<boolean>`(${u.bio} is not null and not ${u.bioHeld})`,
    })
    .from(u)
    .where(and(eq(u.id, targetId), visibleUser(reporterId, u)));
  if (row === undefined) {
    return notFound();
  }
  refuseSelf(row.id, reporterId);
  return { type: 'user', id: row.id, hasScreenableBio: row.screenable };
}

async function resolvePerson(
  db: Db | Tx,
  reporterId: string,
  targetId: string,
): Promise<ResolvedTarget> {
  // index: people_pkey
  const [row] = await db
    .select({ id: pe.id, claimedBy: pe.claimedBy })
    .from(pe)
    .where(and(eq(pe.id, targetId), activePeople(pe)));
  if (row === undefined) {
    return notFound();
  }
  refuseSelf(row.claimedBy, reporterId);
  return { type: 'person', id: row.id };
}

async function resolveDeclaration(
  db: Db | Tx,
  reporterId: string,
  targetId: string,
): Promise<ResolvedTarget> {
  // index: declarations_pkey
  const [row] = await db
    .select({ id: d.id, userId: d.userId })
    .from(d)
    .where(and(eq(d.id, targetId), eq(d.isPublic, true), isNull(d.endedAt), isNull(d.hiddenAt)));
  if (row === undefined) {
    return notFound();
  }
  refuseSelf(row.userId, reporterId);
  return { type: 'declaration', id: row.id };
}

/** A candidacy exists (03c section 4.6, D-356); no self rule applies to it. */
async function resolveCandidacy(db: Db | Tx, targetId: string): Promise<ResolvedTarget> {
  // index: candidacies_pkey
  const [row] = await db
    .select({ id: candidacies.id })
    .from(candidacies)
    .where(eq(candidacies.id, targetId));
  if (row === undefined) {
    return notFound();
  }
  return { type: 'candidacy', id: row.id };
}

/** The target types of the public items; reports on messages and rooms follow L-report-context. */
export type PublicReportTargetType = Exclude<
  ReportInput['targetType'],
  'message' | 'conversation' | 'room_message' | 'room'
>;

/** Resolves a report target the reporter may see; throws 404 not_found or 422 cannot_report_self. */
export function resolveReportTarget(
  db: Db | Tx,
  reporterId: string,
  input: { targetType: PublicReportTargetType; targetId: string },
): Promise<ResolvedTarget> {
  const { targetType, targetId } = input;
  // ReportInputSchema accepts only the types handled here and those of messages and rooms; any other
  // type is 400 there.
  switch (targetType) {
    case 'post':
      return resolvePost(db, reporterId, targetId);
    case 'comment':
      return resolveComment(db, reporterId, targetId);
    case 'user':
      return resolveUser(db, reporterId, targetId);
    case 'person':
      return resolvePerson(db, reporterId, targetId);
    case 'declaration':
      return resolveDeclaration(db, reporterId, targetId);
    case 'candidacy':
      return resolveCandidacy(db, targetId);
    default:
      return assertNever(targetType);
  }
}
