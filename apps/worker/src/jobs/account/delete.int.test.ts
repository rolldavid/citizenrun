import { generateKeyPairSync } from 'node:crypto';
import { recordReports } from '@citizenrun/db/records';
import {
  adminActions,
  appEvents,
  authIdentities,
  bookmarks,
  createEnqueue,
  declarations,
  emailCodes,
  fieldReports,
  follows,
  markAccountDeleting,
  notifications,
  pushTickets,
  pushTokens,
  rateLimits,
  reservedHandles,
  unmatchedFilings,
  userDistricts,
  users,
} from '@citizenrun/db';
import {
  captureLogs,
  createTestBoss,
  getTestBucket,
  getTestDb,
  getTestObject,
  insertUser,
  listTestKeys,
  resetStorage,
} from '@citizenrun/db/testing';
import { HANDLE_HOLD_DAYS, JOB_PAYLOADS, newId } from '@citizenrun/shared';
import { keyedHash, loadKeyRing } from '@citizenrun/shared/crypto';
import type { KeyRing } from '@citizenrun/shared/crypto';
import { FakeClock, marker } from '@citizenrun/shared/testing';
import { and, eq, gte, lt, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { testWorkerEnv } from '../../testing/env.ts';
import type { EveryKind } from '../../testing/every-kind.ts';
import { insertEveryKind } from '../../testing/every-kind.ts';
import { CaptureMailer } from '../../testing/fakes/mailer.ts';
import { createFakeOutbound } from '../../testing/fakes/outbound.ts';
import type { FakeOutbound } from '../../testing/fakes/outbound.ts';
import { peekQueue, runJob } from '../../testing/job.ts';
import { accountDelete, userMediaPrefixes } from './delete.ts';

// TEST-account-deletion: the scenario, markAccountDeleting as DELETE /v1/me calls it, then the job.

const DAY_MS = 24 * 60 * 60 * 1000;

const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
// The three Apple variables in the shapes the env module accepts; the key is made for this file.
const APPLE_ENV = {
  APPLE_TEAM_ID: 'FIXTURETM1',
  APPLE_KEY_ID: 'FIXTUREKY1',
  APPLE_PRIVATE_KEY: privateKey.export({ format: 'pem', type: 'pkcs8' }).toString(),
};

// The tables the scenario fills and the job deletes or adds to.
const COVERED: readonly string[] = [
  'users',
  'auth_identities',
  'email_codes',
  'auth_challenges',
  'sessions',
  'user_consents',
  'user_issues',
  'uploads',
  'rate_limits',
  'app_events',
  'data_exports',
  'reserved_handles',
  'user_districts',
  'follows',
  'bookmarks',
  'field_reports',
  'admin_actions',
  'unmatched_filings',
  'declarations',
  'notifications',
  'push_tokens',
  'push_tickets',
  'record_reports',
  'record_holds',
  'record_overrides',
  'record_notices',
  'person_replies',
  'record_scope_rules',
];

// The tables that hold no user's data, each with the reason.
const NOT_USER_DATA: Readonly<Record<string, string>> = {
  issues: 'the issue list a migration loads',
  powers: 'the list of powers a migration loads',
  issue_powers: 'issue links a migration loads',
  office_types: 'the office types a migration loads',
  jurisdictions: 'civic data loaded from public records',
  districts: 'civic data loaded from public records',
  district_parts: 'civic data loaded from public records',
  district_fallbacks: 'civic data loaded from public records',
  district_display: 'civic data loaded from public records',
  district_registrations: 'civic data loaded from public records',
  zip_centroids: 'civic data loaded from public records',
  offices: 'civic data loaded from public records',
  office_powers: 'civic data loaded from public records',
  office_issues: 'civic data loaded from public records',
  elections: 'civic data loaded from public records',
  filing_tracks: 'civic data loaded from public records',
  results: 'civic data loaded from public records',
  elector_contests: 'civic data loaded from public records',
  finance_report_deadlines: 'civic data loaded from public records',
  campaign_links: 'civic data loaded from public records',
  people: "civic people from public records; a claim's owner column is cleared by its foreign key",
  person_aliases: 'civic data loaded from public records',
  given_name_aliases: 'civic data loaded from public records',
  parties: 'civic data loaded from public records',
  officeholders: 'civic data loaded from public records',
  candidacies: 'civic data loaded from public records',
  candidacy_filings: 'civic data loaded from public records',
  data_bundles: 'data-load history with no user id',
  bundle_changes: 'data-load history with no user id',
  state_rules: 'per-state rules; the admin column is cleared by its foreign key',
  usage_counters: 'service counters with no user id',
  client_errors: 'error reports stored with no user id',
  worker_heartbeats: "the worker's health row",
  spatial_ref_sys: 'PostGIS reference table',
  search_synonyms: 'search words loaded from the published civic data',
  search_log: 'search queries stored with no user id',
  office_score_snapshots: 'civic scores kept to calibrate the scores',
  tile_versions: 'map tile versions with no user id',
  tile_mask_unions: 'covered-area shapes stored per tile version, with no user id',
  forms: 'official candidate forms from public sources',
  entity_groups: 'public civic record; no user column',
  donor_entities: 'public civic record; no user column',
  donor_entity_names: 'public civic record; no user column',
  entity_links: 'public civic record; no user column',
  money_scopes: 'public civic record; no user column',
  money_filers: 'public civic record; no user column',
  money_filings: 'public civic record; no user column',
  finance_filer_links: 'public civic record; no user column',
  money_receipts: 'public civic record; no user column',
  money_person_cycles: 'public civic record; no user column',
  money_comparisons: 'public civic record; no user column',
  label_changes: 'public civic record; no user column',
  record_bodies: 'public civic record; no user column',
  issue_families: 'public civic record; no user column',
  measures: 'public civic record; no user column',
  measure_versions: 'public civic record; no user column',
  measure_labels: 'public civic record; no user column',
  measure_sponsors: 'public civic record; no user column',
  roll_calls: 'public civic record; no user column',
  member_votes: 'public civic record; no user column',
  position_claims: 'public civic record; no user column',
  position_claim_evidence: 'public civic record; no user column',
  record_body_members: 'public civic record; no user column',
  person_quotes: 'public civic record; no user column',
  entity_topic_links: 'public civic record; no user column',
  issue_money_lists: 'public civic record; no user column',
  app_flags: 'switches with no user data; the admin column is cleared by its foreign key',
  removal_requests:
    'requests from the public forms, which hold no user id; the admin column is cleared by its foreign key',
  suppressions:
    'removal records keyed by civic rows; the admin column is cleared by its foreign key',
  data_ops_runs: 'pipeline run records with no user id',
  data_ops_snapshots: 'pipeline snapshots with no user id',
  data_blockers: 'pipeline blockers; the admin column is cleared by its foreign key',
  data_owner_uploads:
    'files the operator saved for the pipeline; the admin column is cleared by its foreign key',
  legal_holds: 'material kept under a legal duty, with no link to the account row',
  media_hash_blocklist: 'hashes of removed images; no user id',
  ai_spend: 'screening spend with no user id',
  banned_identities: 'keyed hashes kept on purpose after a suspended account is deleted',
  posts: 'pending: deletion coverage of social content',
  post_media: 'pending: deletion coverage of social content',
  post_tags: 'pending: deletion coverage of social content',
  likes: 'pending: deletion coverage of social content',
  comments: 'pending: deletion coverage of social content',
  blocks: 'pending: deletion coverage of social content',
  reports: 'pending: deletion coverage of social content',
  moderation_flags: 'pending: deletion coverage of social content',
  copyright_strikes: 'pending: deletion coverage of social content',
};

function testKeys(): KeyRing {
  const env = testWorkerEnv();
  return loadKeyRing(env.APP_SECRET, env.APP_SECRET_PREVIOUS);
}

async function scenario(clock: FakeClock): Promise<EveryKind> {
  return insertEveryKind(getTestDb(), await getTestBucket('media'), testKeys(), clock.now());
}

async function markDeleting(userId: string): Promise<void> {
  await getTestDb().transaction((tx) => markAccountDeleting(tx, userId));
}

function lines(event: string): Record<string, unknown>[] {
  return captureLogs()
    .lines.filter((line) => line.parsed.event === event)
    .map((line) => line.parsed);
}

function anyLineHolds(text: string): boolean {
  return captureLogs().lines.some((line) => line.raw.includes(text));
}

function appleAnswering(status: number, onCall?: () => Promise<void>): FakeOutbound {
  const fake = createFakeOutbound();
  fake.on('appleid.apple.com', 'POST', '/auth/revoke', async () => {
    await onCall?.();
    return { status };
  });
  return fake;
}

async function userCount(userId: string): Promise<number> {
  return (await getTestDb().select().from(users).where(eq(users.id, userId))).length;
}

async function rateKeysOf(userId: string): Promise<number> {
  const rows = await getTestDb()
    .select()
    .from(rateLimits)
    .where(and(gte(rateLimits.key, `u:${userId}:`), lt(rateLimits.key, `u:${userId};`)));
  return rows.length;
}

async function objectsOf(userId: string): Promise<string[]> {
  const keys: string[] = [];
  for (const prefix of userMediaPrefixes(userId)) {
    keys.push(...(await listTestKeys('media', prefix)));
  }
  return keys.sort();
}

// Every foreign key that references users, as table and column.
async function userForeignKeys(): Promise<{ table: string; column: string }[]> {
  return getTestDb().execute<{ table: string; column: string }>(
    sql`select c.conrelid::regclass::text as table, a.attname::text as column
        from pg_constraint c
        join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any(c.conkey)
        where c.contype = 'f' and c.confrelid = 'public.users'::regclass
        order by 1, 2`,
    'objects',
  );
}

async function rowsHolding(table: string, column: string, userId: string): Promise<number> {
  const rows = await getTestDb().execute<{ count: number }>(
    sql`select count(*)::int as count from ${sql.identifier(table)}
        where ${sql.identifier(column)} = ${userId}::uuid`,
    'objects',
  );
  return rows[0]?.count ?? 0;
}

// The push tickets sent to a token; the table has no foreign key to users.
async function ticketsOf(token: string): Promise<number> {
  return (await getTestDb().select().from(pushTickets).where(eq(pushTickets.token, token))).length;
}

beforeEach(async () => {
  await resetStorage();
});

describe('J-account.delete', () => {
  it('ends access at once', async () => {
    const clock = new FakeClock();
    const kind = await scenario(clock);
    const db = getTestDb();
    const enqueue = createEnqueue(await createTestBoss());

    await db.transaction(async (tx) => {
      await markAccountDeleting(tx, kind.user.id);
      await enqueue('account.delete', { userId: kind.user.id, skipDeferral: false }, { tx });
    });

    const [user] = await db
      .select({ status: users.status })
      .from(users)
      .where(eq(users.id, kind.user.id));
    expect(user?.status).toBe('deleting');
    expect(await rowsHolding('sessions', 'user_id', kind.user.id)).toBe(0);
    expect(await rowsHolding('sessions', 'user_id', kind.other.id)).toBe(1);
    // A push token ends with its session, and its tickets with it.
    expect(await rowsHolding('push_tokens', 'user_id', kind.user.id)).toBe(0);
    expect(await ticketsOf(kind.run.userPushToken)).toBe(0);
    expect(await rowsHolding('push_tokens', 'user_id', kind.other.id)).toBe(1);
    expect(await ticketsOf(kind.run.otherPushToken)).toBe(1);
    const queued = await peekQueue('account.delete');
    expect(queued).toHaveLength(1);
    expect(queued[0]?.data).toEqual({ userId: kind.user.id, skipDeferral: false });
  });

  it('removes every row', async () => {
    const clock = new FakeClock();
    const kind = await scenario(clock);
    await markDeleting(kind.user.id);

    const result = await runJob(
      accountDelete,
      { userId: kind.user.id, skipDeferral: false },
      {
        clock,
      },
    );

    expect(result.outcome).toBe('completed');
    const foreignKeys = await userForeignKeys();
    expect(foreignKeys.map((key) => key.table)).toEqual(
      expect.arrayContaining(['auth_identities', 'sessions', 'uploads', 'data_exports']),
    );
    for (const { table, column } of foreignKeys) {
      expect(await rowsHolding(table, column, kind.user.id), `${table}.${column}`).toBe(0);
    }
    const events = await getTestDb()
      .select()
      .from(appEvents)
      .where(eq(appEvents.userId, kind.user.id));
    expect(events).toHaveLength(0);
    expect(await rateKeysOf(kind.user.id)).toBe(0);
    const codes = await getTestDb()
      .select()
      .from(emailCodes)
      .where(eq(emailCodes.email, kind.user.email));
    expect(codes).toHaveLength(0);
    expect(await userCount(kind.user.id)).toBe(0);
    // A push ticket names a token, not a user: none of the user's is left.
    expect(await ticketsOf(kind.run.userPushToken)).toBe(0);
    expect(
      await getTestDb()
        .select()
        .from(pushTokens)
        .where(eq(pushTokens.token, kind.run.userPushToken)),
    ).toHaveLength(0);
    // The notification the user caused for the other user went with the user.
    expect(
      await getTestDb()
        .select()
        .from(notifications)
        .where(eq(notifications.id, kind.run.toOtherId)),
    ).toHaveLength(0);
    // The other user's run, token and ticket remain.
    const [theirRun] = await getTestDb()
      .select({ userId: declarations.userId, isPublic: declarations.isPublic })
      .from(declarations)
      .where(eq(declarations.id, kind.run.otherDeclarationId));
    expect(theirRun).toEqual({ userId: kind.other.id, isPublic: true });
    expect(await rowsHolding('push_tokens', 'user_id', kind.other.id)).toBe(1);
    expect(await ticketsOf(kind.run.otherPushToken)).toBe(1);
    const [theirTicket] = await getTestDb()
      .select({ notificationId: pushTickets.notificationId })
      .from(pushTickets)
      .where(eq(pushTickets.id, kind.run.otherTicketId));
    expect(theirTicket).toEqual({ notificationId: null });
    // A follow's target has no foreign key: the job removes the follows of the user.
    const followsOfUser = await getTestDb()
      .select()
      .from(follows)
      .where(and(eq(follows.targetType, 'user'), eq(follows.targetId, kind.user.id)));
    expect(followsOfUser).toHaveLength(0);
    // The report stays, unlinked, with its note.
    const [report] = await getTestDb()
      .select({ userId: fieldReports.userId, message: fieldReports.message })
      .from(fieldReports)
      .where(eq(fieldReports.id, kind.civic.fieldReportId));
    expect(report).toEqual({ userId: null, message: `Fixture note ${marker()}` });
    const [filing] = await getTestDb()
      .select({ decidedBy: unmatchedFilings.decidedBy, resolution: unmatchedFilings.resolution })
      .from(unmatchedFilings)
      .where(eq(unmatchedFilings.id, kind.civic.unmatchedFilingId));
    expect(filing).toEqual({ decidedBy: null, resolution: 'rejected' });
    // The audit log is kept with the admin's id.
    const [action] = await getTestDb()
      .select({ adminId: adminActions.adminId })
      .from(adminActions)
      .where(eq(adminActions.id, kind.civic.adminActionId));
    expect(action?.adminId).toBe(kind.user.id);
    expect(lines('account.deleted')).toEqual([
      expect.objectContaining({
        appleRevoked: 0,
        appleNotPossible: 1,
        emailCodes: 1,
        appEvents: 1,
        rateLimits: 2,
        followsOfUser: 1,
        objects: kind.objectKeys.user.length,
        handleReserved: 1,
      }),
    ]);
    // No line of the job names the user, the address, the handle, a district or an office.
    expect(anyLineHolds(kind.user.id)).toBe(false);
    for (const id of [...kind.civic.districtIds, kind.civic.officeId]) {
      expect(anyLineHolds(id)).toBe(false);
    }
    expect(anyLineHolds(kind.user.email)).toBe(false);
    expect(anyLineHolds(kind.user.handle)).toBe(false);
  });

  it('record reports stay with the reporter unlinked', async () => {
    const clock = new FakeClock();
    const kind = await scenario(clock);
    await markDeleting(kind.user.id);

    const result = await runJob(
      accountDelete,
      { userId: kind.user.id, skipDeferral: false },
      { clock },
    );

    expect(result.outcome).toBe('completed');
    const [own] = await getTestDb()
      .select({ reporterId: recordReports.reporterId, note: recordReports.note })
      .from(recordReports)
      .where(eq(recordReports.id, kind.civic.recordReportId));
    expect(own).toEqual({ reporterId: null, note: `Fixture record report ${marker()}` });
    const [decided] = await getTestDb()
      .select({
        reporterId: recordReports.reporterId,
        status: recordReports.status,
        decidedBy: recordReports.decidedBy,
      })
      .from(recordReports)
      .where(eq(recordReports.id, kind.civic.decidedRecordReportId));
    expect(decided).toEqual({ reporterId: kind.other.id, status: 'upheld', decidedBy: null });
    const admin = await getTestDb().execute<{ n: number }>(
      sql`select (select count(*) from record_holds
                  where placed_by_user is not null or released_by is not null)
               + (select count(*) from record_overrides
                  where created_by is not null or withdrawn_by is not null)
               + (select count(*) from record_notices where sent_by is not null) as n`,
      'objects',
    );
    expect(Number(admin[0]?.n)).toBe(0);
    const kept = await getTestDb().execute<{ holds: number; overrides: number; notices: number }>(
      sql`select (select count(*)::int from record_holds) as holds,
                 (select count(*)::int from record_overrides) as overrides,
                 (select count(*)::int from record_notices) as notices`,
      'objects',
    );
    expect(kept[0]).toEqual({ holds: 1, overrides: 2, notices: 1 });
  });

  it('replies go with their author', async () => {
    const clock = new FakeClock();
    const kind = await scenario(clock);
    await markDeleting(kind.user.id);

    const result = await runJob(
      accountDelete,
      { userId: kind.user.id, skipDeferral: false },
      { clock },
    );

    expect(result.outcome).toBe('completed');
    const replies = await getTestDb().execute<{ author: string; body: string }>(
      sql`select author_id::text as author, body from person_replies order by id`,
      'objects',
    );
    expect(replies.map((reply) => reply.author)).toEqual([kind.other.id]);
    expect(replies.map((reply) => reply.body)).toEqual([kind.civic.otherReplyBody]);
    const person = await getTestDb().execute<{ n: number }>(
      sql`select count(*)::int as n from people where id = ${kind.civic.replyPersonId}`,
      'objects',
    );
    expect(person[0]?.n).toBe(1);
    // The scope rule the user last changed as an admin stays, with the admin column cleared.
    const rule = await getTestDb().execute<{ updated_by: string | null; lists: string }>(
      sql`select updated_by::text, lists from record_scope_rules where scope = 'NC'`,
      'objects',
    );
    expect(rule).toEqual([{ updated_by: null, lists: 'on' }]);
  });

  it('reserves the handle for ninety days', async () => {
    const clock = new FakeClock();
    const kind = await scenario(clock);
    await markDeleting(kind.user.id);

    await runJob(accountDelete, { userId: kind.user.id, skipDeferral: false }, { clock });

    const rows = await getTestDb().select().from(reservedHandles);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.handleHash).toBe(
      keyedHash(testKeys(), { kind: 'handle', handle: kind.user.handle.toLowerCase() }),
    );
    expect(rows[0]?.reason).toBe('deleted');
    expect(rows[0]?.reservedUntil.getTime()).toBe(
      clock.now().getTime() + HANDLE_HOLD_DAYS * DAY_MS,
    );
    expect(HANDLE_HOLD_DAYS).toBe(90);
  });

  it('removes their objects', async () => {
    const clock = new FakeClock();
    const kind = await scenario(clock);
    expect(await objectsOf(kind.user.id)).toEqual([...kind.objectKeys.user].sort());
    expect(kind.objectKeys.user.length).toBeGreaterThan(0);
    await markDeleting(kind.user.id);

    await runJob(accountDelete, { userId: kind.user.id, skipDeferral: false }, { clock });

    for (const prefix of userMediaPrefixes(kind.user.id)) {
      expect(await listTestKeys('media', prefix), prefix).toEqual([]);
    }
  });

  it("keeps the other user's data", async () => {
    const clock = new FakeClock();
    const kind = await scenario(clock);
    await markDeleting(kind.user.id);

    await runJob(accountDelete, { userId: kind.user.id, skipDeferral: false }, { clock });

    const otherId = kind.other.id;
    expect(await userCount(otherId)).toBe(1);
    const expected: Record<string, number> = {
      auth_identities: 1,
      sessions: 1,
      user_consents: 3,
      user_issues: 3,
      uploads: 1,
      data_exports: 1,
    };
    for (const [table, count] of Object.entries(expected)) {
      expect(await rowsHolding(table, 'user_id', otherId), table).toBe(count);
    }
    expect(await rowsHolding('app_events', 'user_id', otherId)).toBe(1);
    expect(await rateKeysOf(otherId)).toBe(1);
    const [other] = await getTestDb()
      .select({ email: users.email })
      .from(users)
      .where(eq(users.id, otherId));
    const codes = await getTestDb()
      .select()
      .from(emailCodes)
      .where(eq(emailCodes.email, other?.email ?? ''));
    expect(codes).toHaveLength(1);
    expect(await objectsOf(otherId)).toEqual([...kind.objectKeys.other].sort());
  });

  it("keeps the other user's civic rows", async () => {
    const clock = new FakeClock();
    const kind = await scenario(clock);
    await markDeleting(kind.user.id);
    const otherId = kind.other.id;
    const before = {
      districts: await rowsHolding('user_districts', 'user_id', otherId),
      bookmarks: await rowsHolding('bookmarks', 'user_id', otherId),
      reports: await rowsHolding('field_reports', 'user_id', otherId),
    };
    expect(before).toEqual({ districts: 1, bookmarks: 1, reports: 1 });

    await runJob(accountDelete, { userId: kind.user.id, skipDeferral: false }, { clock });

    expect(await rowsHolding('user_districts', 'user_id', otherId)).toBe(before.districts);
    expect(await rowsHolding('bookmarks', 'user_id', otherId)).toBe(before.bookmarks);
    expect(await rowsHolding('field_reports', 'user_id', otherId)).toBe(before.reports);
    const theirFollows = await getTestDb()
      .select({ targetType: follows.targetType, targetId: follows.targetId })
      .from(follows)
      .where(eq(follows.followerId, otherId));
    // Only their follow of the deleted user is gone.
    expect(theirFollows).toEqual([{ targetType: 'office', targetId: kind.civic.officeId }]);
    const userRows = await getTestDb()
      .select()
      .from(userDistricts)
      .where(eq(userDistricts.userId, kind.user.id));
    expect(userRows).toEqual([]);
    expect(
      await getTestDb().select().from(bookmarks).where(eq(bookmarks.userId, kind.user.id)),
    ).toEqual([]);
  });

  it('revokes the Apple token first', async () => {
    const clock = new FakeClock();
    const kind = await scenario(clock);
    await markDeleting(kind.user.id);
    const userRowsAtCall: number[] = [];
    const fake = appleAnswering(200, async () => {
      userRowsAtCall.push(await userCount(kind.user.id));
    });

    const result = await runJob(
      accountDelete,
      { userId: kind.user.id, skipDeferral: false },
      {
        clock,
        env: APPLE_ENV,
        outbound: fake.fetch,
      },
    );

    expect(result.outcome).toBe('completed');
    expect(fake.calls).toHaveLength(1);
    const form = new URLSearchParams(fake.calls[0]?.body ?? '');
    expect(form.get('client_id')).toBe('fixture.services.id');
    expect(form.get('token')).toBe(kind.apple.refreshToken);
    expect(form.get('token_type_hint')).toBe('refresh_token');
    expect(userRowsAtCall).toEqual([1]);
    expect(await userCount(kind.user.id)).toBe(0);
    expect(lines('apple.revoked')).toHaveLength(1);
    expect(anyLineHolds(kind.apple.refreshToken)).toBe(false);
    expect(anyLineHolds(kind.apple.subject)).toBe(false);
  });

  it('goes on when Apple refuses or holds no token', async () => {
    const clock = new FakeClock();
    const kind = await scenario(clock);
    await getTestDb()
      .insert(authIdentities)
      .values({ userId: kind.user.id, provider: 'apple', subject: `${kind.apple.subject}-bare` });
    await markDeleting(kind.user.id);
    const fake = appleAnswering(400);

    const result = await runJob(
      accountDelete,
      { userId: kind.user.id, skipDeferral: false },
      {
        clock,
        env: APPLE_ENV,
        outbound: fake.fetch,
      },
    );

    expect(result.outcome).toBe('completed');
    expect(fake.calls).toHaveLength(1);
    expect(await userCount(kind.user.id)).toBe(0);
    expect(
      lines('apple.revoke_not_possible')
        .map((line) => line.reason)
        .sort(),
    ).toEqual(['no_token', 'rejected']);
  });

  it('goes on when a stored token cannot be read', async () => {
    const clock = new FakeClock();
    const kind = await scenario(clock);
    await getTestDb()
      .update(authIdentities)
      .set({ refreshTokenEnc: new Uint8Array([1, 2, 3]) })
      .where(eq(authIdentities.subject, kind.apple.subject));
    await markDeleting(kind.user.id);
    const fake = appleAnswering(200);

    const result = await runJob(
      accountDelete,
      { userId: kind.user.id, skipDeferral: false },
      { clock, env: APPLE_ENV, outbound: fake.fetch },
    );

    expect(result.outcome).toBe('completed');
    expect(fake.calls).toHaveLength(0);
    expect(lines('apple.revoke_not_possible')).toEqual([
      expect.objectContaining({ reason: 'decrypt_failed' }),
    ]);
    expect(await userCount(kind.user.id)).toBe(0);
  });

  it('retries while Apple is down', async () => {
    const clock = new FakeClock();
    const kind = await scenario(clock);
    await markDeleting(kind.user.id);

    const result = await runJob(
      accountDelete,
      { userId: kind.user.id, skipDeferral: false },
      {
        clock,
        env: APPLE_ENV,
        outbound: appleAnswering(503).fetch,
      },
    );

    expect(result.outcome).toBe('failed');
    expect(result.error).toMatchObject({ name: 'RetryableJobError' });
    expect(await userCount(kind.user.id)).toBe(1);
    expect(await rowsHolding('auth_identities', 'user_id', kind.user.id)).toBe(3);
    expect(await objectsOf(kind.user.id)).toEqual([...kind.objectKeys.user].sort());
    expect(await rateKeysOf(kind.user.id)).toBe(2);
    expect(await listTestKeys('backups', 'replay/')).toEqual([]);
  });

  it('makes no Apple call while its variables are unset', async () => {
    const clock = new FakeClock();
    const kind = await scenario(clock);
    await markDeleting(kind.user.id);
    const fake = appleAnswering(200);

    const result = await runJob(
      accountDelete,
      { userId: kind.user.id, skipDeferral: false },
      {
        clock,
        outbound: fake.fetch,
      },
    );

    expect(result.outcome).toBe('completed');
    expect(fake.calls).toHaveLength(0);
    expect(lines('apple.revoke_not_possible')).toEqual([
      expect.objectContaining({ reason: 'not_configured' }),
    ]);
    expect(await userCount(kind.user.id)).toBe(0);
  });

  it('writes the replay entry', async () => {
    const clock = new FakeClock('2027-03-06T00:10:00.000Z');
    const kind = await scenario(new FakeClock());
    await markDeleting(kind.user.id);
    const jobId = newId();
    const createdOn = new Date('2027-03-05T23:55:00.000Z');

    const result = await runJob(
      accountDelete,
      { userId: kind.user.id, skipDeferral: false },
      {
        clock,
        job: { id: jobId, createdOn },
      },
    );

    expect(result.outcome).toBe('completed');
    const key = `replay/deletions/2027-03-05/${jobId}.json`;
    expect(await listTestKeys('backups', 'replay/')).toEqual([key]);
    const text = new TextDecoder().decode((await getTestObject('backups', key)) ?? undefined);
    const userHash = keyedHash(testKeys(), { kind: 'user', userId: kind.user.id });
    expect(text).toBe(
      `{"v":1,"kind":"account_deleted","userHash":"${userHash}","at":"2027-03-05T23:55:00.000Z"}`,
    );
    expect(text).not.toContain(kind.user.id);
  });

  it('a retry writes the same replay bytes', async () => {
    const clock = new FakeClock();
    const kind = await scenario(clock);
    await markDeleting(kind.user.id);
    const job = { id: newId(), createdOn: clock.now() };
    const mailer = new CaptureMailer();
    mailer.failNext('5xx');

    const first = await runJob(
      accountDelete,
      { userId: kind.user.id, skipDeferral: false },
      {
        clock,
        job,
        mailer,
      },
    );
    expect(first.outcome).toBe('failed');
    expect(await userCount(kind.user.id)).toBe(1);
    const [key] = await listTestKeys('backups', 'replay/');
    const firstBytes = await getTestObject('backups', key ?? '');

    const second = await runJob(
      accountDelete,
      { userId: kind.user.id, skipDeferral: false },
      {
        clock,
        job,
        mailer,
      },
    );

    expect(second.outcome).toBe('completed');
    expect(await listTestKeys('backups', 'replay/')).toEqual([key]);
    expect(await getTestObject('backups', key ?? '')).toEqual(firstBytes);
    expect(mailer.sent).toHaveLength(1);
    expect(await userCount(kind.user.id)).toBe(0);
  });

  it('sends the confirmation to the former address', async () => {
    const clock = new FakeClock();
    const kind = await scenario(clock);
    await markDeleting(kind.user.id);
    const jobId = newId();

    const result = await runJob(
      accountDelete,
      { userId: kind.user.id, skipDeferral: false },
      {
        clock,
        jobId,
      },
    );

    expect(result.outcome).toBe('completed');
    expect(result.mailer.sent).toHaveLength(1);
    const [email] = result.mailer.sent;
    expect(email?.to).toEqual([kind.user.email]);
    expect(email?.idempotencyKey).toBe(`job:${jobId}`);
    expect(email?.headers).toEqual({});
    expect(email?.subject.length).toBeGreaterThan(0);

    const bounced = await insertUser(getTestDb(), { emailStatus: 'bounced' });
    const silent = await insertUser(getTestDb(), { email: null });
    for (const user of [bounced, silent]) {
      await markDeleting(user.id);
      const quiet = await runJob(
        accountDelete,
        { userId: user.id, skipDeferral: false },
        {
          clock,
        },
      );
      expect(quiet.outcome).toBe('completed');
      expect(quiet.mailer.sent).toHaveLength(0);
      expect(await userCount(user.id)).toBe(0);
    }
  });

  it('deletes the account when the provider refuses the confirmation', async () => {
    const clock = new FakeClock();
    const kind = await scenario(clock);
    await markDeleting(kind.user.id);
    const mailer = new CaptureMailer();
    mailer.failNext('4xx');

    const result = await runJob(
      accountDelete,
      { userId: kind.user.id, skipDeferral: false },
      { clock, mailer },
    );

    expect(result.outcome).toBe('completed');
    expect(mailer.sent).toHaveLength(0);
    expect(lines('email.failed')).toEqual([
      expect.objectContaining({
        level: 'error',
        template: 'account_deleted',
        errorClass: 'PermanentJobError',
      }),
    ]);
    expect(await userCount(kind.user.id)).toBe(0);
  });

  it('leaves no cap counter behind', async () => {
    const clock = new FakeClock();
    const kind = await scenario(clock);
    await markDeleting(kind.user.id);

    const result = await runJob(
      accountDelete,
      { userId: kind.user.id, skipDeferral: false },
      {
        clock,
      },
    );

    expect(result.mailer.sent).toHaveLength(1);
    expect(await rateKeysOf(kind.user.id)).toBe(0);
  });

  it('is idempotent', async () => {
    const clock = new FakeClock();
    const kind = await scenario(clock);
    await markDeleting(kind.user.id);
    const fake = appleAnswering(200);
    const payload = { userId: kind.user.id, skipDeferral: false };

    const first = await runJob(accountDelete, payload, {
      clock,
      env: APPLE_ENV,
      outbound: fake.fetch,
    });
    expect(first.outcome).toBe('completed');
    expect(fake.calls).toHaveLength(1);

    const second = await runJob(accountDelete, payload, {
      clock,
      env: APPLE_ENV,
      outbound: fake.fetch,
    });

    expect(second.outcome).toBe('completed');
    expect(fake.calls).toHaveLength(1);
    expect(second.mailer.sent).toHaveLength(0);
    expect(lines('account.delete.skipped')).toEqual([expect.objectContaining({ reason: 'gone' })]);
    expect(await getTestDb().select().from(reservedHandles)).toHaveLength(1);
  });

  it('skips an account that is not being deleted', async () => {
    const clock = new FakeClock();
    const kind = await scenario(clock);

    const result = await runJob(
      accountDelete,
      { userId: kind.user.id, skipDeferral: false },
      {
        clock,
      },
    );

    expect(result.outcome).toBe('completed');
    expect(result.mailer.sent).toHaveLength(0);
    const [user] = await getTestDb()
      .select({ status: users.status })
      .from(users)
      .where(eq(users.id, kind.user.id));
    expect(user?.status).toBe('active');
    expect(await rowsHolding('sessions', 'user_id', kind.user.id)).toBe(2);
    expect(await rateKeysOf(kind.user.id)).toBe(2);
    expect(await objectsOf(kind.user.id)).toEqual([...kind.objectKeys.user].sort());
    expect(lines('account.delete.skipped')).toEqual([
      expect.objectContaining({ reason: 'not_deleting' }),
    ]);
  });

  it('takes skipDeferral', async () => {
    const clock = new FakeClock();
    const kind = await scenario(clock);
    await markDeleting(kind.user.id);

    const result = await runJob(
      accountDelete,
      { userId: kind.user.id, skipDeferral: true },
      {
        clock,
      },
    );

    expect(result.outcome).toBe('completed');
    expect(await userCount(kind.user.id)).toBe(0);
    expect(JOB_PAYLOADS['account.delete'].parse({ userId: kind.user.id })).toEqual({
      userId: kind.user.id,
      skipDeferral: false,
    });
  });

  it('stops at shutdown before it deletes anything', async () => {
    const clock = new FakeClock();
    const kind = await scenario(clock);
    await markDeleting(kind.user.id);
    const abort = new AbortController();
    abort.abort();

    const result = await runJob(
      accountDelete,
      { userId: kind.user.id, skipDeferral: false },
      {
        clock,
        signal: abort.signal,
      },
    );

    expect(result.outcome).toBe('failed');
    expect(result.error).toMatchObject({ name: 'RetryableJobError', reason: 'shutdown' });
    expect(await userCount(kind.user.id)).toBe(1);
    expect(await objectsOf(kind.user.id)).toEqual([...kind.objectKeys.user].sort());
  });

  it('every table is classified', async () => {
    const rows = await getTestDb().execute<{ name: string }>(
      sql`select c.relname::text as name
          from pg_class c
          join pg_namespace n on n.oid = c.relnamespace
          where n.nspname = 'public' and c.relkind in ('r', 'p') and not c.relispartition
          order by 1`,
      'objects',
    );
    const tables = rows.map((row) => row.name);
    const notUserData = Object.keys(NOT_USER_DATA);

    const unclassified = tables.filter(
      (table) => !COVERED.includes(table) && !notUserData.includes(table),
    );
    expect(unclassified).toEqual([]);
    expect(COVERED.filter((table) => notUserData.includes(table))).toEqual([]);
    const missing = [...COVERED, ...notUserData].filter(
      (table) => table !== 'spatial_ref_sys' && !tables.includes(table),
    );
    expect(missing).toEqual([]);
    for (const reason of Object.values(NOT_USER_DATA)) {
      expect(reason.trim().length).toBeGreaterThan(0);
    }
  });
});
