import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { recordReports } from '@citizenrun/db/records';
import {
  AUTOMATIC_ADMIN_ID,
  adminActions,
  appEvents,
  attachReportContext,
  authIdentities,
  bannedIdentities,
  bookmarks,
  chatCopies,
  chatCopyKeys,
  chatCopyPieces,
  chatPasskeyKeys,
  chatStoreAsks,
  chatStores,
  claims,
  comments,
  createEnqueue,
  declarations,
  emailCodes,
  fieldReports,
  follows,
  helpOffers,
  legalHolds,
  lockIdentityHashes,
  markAccountDeleting,
  modelVersions,
  moderationFlags,
  notifications,
  people,
  personMerges,
  postMedia,
  postTags,
  posts,
  pushTickets,
  pushTokens,
  rateLimits,
  readReportedProfile,
  reports,
  reservedHandles,
  restoreCredentials,
  sessions,
  suggestions,
  unmatchedFilings,
  uploads,
  userDistricts,
  users,
  roomMembers,
} from '@citizenrun/db';
import type { AuthIdentityRow, Db, Tx } from '@citizenrun/db';
import {
  captureLogs,
  createTestBoss,
  getTestBucket,
  getTestDb,
  getTestObject,
  insertChatCopy,
  insertComment,
  insertLegalHold,
  insertLike,
  insertModerationFlag,
  insertPerson,
  insertPost,
  insertPostMedia,
  insertReport,
  insertRepost,
  insertSessionRow,
  insertUser,
  listTestKeys,
  makeReport,
  noJobs,
  putTestObject,
  resetStorage,
} from '@citizenrun/db/testing';
import { HANDLE_HOLD_DAYS, JOB_PAYLOADS, ReportReasonSchema, newId } from '@citizenrun/shared';
import { avatarKeys } from '@citizenrun/shared/storage';
import { keyedHash, keyedHashCandidates, loadKeyRing } from '@citizenrun/shared/crypto';
import type { KeyRing } from '@citizenrun/shared/crypto';
import { FakeClock, marker } from '@citizenrun/shared/testing';
import { and, eq, gte, isNull, lt, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { testWorkerEnv } from '../../testing/env.ts';
import type { EveryKind, EveryKindOptions } from '../../testing/every-kind.ts';
import { insertEveryKind } from '../../testing/every-kind.ts';
import { CaptureMailer } from '../../testing/fakes/mailer.ts';
import { createFakeOutbound } from '../../testing/fakes/outbound.ts';
import type { FakeOutbound } from '../../testing/fakes/outbound.ts';
import { peekQueue, runJob, runQueued } from '../../testing/job.ts';
import { chatAttachment } from '../../lib/media/testing/chat-attachment.ts';
import { legalHoldJob } from '../legal/hold.ts';
import { notifyEmail } from '../notify/email.ts';
import {
  accountDelete,
  clearClaimedProfile,
  conversationMediaPrefix,
  postMediaPrefixes,
  userMediaPrefixes,
} from './delete.ts';
import { REPORT_HOLD_CHECK_SECONDS, REPORT_HOLD_MAX_DAYS } from './report-hold.ts';

// TEST-account-deletion: the scenario, markAccountDeleting as DELETE /v1/me calls it, then the job.

const DAY_MS = 24 * 60 * 60 * 1000;

const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
// The three Apple variables in the shapes the env module accepts; the key is made for this file.
const APPLE_ENV = {
  APPLE_TEAM_ID: 'FIXTURETM1',
  APPLE_KEY_ID: 'FIXTUREKY1',
  APPLE_PRIVATE_KEY: privateKey.export({ format: 'pem', type: 'pkcs8' }),
};

// The tables the scenario fills and the job deletes or adds to.
const COVERED: readonly string[] = [
  'users',
  'auth_identities',
  'email_codes',
  'auth_challenges',
  'sessions',
  'restore_credentials',
  'passkeys',
  'waiting_ways_in',
  'user_consents',
  'user_issues',
  'uploads',
  // Goes with its upload, and its files with the owner's: early-media.int.test.ts fills it.
  'early_media',
  'rate_limits',
  'app_events',
  'data_exports',
  // Outlives the user until its file is known to be gone.
  'data_export_attempts',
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
  'posts',
  'post_media',
  'post_tags',
  'likes',
  'comments',
  'blocks',
  'reports',
  'moderation_flags',
  'copyright_strikes',
  'feed_snapshots',
  'feed_events',
  'feed_features',
  'feed_hides',
  'feed_seen',
  'user_affinities',
  'suggestions',
  'model_versions',
  // The claimed profile's owner values are cleared (step 5), and the user leaves the merges'
  // moved followers (step 4).
  'people',
  'person_merges',
  // Deleted with the user row by their foreign keys.
  'claims',
  'help_offers',
  'conversations',
  'conversation_members',
  'messages',
  // Taken out by their own step before the user row; the fill-in keeps its row without its starter.
  'room_members',
  'room_seats',
  'room_sanctions',
  'room_invitations',
  'room_join_intents',
  'room_backfills',
  // An empty place without an author stays of each message.
  'room_messages',
  'chat_attachments',
  // The protected chats go with the user row, and what is between two people for both.
  'chat_devices',
  'chat_identities',
  'chat_device_lists',
  'chat_key_packages',
  'chat_pairings',
  'chat_device_proofs',
  'chat_queues',
  'chat_envelopes',
  'chat_cursors',
  'chat_people',
  'chat_invitations',
  'chat_welcomes',
  // Stays only until the key log has given the name up.
  'chat_log_names',
  // Names nobody once it was sent.
  'chat_sealed_files',
  // The rows go with the user row, and their objects within the hour after.
  'chat_copies',
  'chat_copy_keys',
  'chat_copy_pieces',
  'chat_passkey_keys',
  'chat_stores',
  'chat_store_asks',
];

// The tables that hold no user's data, each with the reason.
const NOT_USER_DATA: Readonly<Record<string, string>> = {
  closed_sessions: 'hashes of the tokens of closed sessions, with no account',
  chat_tree_pieces: 'public keys of groups, by their hash, with no account',
  chat_key_claims: 'locked answers of some minutes, under a hash that names no account',
  chat_log_seen: 'the number and hash of the newest state of the key log, which is public',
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
  zip_districts: 'civic data loaded from public records',
  offices: 'civic data loaded from public records',
  office_powers: 'civic data loaded from public records',
  office_pay_years: 'civic data loaded from public records',
  office_issues: 'civic data loaded from public records',
  office_power_tops: 'civic data loaded from public records',
  office_opening_order: 'civic data loaded from public records',
  offices_to_score: 'ids of offices that wait for the scoring job',
  office_level_order: 'civic data loaded from public records',
  office_bucket_order: 'civic data loaded from public records',
  office_next_votes: 'civic data loaded from public records',
  search_words: 'the words of the office names, from public records',
  elections: 'civic data loaded from public records',
  filing_tracks: 'civic data loaded from public records',
  results: 'civic data loaded from public records',
  elector_contests: 'civic data loaded from public records',
  finance_report_deadlines: 'civic data loaded from public records',
  campaign_links: 'civic data loaded from public records',
  person_facts: 'civic data loaded from public records',
  office_past_terms: 'civic data loaded from public records',
  contact_points: 'civic data loaded from public records',
  person_aliases: 'civic data loaded from public records',
  given_name_aliases: 'civic data loaded from public records',
  parties: 'civic data loaded from public records',
  officeholders: 'civic data loaded from public records',
  legislative_committees: 'civic data loaded from public records',
  committee_memberships: 'civic data loaded from public records',
  candidacies: 'civic data loaded from public records',
  candidacy_filings: 'civic data loaded from public records',
  data_bundles: 'data-load history with no user id',
  activity_reads: 'how far the news of each load was read, with no user id',
  bundle_changes: 'data-load history with no user id',
  state_rules: 'per-state rules; the admin column is cleared by its foreign key',
  usage_counters: 'service counters with no user id',
  client_errors: 'error reports stored with no user id',
  worker_heartbeats: "the worker's health row",
  restore_mark: 'how far this database got, one row',
  chat_store_keys: 'by which the server knows its own keys again',
  spatial_ref_sys: 'PostGIS reference table',
  search_synonyms: 'search words loaded from the published civic data',
  search_log: 'search queries stored with no user id',
  office_score_snapshots: 'civic scores kept to calibrate the scores',
  tile_versions: 'map tile versions with no user id',
  tile_mask_unions: 'covered-area shapes stored per tile version, with no user id',
  special_shapes: 'simplified district shapes for the map; no user column',
  district_labels: 'names placed on the map; no user column',
  place_labels: 'place names from the Census place file; no user column',
  district_overlaps: 'which districts overlap; no user column',
  district_overlap_runs: 'when the overlaps of a district were computed; no user column',
  district_office_counts: 'offices counted per district; no user column',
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
  state_lobbying_rows: 'public civic record; no user column',
  donor_categories: 'public civic record; no user column',
  money_category_breakdowns: 'public civic record; no user column',
  money_win_benchmarks: 'public civic record; no user column',
  money_spending_lines: 'public civic record; no user column',
  money_spending_payees: 'public civic record; an organisation payee only; no user column',
  money_reports: 'public civic record; no user column',
  money_seat_cycles: 'public civic record; no user column',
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
  member_attendance: 'public civic record; no user column',
  record_committees: 'public civic record; no user column',
  committee_seats: 'public civic record; no user column',
  person_quotes: 'public civic record; no user column',
  person_documents: 'public civic record; no user column',
  executive_actions: 'public civic record; no user column',
  executive_action_labels: 'public civic record; no user column',
  position_summaries: 'public civic record; no user column',
  entity_topic_links: 'public civic record; no user column',
  issue_money_lists: 'public civic record; no user column',
  app_flags: 'switches with no user data; the admin column is cleared by its foreign key',
  data_engine_state: 'what the pipeline last reported of its switch; no user id',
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
  survey_counts: 'monthly tallies with no user id',
  rooms: 'a room names a public record or a group, and nobody who is in it',
};

function testKeys(): KeyRing {
  const env = testWorkerEnv();
  return loadKeyRing(env.APP_SECRET, env.APP_SECRET_PREVIOUS);
}

async function scenario(clock: FakeClock, options: EveryKindOptions = {}): Promise<EveryKind> {
  return insertEveryKind(
    getTestDb(),
    await getTestBucket('media'),
    testKeys(),
    clock.now(),
    options,
  );
}

async function markDeleting(userId: string): Promise<void> {
  await getTestDb().transaction((tx) => markAccountDeleting(tx, userId, noJobs));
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

// Every object under the posts/<post id>/ and og/post/<post id>/ prefixes of the posts.
async function postObjectsOf(postIds: readonly string[]): Promise<string[]> {
  const keys: string[] = [];
  for (const postId of postIds) {
    for (const prefix of postMediaPrefixes(postId)) {
      keys.push(...(await listTestKeys('media', prefix)));
    }
  }
  return keys.sort();
}

type Counters = {
  like_count: number;
  comment_count: number;
  repost_count: number;
  ranked_like_count: number;
  ranked_comment_count: number;
  ranked_repost_count: number;
};

// A post's stored counters.
async function storedCounters(postId: string): Promise<Counters | undefined> {
  const rows = await getTestDb().execute<Counters>(
    sql`select like_count, comment_count, repost_count,
               ranked_like_count, ranked_comment_count, ranked_repost_count
        from posts where id = ${postId}::uuid`,
    'objects',
  );
  return rows[0];
}

// A post's counters as the rows that remain make them: its likes, live comments and live reposts,
// each ranked when made 7 or more days after its maker signed up (T-posts).
async function trueCounters(postId: string): Promise<Counters | undefined> {
  const rows = await getTestDb().execute<Counters>(
    sql`select
          (select count(*)::int from likes where post_id = ${postId}::uuid) as like_count,
          (select count(*)::int from comments
           where post_id = ${postId}::uuid and status = 'live') as comment_count,
          (select count(*)::int from posts
           where repost_of = ${postId}::uuid and status = 'live') as repost_count,
          (select count(*)::int from likes l join users u on u.id = l.user_id
           where l.post_id = ${postId}::uuid
             and l.created_at >= u.created_at + interval '7 days') as ranked_like_count,
          (select count(*)::int from comments c join users u on u.id = c.author_id
           where c.post_id = ${postId}::uuid and c.status = 'live'
             and c.created_at >= u.created_at + interval '7 days') as ranked_comment_count,
          (select count(*)::int from posts r join users u on u.id = r.author_id
           where r.repost_of = ${postId}::uuid and r.status = 'live'
             and r.created_at >= u.created_at + interval '7 days') as ranked_repost_count`,
    'objects',
  );
  return rows[0];
}

// The account.delete jobs waiting for one user.
async function queuedDeletionsOf(userId: string): Promise<{ data: unknown; startAfter: Date }[]> {
  return (await peekQueue('account.delete')).filter(
    (job) => (job.data as { userId?: string }).userId === userId,
  );
}

async function setRequestedAt(userId: string, at: Date): Promise<void> {
  await getTestDb().update(users).set({ deletionRequestedAt: at }).where(eq(users.id, userId));
}

async function bansStored(): Promise<{ identityHash: string; kind: string; reason: string }[]> {
  return getTestDb()
    .select({
      identityHash: bannedIdentities.identityHash,
      kind: bannedIdentities.kind,
      reason: bannedIdentities.reason,
    })
    .from(bannedIdentities);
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

// The member rows of one user in one conversation.
async function membershipsOf(userId: string, conversationId: string): Promise<number> {
  const rows = await getTestDb().execute<{ count: number }>(
    sql`select count(*)::int as count from conversation_members
        where user_id = ${userId}::uuid and conversation_id = ${conversationId}::uuid`,
    'objects',
  );
  return rows[0]?.count ?? 0;
}

// The suggestions that suggest a user to someone; `target_id` has no foreign key.
async function suggestionsOf(userId: string): Promise<number> {
  return (
    await getTestDb()
      .select()
      .from(suggestions)
      .where(and(eq(suggestions.targetType, 'user'), eq(suggestions.targetId, userId)))
  ).length;
}

// The push tickets sent to a token; the table has no foreign key to users.
async function ticketsOf(token: string): Promise<number> {
  return (await getTestDb().select().from(pushTickets).where(eq(pushTickets.token, token))).length;
}

// The messages that share a user's profile; `shared_id` has no foreign key.
async function sharedCardsNaming(userId: string): Promise<number> {
  const rows = await getTestDb().execute<{ count: number }>(
    sql`select count(*)::int as count from messages
        where shared_type = 'user' and shared_id = ${userId}::uuid`,
    'objects',
  );
  return rows[0]?.count ?? 0;
}

// Every object under the `messages/<conversation id>/` prefix of each conversation.
async function conversationObjectsOf(conversationIds: readonly string[]): Promise<string[]> {
  const keys: string[] = [];
  for (const conversationId of conversationIds) {
    keys.push(...(await listTestKeys('media', conversationMediaPrefix(conversationId))));
  }
  return keys.sort();
}

async function objectDeletedAt(uploadId: string): Promise<Date | null | undefined> {
  const [row] = await getTestDb()
    .select({ objectDeletedAt: uploads.objectDeletedAt })
    .from(uploads)
    .where(eq(uploads.id, uploadId));
  return row?.objectDeletedAt;
}

/**
 * An open report by the other user on the user's active conversation, written as E-SAFE-01 writes
 * it: a `conversation` report names the conversation's newest sent message (the user's photo; the
 * blocked photo after it is never an anchor), a `message` report names the message, and the
 * context is attached in the same transaction. `beforeCommit` runs while that is still open.
 */
async function reportActiveConversation(
  kind: EveryKind,
  targetType: 'conversation' | 'message',
  status: 'open' | 'actioned' = 'open',
  beforeCommit: () => Promise<void> = () => Promise.resolve(),
): Promise<string> {
  return getTestDb().transaction(async (tx) => {
    const [row] = await tx
      .insert(reports)
      .values(
        makeReport({
          reporterId: kind.other.id,
          targetType,
          targetId: kind.social.userPhotoMessageId,
          reason: 'harassment',
          note: null,
          status,
        }),
      )
      .returning({ id: reports.id });
    if (row === undefined) {
      throw new Error('The reports insert returned no row.');
    }
    await attachReportContext(tx, {
      reportId: row.id,
      reporterId: kind.other.id,
      conversationId: kind.social.activeConversationId,
      anchorMessageId: kind.social.userPhotoMessageId,
      kind: targetType,
    });
    await beforeCommit();
    return row.id;
  });
}

// Until a statement of another connection waits for a row.
async function untilSomebodyWaits(): Promise<void> {
  await vi.waitFor(
    async () => {
      const [row] = await getTestDb().execute<{ waiting: boolean }>(
        sql`select exists (select 1 from pg_locks l join pg_stat_activity a on a.pid = l.pid
              where not l.granted and a.datname = current_database()) as waiting`,
        'objects',
      );
      expect(row?.waiting).toBe(true);
    },
    { timeout: 15_000, interval: 25 },
  );
}

// Every column that references users and still names the user, with its rows; `{}` when none does.
async function rowsNaming(userId: string): Promise<Record<string, number>> {
  const found: Record<string, number> = {};
  for (const { table, column } of await userForeignKeys()) {
    const count = await rowsHolding(table, column, userId);
    if (count > 0) {
      found[`${table}.${column}`] = count;
    }
  }
  return found;
}

// The columns of the user row that hold something but their defaults, but the four every row has.
async function filledColumns(userId: string): Promise<Record<string, unknown>> {
  const bare = await insertBareUser();
  const [row] = await getTestDb().select().from(users).where(eq(users.id, userId));
  const [empty] = await getTestDb().select().from(users).where(eq(users.id, bare));
  await getTestDb().delete(users).where(eq(users.id, bare));
  if (row === undefined || empty === undefined) {
    throw new Error('The user row is gone.');
  }
  const filled: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(row)) {
    if (['id', 'status', 'createdAt', 'deletionRequestedAt'].includes(name)) {
      continue;
    }
    if (JSON.stringify(value) !== JSON.stringify(empty[name as keyof typeof empty])) {
      filled[name] = value;
    }
  }
  return filled;
}

// A user row of defaults only.
async function insertBareUser(): Promise<string> {
  const id = newId();
  await getTestDb().insert(users).values({ id });
  return id;
}

// Every row and object a held account can still have, as one value to compare.
async function heldState(kind: EveryKind): Promise<unknown> {
  const db = getTestDb();
  const list = (statement: ReturnType<typeof sql>): Promise<unknown> =>
    db.execute(statement, 'objects');
  return {
    rows: await rowsNaming(kind.user.id),
    user: await db.select().from(users).where(eq(users.id, kind.user.id)),
    posts: await list(sql`select * from posts order by id`),
    comments: await list(sql`select * from comments order by id`),
    media: await list(sql`select * from post_media order by id`),
    tags: await list(sql`select * from post_tags order by post_id, target_type, target_id`),
    flags: await list(sql`select * from moderation_flags order by id`),
    reports: await list(sql`select * from reports order by id`),
    declarations: await list(sql`select * from declarations order by id`),
    conversations: await list(sql`select * from conversations order by id`),
    messages: await list(sql`select * from messages order by id`),
    handles: await list(sql`select * from reserved_handles order by handle_hash`),
    bans: (await bansStored()).length,
    objects: await objectsOf(kind.user.id),
    postObjects: await postObjectsOf(kind.social.postIds),
    conversationObjects: await conversationObjectsOf([kind.social.activeConversationId]),
    replay: await listTestKeys('backups', 'replay/deletions/'),
  };
}

// The sign-in methods of a user, by provider.
async function signInsOf(userId: string): Promise<AuthIdentityRow[]> {
  return getTestDb()
    .select()
    .from(authIdentities)
    .where(eq(authIdentities.userId, userId))
    .orderBy(authIdentities.provider, authIdentities.subject);
}

async function decide(reportId: string, status: 'actioned' | 'dismissed'): Promise<void> {
  await getTestDb()
    .update(reports)
    .set({ status, decidedAt: new Date() })
    .where(eq(reports.id, reportId));
}

async function run(userId: string, clock: FakeClock, skipDeferral = false): Promise<void> {
  const result = await runJob(accountDelete, { userId, skipDeferral }, { clock });
  expect(result.outcome).toBe('completed');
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
      await markAccountDeleting(tx, kind.user.id, noJobs);
      await enqueue('account.delete', { userId: kind.user.id, skipDeferral: false }, { tx });
    });

    const [user] = await db
      .select({ status: users.status })
      .from(users)
      .where(eq(users.id, kind.user.id));
    expect(user?.status).toBe('deleting');
    expect(await rowsHolding('sessions', 'user_id', kind.user.id)).toBe(0);
    expect(await rowsHolding('sessions', 'user_id', kind.other.id)).toBe(1);
    // A restore key ends with its session; the other user's stays.
    const keys = await db
      .select({ userId: sessions.userId })
      .from(restoreCredentials)
      .innerJoin(sessions, eq(sessions.id, restoreCredentials.sessionId));
    expect(keys).toEqual([{ userId: kind.other.id }]);
    expect(await db.$count(restoreCredentials)).toBe(1);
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
    expect(await sharedCardsNaming(kind.user.id)).toBe(1);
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
    // A message that shared the user's profile names the user by `shared_id`, with no foreign key.
    expect(await sharedCardsNaming(kind.user.id)).toBe(0);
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
    // The feed logs and suggestions of the user have no foreign key either.
    expect(await rowsHolding('feed_events', 'user_id', kind.user.id)).toBe(0);
    expect(await rowsHolding('feed_features', 'user_id', kind.user.id)).toBe(0);
    expect(await suggestionsOf(kind.user.id)).toBe(0);
    // The model version the user activated as an admin stays, without their id.
    const [version] = await getTestDb()
      .select({ activatedBy: modelVersions.activatedBy, name: modelVersions.name })
      .from(modelVersions)
      .where(eq(modelVersions.id, kind.feed.modelVersionId));
    expect(version).toEqual({ activatedBy: null, name: 'feed_engage' });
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
        feedEvents: 1,
        feedFeatures: 1,
        suggestionsOfUser: 1,
        rateLimits: 2,
        followsOfUser: 2,
        postTagsOfUser: 1,
        moderationFlags: 4,
        sharedCardsCleared: 1,
        roomsLeft: 3,
        roomMessagesEnded: 3,
        roomObjectsDeleted: 0,
        objects: kind.objectKeys.user.length + kind.social.postObjectKeys.length,
        // The user's photo and its thumbnail, and the other user's blocked original.
        conversationObjectsDeleted: kind.social.userPhotoKeys.length + 1,
        handleReserved: 1,
        banned: 0,
        likesCounted: 1,
        commentsCounted: 1,
        repostsCounted: 1,
      }),
    ]);
    // Tags and flags have no foreign key: the job removes those naming the user or their content,
    // and the flag on the other user's post stays.
    const tagsOfUser = await getTestDb()
      .select()
      .from(postTags)
      .where(and(eq(postTags.targetType, 'user'), eq(postTags.targetId, kind.user.id)));
    expect(tagsOfUser).toHaveLength(0);
    const flags = await getTestDb().select({ id: moderationFlags.id }).from(moderationFlags);
    expect(flags).toEqual([{ id: kind.social.otherFlagId }]);
    expect(
      await getTestDb().select().from(posts).where(eq(posts.authorId, kind.user.id)),
    ).toHaveLength(0);
    // Reports are kept: the user's with no reporter, the one about their post as it was.
    const kept = await getTestDb()
      .select({ id: reports.id, reporterId: reports.reporterId, note: reports.note })
      .from(reports);
    expect(kept).toHaveLength(2);
    expect(kept).toEqual(
      expect.arrayContaining([
        { id: kind.social.reportFiledId, reporterId: null, note: `Fixture report ${marker()}` },
        {
          id: kind.social.reportAboutId,
          reporterId: kind.other.id,
          note: kind.social.reportAboutNote,
        },
      ]),
    );
    // Every room the user was in counts them no more, and the other user is still where they were.
    const seats = await getTestDb().execute<{ kind: string; counted: number; active: number }>(
      sql`select r.kind, s.active_count as counted,
                 (select count(*)::int from room_members m
                  where m.room_id = r.id and m.status = 'active') as active
          from rooms r join room_seats s on s.room_id = r.id order by r.kind, s.active_count`,
      'objects',
    );
    expect(seats).toEqual([
      { kind: 'discussion', counted: 0, active: 0 },
      { kind: 'discussion', counted: 1, active: 1 },
      { kind: 'group', counted: 1, active: 1 },
      { kind: 'group', counted: 1, active: 1 },
    ]);
    // The group the user made goes on under the member who is left in it.
    const owners = await getTestDb()
      .select({ userId: roomMembers.userId })
      .from(roomMembers)
      .where(eq(roomMembers.role, 'owner'));
    expect(owners).toEqual([{ userId: kind.other.id }, { userId: kind.other.id }]);
    // Only a suspended account leaves a ban.
    expect(await bansStored()).toEqual([]);
    // The user's claims and help offers, made and received, went with the user row; the merge
    // keeps its other moved follower.
    expect(await getTestDb().select().from(claims).where(eq(claims.userId, kind.user.id))).toEqual(
      [],
    );
    expect(
      await getTestDb().select().from(helpOffers).where(eq(helpOffers.userId, kind.user.id)),
    ).toEqual([]);
    expect(
      await getTestDb()
        .select()
        .from(helpOffers)
        .where(eq(helpOffers.candidateUserId, kind.user.id)),
    ).toEqual([]);
    const [merge] = await getTestDb()
      .select({ moved: personMerges.moved })
      .from(personMerges)
      .where(eq(personMerges.id, kind.candidate.mergeId));
    expect(merge?.moved).toMatchObject({
      follower_ids: [kind.candidate.mergeOtherFollowerId],
      both_follower_ids: [],
    });
    expect(lines('account.deleted')).toEqual([
      expect.objectContaining({ personMergesCleared: 1, claimedProfileCleared: 1 }),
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
    expect(await postObjectsOf(kind.social.postIds)).toEqual(
      [...kind.social.postObjectKeys].sort(),
    );
    expect(kind.social.postObjectKeys.some((key) => key.startsWith('og/post/'))).toBe(true);
    expect(kind.social.postObjectKeys.some((key) => key.startsWith('posts/'))).toBe(true);
    const conversations = [kind.social.activeConversationId, kind.social.requestConversationId];
    expect(await conversationObjectsOf(conversations)).toEqual(
      [...kind.social.userPhotoKeys].sort(),
    );
    expect(await getTestObject('media', kind.social.otherBlockedOriginalKey)).not.toBeNull();
    expect(await objectDeletedAt(kind.social.otherBlockedUploadId)).toBeNull();
    await markDeleting(kind.user.id);

    await runJob(accountDelete, { userId: kind.user.id, skipDeferral: false }, { clock });

    for (const prefix of userMediaPrefixes(kind.user.id)) {
      expect(await listTestKeys('media', prefix), prefix).toEqual([]);
    }
    expect(await postObjectsOf(kind.social.postIds)).toEqual([]);
    // Every photo of both of the user's conversations, and the other user's blocked original that
    // sits under their own prefix, which no retention rule finds once the messages cascade.
    expect(await conversationObjectsOf(conversations)).toEqual([]);
    expect(await getTestObject('media', kind.social.otherBlockedOriginalKey)).toBeNull();
    expect(await objectDeletedAt(kind.social.otherBlockedUploadId)).toEqual(clock.now());
    // The other user's objects are theirs.
    expect(await objectsOf(kind.other.id)).toEqual([...kind.objectKeys.other].sort());
  });

  it('account deletion leaves nothing in the trash', async () => {
    // OPS-media-trash: every media delete of the job is at once, with no trash copy.
    const clock = new FakeClock();
    const kind = await scenario(clock);
    const conversations = [kind.social.activeConversationId, kind.social.requestConversationId];
    const { personId } = kind.candidate;
    await markDeleting(kind.user.id);
    captureLogs().clear();

    expect(
      (await runJob(accountDelete, { userId: kind.user.id, skipDeferral: false }, { clock }))
        .outcome,
    ).toBe('completed');

    for (const prefix of userMediaPrefixes(kind.user.id)) {
      expect(await listTestKeys('media', prefix), prefix).toEqual([]);
    }
    expect(await postObjectsOf(kind.social.postIds)).toEqual([]);
    expect(await conversationObjectsOf(conversations)).toEqual([]);
    expect(await listTestKeys('media', `people/${personId}/`)).toEqual([]);
    expect(await getTestObject('media', kind.social.otherBlockedOriginalKey)).toBeNull();
    const trash = await listTestKeys('media', 'trash/');
    for (const id of [kind.user.id, personId, ...kind.social.postIds, ...conversations]) {
      expect(
        trash.filter((key) => key.includes(id)),
        id,
      ).toEqual([]);
    }
    expect(trash).toEqual([]);
    const reasons = lines('media.deleted').map((line) => line['reason']);
    expect(reasons.length).toBeGreaterThan(0);
    expect(reasons).toEqual(reasons.map(() => 'account_deletion'));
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
      // The avatar, and the blocked message photo whose row stays with its object gone.
      uploads: 2,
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
    // The account's own key, so a second run's email is the same one.
    const userHash = keyedHash(testKeys(), { kind: 'user', userId: kind.user.id });
    expect(email?.idempotencyKey).toBe(`account-deleted:${userHash}`);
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

  it('leaves the user on no list of a join that was being written meanwhile', async () => {
    const db = getTestDb();
    const [userId, other] = [await insertBareUser(), await insertUser(db)];
    await markDeleting(userId);
    const [from, to] = [await insertPerson(db), await insertPerson(db)];
    let deletion: Promise<void> | null = null;
    // A load sends the follow on, notes it on the join, and commits once the deletion waits for it.
    await db.transaction(async (tx) => {
      await tx
        .insert(follows)
        .values({ followerId: userId, targetType: 'person', targetId: to.id });
      const ids = JSON.stringify([other.id, userId]);
      await tx.execute(
        sql`insert into person_merges (id, kind, from_person_id, to_person_id, moved)
            values (${newId()}::uuid, 'merge', ${from.id}::uuid, ${to.id}::uuid,
                    jsonb_build_object('follower_ids', ${ids}::jsonb, 'both_follower_ids', ${ids}::jsonb))`,
      );
      deletion = run(userId, new FakeClock());
      await expect
        .poll(
          async () => {
            const rows = await db.execute<{ n: number }>(
              sql`select count(*)::int as n from pg_stat_activity
                  where datname = current_database() and wait_event_type = 'Lock'`,
              'objects',
            );
            return rows[0]?.n;
          },
          { timeout: 10_000 },
        )
        .toBe(1);
    });
    await (deletion as Promise<void> | null);
    expect(await userCount(userId)).toBe(0);
    const [merge] = await db
      .select({ moved: personMerges.moved })
      .from(personMerges)
      .where(eq(personMerges.fromPersonId, from.id));
    expect(merge?.moved).toEqual({ follower_ids: [other.id], both_follower_ids: [other.id] });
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

  it("keeps other people's counters true", async () => {
    for (const newAccount of [false, true]) {
      const clock = new FakeClock();
      const kind = await scenario(clock, { newAccount });
      const postId = kind.social.otherPostId;
      // A like and a comment by an established user, which stay.
      const stays = await insertUser(getTestDb(), {}, { now: clock.now() });
      await insertLike(getTestDb(), { userId: stays.id, postId, createdAt: clock.now() });
      await insertComment(getTestDb(), { postId, authorId: stays.id, createdAt: clock.now() });
      const before = await storedCounters(postId);
      expect(before).toEqual(await trueCounters(postId));
      // The user's like, comment and repost, the other user's reply under the comment, and the
      // rows that stay; an established user's actions count as ranked, a new one's do not.
      expect(before).toEqual({
        like_count: 2,
        comment_count: 3,
        repost_count: 1,
        ranked_like_count: newAccount ? 1 : 2,
        ranked_comment_count: newAccount ? 2 : 3,
        ranked_repost_count: newAccount ? 0 : 1,
      });
      await markDeleting(kind.user.id);

      const result = await runJob(
        accountDelete,
        { userId: kind.user.id, skipDeferral: false },
        { clock },
      );

      expect(result.outcome).toBe('completed');
      expect(await storedCounters(postId)).toEqual(await trueCounters(postId));
      expect(await storedCounters(postId)).toEqual({
        like_count: 1,
        comment_count: 1,
        repost_count: 0,
        ranked_like_count: 1,
        ranked_comment_count: 1,
        ranked_repost_count: 0,
      });
    }
  });

  it.each([
    { name: 'delete the account', reported: false },
    { name: 'keep a reported comment', reported: true },
  ])('two runs at once that $name lower a counter once', async ({ reported }) => {
    const clock = new FakeClock();
    const kind = await scenario(clock);
    const postId = kind.social.otherPostId;
    // Others' likes, comments and reposts, so a second subtraction gives a wrong count and not one
    // below zero, which the table refuses.
    for (let index = 0; index < 3; index += 1) {
      const stays = await insertUser(getTestDb(), {}, { now: clock.now() });
      await insertLike(getTestDb(), { userId: stays.id, postId, createdAt: clock.now() });
      await insertComment(getTestDb(), { postId, authorId: stays.id, createdAt: clock.now() });
      await insertRepost(getTestDb(), { original: postId, authorId: stays.id, status: 'live' });
    }
    expect(await storedCounters(postId)).toEqual(await trueCounters(postId));
    if (reported) {
      await insertReport(getTestDb(), {
        reporterId: kind.other.id,
        targetType: 'comment',
        targetId: kind.social.userCommentId,
      });
    }
    await markDeleting(kind.user.id);
    const mailer = new CaptureMailer();
    const payload = { userId: kind.user.id, skipDeferral: false };

    const running: Promise<{ outcome: string }>[] = [];
    await getTestDb().transaction(async (blocker) => {
      // The counters' post, so both runs, each on its own connection, reach their last step and
      // wait before either has changed anything there.
      await blocker.execute(sql`select id from posts where id = ${postId}::uuid for update`);
      running.push(
        runJob(accountDelete, payload, { clock, mailer }),
        runJob(accountDelete, payload, { clock, mailer }),
      );
      await vi.waitFor(
        async () => {
          // Not in the blocker's transaction, which would keep the first answer's list of sessions
          // and never see a connection a run opens after it.
          const [row] = await getTestDb().execute<{ waiting: number }>(
            sql`select count(distinct l.pid)::int as waiting from pg_locks l
                join pg_stat_activity a on a.pid = l.pid
                where not l.granted and a.datname = current_database()`,
            'objects',
          );
          expect(row?.waiting).toBe(2);
        },
        { timeout: 15_000, interval: 50 },
      );
    });

    expect((await Promise.all(running)).map((result) => result.outcome)).toEqual([
      'completed',
      'completed',
    ]);
    expect(await storedCounters(postId)).toEqual(await trueCounters(postId));
    expect(lines(reported ? 'account.delete.held' : 'account.deleted')).toHaveLength(1);
    expect(lines('account.delete.skipped')).toEqual([
      expect.objectContaining({ reason: reported ? 'finished_elsewhere' : 'gone' }),
    ]);
    expect(await queuedDeletionsOf(kind.user.id)).toHaveLength(reported ? 1 : 0);
    // One goodbye, although two jobs sent it.
    expect(mailer.sent.map((mail) => mail.to)).toEqual([[kind.user.email]]);
  });

  it('an open report on a post keeps that post alone', async () => {
    const clock = new FakeClock();
    const kind = await scenario(clock);
    const reported = kind.social.postIds[0] ?? '';
    const other = kind.social.postIds[1] ?? '';
    const report = await insertReport(getTestDb(), {
      reporterId: kind.social.friendId,
      targetType: 'post',
      targetId: reported,
      reason: 'threat',
    });
    // What hangs on the reported post and is not reported: a like and another user's repost.
    await insertLike(getTestDb(), { userId: kind.social.friendId, postId: reported });
    const theirRepost = await insertRepost(getTestDb(), {
      original: reported,
      authorId: kind.other.id,
      status: 'live',
    });
    const [before] = await getTestDb().select().from(posts).where(eq(posts.id, reported));
    await markDeleting(kind.user.id);
    const payload = { userId: kind.user.id, skipDeferral: false };

    const sentAt = Date.now();
    const first = await runJob(accountDelete, payload, { clock });

    expect(first.outcome).toBe('completed');
    // The one row that names the user is the reported post.
    expect(await rowsNaming(kind.user.id)).toEqual({ 'posts.author_id': 1 });
    const [post] = await getTestDb().select().from(posts).where(eq(posts.id, reported));
    expect(post).toEqual({
      ...before,
      // Held by its own status, beside the author's, and with no counter left.
      status: 'held',
      likeCount: 0,
      commentCount: 0,
      repostCount: 0,
      rankedLikeCount: 0,
      rankedCommentCount: 0,
      rankedRepostCount: 0,
    });
    expect(post?.caption).toBe(before?.caption);
    expect(before?.caption).not.toBeNull();
    // The user row holds nothing but its id and its times: no email, name, handle or setting.
    expect(await filledColumns(kind.user.id)).toEqual({});
    expect(
      await getTestDb()
        .select({ status: users.status })
        .from(users)
        .where(eq(users.id, kind.user.id)),
    ).toEqual([{ status: 'deleting' }]);
    // No stand-in row is left behind.
    expect(await getTestDb().select().from(users).where(eq(users.status, 'deleting'))).toHaveLength(
      1,
    );
    // The rows with no foreign key.
    for (const table of ['app_events', 'feed_events', 'feed_features']) {
      expect(await rowsHolding(table, 'user_id', kind.user.id), table).toBe(0);
    }
    expect(await rateKeysOf(kind.user.id)).toBe(0);
    expect(await suggestionsOf(kind.user.id)).toBe(0);
    expect(await sharedCardsNaming(kind.user.id)).toBe(0);
    expect(
      await getTestDb().select().from(emailCodes).where(eq(emailCodes.email, kind.user.email)),
    ).toEqual([]);
    expect(
      await getTestDb()
        .select()
        .from(follows)
        .where(and(eq(follows.targetType, 'user'), eq(follows.targetId, kind.user.id))),
    ).toEqual([]);
    // The other rows of the post: its media and tag stay, the comment and the repost are gone.
    expect(
      (await getTestDb().select().from(postMedia).where(eq(postMedia.postId, reported))).map(
        (row) => [row.id, row.uploadId],
      ),
    ).toEqual([[kind.social.postMediaIds[0], null]]);
    expect(await rowsHolding('post_tags', 'post_id', reported)).toBe(1);
    expect(await rowsHolding('likes', 'post_id', reported)).toBe(0);
    expect(await rowsHolding('comments', 'post_id', reported)).toBe(0);
    expect(await rowsHolding('posts', 'id', theirRepost.id)).toBe(0);
    // The flags on the post and its media stay for the review; the comment's and the user's go.
    const flags = await getTestDb()
      .select({ id: moderationFlags.id, type: moderationFlags.targetType })
      .from(moderationFlags);
    expect(
      flags.filter((row) => row.id !== kind.social.otherFlagId).map((row) => row.type),
    ).toEqual(expect.arrayContaining(['post', 'post_media']));
    expect(flags).toHaveLength(3);
    // Of the objects, the post's media alone.
    expect(await objectsOf(kind.user.id)).toEqual([]);
    expect(await postObjectsOf([other])).toEqual([]);
    const kept = await postObjectsOf([reported]);
    expect(kept.length).toBeGreaterThan(0);
    expect(kept.every((key) => key.startsWith(`posts/${reported}/`))).toBe(true);
    expect(await conversationObjectsOf([kind.social.activeConversationId])).toEqual([]);
    expect(await listTestKeys('media', 'trash/')).toEqual([]);
    // The rest of a finished deletion happened in this run.
    expect(first.mailer.sent.map((mail) => mail.to)).toEqual([[kind.user.email]]);
    expect(await getTestDb().select().from(reservedHandles)).toHaveLength(1);
    expect(await listTestKeys('backups', 'replay/deletions/')).toHaveLength(1);
    expect(await storedCounters(kind.social.otherPostId)).toEqual(
      await trueCounters(kind.social.otherPostId),
    );
    // The next look is queued with the change.
    const queued = await queuedDeletionsOf(kind.user.id);
    expect(queued.map((job) => job.data)).toEqual([payload]);
    const delayMs = (queued[0]?.startAfter.getTime() ?? 0) - sentAt;
    expect(REPORT_HOLD_CHECK_SECONDS).toBe(3600);
    expect(Math.abs(delayMs - REPORT_HOLD_CHECK_SECONDS * 1000)).toBeLessThan(60_000);
    expect(lines('account.delete.held')).toEqual([
      expect.objectContaining({ reason: 'open_report', heldPosts: 1, heldComments: 0 }),
    ]);
    expect(anyLineHolds(kind.user.id)).toBe(false);
    expect(anyLineHolds(kind.user.email)).toBe(false);
    expect(anyLineHolds(marker())).toBe(false);

    // The decision releases it: the next run leaves nothing.
    await decide(report.id, 'dismissed');
    await run(kind.user.id, clock);
    expect(await userCount(kind.user.id)).toBe(0);
    expect(await rowsHolding('posts', 'id', reported)).toBe(0);
    expect(await postObjectsOf([reported])).toEqual([]);
    expect(await getTestDb().select({ id: moderationFlags.id }).from(moderationFlags)).toEqual([
      { id: kind.social.otherFlagId },
    ]);
    expect(await queuedDeletionsOf(kind.user.id)).toHaveLength(1);
    // The report itself is kept.
    expect(await rowsHolding('reports', 'id', report.id)).toBe(1);
  });

  it('held content goes at 30 days when the report is never decided', async () => {
    const clock = new FakeClock();
    const kind = await scenario(clock);
    const reported = kind.social.postIds[0] ?? '';
    await insertReport(getTestDb(), {
      reporterId: kind.social.friendId,
      targetType: 'post',
      targetId: reported,
    });
    await markDeleting(kind.user.id);
    await setRequestedAt(kind.user.id, clock.now());
    await run(kind.user.id, clock);

    // A minute short of 30 days after the request it is still held, and the next run is set for
    // the end of the 30 days, not for the hour.
    expect(REPORT_HOLD_MAX_DAYS).toBe(30);
    clock.advance(REPORT_HOLD_MAX_DAYS * DAY_MS - 60_000);
    const sentAt = Date.now();
    await run(kind.user.id, clock);
    expect(await userCount(kind.user.id)).toBe(1);
    expect(await rowsHolding('posts', 'id', reported)).toBe(1);
    const queued = await queuedDeletionsOf(kind.user.id);
    const soonest = Math.min(...queued.map((job) => job.startAfter.getTime()));
    expect(Math.abs(soonest - sentAt - 60_000)).toBeLessThan(30_000);

    clock.advance(60_000);
    await run(kind.user.id, clock);
    expect(await userCount(kind.user.id)).toBe(0);
    expect(await rowsHolding('posts', 'id', reported)).toBe(0);
    expect(await postObjectsOf([reported])).toEqual([]);
    expect(await queuedDeletionsOf(kind.user.id)).toHaveLength(queued.length);
    // One entry for the run that emptied the account and one for the last.
    expect(await listTestKeys('backups', 'replay/deletions/')).toHaveLength(2);
  });

  it('a second run with the report still open changes nothing', async () => {
    const clock = new FakeClock();
    const kind = await scenario(clock, { suspended: true });
    for (const target of [
      { targetType: 'post', targetId: kind.social.postIds[0] ?? '' },
      { targetType: 'comment', targetId: kind.social.userCommentId },
      { targetType: 'user', targetId: kind.user.id },
    ]) {
      await insertReport(getTestDb(), { reporterId: kind.social.friendId, ...target });
    }
    await reportActiveConversation(kind, 'conversation');
    await markDeleting(kind.user.id);
    await run(kind.user.id, clock);
    const first = await heldState(kind);
    expect(await storedCounters(kind.social.otherPostId)).toEqual(
      await trueCounters(kind.social.otherPostId),
    );

    const second = await runJob(
      accountDelete,
      { userId: kind.user.id, skipDeferral: false },
      { clock },
    );

    expect(second.outcome).toBe('completed');
    expect(await heldState(kind)).toEqual(first);
    expect(second.mailer.sent).toHaveLength(0);
  });

  it('a run stopped before its last step resumes with the same result', async () => {
    const clock = new FakeClock();
    const kind = await scenario(clock);
    const reported = kind.social.postIds[0] ?? '';
    await insertReport(getTestDb(), {
      reporterId: kind.social.friendId,
      targetType: 'post',
      targetId: reported,
    });
    await markDeleting(kind.user.id);
    const payload = { userId: kind.user.id, skipDeferral: false };

    // The next run cannot be queued, so the last transaction rolls back whole.
    const stopped = await runJob(accountDelete, payload, {
      clock,
      jobId: newId(),
      enqueue: () => Promise.reject(new Error('fixture: no queue')),
    });
    expect(stopped.outcome).toBe('failed');
    expect(await rowsHolding('comments', 'id', kind.social.userCommentId)).toBe(1);
    expect(await queuedDeletionsOf(kind.user.id)).toEqual([]);

    await run(kind.user.id, clock);
    expect(await rowsNaming(kind.user.id)).toEqual({ 'posts.author_id': 1 });
    expect(await filledColumns(kind.user.id)).toEqual({});
    expect((await postObjectsOf([reported])).length).toBeGreaterThan(0);
    expect(await storedCounters(kind.social.otherPostId)).toEqual(
      await trueCounters(kind.social.otherPostId),
    );
    expect(await queuedDeletionsOf(kind.user.id)).toHaveLength(1);
  });

  it('an open report on a comment keeps the comment, not the replies', async () => {
    const clock = new FakeClock();
    const kind = await scenario(clock);
    const report = await insertReport(getTestDb(), {
      reporterId: kind.other.id,
      targetType: 'comment',
      targetId: kind.social.userCommentId,
    });
    await markDeleting(kind.user.id);

    await run(kind.user.id, clock);

    expect(await rowsNaming(kind.user.id)).toEqual({ 'comments.author_id': 1 });
    const [comment] = await getTestDb()
      .select({ body: comments.body, status: comments.status })
      .from(comments)
      .where(eq(comments.id, kind.social.userCommentId));
    expect(comment).toEqual({ body: expect.stringContaining(marker()), status: 'held' });
    expect(await rowsHolding('comments', 'id', kind.social.otherReplyId)).toBe(0);
    expect(await postObjectsOf(kind.social.postIds)).toEqual([]);
    expect(await storedCounters(kind.social.otherPostId)).toEqual(
      await trueCounters(kind.social.otherPostId),
    );

    await decide(report.id, 'actioned');
    await run(kind.user.id, clock);
    expect(await userCount(kind.user.id)).toBe(0);
    expect(await rowsHolding('comments', 'id', kind.social.userCommentId)).toBe(0);
    expect(await storedCounters(kind.social.otherPostId)).toEqual(
      await trueCounters(kind.social.otherPostId),
    );
  });

  it('a reported comment on their own post leaves the post empty', async () => {
    const clock = new FakeClock();
    const kind = await scenario(clock);
    const postId = kind.social.postIds[0] ?? '';
    const parent = await insertComment(getTestDb(), { postId, authorId: kind.user.id });
    const reply = await insertComment(getTestDb(), {
      postId,
      authorId: kind.user.id,
      parentId: parent.id,
    });
    await insertReport(getTestDb(), {
      reporterId: kind.other.id,
      targetType: 'comment',
      targetId: reply.id,
    });
    await markDeleting(kind.user.id);

    await run(kind.user.id, clock);

    expect(await rowsNaming(kind.user.id)).toEqual({
      'comments.author_id': 1,
      'posts.author_id': 1,
    });
    expect(await rowsHolding('comments', 'id', reply.id)).toBe(1);
    const [post] = await getTestDb()
      .select({ id: posts.id, caption: posts.caption, status: posts.status })
      .from(posts)
      .where(eq(posts.authorId, kind.user.id));
    expect(post).toEqual({ id: postId, caption: null, status: 'held' });
    expect(await rowsHolding('post_media', 'post_id', postId)).toBe(0);
    expect(await rowsHolding('post_tags', 'post_id', postId)).toBe(0);
    expect(await postObjectsOf([postId])).toEqual([]);
  });

  it('a reported comment on their own share leaves nothing of what was shared', async () => {
    const clock = new FakeClock();
    const db = getTestDb();
    const kind = await scenario(clock);
    const person = await insertPerson(db);
    const share = await insertPost(db, {
      authorId: kind.user.id,
      shareType: 'person',
      shareKey: person.id,
      sharePersonId: person.id,
      shareDigest: 'a'.repeat(64),
      caption: 'A fixture note.',
    });
    const comment = await insertComment(db, { postId: share.id, authorId: kind.user.id });
    await insertReport(db, {
      reporterId: kind.other.id,
      targetType: 'comment',
      targetId: comment.id,
    });
    await markDeleting(kind.user.id);

    await run(kind.user.id, clock);

    const left = await db.select().from(posts).where(eq(posts.authorId, kind.user.id));
    expect(left).toMatchObject([
      {
        id: share.id,
        kind: 'post',
        caption: null,
        status: 'held',
        shareType: null,
        shareKey: null,
        sharePersonId: null,
        shareOfficeId: null,
        shareDigest: null,
      },
    ]);
  });

  it('an open report on the profile keeps what the review shows of it', async () => {
    const clock = new FakeClock();
    const kind = await scenario(clock);
    const [before] = await getTestDb().select().from(users).where(eq(users.id, kind.user.id));
    const bioFlag = await insertModerationFlag(getTestDb(), {
      targetType: 'user',
      targetId: kind.user.id,
      field: 'bio',
    });
    const report = await insertReport(getTestDb(), {
      reporterId: kind.other.id,
      targetType: 'user',
      targetId: kind.user.id,
      reason: 'impersonation',
    });
    await markDeleting(kind.user.id);

    await run(kind.user.id, clock);

    expect(await rowsNaming(kind.user.id)).toEqual({});
    const filled = await filledColumns(kind.user.id);
    const shown = ['avatarKey', 'bio', 'bioAiScreenStatus', 'bioHeld', 'handle', 'link', 'name'];
    expect(Object.keys(filled).filter((name) => !shown.includes(name))).toEqual([]);
    const [after] = await getTestDb().select().from(users).where(eq(users.id, kind.user.id));
    for (const name of ['handle', 'name', 'bio', 'link', 'avatarKey'] as const) {
      expect(after?.[name], name).toEqual(before?.[name]);
    }
    expect(filled['handle']).toBe(kind.user.handle);
    // The current avatar's objects, and no upload, export or older picture.
    const avatarPrefix = (before?.avatarKey ?? '').replace(/[^/]+$/, '');
    expect(await objectsOf(kind.user.id)).toEqual(
      kind.objectKeys.user
        .filter((key) => avatarPrefix !== '' && key.startsWith(avatarPrefix))
        .sort(),
    );
    expect(await rowsHolding('moderation_flags', 'id', bioFlag.id)).toBe(1);

    await decide(report.id, 'dismissed');
    await run(kind.user.id, clock);
    expect(await userCount(kind.user.id)).toBe(0);
    expect(await objectsOf(kind.user.id)).toEqual([]);
    expect(await rowsHolding('moderation_flags', 'id', bioFlag.id)).toBe(0);
  });

  describe('the copies of a reported profile', () => {
    /** Somebody whose reported photo is not the one they show now, with a report on each of the two. */
    async function reportedTwice(clock: FakeClock) {
      const kind = await scenario(clock);
      const userId = kind.user.id;
      const [row] = await getTestDb().select().from(users).where(eq(users.id, userId));
      const old = avatarKeys(userId, newId());
      for (const key of [old.small, old.large]) {
        await putTestObject('media', key, new Uint8Array([1]), 'image/jpeg');
      }
      const reportOf = async (key: string | null): Promise<string> => {
        const copy = { name: 'Fixture Name', handle: null, bio: null, link: null, avatar_key: key };
        const said = { reason: 'impersonation', context: copy };
        const about = { targetType: 'user', targetId: userId };
        return (await insertReport(getTestDb(), { ...about, ...said })).id;
      };
      const reportIds = {
        old: await reportOf(old.small),
        now: await reportOf(row?.avatarKey ?? null),
      };
      return { userId, old: [old.small, old.large].sort(), shown: row?.avatarKey, reportIds };
    }

    it('stay with both photos while each report is open, and go with its decision', async () => {
      const clock = new FakeClock();
      const { userId, old, shown, reportIds } = await reportedTwice(clock);
      await markDeleting(userId);

      await run(userId, clock);
      expect(await objectsOf(userId)).toEqual(expect.arrayContaining([...old, shown]));
      expect(await readReportedProfile(getTestDb(), reportIds.old)).toMatchObject({
        avatar_key: old.at(-1),
      });

      await decide(reportIds.old, 'dismissed');
      await run(userId, clock);
      expect(await objectsOf(userId)).not.toEqual(expect.arrayContaining([old[0]]));
      expect(await objectsOf(userId)).toContain(shown);
      expect(await readReportedProfile(getTestDb(), reportIds.old)).toBeNull();
      expect(await readReportedProfile(getTestDb(), reportIds.now)).not.toBeNull();

      await decide(reportIds.now, 'actioned');
      await run(userId, clock);
      expect(await userCount(userId)).toBe(0);
      expect(await objectsOf(userId)).toEqual([]);
      expect(await readReportedProfile(getTestDb(), reportIds.now)).toBeNull();
    });

    it('go at 30 days when nobody has decided', async () => {
      const clock = new FakeClock();
      const { userId, reportIds } = await reportedTwice(clock);
      await markDeleting(userId);
      await setRequestedAt(userId, clock.now());
      await run(userId, clock);
      expect(await readReportedProfile(getTestDb(), reportIds.old)).not.toBeNull();

      clock.advance(REPORT_HOLD_MAX_DAYS * DAY_MS);
      await run(userId, clock);

      expect(await userCount(userId)).toBe(0);
      expect(await objectsOf(userId)).toEqual([]);
      for (const id of Object.values(reportIds)) {
        expect(await readReportedProfile(getTestDb(), id)).toBeNull();
        expect(await rowsHolding('reports', 'id', id)).toBe(1);
      }
    });

    it('go at once with an account that keeps nothing', async () => {
      const clock = new FakeClock();
      const { userId, reportIds } = await reportedTwice(clock);
      await markDeleting(userId);

      await run(userId, clock, true);

      expect(await objectsOf(userId)).toEqual([]);
      expect(await readReportedProfile(getTestDb(), reportIds.old)).toBeNull();
    });
  });

  it('an open report on a declaration keeps it with the name it is made in', async () => {
    const clock = new FakeClock();
    const kind = await scenario(clock);
    const [declared] = await getTestDb()
      .select()
      .from(declarations)
      .where(and(eq(declarations.userId, kind.user.id), eq(declarations.isPublic, true)));
    if (declared === undefined) {
      throw new Error('The scenario has no public declaration of the user.');
    }
    await insertReport(getTestDb(), {
      reporterId: kind.other.id,
      targetType: 'declaration',
      targetId: declared.id,
    });
    await markDeleting(kind.user.id);

    await run(kind.user.id, clock);

    expect(await rowsNaming(kind.user.id)).toEqual({ 'declarations.user_id': 1 });
    expect(Object.keys(await filledColumns(kind.user.id)).sort()).toEqual(['handle', 'name']);
    const [held] = await getTestDb()
      .select()
      .from(declarations)
      .where(eq(declarations.id, declared.id));
    expect(held).toEqual({
      ...declared,
      hiddenAt: clock.now(),
      ballotLine: null,
      planState: {},
      nameInAlerts: false,
      announcedAt: null,
    });
  });

  it('of two reported items, the decided one goes first', async () => {
    const clock = new FakeClock();
    const kind = await scenario(clock);
    const [first = '', second = ''] = kind.social.postIds;
    const one = await insertReport(getTestDb(), {
      reporterId: kind.social.friendId,
      targetType: 'post',
      targetId: first,
    });
    await insertReport(getTestDb(), {
      reporterId: kind.social.friendId,
      targetType: 'post',
      targetId: second,
    });
    await markDeleting(kind.user.id);
    await run(kind.user.id, clock);
    expect(await rowsNaming(kind.user.id)).toEqual({ 'posts.author_id': 2 });

    await decide(one.id, 'actioned');
    await run(kind.user.id, clock);

    expect(await rowsNaming(kind.user.id)).toEqual({ 'posts.author_id': 1 });
    expect(await rowsHolding('posts', 'id', first)).toBe(0);
    expect(await postObjectsOf([first])).toEqual([]);
    expect((await postObjectsOf([second])).length).toBeGreaterThan(0);
  });

  it('a child-safety report keeps the identity a legal hold records', async () => {
    const clock = new FakeClock();
    const kind = await scenario(clock);
    const reported = kind.social.postIds[0] ?? '';
    const report = await insertReport(getTestDb(), {
      reporterId: kind.social.friendId,
      targetType: 'post',
      targetId: reported,
      reason: 'child_safety',
    });
    const signIns = await signInsOf(kind.user.id);
    expect(signIns.map((row) => row.provider)).toEqual(['apple', 'email', 'google']);
    const [before] = await getTestDb().select().from(users).where(eq(users.id, kind.user.id));
    const [original] = await getTestDb()
      .select()
      .from(uploads)
      .where(eq(uploads.id, kind.social.uploadIds[0] ?? ''));
    await markDeleting(kind.user.id);
    const first = await runJob(
      accountDelete,
      { userId: kind.user.id, skipDeferral: false },
      { clock },
    );
    expect(first.outcome).toBe('completed');

    // The post, the sign-in methods and the one original the snapshot reads; nothing else.
    expect(await rowsNaming(kind.user.id)).toEqual({
      'auth_identities.user_id': 3,
      'posts.author_id': 1,
      'uploads.user_id': 1,
    });
    expect(Object.keys(await filledColumns(kind.user.id)).sort()).toEqual([
      'email',
      'emailStatus',
      'handle',
    ]);
    expect(await objectsOf(kind.user.id)).toEqual([original?.key]);
    const held = await signInsOf(kind.user.id);
    for (const row of held) {
      expect(row).toEqual({
        ...row,
        refreshTokenEnc: null,
        clientId: null,
        isPrivateEmail: null,
        email: null,
        emailVerified: null,
      });
    }
    // Nothing finds it by its value and nothing is sent to it.
    expect(await getTestDb().select().from(users).where(eq(users.email, kind.user.email))).toEqual(
      [],
    );
    const mail = await runJob(notifyEmail, {
      template: 'signin_method_added',
      userId: kind.user.id,
      provider: 'google',
    });
    expect(mail.mailer.sent).toEqual([]);

    // The address and the sign-in methods open a new account, which the checks leave alone.
    const again = newId();
    await getTestDb().insert(users).values({ id: again, email: kind.user.email });
    await getTestDb()
      .insert(authIdentities)
      .values(signIns.map(({ provider, subject }) => ({ userId: again, provider, subject })));
    const state = await heldState(kind);
    await run(kind.user.id, clock);
    expect(await heldState(kind)).toEqual(state);
    expect(await signInsOf(again)).toHaveLength(3);

    // A legal hold started now records what it would have recorded before the deletion.
    const holdId = newId();
    const holding = await runJob(
      legalHoldJob,
      {
        holdId,
        reason: 'ncmec_report',
        targetType: 'post',
        targetId: reported,
        adminId: kind.other.id,
      },
      { clock },
    );
    expect(holding.outcome).toBe('completed');
    const [stored] = await getTestDb().select().from(legalHolds).where(eq(legalHolds.id, holdId));
    expect(stored?.userSnapshot).toEqual({
      user: {
        id: kind.user.id,
        handle: kind.user.handle,
        email: kind.user.email,
        created_at: before?.createdAt.toISOString(),
      },
      identities: signIns.map(({ provider, subject }) => ({ provider, subject })),
      uploads: [
        {
          id: original?.id,
          key: original?.key,
          content_type: original?.contentType,
          bytes: original?.bytes,
          sha256: original?.sha256,
          created_at: original?.createdAt.toISOString(),
        },
      ],
      content: { caption: expect.stringContaining(marker()), slides: [] },
    });
    expect(stored?.objectKeys).toContain(`holds/${holdId}/${original?.key ?? ''}`);

    // Decided, everything of the account goes; the hold and the new account stay.
    await decide(report.id, 'dismissed');
    await run(kind.user.id, clock);
    expect(await userCount(kind.user.id)).toBe(0);
    expect(await signInsOf(kind.user.id)).toEqual([]);
    expect(await objectsOf(kind.user.id)).toEqual([]);
    expect(await userCount(again)).toBe(1);
    expect(await signInsOf(again)).toHaveLength(3);
    expect(await rowsHolding('legal_holds', 'id', holdId)).toBe(1);
    // The legal hold leaves the ban a suspension for it would: of the plain values, not the held.
    const ring = testKeys();
    expect(new Set((await bansStored()).map((ban) => ban.identityHash))).toEqual(
      new Set([
        keyedHash(ring, { kind: 'email', email: kind.user.email }),
        ...signIns.map((row) =>
          keyedHash(ring, {
            kind: 'subject',
            provider: row.provider as 'email' | 'apple' | 'google',
            subject: row.subject,
          }),
        ),
      ]),
    );
    expect((await bansStored()).every((ban) => ban.reason === 'legal')).toBe(true);

    for (const value of [kind.user.email, kind.user.handle, kind.user.id]) {
      expect(anyLineHolds(value)).toBe(false);
    }
    for (const { subject } of signIns) {
      expect(anyLineHolds(subject)).toBe(false);
    }
  });

  it('a held identity goes with a dismissal, at 30 days, and before other held content', async () => {
    for (const end of ['dismissed', 'days', 'other'] as const) {
      const clock = new FakeClock();
      const kind = await scenario(clock);
      const target = { targetType: 'post', targetId: kind.social.postIds[0] ?? '' };
      const report = await insertReport(getTestDb(), {
        reporterId: kind.social.friendId,
        reason: 'child_safety',
        ...target,
      });
      if (end === 'other') {
        await insertReport(getTestDb(), {
          reporterId: kind.social.blockedId,
          reason: 'spam',
          ...target,
        });
      }
      await markDeleting(kind.user.id);
      await setRequestedAt(kind.user.id, clock.now());
      await run(kind.user.id, clock);
      expect(await signInsOf(kind.user.id)).toHaveLength(3);

      if (end === 'days') {
        clock.advance(REPORT_HOLD_MAX_DAYS * DAY_MS);
      } else {
        await decide(report.id, 'dismissed');
      }
      await run(kind.user.id, clock);

      expect(await signInsOf(kind.user.id)).toEqual([]);
      expect(await objectsOf(kind.user.id)).toEqual([]);
      // No hold and no suspension, so no ban, as after any deletion.
      expect(await bansStored()).toEqual([]);
      if (end === 'other') {
        // The other report still keeps the post, and no identity with it.
        expect(await rowsNaming(kind.user.id)).toEqual({ 'posts.author_id': 1 });
        expect(await filledColumns(kind.user.id)).toEqual({});
      } else {
        expect(await userCount(kind.user.id)).toBe(0);
      }
    }
  });

  it('no other report reason keeps the identity', async () => {
    const clock = new FakeClock();
    const others = ReportReasonSchema.options.filter((reason) => reason !== 'child_safety');
    expect(others).toHaveLength(ReportReasonSchema.options.length - 1);
    for (const reason of others) {
      const author = await insertUser(getTestDb(), {}, { now: clock.now() });
      await getTestDb()
        .insert(authIdentities)
        .values({ userId: author.id, provider: 'google', subject: `fixture-${author.id}` });
      const post = await insertPost(getTestDb(), { authorId: author.id });
      await insertReport(getTestDb(), { targetType: 'post', targetId: post.id, reason });
      await markDeleting(author.id);
      await run(author.id, clock);
      expect(await rowsNaming(author.id), reason).toEqual({ 'posts.author_id': 1 });
      expect(await filledColumns(author.id), reason).toEqual({});
    }
  });

  it('waits for a decision with nothing else locked', async () => {
    const clock = new FakeClock();
    const kind = await scenario(clock);
    // The run lowers the counters of the other user's post, which a decision on the comment locks.
    const report = await insertReport(getTestDb(), {
      reporterId: kind.other.id,
      targetType: 'comment',
      targetId: kind.social.userCommentId,
    });
    await markDeleting(kind.user.id);

    const running: Promise<void>[] = [];
    await getTestDb().transaction(async (admin) => {
      await admin.execute(sql`select id from reports where id = ${report.id}::uuid for update`);
      running.push(run(kind.user.id, clock));
      await vi.waitFor(
        async () => {
          // Not in the admin's transaction, which would keep the first answer's list of sessions.
          const [row] = await getTestDb().execute<{ waiting: boolean }>(
            sql`select exists (select 1 from pg_locks l
                  join pg_stat_activity a on a.pid = l.pid
                  where not l.granted and a.datname = current_database()) as waiting`,
            'objects',
          );
          expect(row?.waiting).toBe(true);
        },
        { timeout: 15_000, interval: 50 },
      );
      // `nowait` fails at once when the waiting run holds the row.
      await admin.execute(
        sql`select id from posts where id = ${kind.social.otherPostId}::uuid for update nowait`,
      );
    });
    await Promise.all(running);
    expect(await rowsNaming(kind.user.id)).toEqual({ 'comments.author_id': 1 });
  });

  it('waits while a legal hold on their content is being made', async () => {
    const clock = new FakeClock();
    const kind = await scenario(clock);
    const holdId = newId();
    // The admin asked for the hold and dismissed the report; the hold's job has not run yet.
    await createEnqueue(await createTestBoss())('legal.hold', {
      holdId,
      reason: 'ncmec_report',
      targetType: 'post',
      targetId: kind.social.postIds[0] ?? '',
      adminId: kind.other.id,
    });
    await markDeleting(kind.user.id);

    await run(kind.user.id, clock, true);
    expect(await signInsOf(kind.user.id)).toHaveLength(3);
    expect(lines('account.delete.waiting')).toEqual([
      expect.objectContaining({ reason: 'legal_hold' }),
    ]);
    expect((await queuedDeletionsOf(kind.user.id)).map((job) => job.data)).toEqual([
      { userId: kind.user.id, skipDeferral: true },
    ]);

    expect((await runQueued({ queues: ['legal.hold'], clock })).map((job) => job.outcome)).toEqual([
      'completed',
    ]);
    await run(kind.user.id, clock, true);
    expect(await userCount(kind.user.id)).toBe(0);
    const [stored] = await getTestDb().select().from(legalHolds).where(eq(legalHolds.id, holdId));
    expect(stored?.userSnapshot).toMatchObject({ user: { email: kind.user.email } });
  });

  it('waits for a legal hold whose job failed for good, until one is made', async () => {
    const clock = new FakeClock();
    const kind = await scenario(clock);
    const db = getTestDb();
    const target = kind.social.postIds[0] ?? '';
    const enqueue = createEnqueue(await createTestBoss());
    const ask = async (): Promise<string> => {
      const holdId = newId();
      await enqueue('legal.hold', {
        holdId,
        reason: 'ncmec_report',
        targetType: 'post',
        targetId: target,
        adminId: kind.other.id,
      });
      await db.insert(adminActions).values({
        id: newId(),
        adminId: kind.other.id,
        action: 'legal_hold.request',
        target: { type: 'post', id: target, reason: 'ncmec_report', hold_id: holdId },
        createdAt: clock.now(),
      });
      return holdId;
    };
    await ask();
    const before = await postObjectsOf([target]);
    await db.execute(sql`update pgboss.job set state = 'failed' where name = 'legal.hold'`);
    await markDeleting(kind.user.id);

    await run(kind.user.id, clock);
    // A day later the queue has forgotten the job.
    await db.execute(sql`delete from pgboss.job where name = 'legal.hold'`);
    await run(kind.user.id, clock);
    expect(lines('account.delete.waiting')).toHaveLength(2);
    expect(await postObjectsOf([target])).toEqual(before);
    expect(await signInsOf(kind.user.id)).toHaveLength(3);

    clock.advance(1000);
    const holdId = await ask();
    await runQueued({ queues: ['legal.hold'], clock });
    // The first request stays in the log, and the hold that was made stands for it.
    await run(kind.user.id, clock);
    expect(await userCount(kind.user.id)).toBe(0);
    const [stored] = await db.select().from(legalHolds).where(eq(legalHolds.id, holdId));
    expect(stored?.objectKeys.length).toBeGreaterThan(0);
    expect(stored?.userSnapshot).toMatchObject({ user: { email: kind.user.email } });
  });

  it('waits for a legal hold asked for while the run was already looking', async () => {
    const clock = new FakeClock();
    const kind = await scenario(clock);
    const target = kind.social.postIds[0] ?? '';
    const report = await insertReport(getTestDb(), {
      reporterId: kind.social.friendId,
      targetType: 'post',
      targetId: target,
      reason: 'child_safety',
    });
    const holdId = newId();
    const enqueue = createEnqueue(await createTestBoss());
    await markDeleting(kind.user.id);
    // Between the run's first look at the queue and its look at the reports, the admin asks for the
    // hold and dismisses the report.
    const fake = appleAnswering(200, async () => {
      await enqueue('legal.hold', {
        holdId,
        reason: 'ncmec_report',
        targetType: 'post',
        targetId: target,
        adminId: kind.other.id,
      });
      await decide(report.id, 'dismissed');
    });
    const before = await postObjectsOf([target]);
    expect(before.length).toBeGreaterThan(0);

    const result = await runJob(
      accountDelete,
      { userId: kind.user.id, skipDeferral: false },
      { clock, env: APPLE_ENV, outbound: fake.fetch },
    );

    expect(result.outcome).toBe('completed');
    expect(fake.calls).toHaveLength(1);
    expect(lines('account.delete.waiting')).toHaveLength(1);
    expect(await signInsOf(kind.user.id)).toHaveLength(3);
    expect(await postObjectsOf([target])).toEqual(before);
    expect(await queuedDeletionsOf(kind.user.id)).toHaveLength(1);

    await runQueued({ queues: ['legal.hold'], clock });
    await run(kind.user.id, clock);
    expect(await userCount(kind.user.id)).toBe(0);
    const [stored] = await getTestDb().select().from(legalHolds).where(eq(legalHolds.id, holdId));
    expect(stored?.objectKeys.length).toBeGreaterThan(0);
    expect(stored?.userSnapshot).toMatchObject({ user: { email: kind.user.email } });
  });

  it("waits while a legal hold on the other member's message is being made", async () => {
    const clock = new FakeClock();
    const kind = await scenario(clock);
    const holdId = newId();
    // The conversation goes for both members, and this message with it.
    await createEnqueue(await createTestBoss())('legal.hold', {
      holdId,
      reason: 'ncmec_report',
      targetType: 'message',
      targetId: kind.social.otherMessageId,
      adminId: null,
    });
    await markDeleting(kind.user.id);

    await run(kind.user.id, clock);
    expect(lines('account.delete.waiting')).toHaveLength(1);
    expect(await userCount(kind.user.id)).toBe(1);
    expect(await rowsHolding('messages', 'id', kind.social.otherMessageId)).toBe(1);

    await runQueued({ queues: ['legal.hold'], clock });
    await run(kind.user.id, clock);
    expect(await userCount(kind.user.id)).toBe(0);
    const [stored] = await getTestDb().select().from(legalHolds).where(eq(legalHolds.id, holdId));
    expect(stored?.userSnapshot).toMatchObject({
      user: { id: kind.other.id },
      content: { body: expect.any(String) as unknown },
    });
  });

  it('waits while a legal hold on what they sent in a room is being made', async () => {
    const clock = new FakeClock();
    const kind = await scenario(clock);
    const sent = await chatAttachment(clock, Buffer.from('%PDF-1.7 fixture'), {
      in: 'discussion',
      kind: 'file',
      contentType: 'application/pdf',
      sender: kind.user,
    });
    const holdId = newId();
    await createEnqueue(await createTestBoss())('legal.hold', {
      holdId,
      reason: 'ncmec_report',
      targetType: 'room_message',
      targetId: sent.messageId,
      adminId: null,
    });
    await markDeleting(kind.user.id);

    await run(kind.user.id, clock);
    expect(lines('account.delete.waiting')).toHaveLength(1);
    expect(await userCount(kind.user.id)).toBe(1);

    await runQueued({ queues: ['legal.hold'], clock });
    await run(kind.user.id, clock);
    expect(await userCount(kind.user.id)).toBe(0);
    const [stored] = await getTestDb().select().from(legalHolds).where(eq(legalHolds.id, holdId));
    expect(stored?.objectKeys).toEqual([`holds/${holdId}/${sent.upload.key}`]);
    expect(stored?.userSnapshot).toMatchObject({ user: { email: kind.user.email } });
  });

  it("waits while a legal hold on another person's item it removes is being made", async () => {
    const clock = new FakeClock();
    const kind = await scenario(clock);
    const db = getTestDb();
    const { social } = kind;
    const [ownPost = ''] = social.postIds;
    const nested = await insertComment(db, {
      postId: social.otherPostId,
      authorId: social.friendId,
      parentId: social.otherReplyId,
    });
    const repost = await insertRepost(db, { original: ownPost, authorId: social.friendId });
    const repostMedia = await insertPostMedia(db, { postId: repost.id });
    const onRepost = await insertComment(db, { postId: repost.id, authorId: kind.other.id });
    const removed = [
      ['a comment on their post', 'comment', social.otherCommentId],
      ['a reply under their comment', 'comment', social.otherReplyId],
      ['a reply under that reply', 'comment', nested.id],
      ['a repost of their post', 'post', repost.id],
      ['the media of that repost', 'post_media', repostMedia.id],
      ['a comment on that repost', 'comment', onRepost.id],
      ['the sender of a photo stored in their conversation', 'user', kind.other.id],
    ] as const;
    const enqueue = createEnqueue(await createTestBoss());
    const hold = async (targetType: 'comment' | 'post' | 'post_media' | 'user', id: string) => {
      const holdId = newId();
      await db.execute(sql`delete from pgboss.job where name = 'legal.hold'`);
      await enqueue('legal.hold', {
        holdId,
        reason: 'ncmec_report',
        targetType,
        targetId: id,
        adminId: null,
      });
      return holdId;
    };
    await markDeleting(kind.user.id);

    const waited: string[] = [];
    for (const [name, targetType, id] of removed) {
      await hold(targetType, id);
      const before = lines('account.delete.waiting').length;
      await run(kind.user.id, clock);
      if (lines('account.delete.waiting').length > before) {
        waited.push(name);
      }
    }
    expect(waited).toEqual(removed.map(([name]) => name));
    expect(await userCount(kind.user.id)).toBe(1);

    // The hold's snapshot has the other person's text, and then the deletion goes on.
    const [comment] = await db
      .select({ body: comments.body })
      .from(comments)
      .where(eq(comments.id, social.otherCommentId));
    const holdId = await hold('comment', social.otherCommentId);
    await runQueued({ queues: ['legal.hold'], clock });
    const [stored] = await db.select().from(legalHolds).where(eq(legalHolds.id, holdId));
    expect(stored?.userSnapshot).toMatchObject({
      user: { id: kind.other.id },
      content: { body: comment?.body },
    });

    // A hold on what the deletion leaves alone does not stop it.
    await hold('post', social.otherPostId);
    await enqueue('legal.hold', {
      holdId: newId(),
      reason: 'ncmec_report',
      targetType: 'user',
      targetId: social.friendId,
      adminId: null,
    });
    await run(kind.user.id, clock);
    expect(await userCount(kind.user.id)).toBe(0);
    expect(await rowsHolding('comments', 'id', social.otherCommentId)).toBe(0);
  });

  it('skipDeferral keeps nothing', async () => {
    const clock = new FakeClock();
    const minor = await scenario(clock);
    await insertReport(getTestDb(), {
      reporterId: minor.other.id,
      targetType: 'user',
      targetId: minor.user.id,
    });
    await markDeleting(minor.user.id);
    await run(minor.user.id, clock, true);
    expect(await userCount(minor.user.id)).toBe(0);
    expect(await queuedDeletionsOf(minor.user.id)).toEqual([]);
  });

  it('a decided report, or one the user filed, does not delay it', async () => {
    const clock = new FakeClock();
    // The scenario holds a dismissed report about the user's post and the user's open report.
    const kind = await scenario(clock);
    await insertReport(getTestDb(), {
      reporterId: kind.user.id,
      targetType: 'user',
      targetId: kind.other.id,
    });
    // And their open report on a message the other user sent them.
    const filedId = newId();
    await getTestDb().transaction(async (tx) => {
      await tx.insert(reports).values(
        makeReport({
          id: filedId,
          reporterId: kind.user.id,
          targetType: 'message',
          targetId: kind.social.otherMessageId,
          reason: 'harassment',
        }),
      );
      await attachReportContext(tx, {
        reportId: filedId,
        reporterId: kind.user.id,
        conversationId: kind.social.activeConversationId,
        anchorMessageId: kind.social.otherMessageId,
        kind: 'message',
      });
    });
    await markDeleting(kind.user.id);

    const result = await runJob(
      accountDelete,
      { userId: kind.user.id, skipDeferral: false },
      { clock },
    );

    expect(result.outcome).toBe('completed');
    expect(await userCount(kind.user.id)).toBe(0);
    expect(await queuedDeletionsOf(kind.user.id)).toEqual([]);
    // The report they filed stays open for the moderators, with its captured messages and no reporter.
    const [filed] = await getTestDb()
      .select({
        reporterId: reports.reporterId,
        status: reports.status,
        captured: sql<boolean>`${reports.context} is not null`,
      })
      .from(reports)
      .where(eq(reports.id, filedId));
    expect(filed).toEqual({ reporterId: null, status: 'open', captured: true });
    expect(await rowsHolding('conversations', 'id', kind.social.activeConversationId)).toBe(0);
  });

  it('legal holds do not delay it', async () => {
    const clock = new FakeClock();
    const kind = await scenario(clock);
    const hold = await insertLegalHold(getTestDb(), {
      targetType: 'post',
      targetId: kind.social.postIds[0] ?? '',
      userId: kind.user.id,
    });
    const legalKey = `holds/${hold.id}/original.jpg`;
    await putTestObject('legal', legalKey, new Uint8Array([0xff, 0xd8, 0xff]), 'image/jpeg');
    await getTestDb()
      .update(legalHolds)
      .set({ objectKeys: [legalKey] })
      .where(eq(legalHolds.id, hold.id));
    await markDeleting(kind.user.id);

    const result = await runJob(
      accountDelete,
      { userId: kind.user.id, skipDeferral: false },
      { clock },
    );

    expect(result.outcome).toBe('completed');
    expect(await userCount(kind.user.id)).toBe(0);
    expect(await queuedDeletionsOf(kind.user.id)).toEqual([]);
    expect(await listTestKeys('legal', `holds/${hold.id}/`)).toEqual([legalKey]);
    const [row] = await getTestDb()
      .select({ status: legalHolds.status, userId: legalHolds.userId })
      .from(legalHolds)
      .where(eq(legalHolds.id, hold.id));
    expect(row).toEqual({ status: 'active', userId: kind.user.id });
  });

  it('suspended accounts leave a ban', async () => {
    const clock = new FakeClock();
    const kind = await scenario(clock, { suspended: true });
    const identities = await getTestDb()
      .select({ provider: authIdentities.provider, subject: authIdentities.subject })
      .from(authIdentities)
      .where(eq(authIdentities.userId, kind.user.id));
    expect(identities.map((identity) => identity.provider).sort()).toEqual([
      'apple',
      'email',
      'google',
    ]);
    await markDeleting(kind.user.id);

    const result = await runJob(
      accountDelete,
      { userId: kind.user.id, skipDeferral: false },
      { clock },
    );

    expect(result.outcome).toBe('completed');
    const keys = testKeys();
    const providers = { email: 'email', apple: 'apple', google: 'google' } as const;
    const expected = [
      ...identities.map((identity) => ({
        identityHash: keyedHash(keys, {
          kind: 'subject',
          provider: providers[identity.provider as keyof typeof providers],
          subject: identity.subject,
        }),
        kind: 'subject',
        reason: 'spam',
      })),
      {
        identityHash: keyedHash(keys, { kind: 'email', email: kind.user.email }),
        kind: 'email',
        reason: 'spam',
      },
    ];
    const bans = await bansStored();
    expect(bans).toHaveLength(4);
    expect(bans).toEqual(expect.arrayContaining(expected));
    const text = JSON.stringify(bans);
    for (const value of [
      kind.user.id,
      kind.user.email,
      kind.user.email.toLowerCase(),
      ...identities.map((identity) => identity.subject),
    ]) {
      expect(text.includes(value), 'a value in clear').toBe(false);
    }
    expect(lines('account.deleted')).toEqual([expect.objectContaining({ banned: 4 })]);
  });

  // An account made with the freed address and sign-in methods of a deleted one.
  async function signUpAgain(
    tx: Db | Tx,
    email: string,
    signIns: readonly { provider: string; subject: string }[],
  ): Promise<string> {
    const id = newId();
    await tx.insert(users).values({ id, email });
    await tx
      .insert(authIdentities)
      .values(signIns.map(({ provider, subject }) => ({ userId: id, provider, subject })));
    return id;
  }

  async function accountOf(userId: string) {
    const [row] = await getTestDb()
      .select({
        status: users.status,
        suspendedAt: users.suspendedAt,
        suspendedReason: users.suspendedReason,
      })
      .from(users)
      .where(eq(users.id, userId));
    return row;
  }

  // An account deleted under an open child-safety report, whose identity is held.
  async function heldForChildSafety(clock: FakeClock) {
    const kind = await scenario(clock);
    const report = await insertReport(getTestDb(), {
      reporterId: kind.social.friendId,
      targetType: 'post',
      targetId: kind.social.postIds[0] ?? '',
      reason: 'child_safety',
    });
    const signIns = await signInsOf(kind.user.id);
    await markDeleting(kind.user.id);
    await run(kind.user.id, clock);
    expect(await bansStored()).toEqual([]);
    return { kind, report, signIns };
  }

  // Until a statement waits on a lock another transaction holds.
  async function untilSomethingWaits(): Promise<void> {
    await vi.waitFor(async () => {
      const [row] = await getTestDb().execute<{ count: number }>(
        sql`select count(*)::int as count from pg_stat_activity
            where datname = current_database() and wait_event_type = 'Lock'`,
        'objects',
      );
      expect(row?.count).toBeGreaterThan(0);
    }, 10_000);
  }

  // What an admin's suspension writes on an account that is being deleted.
  async function suspendDeleting(userId: string, reason: string, at: Date): Promise<void> {
    await getTestDb()
      .update(users)
      .set({ suspendedAt: at, suspendedReason: reason })
      .where(eq(users.id, userId));
  }

  it('a suspension made while the deletion runs still leaves a ban, and it finishes', async () => {
    const clock = new FakeClock();
    const kind = await scenario(clock);
    const signIns = await signInsOf(kind.user.id);
    await markDeleting(kind.user.id);
    // The run has read the account by the time it calls Apple.
    const outbound = appleAnswering(200, () =>
      suspendDeleting(kind.user.id, 'content_policy', clock.now()),
    );

    const result = await runJob(
      accountDelete,
      { userId: kind.user.id, skipDeferral: false },
      { clock, env: APPLE_ENV, outbound: outbound.fetch },
    );

    expect(result.outcome).toBe('completed');
    expect(await userCount(kind.user.id)).toBe(0);
    const bans = await bansStored();
    expect(bans).toHaveLength(signIns.length + 1);
    expect(bans.every((ban) => ban.reason === 'content_policy')).toBe(true);
    const text = JSON.stringify(bans);
    for (const value of [kind.user.email, ...signIns.map(({ subject }) => subject)]) {
      expect(text.includes(value), 'a value in clear').toBe(false);
    }
  });

  it('a suspension of an account held for a report bans it, and the rest still goes', async () => {
    const clock = new FakeClock();
    const { kind, report, signIns } = await heldForChildSafety(clock);
    await suspendDeleting(kind.user.id, 'content_policy', clock.now());
    await run(kind.user.id, clock);
    const bans = await bansStored();
    expect(new Set(bans.map((ban) => ban.identityHash))).toEqual(
      new Set([
        keyedHash(testKeys(), { kind: 'email', email: kind.user.email }),
        ...signIns.map(({ provider, subject }) =>
          keyedHash(testKeys(), {
            kind: 'subject',
            provider: provider as 'email' | 'apple' | 'google',
            subject,
          }),
        ),
      ]),
    );
    await decide(report.id, 'actioned');
    await run(kind.user.id, clock);
    expect(await userCount(kind.user.id)).toBe(0);
    expect(await bansStored()).toHaveLength(bans.length);
  });

  it('a late ban reaches the account made in between, and tells it nothing', async () => {
    const clock = new FakeClock();
    const { kind, report, signIns } = await heldForChildSafety(clock);
    const again = await signUpAgain(getTestDb(), kind.user.email, signIns);
    // Another person.
    const stranger = await insertUser(getTestDb(), {}, { now: clock.now() });
    await suspendDeleting(kind.user.id, 'content_policy', clock.now());
    await decide(report.id, 'actioned');
    const mailBefore = (await peekQueue('notify.email')).length;
    await run(kind.user.id, clock);

    expect(await userCount(kind.user.id)).toBe(0);
    expect(await accountOf(again)).toEqual({
      status: 'suspended',
      suspendedAt: clock.now(),
      suspendedReason: 'content_policy',
    });
    expect((await accountOf(stranger.id))?.status).toBe('active');
    // It signs in as before and sees a suspension like any other: no notice, no message.
    expect(await signInsOf(again)).toHaveLength(signIns.length);
    expect(await peekQueue('notify.email')).toHaveLength(mailBefore);
    expect(await peekQueue('notify.event')).toEqual([]);
    // The audit row says that it is a late ban, and names no other account.
    const audit = await suspensionsOf(again);
    expect(audit).toEqual([
      {
        id: expect.any(String),
        adminId: AUTOMATIC_ADMIN_ID,
        target: {
          type: 'user',
          id: again,
          reason: 'content_policy',
          note: null,
          late_ban: true,
          suspended_at: clock.now().toISOString(),
        },
      },
    ]);
    expect((await peekQueue('replay.log')).map((job) => job.data)).toEqual([
      {
        kind: 'user_suspended',
        targetId: again,
        adminActionId: audit[0]?.id,
        reason: 'content_policy',
      },
    ]);
    // The log says how many, and names nobody.
    expect(lines('account.deleted')).toEqual([expect.objectContaining({ bannedAccounts: 1 })]);
    for (const value of [again, kind.user.id, kind.user.email]) {
      expect(anyLineHolds(value)).toBe(false);
    }
  });

  it('a late ban for a legal hold reaches the new account once', async () => {
    const clock = new FakeClock();
    const legal = await heldForChildSafety(clock);
    const legalAgain = await signUpAgain(getTestDb(), legal.kind.user.email, legal.signIns);
    await insertLegalHold(getTestDb(), { userId: legal.kind.user.id });
    await run(legal.kind.user.id, clock);
    expect(await accountOf(legalAgain)).toMatchObject({
      status: 'suspended',
      suspendedReason: 'legal',
    });
    // An admin gives it back: a later run, under the same hold, leaves it so.
    await getTestDb()
      .update(users)
      .set({ status: 'active', suspendedAt: null, suspendedReason: null })
      .where(eq(users.id, legalAgain));
    await run(legal.kind.user.id, clock);
    expect((await accountOf(legalAgain))?.status).toBe('active');
  });

  // The `user.suspend` audit rows about an account.
  async function suspensionsOf(userId: string) {
    return getTestDb()
      .select({ id: adminActions.id, adminId: adminActions.adminId, target: adminActions.target })
      .from(adminActions)
      .where(
        and(
          eq(adminActions.action, 'user.suspend'),
          sql`${adminActions.target} ->> 'type' = 'user'`,
          sql`${adminActions.target} ->> 'id' = ${userId}`,
        ),
      );
  }

  it('a late under-18 ban suspends the account made in between and never deletes it', async () => {
    const clock = new FakeClock();
    // A child signs up with a parent's address and deletes; the parent then signs up with it.
    const { kind, signIns } = await heldForChildSafety(clock);
    const parent = await signUpAgain(getTestDb(), kind.user.email, signIns);
    const child = kind.user.id;
    await suspendDeleting(child, 'under_18', clock.now());
    await getTestDb().update(users).set({ under13: true }).where(eq(users.id, child));
    await run(child, clock);

    expect(await accountOf(parent)).toEqual({
      status: 'suspended',
      suspendedAt: clock.now(),
      suspendedReason: 'under_18',
    });
    const [row] = await getTestDb()
      .select({ under13: users.under13, requestedAt: users.deletionRequestedAt })
      .from(users)
      .where(eq(users.id, parent));
    expect(row).toEqual({ under13: false, requestedAt: null });
    expect(await queuedDeletionsOf(parent)).toEqual([]);
    const audit = await suspensionsOf(parent);
    expect(audit).toHaveLength(1);
    expect(audit[0]?.target).not.toHaveProperty('under_13');
    expect((await peekQueue('replay.log')).map((job) => job.data)).toEqual([
      {
        kind: 'user_suspended',
        targetId: parent,
        adminActionId: audit[0]?.id,
        reason: 'under_18',
      },
    ]);
  });

  it('a late ban leaves the other sign-ins of the newer account free', async () => {
    const clock = new FakeClock();
    const { kind, signIns } = await heldForChildSafety(clock);
    const other = { provider: 'google', subject: `fixture-other-${newId()}` } as const;
    const shared = signIns.filter(({ provider }) => provider !== 'google');
    const again = await signUpAgain(getTestDb(), kind.user.email, [...shared, other]);
    await suspendDeleting(kind.user.id, 'under_18', clock.now());
    await run(kind.user.id, clock);
    const otherHash = keyedHash(testKeys(), { kind: 'subject', ...other });
    const hashes = async (): Promise<string[]> =>
      (await bansStored()).map((ban) => ban.identityHash);
    const before = await hashes();
    expect(before).not.toContain(otherHash);
    // Nor does its own deletion ban them.
    await markDeleting(again);
    await run(again, clock);
    expect(await userCount(again)).toBe(0);
    expect((await hashes()).sort()).toEqual([...before].sort());
  });

  it.each(['a suspension of its own', 'a legal hold of its own'])(
    'an account a late ban suspended is banned for %s',
    async (cause) => {
      const clock = new FakeClock();
      const { kind, signIns } = await heldForChildSafety(clock);
      const other = { provider: 'google', subject: `fixture-other-${newId()}` } as const;
      const shared = signIns.filter(({ provider }) => provider !== 'google');
      const again = await signUpAgain(getTestDb(), kind.user.email, [...shared, other]);
      await suspendDeleting(kind.user.id, 'spam', clock.now());
      await run(kind.user.id, clock);
      await markDeleting(again);
      if (cause === 'a legal hold of its own') {
        await insertLegalHold(getTestDb(), { userId: again });
      } else {
        // Restored, and suspended again by an admin for the same reason.
        clock.advance(DAY_MS);
        await suspendDeleting(again, 'spam', clock.now());
      }
      await run(again, clock);
      expect((await bansStored()).map((ban) => ban.identityHash)).toContain(
        keyedHash(testKeys(), { kind: 'subject', ...other }),
      );
    },
  );

  it('a late ban leaves an account that is being deleted as it is', async () => {
    const clock = new FakeClock();
    const { kind, signIns } = await heldForChildSafety(clock);
    const again = await signUpAgain(getTestDb(), kind.user.email, signIns);
    await markDeleting(again);
    await suspendDeleting(kind.user.id, 'under_18', clock.now());
    await run(kind.user.id, clock);
    expect(await accountOf(again)).toEqual({
      status: 'deleting',
      suspendedAt: null,
      suspendedReason: null,
    });
    expect(await suspensionsOf(again)).toEqual([]);
    expect(await peekQueue('replay.log')).toEqual([]);
  });

  it('an older account, and an admin, are left alone by a late ban', async () => {
    const clock = new FakeClock();
    const { kind, signIns } = await heldForChildSafety(clock);
    const [first, ...others] = signIns;
    const older = await signUpAgain(getTestDb(), `older-${newId()}@example.test`, [
      first ?? { provider: 'apple', subject: 'none' },
    ]);
    await getTestDb()
      .update(users)
      .set({ createdAt: new Date(Date.now() - 400 * DAY_MS) })
      .where(eq(users.id, older));
    const admin = await signUpAgain(getTestDb(), `admin-${newId()}@example.test`, others);
    await getTestDb().update(users).set({ role: 'admin' }).where(eq(users.id, admin));
    await suspendDeleting(kind.user.id, 'spam', clock.now());
    await run(kind.user.id, clock);
    expect((await bansStored()).length).toBe(signIns.length + 1);
    expect((await accountOf(older))?.status).toBe('active');
    expect((await accountOf(admin))?.status).toBe('active');
  });

  it('a sign-up still being written when the ban is made is seen once it is there', async () => {
    const clock = new FakeClock();
    const { kind, signIns } = await heldForChildSafety(clock);
    await suspendDeleting(kind.user.id, 'spam', clock.now());
    const hashes = [
      { kind: 'email', email: kind.user.email } as const,
      ...signIns.map(
        ({ provider, subject }) =>
          ({
            kind: 'subject',
            provider: provider as 'email' | 'apple' | 'google',
            subject,
          }) as const,
      ),
    ].flatMap((input) => keyedHashCandidates(testKeys(), input));
    const { again, banning } = await getTestDb().transaction(async (tx) => {
      // A sign-up locks what it is about to look for in the bans, finds none and writes.
      await lockIdentityHashes(tx, hashes);
      const id = await signUpAgain(tx, kind.user.email, signIns);
      const running = run(kind.user.id, clock);
      await untilSomethingWaits();
      expect(await bansStored()).toEqual([]);
      return { again: id, banning: running };
    });
    await banning;
    expect(await accountOf(again)).toMatchObject({ status: 'suspended', suspendedReason: 'spam' });
  });

  it('an under-18 account leaves an under_18 ban', async () => {
    const clock = new FakeClock();
    const db = getTestDb();
    // The state E-ME-12's minor branch leaves: suspended for under_18, then deleting.
    const minor = await insertUser(
      db,
      { status: 'suspended', suspendedAt: clock.now(), suspendedReason: 'under_18' },
      { now: clock.now() },
    );
    const email = minor.email ?? '';
    expect(email).not.toBe('');
    await db.delete(authIdentities).where(eq(authIdentities.userId, minor.id));
    const subject = `fixture-apple-minor-${newId()}`;
    await db.insert(authIdentities).values({ userId: minor.id, provider: 'apple', subject });
    await markDeleting(minor.id);

    const result = await runJob(
      accountDelete,
      { userId: minor.id, skipDeferral: false },
      { clock },
    );

    expect(result.outcome).toBe('completed');
    expect(await userCount(minor.id)).toBe(0);
    const keys = testKeys();
    const bans = await bansStored();
    expect(bans).toHaveLength(2);
    expect(bans).toEqual(
      expect.arrayContaining([
        {
          identityHash: keyedHash(keys, { kind: 'subject', provider: 'apple', subject }),
          kind: 'subject',
          reason: 'under_18',
        },
        {
          identityHash: keyedHash(keys, { kind: 'email', email }),
          kind: 'email',
          reason: 'under_18',
        },
      ]),
    );
    const text = JSON.stringify(bans);
    for (const value of [minor.id, email, email.toLowerCase(), subject]) {
      expect(text.includes(value), 'a value in clear').toBe(false);
    }
  });

  it('feed logs and suggestions about the user go', async () => {
    const clock = new FakeClock();
    const kind = await scenario(clock);
    await markDeleting(kind.user.id);
    expect(await rowsHolding('feed_events', 'user_id', kind.user.id)).toBe(1);
    expect(await rowsHolding('feed_features', 'user_id', kind.user.id)).toBe(1);
    expect(await suggestionsOf(kind.user.id)).toBe(1);

    const result = await runJob(
      accountDelete,
      { userId: kind.user.id, skipDeferral: false },
      { clock },
    );

    expect(result.outcome).toBe('completed');
    expect(await rowsHolding('feed_events', 'user_id', kind.user.id)).toBe(0);
    expect(await rowsHolding('feed_features', 'user_id', kind.user.id)).toBe(0);
    expect(await suggestionsOf(kind.user.id)).toBe(0);
    for (const table of ['feed_snapshots', 'feed_hides', 'feed_seen', 'user_affinities']) {
      expect(await rowsHolding(table, 'user_id', kind.user.id), table).toBe(0);
    }
    // The other user's own event and their suggestion of a third account remain.
    expect(await rowsHolding('feed_events', 'user_id', kind.other.id)).toBe(1);
    const theirs = await getTestDb()
      .select({ targetType: suggestions.targetType, targetId: suggestions.targetId })
      .from(suggestions)
      .where(eq(suggestions.userId, kind.other.id));
    expect(theirs).toEqual([{ targetType: 'user', targetId: kind.feed.otherSuggestedId }]);
  });

  it('runs twice safely', async () => {
    const clock = new FakeClock();
    const kind = await scenario(clock, { suspended: true });
    const postId = kind.social.otherPostId;
    const stays = await insertUser(getTestDb(), {}, { now: clock.now() });
    await insertLike(getTestDb(), { userId: stays.id, postId, createdAt: clock.now() });
    await markDeleting(kind.user.id);
    const payload = { userId: kind.user.id, skipDeferral: false };
    const snapshot = async (): Promise<unknown> => ({
      counters: await storedCounters(postId),
      bans: (await bansStored()).length,
      reports: (await getTestDb().select().from(reports)).length,
      flags: (await getTestDb().select().from(moderationFlags)).length,
      posts: (await getTestDb().select().from(posts)).length,
      handles: (await getTestDb().select().from(reservedHandles)).length,
      objects: await postObjectsOf([...kind.social.postIds, postId]),
      conversationObjects: await conversationObjectsOf([
        kind.social.activeConversationId,
        kind.social.sharedCardConversationId,
      ]),
      blockedOriginal: await getTestObject('media', kind.social.otherBlockedOriginalKey),
      blockedUploadGone: await objectDeletedAt(kind.social.otherBlockedUploadId),
      messages: await getTestDb().execute(
        sql`select id, conversation_id, shared_type, shared_id, deleted_at::text from messages
            order by id`,
        'objects',
      ),
      conversations: await getTestDb().execute(
        sql`select id, last_message_id from conversations order by id`,
        'objects',
      ),
    });

    expect((await runJob(accountDelete, payload, { clock })).outcome).toBe('completed');
    const first = await snapshot();
    const second = await runJob(accountDelete, payload, { clock });

    expect(second.outcome).toBe('completed');
    expect(await snapshot()).toEqual(first);
    expect(await storedCounters(postId)).toEqual(await trueCounters(postId));
    expect(lines('account.delete.skipped')).toEqual([expect.objectContaining({ reason: 'gone' })]);
    // The conversation rows are in the state the first run left.
    expect(await sharedCardsNaming(kind.user.id)).toBe(0);
    expect(await objectDeletedAt(kind.social.otherBlockedUploadId)).toEqual(clock.now());
    expect(await rowsHolding('conversations', 'id', kind.social.sharedCardConversationId)).toBe(1);
  });

  it('conversations go for both', async () => {
    const clock = new FakeClock();
    const kind = await scenario(clock);
    const active = kind.social.activeConversationId;
    const request = kind.social.requestConversationId;
    const theirMessage = kind.social.otherMessageId;
    expect(await rowsHolding('conversations', 'id', active)).toBe(1);
    expect(await rowsHolding('conversations', 'id', request)).toBe(1);
    expect(await membershipsOf(kind.other.id, active)).toBe(1);
    expect(await rowsHolding('messages', 'id', theirMessage)).toBe(1);
    await markDeleting(kind.user.id);

    const result = await runJob(
      accountDelete,
      { userId: kind.user.id, skipDeferral: false },
      { clock },
    );

    expect(result.outcome).toBe('completed');
    expect(await rowsHolding('conversations', 'id', active)).toBe(0);
    expect(await rowsHolding('conversations', 'id', request)).toBe(0);
    expect(await membershipsOf(kind.other.id, active)).toBe(0);
    expect(await rowsHolding('messages', 'id', theirMessage)).toBe(0);
    expect(await rowsHolding('messages', 'conversation_id', active)).toBe(0);
    expect(await rowsHolding('messages', 'conversation_id', request)).toBe(0);
  });

  it('a shared profile card reads as removed', async () => {
    const clock = new FakeClock();
    const kind = await scenario(clock);
    const conversationId = kind.social.sharedCardConversationId;
    const card = kind.social.sharedCardMessageId;
    const earlier = kind.social.sharedCardEarlierMessageId;
    const readMessages = async (): Promise<Record<string, unknown>[]> =>
      getTestDb().execute(
        sql`select id, sender_id, body, status, shared_type, shared_id, deleted_at, created_at
            from messages where conversation_id = ${conversationId}::uuid order by id`,
        'objects',
      );
    const readConversation = async (): Promise<Record<string, unknown> | undefined> =>
      (
        await getTestDb().execute(
          sql`select last_message_id, last_preview, status from conversations
              where id = ${conversationId}::uuid`,
          'objects',
        )
      )[0];
    const before = await readMessages();
    expect(before.map((row) => [row['id'], row['shared_type'], row['shared_id']])).toEqual([
      [earlier, null, null],
      [card, 'user', kind.user.id],
    ]);
    expect(await readConversation()).toEqual({
      last_message_id: card,
      last_preview: null,
      status: 'active',
    });
    await markDeleting(kind.user.id);

    const result = await runJob(
      accountDelete,
      { userId: kind.user.id, skipDeferral: false },
      { clock },
    );

    expect(result.outcome).toBe('completed');
    const after = await readMessages();
    const [earlierAfter, cardAfter] = after;
    // The card names no one and reads as removed.
    expect(cardAfter).toEqual({
      ...before[1],
      shared_type: null,
      shared_id: null,
      deleted_at: expect.anything(),
    });
    // The other message is untouched, and the conversation stays for the two users.
    expect(earlierAfter).toEqual(before[0]);
    expect(await readConversation()).toEqual({
      last_message_id: card,
      last_preview: null,
      status: 'active',
    });
    expect(await membershipsOf(kind.other.id, conversationId)).toBe(1);
    expect(await membershipsOf(kind.social.sharedCardThirdUserId, conversationId)).toBe(1);
  });

  it('an open report on a conversation keeps its reported messages, at most 30 days', async () => {
    const clock = new FakeClock();
    const kind = await scenario(clock);
    const reportId = await reportActiveConversation(kind, 'conversation');
    await markDeleting(kind.user.id);
    const payload = { userId: kind.user.id, skipDeferral: false };
    const conversations = [kind.social.activeConversationId];

    expect((await runJob(accountDelete, payload, { clock })).outcome).toBe('completed');

    expect(await userCount(kind.user.id)).toBe(1);
    expect((await queuedDeletionsOf(kind.user.id)).map((job) => job.data)).toEqual([payload]);
    expect(await filledColumns(kind.user.id)).toEqual({});
    // The conversation stays with the reported photo message alone: the text around it is in the
    // report. The request the user started, and everything else, is gone.
    const naming = await rowsNaming(kind.user.id);
    const [userA = '', userB = ''] = [kind.user.id, kind.other.id].sort();
    const [conversation] = await getTestDb().execute(
      sql`select user_a, user_b, requested_by from conversations
          where id = ${kind.social.activeConversationId}::uuid`,
      'objects',
    );
    expect(conversation).toMatchObject({ user_a: userA, user_b: userB });
    expect(naming).toEqual({
      [userA === kind.user.id ? 'conversations.user_a' : 'conversations.user_b']: 1,
      ...(conversation?.['requested_by'] === kind.user.id
        ? { 'conversations.requested_by': 1 }
        : {}),
      'conversation_members.user_id': 1,
      'messages.sender_id': 1,
    });
    expect(await rowsHolding('conversations', 'id', kind.social.requestConversationId)).toBe(0);
    expect(
      await getTestDb().execute(
        sql`select id from messages where conversation_id = ${kind.social.activeConversationId}::uuid`,
        'objects',
      ),
    ).toEqual([{ id: kind.social.userPhotoMessageId }]);
    expect(
      await getTestDb().execute(
        sql`select last_message_id, last_preview from conversations
            where id = ${kind.social.activeConversationId}::uuid`,
        'objects',
      ),
    ).toEqual([{ last_message_id: null, last_preview: null }]);
    expect(await conversationObjectsOf(conversations)).toEqual(
      [...kind.social.userPhotoKeys].sort(),
    );
    expect(await getTestObject('media', kind.social.otherBlockedOriginalKey)).toBeNull();
    expect(await sharedCardsNaming(kind.user.id)).toBe(0);
    expect(await rowsHolding('reports', 'id', reportId)).toBe(1);

    // 31 days after the request it goes with the report still open.
    await setRequestedAt(kind.user.id, new Date(clock.now().getTime() - 31 * DAY_MS));
    expect((await runJob(accountDelete, payload, { clock })).outcome).toBe('completed');
    expect(await userCount(kind.user.id)).toBe(0);
    expect(await rowsHolding('conversations', 'id', kind.social.activeConversationId)).toBe(0);
    expect(await conversationObjectsOf(conversations)).toEqual([]);
    expect(await queuedDeletionsOf(kind.user.id)).toHaveLength(1);

    // With skipDeferral it proceeds at once.
    const minor = await scenario(clock);
    await reportActiveConversation(minor, 'conversation');
    await markDeleting(minor.user.id);
    const skipped = await runJob(
      accountDelete,
      { userId: minor.user.id, skipDeferral: true },
      { clock },
    );
    expect(skipped.outcome).toBe('completed');
    expect(await userCount(minor.user.id)).toBe(0);
    expect(await queuedDeletionsOf(minor.user.id)).toEqual([]);
  });

  it('an open report on one of their messages keeps that message', async () => {
    const clock = new FakeClock();
    const kind = await scenario(clock);
    await reportActiveConversation(kind, 'message');
    await markDeleting(kind.user.id);

    const result = await runJob(
      accountDelete,
      { userId: kind.user.id, skipDeferral: false },
      { clock },
    );

    expect(result.outcome).toBe('completed');
    expect(await userCount(kind.user.id)).toBe(1);
    expect(await queuedDeletionsOf(kind.user.id)).toHaveLength(1);
    expect(lines('account.delete.held')).toEqual([
      expect.objectContaining({ reason: 'open_report', heldMessages: 1 }),
    ]);
    expect(await rowsHolding('messages', 'id', kind.social.userPhotoMessageId)).toBe(1);
    expect(await rowsHolding('messages', 'id', kind.social.otherMessageId)).toBe(0);

    // A report on a message of a conversation the user is not in does not wait.
    const outside = await scenario(clock);
    await insertReport(getTestDb(), {
      reporterId: outside.social.sharedCardThirdUserId,
      targetType: 'message',
      targetId: outside.social.sharedCardMessageId,
    });
    await markDeleting(outside.user.id);
    expect(
      (await runJob(accountDelete, { userId: outside.user.id, skipDeferral: false }, { clock }))
        .outcome,
    ).toBe('completed');
    expect(await userCount(outside.user.id)).toBe(0);
    expect(await queuedDeletionsOf(outside.user.id)).toEqual([]);
  });

  it('a report or a legal hold that comes while a run is under way makes it start over', async () => {
    const clock = new FakeClock();
    // With nothing kept, and with a report that was already known.
    for (const known of [false, true]) {
      for (const what of ['report', 'hold'] as const) {
        const kind = await scenario(clock);
        if (known) {
          await insertReport(getTestDb(), {
            reporterId: kind.social.friendId,
            targetType: 'post',
            targetId: kind.social.postIds[0] ?? '',
          });
        }
        await markDeleting(kind.user.id);
        const mailer = new CaptureMailer();
        // The confirmation is the last step before the rows go.
        vi.spyOn(mailer, 'sendEmail').mockImplementationOnce(async () => {
          await (what === 'report'
            ? reportActiveConversation(kind, 'message')
            : createEnqueue(await createTestBoss())('legal.hold', {
                holdId: newId(),
                reason: 'ncmec_report',
                targetType: 'message',
                targetId: kind.social.otherMessageId,
                adminId: null,
              }));
        });
        const payload = { userId: kind.user.id, skipDeferral: false };
        expect((await runJob(accountDelete, payload, { clock, mailer })).outcome).toBe('completed');

        const kept =
          what === 'report' ? kind.social.userPhotoMessageId : kind.social.otherMessageId;
        expect(await rowsHolding('messages', 'id', kept)).toBe(1);
        expect(await userCount(kind.user.id)).toBe(1);
        expect((await queuedDeletionsOf(kind.user.id)).map((job) => job.data)).toEqual([payload]);

        if (what === 'hold') {
          await runQueued({ queues: ['legal.hold'], clock });
          const [hold] = await getTestDb()
            .select()
            .from(legalHolds)
            .where(eq(legalHolds.targetId, kept));
          expect(hold?.userSnapshot).toMatchObject({
            content: { body: expect.any(String) as unknown },
          });
        }
        await run(kind.user.id, clock);
        expect(await userCount(kind.user.id)).toBe(known || what === 'report' ? 1 : 0);
        expect(await rowsHolding('messages', 'id', kept)).toBe(what === 'report' ? 1 : 0);
      }
    }
    expect(lines('account.delete.skipped')).toHaveLength(4);
  });

  it('a report that comes before the files go keeps the photo', async () => {
    const clock = new FakeClock();
    const kind = await scenario(clock);
    await markDeleting(kind.user.id);
    const payload = { userId: kind.user.id, skipDeferral: false };
    const running: Promise<{ outcome: string }>[] = [];
    await getTestDb().transaction(async (tx) => {
      // The run has read the reports when it clears what the user set on their person.
      await tx.execute(
        sql`select id from people where claimed_by = ${kind.user.id}::uuid for update`,
      );
      running.push(runJob(accountDelete, payload, { clock }));
      await untilSomebodyWaits();
      await reportActiveConversation(kind, 'message');
    });
    expect((await Promise.all(running)).map(({ outcome }) => outcome)).toEqual(['completed']);
    expect(await conversationObjectsOf([kind.social.activeConversationId])).toEqual(
      expect.arrayContaining([...kind.social.userPhotoKeys]),
    );

    await run(kind.user.id, clock);
    expect(await conversationObjectsOf([kind.social.activeConversationId])).toEqual(
      [...kind.social.userPhotoKeys].sort(),
    );
    expect(await rowsHolding('messages', 'id', kind.social.userPhotoMessageId)).toBe(1);
  });

  it('waits for a report that is being stored before the chats go', async () => {
    const clock = new FakeClock();
    const kind = await scenario(clock);
    await markDeleting(kind.user.id);
    const mailer = new CaptureMailer();
    let goOn = (): void => undefined;
    const stored = new Promise<void>((resolve) => {
      goOn = resolve;
    });
    const sending = vi.spyOn(mailer, 'sendEmail').mockImplementationOnce(() => stored);
    const running = runJob(
      accountDelete,
      { userId: kind.user.id, skipDeferral: false },
      { clock, mailer },
    );
    await vi.waitFor(
      () => {
        expect(sending).toHaveBeenCalledOnce();
      },
      { timeout: 15_000, interval: 25 },
    );
    await reportActiveConversation(kind, 'message', 'open', async () => {
      goOn();
      await untilSomebodyWaits();
    });
    expect((await running).outcome).toBe('completed');

    expect(await userCount(kind.user.id)).toBe(1);
    expect(await rowsHolding('messages', 'id', kind.social.userPhotoMessageId)).toBe(1);
    expect(await queuedDeletionsOf(kind.user.id)).toHaveLength(1);
  });

  it('a decided report does not defer', async () => {
    const clock = new FakeClock();
    const kind = await scenario(clock);
    await reportActiveConversation(kind, 'conversation', 'actioned');
    await markDeleting(kind.user.id);

    const result = await runJob(
      accountDelete,
      { userId: kind.user.id, skipDeferral: false },
      { clock },
    );

    expect(result.outcome).toBe('completed');
    expect(await userCount(kind.user.id)).toBe(0);
    expect(await queuedDeletionsOf(kind.user.id)).toEqual([]);
    expect(await rowsHolding('conversations', 'id', kind.social.activeConversationId)).toBe(0);
  });

  it('the sealed copy of the chats goes, and the copy of nobody else', async () => {
    const db = getTestDb();
    const [clock, user, other] = [new FakeClock(), await insertUser(db), await insertUser(db)];
    const now = clock.now();
    await insertChatCopy(db, { userId: user.id, objectKey: `copies/${newId()}`, now });
    const asideAt = new Date(now.getTime() - 1);
    await insertChatCopy(db, { userId: user.id, objectKey: `copies/${newId()}`, asideAt, now });
    const kept = await insertChatCopy(db, { userId: other.id, objectKey: 'copies/kept', now });
    for (const accountId of [user.id, other.id]) {
      const store = { accountId, id: randomUUID() };
      await db.insert(chatStores).values(store);
      const session = await insertSessionRow(db, { userId: accountId });
      const ask = { accountId, storeId: store.id, sessionId: session.id, askedAt: now };
      await db.insert(chatStoreAsks).values(ask);
    }
    await markDeleting(user.id);
    const payload = { userId: user.id, skipDeferral: false };
    expect((await runJob(accountDelete, payload, { clock })).outcome).toBe('completed');
    expect(await db.select({ id: chatCopies.id }).from(chatCopies)).toEqual([{ id: kept }]);
    expect(await db.$count(chatCopyKeys)).toBe(1);
    expect(await db.$count(chatPasskeyKeys)).toBe(1);
    expect(await db.$count(chatStores)).toBe(1);
    expect(await db.$count(chatStoreAsks)).toBe(1);
    // Two objects of them wait for the clean-up of the hour, under nobody's name.
    expect(await db.$count(chatCopyPieces, isNull(chatCopyPieces.copyId))).toBe(4);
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
      expect(reason.startsWith('pending:'), reason).toBe(false);
    }
  });

  it('the claimed profile', async () => {
    const clock = new FakeClock();
    const kind = await scenario(clock);
    const { personId } = kind.candidate;
    expect(await listTestKeys('media', `people/${personId}/`)).toEqual(kind.candidate.photoKeys);
    await markDeleting(kind.user.id);

    const result = await runJob(
      accountDelete,
      { userId: kind.user.id, skipDeferral: false },
      {
        clock,
      },
    );

    expect(result.outcome).toBe('completed');
    const [person] = await getTestDb().select().from(people).where(eq(people.id, personId));
    // The owner-set links and photo with its five companion columns are cleared; the admin-set
    // Volunteer link and its entry stay; no owner entry remains.
    expect(person).toMatchObject({
      claimedBy: null,
      website: null,
      donateUrl: null,
      volunteerUrl: kind.candidate.adminVolunteerUrl,
      photoKey: null,
      photoWidth: null,
      photoHeight: null,
      photoCredit: null,
      photoLicense: null,
      photoSourceUrl: null,
      photoPendingKey: null,
      pendingLinks: null,
    });
    expect(Object.keys(person?.overrides ?? {})).toEqual(['volunteer_url']);
    expect(person?.overrides).toMatchObject({
      volunteer_url: { value: kind.candidate.adminVolunteerUrl, role: 'admin' },
    });
    expect(await listTestKeys('media', `people/${personId}/`)).toEqual([]);
    expect(lines('account.deleted')).toEqual([
      expect.objectContaining({ personObjectsDeleted: 1 }),
    ]);
    expect(anyLineHolds(personId)).toBe(false);
  });

  it('a run stopped between steps 5 and 6 still deletes the photo objects on the retry', async () => {
    const clock = new FakeClock();
    const kind = await scenario(clock);
    const { personId } = kind.candidate;
    await markDeleting(kind.user.id);
    const payload = { userId: kind.user.id, skipDeferral: false };
    // Step 5 alone, as a run that stopped before its bucket calls.
    const stepFive = {
      ...accountDelete,
      async handle(job: typeof payload, ctx: Parameters<typeof accountDelete.handle>[1]) {
        await clearClaimedProfile(ctx, job.userId);
      },
    };
    expect((await runJob(stepFive, payload, { clock })).outcome).toBe('completed');
    const [cleared] = await getTestDb()
      .select({ photoKey: people.photoKey, overrides: people.overrides })
      .from(people)
      .where(eq(people.id, personId));
    expect(cleared?.photoKey).toBeNull();
    expect(Object.keys(cleared?.overrides ?? {})).toEqual(['volunteer_url']);
    expect(await listTestKeys('media', `people/${personId}/`)).toEqual(kind.candidate.photoKeys);

    expect((await runJob(accountDelete, payload, { clock })).outcome).toBe('completed');

    expect(await listTestKeys('media', `people/${personId}/`)).toEqual([]);
    expect(await userCount(kind.user.id)).toBe(0);
  });

  it('an admin-set photo and its objects stay', async () => {
    const clock = new FakeClock();
    const kind = await scenario(clock);
    const { personId } = kind.candidate;
    const adminUpload = newId();
    const adminKey = `people/${personId}/${adminUpload}/320.jpg`;
    await putTestObject('media', adminKey, new Uint8Array([0xff, 0xd8, 0xff]), 'image/jpeg');
    const at = clock.now().toISOString();
    const entry = (value: string | number) => ({
      value,
      suppressed: false,
      by: newId(),
      role: 'admin',
      at,
    });
    await getTestDb().execute(
      sql`update people set photo_key = ${adminKey}, photo_credit = 'Fixture credit',
            overrides = overrides || ${JSON.stringify({
              photo_key: entry(adminKey),
              photo_width: entry(320),
              photo_height: entry(400),
              photo_credit: entry('Fixture credit'),
            })}::jsonb
          where id = ${personId}::uuid`,
    );
    await markDeleting(kind.user.id);

    await runJob(accountDelete, { userId: kind.user.id, skipDeferral: false }, { clock });

    const [person] = await getTestDb().select().from(people).where(eq(people.id, personId));
    expect(person).toMatchObject({ photoKey: adminKey, photoCredit: 'Fixture credit' });
    // The owner's earlier photo objects go; the admin's photo stays.
    expect(await listTestKeys('media', `people/${personId}/`)).toEqual([adminKey]);
  });
});
