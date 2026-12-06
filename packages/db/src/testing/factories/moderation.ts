import { createHash } from 'node:crypto';
import { newId } from '@citizenrun/shared';
import { marker } from '@citizenrun/shared/testing';
import type { Db } from '../../client.ts';
import {
  bannedIdentities,
  copyrightStrikes,
  legalHolds,
  mediaHashBlocklist,
  moderationFlags,
  removalRequests,
  reports,
  suppressions,
} from '../../schema/moderation.ts';
import type {
  BannedIdentityRow,
  CopyrightStrikeRow,
  LegalHoldRow,
  MediaHashBlockRow,
  ModerationFlagRow,
  NewBannedIdentityRow,
  NewCopyrightStrikeRow,
  NewLegalHoldRow,
  NewMediaHashBlockRow,
  NewModerationFlagRow,
  NewRemovalRequestRow,
  NewReportRow,
  NewSuppressionRow,
  RemovalRequestRow,
  ReportRow,
  SuppressionRow,
} from '../../schema/moderation.ts';
import { idAt } from '../ids.ts';
import { nextSequence } from '../sequence.ts';
import { insertUser } from './accounts.ts';
import { DAY_MS, HOUR_MS, defaultFactoryContext, shiftMs } from './context.ts';
import type { FactoryContext } from './context.ts';
import { insertPerson } from './people.ts';
import { insertComment, insertPost, insertPostMedia } from './social.ts';

// The factories of the reports, moderation and compliance tables (TEST-harness-factories). The
// private fields (a report's note, a removal requester's name and contact) carry the run marker.

/** A user-data row's id: `idAt(createdAt)` when the time is given, otherwise a new id. */
function userRowId(id: string | undefined, createdAt: Date | undefined): string {
  return id ?? (createdAt === undefined ? newId() : idAt(createdAt));
}

/** The lower-case hex SHA-256 of `text`. */
function sha256Hex(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

/**
 * The id of a target made on demand: a post, comment, user, person or post media row with its own
 * factory; any other type names a new id (the target columns have no foreign key).
 */
async function insertTarget(db: Db, targetType: string, ctx: FactoryContext): Promise<string> {
  switch (targetType) {
    case 'post':
      return (await insertPost(db, {}, ctx)).id;
    case 'comment':
      return (await insertComment(db, {}, ctx)).id;
    case 'user':
      return (await insertUser(db, {}, ctx)).id;
    case 'person':
      return (await insertPerson(db)).id;
    case 'post_media':
      return (await insertPostMedia(db, {}, ctx)).id;
    default:
      return newId();
  }
}

const LEGAL_HOLD_DAYS = 365; // T-legal_holds: the insert's expiry
const INTIMATE_IMAGE_DUE_HOURS = 48;
const REMOVAL_DUE_DAYS = 7; // a fixture default; tests of the business-day rule set dueAt

/**
 * An open spam report of a post with the note `Fixture report <marker>`, no context, no address
 * hash, not counted toward a hide; `decided_at` at `ctx.now` when the status is `actioned` or
 * `dismissed`. Without a `reporterId` or a `targetId` the row names new ids; insertReport creates
 * them.
 */
export function makeReport(
  overrides: Partial<NewReportRow> = {},
  ctx: FactoryContext = defaultFactoryContext(),
): NewReportRow {
  const status = overrides.status ?? 'open';
  return {
    reporterId: newId(),
    targetType: 'post',
    targetId: newId(),
    reason: 'spam',
    note: `Fixture report ${marker()}`,
    context: null,
    reporterAddrHash: null,
    countsTowardHide: false,
    status,
    decidedBy: null,
    decidedAt: status === 'actioned' || status === 'dismissed' ? ctx.now : null,
    contextClearedAt: null,
    ...overrides,
    id: userRowId(overrides.id, overrides.createdAt),
  };
}

/** Writes makeReport, creating the reporter and the target when not given; returns the row. */
export async function insertReport(
  db: Db,
  overrides: Partial<NewReportRow> = {},
  ctx: FactoryContext = defaultFactoryContext(),
): Promise<ReportRow> {
  const reporterId =
    overrides.reporterId === undefined ? (await insertUser(db, {}, ctx)).id : overrides.reporterId;
  const targetType = overrides.targetType ?? 'post';
  const targetId = overrides.targetId ?? (await insertTarget(db, targetType, ctx));
  const [row] = await db
    .insert(reports)
    .values(makeReport({ ...overrides, reporterId, targetType, targetId }, ctx))
    .returning();
  if (row === undefined) {
    throw new Error('The reports insert returned no row.');
  }
  return row;
}

/**
 * A keyword hold on a post's caption (`field` null for another target type unless given), no
 * label or reason, not blurred; `resolved_at` at `ctx.now` when a `resolution` is given without
 * it. Without a `targetId` the row names a new id; insertModerationFlag creates the target.
 */
export function makeModerationFlag(
  overrides: Partial<NewModerationFlagRow> = {},
  ctx: FactoryContext = defaultFactoryContext(),
): NewModerationFlagRow {
  const targetType = overrides.targetType ?? 'post';
  const resolution = overrides.resolution ?? null;
  return {
    targetId: newId(),
    field: targetType === 'post' ? 'caption' : null,
    source: 'keyword',
    label: null,
    verdict: 'hold',
    reason: null,
    blurred: false,
    resolvedAt: resolution === null ? null : ctx.now,
    resolvedBy: null,
    resolution,
    ...overrides,
    id: userRowId(overrides.id, overrides.createdAt),
    targetType,
  };
}

/** Writes makeModerationFlag, creating the target when not given; returns the row. */
export async function insertModerationFlag(
  db: Db,
  overrides: Partial<NewModerationFlagRow> = {},
  ctx: FactoryContext = defaultFactoryContext(),
): Promise<ModerationFlagRow> {
  const targetType = overrides.targetType ?? 'post';
  const targetId = overrides.targetId ?? (await insertTarget(db, targetType, ctx));
  const [row] = await db
    .insert(moderationFlags)
    .values(makeModerationFlag({ ...overrides, targetType, targetId }, ctx))
    .returning();
  if (row === undefined) {
    throw new Error('The moderation_flags insert returned no row.');
  }
  return row;
}

/**
 * An active preservation-request hold of a post, expiring 365 days after `ctx.now`, with no
 * snapshot, objects, report or creator; `destroyed_at` at `ctx.now` when the status is
 * `destroyed`. `user_id` is null unless given. Without a `targetId` the row names a new id.
 */
export function makeLegalHold(
  overrides: Partial<NewLegalHoldRow> = {},
  ctx: FactoryContext = defaultFactoryContext(),
): NewLegalHoldRow {
  const status = overrides.status ?? 'active';
  return {
    reason: 'preservation_request',
    status,
    targetType: 'post',
    targetId: newId(),
    userId: null,
    userSnapshot: null,
    objectKeys: [],
    reportRef: null,
    reportedAt: null,
    expiresAt: shiftMs(ctx.now, LEGAL_HOLD_DAYS * DAY_MS),
    createdBy: null,
    destroyedAt: status === 'destroyed' ? ctx.now : null,
    ...overrides,
    id: userRowId(overrides.id, overrides.createdAt),
  };
}

/**
 * Writes makeLegalHold. Without a `targetId` it creates the target; a post made this way also
 * gives `user_id` its author unless `userId` is given.
 */
export async function insertLegalHold(
  db: Db,
  overrides: Partial<NewLegalHoldRow> = {},
  ctx: FactoryContext = defaultFactoryContext(),
): Promise<LegalHoldRow> {
  const targetType = overrides.targetType ?? 'post';
  let { targetId, userId } = overrides;
  if (targetId === undefined) {
    if (targetType === 'post') {
      const post = await insertPost(db, {}, ctx);
      targetId = post.id;
      userId ??= post.authorId;
    } else {
      targetId = await insertTarget(db, targetType, ctx);
    }
  }
  const [row] = await db
    .insert(legalHolds)
    .values(
      makeLegalHold(
        { ...overrides, targetType, targetId, ...(userId === undefined ? {} : { userId }) },
        ctx,
      ),
    )
    .returning();
  if (row === undefined) {
    throw new Error('The legal_holds insert returned no row.');
  }
  return row;
}

/**
 * An open photo removal request from `Fixture Requester <marker>` at
 * `fixture.<marker>@example.test`, received at `ctx.now` and due 7 days later (48 hours for an
 * intimate image), with no target, link, description or statement. `number` comes from the
 * identity column.
 */
export function makeRemovalRequest(
  overrides: Partial<NewRemovalRequestRow> = {},
  ctx: FactoryContext = defaultFactoryContext(),
): NewRemovalRequestRow {
  const kind = overrides.kind ?? 'photo';
  const receivedAt = overrides.receivedAt ?? ctx.now;
  return {
    requesterName: `Fixture Requester ${marker()}`,
    requesterContact: `fixture.${marker()}@example.test`,
    targetUrl: null,
    description: null,
    statement: null,
    targetType: null,
    targetId: null,
    status: 'open',
    dueAt: shiftMs(
      receivedAt,
      kind === 'intimate_image' ? INTIMATE_IMAGE_DUE_HOURS * HOUR_MS : REMOVAL_DUE_DAYS * DAY_MS,
    ),
    hiddenAt: null,
    decidedAt: null,
    decidedBy: null,
    outcomeSentAt: null,
    ...overrides,
    id: userRowId(overrides.id, overrides.createdAt),
    kind,
    receivedAt,
  };
}

/** Writes makeRemovalRequest and returns the stored row, its `number` assigned. */
export async function insertRemovalRequest(
  db: Db,
  overrides: Partial<NewRemovalRequestRow> = {},
  ctx: FactoryContext = defaultFactoryContext(),
): Promise<RemovalRequestRow> {
  const [row] = await db
    .insert(removalRequests)
    .values(makeRemovalRequest(overrides, ctx))
    .returning();
  if (row === undefined) {
    throw new Error('The removal_requests insert returned no row.');
  }
  return row;
}

/** A block-list entry for an intimate image: the SHA-256 of `fixture-hash-<seq>`, no dhash. */
export function makeMediaHashBlock(
  overrides: Partial<NewMediaHashBlockRow> = {},
): NewMediaHashBlockRow {
  const seq = nextSequence();
  return {
    sha256: sha256Hex(`fixture-hash-${String(seq)}`),
    dhash: null,
    reason: 'intimate_image',
    requestId: null,
    addedBy: null,
    ...overrides,
    id: userRowId(overrides.id, overrides.createdAt),
  };
}

/** Writes makeMediaHashBlock(overrides) and returns the stored row. */
export async function insertMediaHashBlock(
  db: Db,
  overrides: Partial<NewMediaHashBlockRow> = {},
): Promise<MediaHashBlockRow> {
  const [row] = await db
    .insert(mediaHashBlocklist)
    .values(makeMediaHashBlock(overrides))
    .returning();
  if (row === undefined) {
    throw new Error('The media_hash_blocklist insert returned no row.');
  }
  return row;
}

/** A whole-row suppression of the person keyed `fixture:people:<seq>` for a photo removal. */
export function makeSuppression(overrides: Partial<NewSuppressionRow> = {}): NewSuppressionRow {
  const seq = nextSequence();
  return {
    targetTable: 'people',
    targetKey: `fixture:people:${String(seq)}`,
    field: '*',
    reason: 'photo_removal',
    requestId: null,
    createdBy: null,
    ...overrides,
    id: userRowId(overrides.id, overrides.createdAt),
  };
}

/** Writes makeSuppression(overrides) and returns the stored row. */
export async function insertSuppression(
  db: Db,
  overrides: Partial<NewSuppressionRow> = {},
): Promise<SuppressionRow> {
  const [row] = await db.insert(suppressions).values(makeSuppression(overrides)).returning();
  if (row === undefined) {
    throw new Error('The suppressions insert returned no row.');
  }
  return row;
}

/**
 * An upheld strike `fixture-notice-<seq>` at `ctx.now`, on no post, not withdrawn. Without a
 * `userId` the row names a new id; insertCopyrightStrike creates the user.
 */
export function makeCopyrightStrike(
  overrides: Partial<NewCopyrightStrikeRow> = {},
  ctx: FactoryContext = defaultFactoryContext(),
): NewCopyrightStrikeRow {
  const seq = nextSequence();
  return {
    userId: newId(),
    postId: null,
    noticeRef: `fixture-notice-${String(seq)}`,
    upheldAt: ctx.now,
    withdrawnAt: null,
    decidedBy: null,
    ...overrides,
    id: userRowId(overrides.id, overrides.createdAt),
  };
}

/** Writes makeCopyrightStrike, creating its user when none is given; returns the row. */
export async function insertCopyrightStrike(
  db: Db,
  overrides: Partial<NewCopyrightStrikeRow> = {},
  ctx: FactoryContext = defaultFactoryContext(),
): Promise<CopyrightStrikeRow> {
  const userId = overrides.userId ?? (await insertUser(db, {}, ctx)).id;
  const [row] = await db
    .insert(copyrightStrikes)
    .values(makeCopyrightStrike({ ...overrides, userId }, ctx))
    .returning();
  if (row === undefined) {
    throw new Error('The copyright_strikes insert returned no row.');
  }
  return row;
}

/** A banned sign-in subject: the SHA-256 of `fixture-identity-<seq>`, banned under the content policy. */
export function makeBannedIdentity(
  overrides: Partial<NewBannedIdentityRow> = {},
): NewBannedIdentityRow {
  const seq = nextSequence();
  return {
    identityHash: sha256Hex(`fixture-identity-${String(seq)}`),
    kind: 'subject',
    reason: 'content_policy',
    ...overrides,
  };
}

/** Writes makeBannedIdentity(overrides) and returns the stored row. */
export async function insertBannedIdentity(
  db: Db,
  overrides: Partial<NewBannedIdentityRow> = {},
): Promise<BannedIdentityRow> {
  const [row] = await db.insert(bannedIdentities).values(makeBannedIdentity(overrides)).returning();
  if (row === undefined) {
    throw new Error('The banned_identities insert returned no row.');
  }
  return row;
}
