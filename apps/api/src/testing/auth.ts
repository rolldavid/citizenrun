import { sessions } from '@citizenrun/db';
import type { Db, UserRow } from '@citizenrun/db';
import { insertUser } from '@citizenrun/db/testing';
import type { Confirms } from '@citizenrun/shared';
import { sha256Hex } from '@citizenrun/shared/crypto';
import { eq } from 'drizzle-orm';
import { WAY_OF_LONG_AGO, insertSession } from './factories.ts';
import type { TestAuth } from './request.ts';

// The fixture admin address of the test environment's ADMIN_EMAILS.
const FIXTURE_ADMIN_EMAIL = 'admin@example.test';

/**
 * Creates a sessions row for `user` (platform `ios` for bearer, `web` for cookie) and returns the
 * raw token as bearer or cookie auth. Only the token's SHA-256 is stored; no sign-in route runs.
 */
export async function signIn(
  db: Db,
  user: { id: string },
  kind: 'bearer' | 'cookie',
  options: { authenticatedAt?: Date; expiresAt?: Date; lastSeenAt?: Date | null } = {},
): Promise<TestAuth> {
  const { token } = await insertSession(db, {
    userId: user.id,
    platform: kind === 'bearer' ? 'ios' : 'web',
    ...(options.authenticatedAt === undefined ? {} : { authenticatedAt: options.authenticatedAt }),
    ...(options.expiresAt === undefined ? {} : { expiresAt: options.expiresAt }),
    ...(options.lastSeenAt === undefined ? {} : { lastSeenAt: options.lastSeenAt }),
  });
  return { kind, token };
}

/** The id of the session `auth` carries: a limit of a session has it in its key. */
export async function sessionIdOf(db: Db, auth: TestAuth): Promise<string> {
  const [row] = await db
    .select({ id: sessions.id })
    .from(sessions)
    .where(eq(sessions.tokenHash, sha256Hex(auth.token)));
  if (row === undefined) {
    throw new Error('The session is gone.');
  }
  return row.id;
}

/** Makes the sign-in of `auth` one that was made for `confirms`, with a way as old as `waySince`. */
export async function confirmAs(
  db: Db,
  auth: TestAuth,
  confirms: Confirms,
  waySince: Date = WAY_OF_LONG_AGO,
): Promise<TestAuth> {
  await db
    .update(sessions)
    .set({ confirms, waySince })
    .where(eq(sessions.tokenHash, sha256Hex(auth.token)));
  return auth;
}

/**
 * Inserts the admin user (role `admin`, `admin@example.test` with its verified email identity) and
 * signs it in, freshly unless `authenticatedAt` is given. One call per test: the address is unique.
 */
export async function signInAdmin(
  db: Db,
  kind: 'bearer' | 'cookie',
  options: { authenticatedAt?: Date } = {},
): Promise<{ user: UserRow; auth: TestAuth }> {
  // insertUser writes the verified `email` identity for the address in the same transaction.
  const user = await insertUser(db, { role: 'admin', email: FIXTURE_ADMIN_EMAIL });
  const auth = await signIn(db, user, kind, options);
  return { user, auth };
}
