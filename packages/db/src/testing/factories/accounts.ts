import { createHash, randomBytes } from 'node:crypto';
import { LEGAL_VERSIONS, newId, WAY_IN_WAIT_MS } from '@citizenrun/shared';
import { exportKey } from '@citizenrun/shared/storage';
import { marker } from '@citizenrun/shared/testing';
import { asc, eq } from 'drizzle-orm';
import type { Db } from '../../client.ts';
import {
  authIdentities,
  dataExports,
  pushTokens,
  passkeys,
  restoreCredentials,
  waitingWaysIn,
  sessions,
  userConsents,
  userIssues,
  users,
} from '../../schema/accounts.ts';
import type {
  DataExportRow,
  NewDataExportRow,
  NewPasskeyRow,
  NewWaitingWayInRow,
  WaitingWayInRow,
  NewPushTokenRow,
  NewRestoreCredentialRow,
  NewUserConsentRow,
  NewUserRow,
  PasskeyRow,
  PushTokenRow,
  RestoreCredentialRow,
  SessionRow,
  UserConsentRow,
  UserIssueRow,
  UserRow,
} from '../../schema/accounts.ts';
import { issues } from '../../schema/reference.ts';
import { idAt } from '../ids.ts';
import { nextSequence } from '../sequence.ts';
import { DAY_MS, HOUR_MS, SECOND_MS, defaultFactoryContext, shiftMs } from './context.ts';
import type { FactoryContext } from './context.ts';

/** The overrides of the User factory: any column, and `newAccount` for an account one day old. */
export type UserOverrides = Partial<NewUserRow> & { newAccount?: boolean };

/**
 * A complete, finished `users` row: handle `test_<seq>`, an `@example.test` email holding the run
 * marker, an age record with no store signal, onboarding done 50 seconds after sign-up, created 30
 * days (or, with `newAccount`, 1 day) before `ctx.now`.
 */
export function makeUser(
  overrides: UserOverrides = {},
  ctx: FactoryContext = defaultFactoryContext(),
): NewUserRow {
  const { newAccount = false, ...columns } = overrides;
  const seq = nextSequence();
  const createdAt = columns.createdAt ?? shiftMs(ctx.now, -(newAccount ? 1 : 30) * DAY_MS);
  return {
    id: columns.createdAt === undefined ? newId() : idAt(columns.createdAt),
    handle: `test_${String(seq)}`,
    name: `Test User ${String(seq)}`,
    email: `test_${String(seq)}.${marker()}@example.test`,
    status: 'active',
    role: 'user',
    ageMethod: 'none',
    ageResult: null,
    ageSourceTier: null,
    ageCheckedAt: createdAt,
    onboardingStep: 'done',
    onboardedAt: shiftMs(createdAt, 50 * SECOND_MS),
    ...columns,
    createdAt,
  };
}

/**
 * Writes makeUser(overrides) and, in the same transaction, its verified `email` identity (subject
 * the lower-case email); with `email: null` no identity is written. Returns the stored user.
 */
export async function insertUser(
  db: Db,
  overrides: UserOverrides = {},
  ctx: FactoryContext = defaultFactoryContext(),
): Promise<UserRow> {
  const values = makeUser(overrides, ctx);
  return db.transaction(async (tx) => {
    const [row] = await tx.insert(users).values(values).returning();
    if (row === undefined) {
      throw new Error('The users insert returned no row.');
    }
    if (row.email !== null) {
      await tx.insert(authIdentities).values({
        userId: row.id,
        provider: 'email',
        subject: row.email.toLowerCase(),
        email: row.email,
        emailVerified: true,
        createdAt: row.createdAt,
        agesFrom: row.createdAt,
      });
    }
    return row;
  });
}

/** A consent kind: a key of LEGAL_VERSIONS. */
export type ConsentKindKey = keyof typeof LEGAL_VERSIONS;

const CONSENT_KINDS: readonly ConsentKindKey[] = ['terms', 'content_policy', 'privacy_policy'];

/** The overrides of the Consent factory; `userId` is required. */
export type ConsentOverrides = Partial<NewUserConsentRow> & { userId: string };

/** A granted `terms` consent from iOS at its current LEGAL_VERSIONS value, unless overridden. */
export function makeConsent(overrides: ConsentOverrides): NewUserConsentRow {
  const kind = overrides.kind ?? 'terms';
  const version = overrides.version ?? (isConsentKind(kind) ? LEGAL_VERSIONS[kind] : undefined);
  if (version === undefined) {
    throw new RangeError('A consent of an unknown kind needs an explicit version.');
  }
  return {
    id: overrides.createdAt === undefined ? newId() : idAt(overrides.createdAt),
    granted: true,
    platform: 'ios',
    ...overrides,
    kind,
    version,
  };
}

function isConsentKind(kind: string): kind is ConsentKindKey {
  return Object.hasOwn(LEGAL_VERSIONS, kind);
}

/** Writes makeConsent(overrides) and returns the stored row. */
export async function insertConsent(db: Db, overrides: ConsentOverrides): Promise<UserConsentRow> {
  const [row] = await db.insert(userConsents).values(makeConsent(overrides)).returning();
  if (row === undefined) {
    throw new Error('The user_consents insert returned no row.');
  }
  return row;
}

/**
 * Writes the three consents of sign-up (`terms`, `content_policy`, `privacy_policy`), each
 * granted at its LEGAL_VERSIONS value unless `versions` gives another.
 */
export async function insertConsents(
  db: Db,
  userId: string,
  versions: Partial<Record<ConsentKindKey, string>> = {},
): Promise<UserConsentRow[]> {
  const rows: UserConsentRow[] = [];
  for (const kind of CONSENT_KINDS) {
    rows.push(
      await insertConsent(db, { userId, kind, version: versions[kind] ?? LEGAL_VERSIONS[kind] }),
    );
  }
  return rows;
}

/** One issue pick of setUserIssues. */
export type IssuePick = { issueId: string; starred?: boolean };

/**
 * Replaces the user's issue picks with `picks` in one transaction; by default the first three
 * issues by `sort`, none starred. Returns the stored rows.
 */
export async function setUserIssues(
  db: Db,
  userId: string,
  picks?: readonly IssuePick[],
): Promise<UserIssueRow[]> {
  return db.transaction(async (tx) => {
    const chosen: readonly IssuePick[] =
      picks ??
      (await tx.select({ issueId: issues.id }).from(issues).orderBy(asc(issues.sort)).limit(3));
    await tx.delete(userIssues).where(eq(userIssues.userId, userId));
    if (chosen.length === 0) {
      return [];
    }
    return tx
      .insert(userIssues)
      .values(
        chosen.map((pick) => ({
          userId,
          issueId: pick.issueId,
          starred: pick.starred ?? false,
        })),
      )
      .returning();
  });
}

/**
 * A `data_exports` row, `queued` unless the overrides give a status. A `ready` export gets the
 * key of L-object-keys, `ready_at` = `ctx.now` and `expires_at` 24 hours later, unless given.
 * Without a `userId` the row names a fresh id; insertDataExport then creates that user.
 */
export function makeDataExport(
  overrides: Partial<NewDataExportRow> = {},
  ctx: FactoryContext = defaultFactoryContext(),
): NewDataExportRow {
  const id =
    overrides.id ?? (overrides.createdAt === undefined ? newId() : idAt(overrides.createdAt));
  const userId = overrides.userId ?? newId();
  const status = overrides.status ?? 'queued';
  if (status !== 'ready') {
    return { ...overrides, id, userId, status };
  }
  const readyAt = overrides.readyAt ?? ctx.now;
  return {
    objectKey: exportKey(userId, id),
    expiresAt: shiftMs(readyAt, 24 * HOUR_MS),
    ...overrides,
    id,
    userId,
    status,
    readyAt,
  };
}

/** Writes makeDataExport(overrides), creating its user when none is given; returns the stored row. */
export async function insertDataExport(
  db: Db,
  overrides: Partial<NewDataExportRow> = {},
  ctx: FactoryContext = defaultFactoryContext(),
): Promise<DataExportRow> {
  const userId = overrides.userId ?? (await insertUser(db, {}, ctx)).id;
  const [row] = await db
    .insert(dataExports)
    .values(makeDataExport({ ...overrides, userId }, ctx))
    .returning();
  if (row === undefined) {
    throw new Error('The data_exports insert returned no row.');
  }
  return row;
}

/** What insertSessionRow takes: the user, and the platform and times when not the defaults. */
export type SessionRowInput = {
  userId: string;
  platform?: 'ios' | 'android' | 'web';
  expiresAt?: Date;
  createdAt?: Date;
};

/**
 * Writes a `sessions` row for a parent: an `ios` session signed in at `ctx.now` (or the given
 * `createdAt`) that expires 90 days after `ctx.now`, its hash that of 32 random bytes. The token
 * itself is never kept or returned; a test that signs in uses the API's own session factory.
 */
export async function insertSessionRow(
  db: Db,
  input: SessionRowInput,
  ctx: FactoryContext = defaultFactoryContext(),
): Promise<SessionRow> {
  const createdAt = input.createdAt ?? ctx.now;
  const [row] = await db
    .insert(sessions)
    .values({
      id: newId(),
      userId: input.userId,
      tokenHash: createHash('sha256').update(randomBytes(32)).digest('hex'),
      platform: input.platform ?? 'ios',
      authenticatedAt: createdAt,
      expiresAt: input.expiresAt ?? shiftMs(ctx.now, 90 * DAY_MS),
      createdAt,
    })
    .returning();
  if (row === undefined) {
    throw new Error('The sessions insert returned no row.');
  }
  return row;
}

/**
 * A `restore_credentials` row for a session (a new Android one unless `sessionId` is given): random
 * bytes as the credential id and as the public key, so it never verifies a signature.
 */
export async function insertRestoreCredential(
  db: Db,
  overrides: Partial<NewRestoreCredentialRow> = {},
  ctx: FactoryContext = defaultFactoryContext(),
): Promise<RestoreCredentialRow> {
  let sessionId = overrides.sessionId;
  if (sessionId === undefined) {
    const { id: userId } = await insertUser(db, {}, ctx);
    sessionId = (await insertSessionRow(db, { userId, platform: 'android' }, ctx)).id;
  }
  const [row] = await db
    .insert(restoreCredentials)
    .values({
      credentialId: randomBytes(32).toString('base64url'),
      publicKey: new Uint8Array(randomBytes(77)),
      ...overrides,
      sessionId,
    })
    .returning();
  if (row === undefined) {
    throw new Error('The restore_credentials insert returned no row.');
  }
  return row;
}

/**
 * A `passkeys` row of a user (a new one unless `userId` is given): random bytes as its id, its handle
 * and its public key, so it never verifies a signature.
 */
export async function insertPasskey(
  db: Db,
  overrides: Partial<NewPasskeyRow> = {},
  ctx: FactoryContext = defaultFactoryContext(),
): Promise<PasskeyRow> {
  const userId = overrides.userId ?? (await insertUser(db, {}, ctx)).id;
  const [row] = await db
    .insert(passkeys)
    .values({
      credentialId: randomBytes(32).toString('base64url'),
      userHandle: new Uint8Array(randomBytes(32)),
      publicKey: new Uint8Array(randomBytes(77)),
      algorithm: -7,
      transports: ['internal'],
      backupEligible: true,
      backedUp: true,
      // The day its email was taken, unless a case says otherwise.
      ...(overrides.createdAt === undefined ? {} : { agesFrom: overrides.createdAt }),
      ...overrides,
      userId,
    })
    .returning();
  if (row === undefined) {
    throw new Error('The passkeys insert returned no row.');
  }
  return row;
}

/**
 * A `waiting_ways_in` row of a user (a new one unless `userId` is given), which works a week from now: an
 * address where one is given, else a passkey of random bytes.
 */
export async function insertWaitingWayIn(
  db: Db,
  overrides: Partial<NewWaitingWayInRow> = {},
  ctx: FactoryContext = defaultFactoryContext(),
): Promise<WaitingWayInRow> {
  const userId = overrides.userId ?? (await insertUser(db, {}, ctx)).id;
  const passkey =
    typeof overrides.email === 'string'
      ? {}
      : {
          credentialId: randomBytes(32).toString('base64url'),
          userHandle: new Uint8Array(randomBytes(32)),
          publicKey: new Uint8Array(randomBytes(77)),
          algorithm: -7,
          counter: 0,
          transports: ['internal'],
          backupEligible: true,
          backedUp: true,
        };
  const [row] = await db
    .insert(waitingWaysIn)
    .values({
      startsAt: new Date(ctx.now.getTime() + WAY_IN_WAIT_MS),
      ...passkey,
      ...overrides,
      userId,
    })
    .returning();
  if (row === undefined) {
    throw new Error('The waiting_ways_in insert returned no row.');
  }
  return row;
}

/**
 * An iOS push token `ExponentPushToken[<marker><seq>]` in `America/Chicago`, last seen at
 * `ctx.now`. Without a `userId` or a `sessionId` the row names new ids; insertPushToken then
 * creates the user and a session of that user.
 */
export function makePushToken(
  overrides: Partial<NewPushTokenRow> = {},
  ctx: FactoryContext = defaultFactoryContext(),
): NewPushTokenRow {
  const seq = nextSequence();
  return {
    token: `ExponentPushToken[${marker()}${String(seq)}]`,
    userId: newId(),
    sessionId: newId(),
    platform: 'ios',
    timezone: 'America/Chicago',
    lastSeenAt: ctx.now,
    ...overrides,
  };
}

/**
 * Writes makePushToken. Without a `userId` it uses the given session's user, or creates a user;
 * without a `sessionId` it creates a session of that user. Returns the stored row.
 */
export async function insertPushToken(
  db: Db,
  overrides: Partial<NewPushTokenRow> = {},
  ctx: FactoryContext = defaultFactoryContext(),
): Promise<PushTokenRow> {
  let userId = overrides.userId;
  if (userId === undefined && overrides.sessionId !== undefined) {
    const [session] = await db
      .select({ userId: sessions.userId })
      .from(sessions)
      .where(eq(sessions.id, overrides.sessionId));
    userId = session?.userId;
  }
  userId ??= (await insertUser(db, {}, ctx)).id;
  const sessionId = overrides.sessionId ?? (await insertSessionRow(db, { userId }, ctx)).id;
  const [row] = await db
    .insert(pushTokens)
    .values(makePushToken({ ...overrides, userId, sessionId }, ctx))
    .returning();
  if (row === undefined) {
    throw new Error('The push_tokens insert returned no row.');
  }
  return row;
}
