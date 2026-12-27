import { declarations } from '@citizenrun/db';
import type { Tx } from '@citizenrun/db';
import {
  ApiError,
  LIMITS,
  canDeclarePublicly,
  runTapsAllowedPerDay,
  uuidFloor,
} from '@citizenrun/shared';
import { and, eq, gte, isNull, ne, sql } from 'drizzle-orm';

// The three declaration limits counted from `declarations` (CTL-40, CTL-41, D-1161).

const SECOND_MS = 1000;
const WINDOW_MS = 24 * 60 * 60 * SECOND_MS;

/** N9: an account under 7 days old makes at most LIMITS.runTapsPerDayNew (5) declarations in 24 hours. */
export async function checkRunTapLimit(
  tx: Tx,
  viewer: { userId: string; createdAt: Date },
  now: Date,
): Promise<void> {
  const allowed = runTapsAllowedPerDay(viewer.createdAt, now);
  if (allowed === null) {
    return;
  }
  // Withdrawn rows count: the row is kept (PC-53). The uuid floor turns the window into a key range.
  // index: declarations_user
  const [row] = await tx
    .select({
      n: sql<number>`count(*)::int`,
      oldest: sql<Date | null>`min(${declarations.createdAt})`.mapWith(declarations.createdAt),
    })
    .from(declarations)
    .where(
      and(
        eq(declarations.userId, viewer.userId),
        gte(declarations.id, uuidFloor(new Date(now.getTime() - WINDOW_MS))),
      ),
    );
  const n = row?.n ?? 0;
  const oldest = row?.oldest ?? null;
  if (n < allowed || oldest === null) {
    return;
  }
  const waitMs = oldest.getTime() + WINDOW_MS - now.getTime();
  throw new ApiError('daily_limit_reached', {
    retryAfterSeconds: Math.max(1, Math.ceil(waitMs / SECOND_MS)),
  });
}

/**
 * D-1161: a new run starts only while fewer than LIMITS.openRunsAtOnce (3) are open, private and
 * public alike. The caller holds the lock of the account's runs, so the count stands until it commits.
 */
export async function checkOpenRunLimit(tx: Tx, userId: string): Promise<void> {
  // index: declarations_user
  const [row] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(declarations)
    .where(and(eq(declarations.userId, userId), isNull(declarations.endedAt)));
  if ((row?.n ?? 0) >= LIMITS.openRunsAtOnce) {
    throw new ApiError('run_limit_reached');
  }
}

/** Not hidden; not in the account's first 24 hours (N11); fewer than LIMITS.publicDeclarationsAtOnce (3) other open public declarations. */
export async function checkCanGoPublic(
  tx: Tx,
  input: { userId: string; userCreatedAt: Date; declarationId: string; hiddenAt: Date | null },
  now: Date,
): Promise<void> {
  if (input.hiddenAt !== null) {
    throw new ApiError('declaration_hidden');
  }
  if (!canDeclarePublicly(input.userCreatedAt, now)) {
    throw new ApiError('account_too_new');
  }
  // index: declarations_user
  const [row] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(declarations)
    .where(
      and(
        eq(declarations.userId, input.userId),
        eq(declarations.isPublic, true),
        isNull(declarations.endedAt),
        ne(declarations.id, input.declarationId),
      ),
    );
  if ((row?.n ?? 0) >= LIMITS.publicDeclarationsAtOnce) {
    throw new ApiError('public_limit');
  }
}
