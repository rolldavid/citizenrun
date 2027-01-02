import { randomBytes, randomUUID } from 'node:crypto';
import {
  attachReportContext,
  adminActions,
  aiSpend,
  authChallenges,
  bannedIdentities,
  bundleChanges,
  chatAttachments,
  chatCursors,
  chatDeviceProofs,
  chatCopies,
  chatCopyKeys,
  chatCopyPieces,
  chatDevices,
  chatEnvelopes,
  chatKeyClaims,
  chatQueues,
  chatSealedFiles,
  chatInvitations,
  chatPasskeyKeys,
  chatTreePieces,
  passkeys,
  waitingWaysIn,
  authIdentities,
  closedSessions,
  createEnqueue,
  dataBundles,
  dataExportAttempts,
  dataExports,
  dataOpsRuns,
  dataOpsSnapshots,
  dataOwnerUploads,
  feedSeen,
  feedSnapshots,
  fieldReports,
  emailCodes,
  legalHolds,
  markAccountDeleting,
  modelVersions,
  moderationFlags,
  notifications,
  posts,
  pushTickets,
  pushTokens,
  rateLimits,
  removalRequests,
  reports,
  reservedHandles,
  messages,
  roomInvitations,
  roomMembers,
  roomMessages,
  roomSanctions,
  roomSeats,
  rooms,
  searchLog,
  sessions,
  tileVersions,
  uploads,
  usageCounters,
  users,
  readReportedProfile,
} from '@citizenrun/db';
import {
  insertChatCopy,
  insertChatDevice,
  insertChatQueue,
  captureLogs,
  createTestBoss,
  ensureMonthPartition,
  getTestBucket,
  getTestDb,
  getTestObject,
  idAt,
  insertAiSpend,
  insertAppEvent,
  insertBannedIdentity,
  insertBundleChange,
  insertClientError,
  insertConversation,
  insertDataBundle,
  insertDataExport,
  insertFeedEvent,
  insertFeedFeature,
  insertFeedSeen,
  insertFeedSnapshot,
  insertFieldReport,
  insertLegalHold,
  insertMessage,
  insertModelVersion,
  insertModerationFlag,
  insertNotification,
  insertPost,
  insertPostMedia,
  insertPushTicket,
  insertPushToken,
  insertRateCounter,
  insertRecordHold,
  insertRecordOverride,
  insertRecordReport,
  insertRemovalRequest,
  insertReport,
  insertRoomMessageRow,
  insertSearchLogRow,
  insertTileVersion,
  insertUpload,
  insertUsageCounter,
  insertPasskey,
  insertWaitingWayIn,
  insertUser,
  listTestKeys,
  monthPartitionName,
  noJobs,
  putTestObject,
  resetStorage,
} from '@citizenrun/db/testing';
import { CopyObjectCommand, S3ServiceException } from '@aws-sdk/client-s3';
import type { S3Client, ServiceInputTypes, ServiceOutputTypes } from '@aws-sdk/client-s3';
import { BUNDLE_SCHEMA_VERSION, BundleManifestSchema, newId } from '@citizenrun/shared';
import { wayRef } from '@citizenrun/shared/crypto';
import {
  avatarKeys,
  copyPieceKey,
  exportAttemptKey,
  exportKey,
  sealedFileKey,
  treePieceKey,
} from '@citizenrun/shared/storage';
import { FakeClock, marker } from '@citizenrun/shared/testing';
import { and, eq, inArray, isNotNull, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { deleteKeys, listKeys } from '../../lib/bucket-ops.ts';
import { lockAttachment, refuseAttachment } from '../../lib/media/chat-attachment.ts';
import { chatAttachment, showChatAttachment } from '../../lib/media/testing/chat-attachment.ts';
import type { ChatFixture } from '../../lib/media/testing/chat-attachment.ts';
import { peekQueue, runJob } from '../../testing/job.ts';
import { accountDelete } from '../account/delete.ts';
import { RETENTION_RULES, cleanupRetention } from './retention.ts';
import type { RetentionRuleId } from './retention.ts';

// TEST-retention: for each rule a row just outside its limit goes and one just inside
// stays. Rows are dated by their own columns and ids (idAt); the job's clock is a FakeClock at the
// real time, so the database clock agrees with it within seconds.

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

/** The case of each rule; the meta-test reads this table, not the cases that ran. */
const RULE_CASES: Record<RetentionRuleId, string> = {
  H1: 'H1 rate-limit windows a day after they end',
  H2: 'H2 sign-in challenges a day after they expire',
  H3: 'H3 email codes after a day',
  H4: 'H4 unconsumed uploads after a day, with their objects',
  H5: 'H5 export files after a day',
  H6: 'H6 push tickets are kept 48 hours',
  H7: 'H7 feed snapshots after 24 hours',
  H8: 'H8 deletes blocked message photos after 24 hours',
  H9: 'H9 unfinished sign-ups are deleted',
  H13: 'H13 what came to the address of an original after it was dealt with',
  H15: 'H15 a new way in works from the day it has waited for',
  H17: 'H17 a device that was logged out is told of it where its push was lost',
  H16: 'H16 a new way in is told of again until the email was taken, and ages where none can come',
  H14: 'H14 what every device of a protected chat has fetched, and what has run out there',
  N1: 'N1 expired sessions and sessions past a year, and closed ones once they would have expired',
  N2: 'N2 released handles after their hold',
  N3: 'N3 upload rows a week after their object is gone',
  N4: 'N4 export rows after thirty days',
  N5: 'N5 client errors after fourteen days',
  N6: 'N6 app event partitions after 180 days',
  N7: 'N7 usage counters after 24 months',
  N8: 'N8 bundle changes of the last seven loads',
  N9: 'N9 bundle files after thirty days',
  N11: 'N11 field-report exports after ninety days',
  N12: 'N12 field reports a year after the decision',
  N13: 'N13 deletes search log rows older than 90 days',
  N14: 'N14 deletes retired tile versions 30 days after retirement',
  N15: 'N15 deletes tile prefixes that are not served',
  N16: 'N16 push tokens unseen for 180 days are deleted',
  N17: 'N17 notifications are kept 180 days',
  N18: "N18 deletes a removed post's objects at 31 days and keeps them at 29",
  N19: 'N19 deletes a report decided 366 days ago and keeps one at 364',
  N20: 'N20 deletes flags resolved a year ago and allow verdicts after 90 days',
  N21: "N21 clears a request's contact fields a year after the decision and keeps the number, kind and dates",
  N22: 'N22 deletes an under_18 ban at a year and keeps a spam ban',
  N23: 'N23 deletes ai_spend of 25 months ago and keeps 23',
  N24: 'N24 raises legal_hold_expiring for an expired active hold, once a week, and deletes nothing',
  N25: 'N25 feed log partitions after 180 days',
  N26: 'N26 seen items after 30 days',
  N27: 'N27 old model files',
  N28: 'N28 clears removed messages after 14 days',
  N29: 'N29 preview images after 30 days',
  N30: 'N30 the nightly run deletes trash folders more than seven days old',
  N31: 'N31 record reports a year after the decision',
  N32: 'N32 record holds a year after their release',
  N33: 'N33 record overrides a year after their retirement',
  N34: 'N34 record-report exports after ninety days',
  N35: 'N35 deletes a list 91 days old and keeps one 89 days old',
  H10: 'H10 owner uploads never completed are abandoned after a day, with their objects',
  H12: 'H12 what a chat refused or left waiting, after a day, with its objects',
  H11: 'H11 export files no export became ready with',
  N36: 'N36 pipeline run records after 400 days',
  N37: 'N37 ops snapshots after thirty days',
  N38: 'N38 sanctions of a room a year after they were lifted or ran out',
  N39: 'N39 invitations 30 days after their end',
  N40: 'N40 memberships of a group a year after they ended',
  N41: 'N41 groups that nobody is in, 30 days after they were closed',
  N42: 'N42 the text and file of a removed message of a room after 14 days',
  N43: 'N43 the row of a refused file of a direct message 14 days after its removal',
  N44: 'N44 what is left of devices and groups of protected chats that are no more',
  N45: 'N45 a removed passkey thirty days after its removal, and no other',
  W1: 'W1 objects of chats that are on no row and originals nothing needs, once a week',
};

type Classification =
  { rules: readonly RetentionRuleId[] } | 'permanent' | 'until_account_deleted' | { none: string };

/** Every table of schema `public` and how long its rows live. */
const RETENTION_CLASSIFICATION: Readonly<Record<string, Classification>> = {
  // Otherwise kept until the account is deleted.
  users: { rules: ['H9'] },
  email_codes: { rules: ['H3'] },
  sessions: { rules: ['N1'] },
  closed_sessions: { rules: ['N1', 'H17'] },
  restore_credentials: { none: 'ends with its session' },
  // Otherwise kept until the account is deleted.
  passkeys: { rules: ['H16', 'N45'] },
  waiting_ways_in: { rules: ['H15'] },
  auth_challenges: { rules: ['H2'] },
  reserved_handles: { rules: ['N2'] },
  uploads: { rules: ['H4', 'H13', 'N3'] },
  early_media: { none: 'follows its upload' },
  rate_limits: { rules: ['H1'] },
  usage_counters: { rules: ['N7'] },
  app_events: { rules: ['N6'] },
  data_exports: { rules: ['H5', 'N4'] },
  data_export_attempts: { rules: ['H11'] },
  client_errors: { rules: ['N5'] },
  // Its rows stay until the account is deleted; the rule only begins their seven days.
  auth_identities: { rules: ['H16'] },
  user_consents: 'until_account_deleted',
  user_issues: 'until_account_deleted',
  user_districts: 'until_account_deleted',
  follows: 'until_account_deleted',
  bookmarks: 'until_account_deleted',
  issues: 'permanent',
  powers: 'permanent',
  issue_powers: 'permanent',
  office_types: 'permanent',
  jurisdictions: 'permanent',
  districts: 'permanent',
  district_registrations: 'permanent',
  offices: 'permanent',
  elections: 'permanent',
  results: 'permanent',
  elector_contests: 'permanent',
  finance_report_deadlines: 'permanent',
  campaign_links: 'permanent',
  person_facts: 'permanent',
  office_past_terms: 'permanent',
  contact_points: 'permanent',
  people: 'permanent',
  parties: 'permanent',
  person_aliases: 'permanent',
  given_name_aliases: 'permanent',
  officeholders: 'permanent',
  legislative_committees: 'permanent',
  committee_memberships: 'permanent',
  candidacies: 'permanent',
  candidacy_filings: 'permanent',
  unmatched_filings: 'permanent',
  person_merges: 'permanent',
  survey_counts: 'permanent',
  claims: 'until_account_deleted',
  help_offers: 'until_account_deleted',
  data_bundles: 'permanent',
  activity_reads: { none: 'ends with its load' },
  admin_actions: 'permanent',
  district_parts: { none: 'replaced by data loads, never by age' },
  district_fallbacks: { none: 'replaced by data loads, never by age' },
  district_display: { none: 'replaced by data loads, never by age' },
  zip_centroids: { none: 'replaced by data loads, never by age' },
  zip_districts: { none: 'replaced by data loads, never by age' },
  office_powers: { none: 'replaced by data loads, never by age' },
  office_pay_years: { none: 'replaced by data loads, never by age' },
  filing_tracks: { none: 'replaced by data loads, never by age' },
  office_issues: { none: 'rebuilt from office powers by the scoring job' },
  office_power_tops: { none: 'rebuilt from office powers by the scoring job' },
  office_opening_order: { none: 'rebuilt from the scores by the scoring job' },
  offices_to_score: { none: 'emptied by the scoring job' },
  office_level_order: { none: 'rebuilt from the scores by the scoring job' },
  office_bucket_order: { none: 'rebuilt from the scores by the scoring job' },
  office_next_votes: { none: 'rebuilt from the elections by the scoring job' },
  search_words: { none: 'the words of the office names, never by age' },
  bundle_changes: { rules: ['N8'] },
  field_reports: { rules: ['N12'] },
  search_log: { rules: ['N13'] },
  tile_versions: { rules: ['N14'] },
  tile_mask_unions: { rules: ['N15'] },
  district_labels: { none: 'replaced from the districts before each tile version' },
  place_labels: { none: 'replaced from the Census place names before each tile version' },
  special_shapes: { none: 'replaced from the districts before each tile version' },
  district_office_counts: { none: 'replaced from the offices before each tile version' },
  district_overlaps: { none: 'follows the district boundaries' },
  district_overlap_runs: { none: 'follows the district boundaries' },
  office_score_snapshots: 'permanent',
  search_synonyms: { none: 'replaced whole by each full bundle load' },
  state_rules: 'permanent',
  worker_heartbeats: { none: 'one row, updated in place' },
  restore_mark: { none: 'one row, updated in place' },
  spatial_ref_sys: { none: 'PostGIS reference table' },
  push_tickets: { rules: ['H6'] },
  push_tokens: { rules: ['N16'] },
  notifications: { rules: ['N17'] },
  declarations: 'until_account_deleted',
  forms: { none: 'deleted by a bundle load when the bundle no longer has the form' },
  // The money tables: retired or replaced by each money bundle, never aged.
  entity_groups: 'permanent',
  donor_entities: 'permanent',
  donor_entity_names: { none: 'follows its entity' },
  entity_links: { none: 'replaced by each money bundle load' },
  money_scopes: { none: 'replaced by each money bundle load' },
  money_filers: { none: 'replaced by each money bundle load' },
  money_filings: { none: 'replaced by each money bundle load' },
  finance_filer_links: { none: 'replaced by each money bundle load' },
  money_receipts: { none: 'replaced by each money bundle load' },
  state_lobbying_rows: { none: 'replaced by each money bundle load' },
  donor_categories: { none: 'replaced by each money bundle load' },
  money_category_breakdowns: { none: 'replaced by each money bundle load' },
  money_win_benchmarks: { none: 'replaced by each money bundle load' },
  money_spending_lines: { none: 'replaced by each money bundle load' },
  money_spending_payees: { none: 'replaced by each money bundle load' },
  money_reports: { none: 'replaced by each money bundle load' },
  money_seat_cycles: { none: 'replaced by each money bundle load' },
  money_person_cycles: { none: 'replaced by each money bundle load' },
  money_comparisons: { none: 'replaced by each money bundle load' },
  entity_topic_links: { none: 'replaced by each money bundle load' },
  issue_money_lists: { none: 'replaced by each money bundle load' },
  // The record tables: retired or replaced by each records bundle, never aged.
  record_bodies: 'permanent',
  issue_families: 'permanent',
  measures: 'permanent',
  measure_versions: { none: 'replaced by each records bundle load' },
  measure_labels: { none: 'replaced by each records bundle load' },
  measure_sponsors: { none: 'replaced by each records bundle load' },
  roll_calls: { none: 'replaced by each records bundle load' },
  member_votes: { none: 'replaced by each records bundle load' },
  record_body_members: { none: 'replaced by each records bundle load' },
  member_attendance: { none: 'replaced by each records bundle load' },
  record_committees: 'permanent',
  committee_seats: { none: 'replaced by each records bundle load' },
  position_claims: { none: 'replaced by each records bundle load' },
  position_claim_evidence: { none: 'replaced by each records bundle load' },
  person_quotes: { none: 'replaced by each records bundle load' },
  person_documents: { none: 'replaced by each records bundle load' },
  executive_actions: { none: 'replaced by each records bundle load' },
  executive_action_labels: { none: 'replaced by each records bundle load' },
  position_summaries: { none: 'replaced by each records bundle load' },
  person_replies: 'until_account_deleted',
  record_scope_rules: 'permanent',
  // The switches, the removal log and the dispute tables.
  app_flags: 'permanent',
  suppressions: 'permanent',
  removal_requests: { rules: ['N21'] },
  record_reports: { rules: ['N31'] },
  record_holds: { rules: ['N32'] },
  record_overrides: { rules: ['N33'] },
  label_changes: 'permanent',
  record_notices: 'permanent',
  // The data operations tables.
  data_ops_runs: { rules: ['N36'] },
  data_ops_snapshots: { rules: ['N37'] },
  data_engine_state: { none: 'one row, written over by each look at the bucket' },
  data_blockers: { none: 'one row per blocker key, kept with its status after it clears' },
  data_owner_uploads: { rules: ['H10'] },
  // The social, moderation and compliance tables.
  media_hash_blocklist: 'permanent',
  copyright_strikes: 'until_account_deleted',
  post_media: { none: 'follows its post' },
  post_tags: { none: 'follows its post' },
  likes: { none: 'kept until unliked or either account is deleted' },
  comments: { none: 'kept until deleted by its author, the post author or with an account' },
  blocks: { none: 'kept until unblocked or either account is deleted' },
  posts: { rules: ['N18'] },
  reports: { rules: ['N19'] },
  moderation_flags: { rules: ['N20'] },
  banned_identities: { rules: ['N22'] },
  ai_spend: { rules: ['N23'] },
  legal_holds: { rules: ['N24'] },
  // The feed and learning tables.
  feed_snapshots: { rules: ['H7'] },
  feed_events: { rules: ['N25'] },
  feed_features: { rules: ['N25'] },
  feed_seen: { rules: ['N26'] },
  feed_hides: 'until_account_deleted',
  user_affinities: 'until_account_deleted',
  suggestions: { none: "replaced nightly by the suggestions build, each user's rows at once" },
  model_versions: { rules: ['N27'] },
  // The message tables.
  conversations: 'until_account_deleted',
  conversation_members: 'until_account_deleted',
  messages: { rules: ['H8', 'N28'] },
  // The rooms.
  rooms: { rules: ['N41'] },
  room_seats: { none: 'follows its room' },
  room_members: { rules: ['N40'] },
  room_sanctions: { rules: ['N38'] },
  room_invitations: { rules: ['N39'] },
  room_join_intents: { none: 'given up by the sweep of the joins after a week' },
  room_messages: { rules: ['N41', 'N42'] },
  chat_attachments: { rules: ['H12', 'N41', 'N42', 'N43'] },
  room_backfills: 'permanent',
  // The protected chats.
  chat_devices: 'until_account_deleted',
  chat_identities: 'until_account_deleted',
  chat_device_lists: 'until_account_deleted',
  chat_key_packages: { rules: ['H14'] },
  chat_key_claims: { rules: ['H14'] },
  chat_pairings: { rules: ['H14'] },
  chat_device_proofs: { rules: ['H14'] },
  chat_queues: { rules: ['H14'] },
  chat_envelopes: { rules: ['H14'] },
  chat_invitations: { rules: ['H14'] },
  chat_welcomes: { none: 'follows its invitation' },
  chat_log_names: { none: 'goes when the key log has given the name up' },
  chat_log_seen: 'permanent',
  chat_cursors: { rules: ['N44'] },
  chat_people: { none: 'goes with its chat, or with the account' },
  chat_tree_pieces: { rules: ['N44'] },
  chat_sealed_files: { rules: ['H14'] },
  chat_copies: { rules: ['H14'] },
  chat_copy_keys: { rules: ['H14'] },
  chat_copy_pieces: { rules: ['H14'] },
  chat_passkey_keys: { rules: ['H14'] },
  chat_stores: 'until_account_deleted',
  chat_store_asks: { none: 'goes with the session that asked, or with the account' },
  chat_store_keys: { none: 'one small row for each key of the server' },
};

/** An open discussion of an office no other row names. */
async function insertDiscussion(): Promise<string> {
  const id = newId();
  await getTestDb()
    .insert(rooms)
    .values({ id, kind: 'discussion', subjectKind: 'office', subjectId: newId() });
  await getTestDb().insert(roomSeats).values({ roomId: id, memberLimit: 10 });
  return id;
}

async function insertGroup(state: 'open' | 'archived', at: Date): Promise<string> {
  const id = newId();
  await getTestDb()
    .insert(rooms)
    .values({ id, kind: 'group', name: 'Fixture group', state, createdAt: at, updatedAt: at });
  await getTestDb().insert(roomSeats).values({ roomId: id, memberLimit: 256 });
  return id;
}

/** The one file of a message in a room, taken away at `deletedAt`; returns the key of its object. */
async function insertRoomFile(roomId: string, deletedAt: Date | null): Promise<string> {
  const message = await insertRoomMessageRow(getTestDb(), {
    roomId,
    senderId: (await insertUser(getTestDb())).id,
    deletedAt,
    removedBy: deletedAt === null ? null : 'platform',
  });
  const key = `chats/${newId()}/file`;
  await putObject(key);
  await getTestDb()
    .insert(chatAttachments)
    .values({
      id: newId(),
      roomMessageId: message.id,
      kind: 'file',
      state: 'ready',
      objectKey: key,
      name: `Fixture ${marker()}`,
      contentType: 'application/pdf',
      sizeBytes: 10,
    });
  return key;
}

/** A copy of a message or a room for a court that is still to be made. */
async function queueLegalHold(targetId: string): Promise<void> {
  await createEnqueue(await createTestBoss())('legal.hold', {
    holdId: newId(),
    reason: 'ncmec_report',
    targetType: 'message',
    targetId,
    adminId: null,
  });
}

let sequence = 0;

// A fixture value no other row of the test holds.
function fixture(prefix: string): string {
  sequence += 1;
  return `fixture-${prefix}-${String(sequence)}`;
}

function shift(at: Date, ms: number): Date {
  return new Date(at.getTime() + ms);
}

// The first instant of the UTC month `monthsBack` months before `at`.
function monthStart(at: Date, monthsBack: number): Date {
  return new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth() - monthsBack, 1));
}

function isoDay(at: Date): string {
  return at.toISOString().slice(0, 10);
}

// A bundle version at `at`: `YYYYMMDDTHHMMSSZ-<kind>` (B-manifest "Version").
function versionAt(at: Date, kind: 'full' | 'filings' | 'geometry' | 'money' | 'records'): string {
  const iso = at.toISOString();
  return `${iso.slice(0, 4)}${iso.slice(5, 7)}${iso.slice(8, 10)}T${iso.slice(11, 13)}${iso.slice(14, 16)}${iso.slice(17, 19)}Z-${kind}`;
}

// A manifest that parses with BundleManifestSchema: a full bundle naming its geometry version, or
// a geometry bundle whose files are at the given paths.
function manifestBytes(
  version: string,
  options: { geometryVersion?: string | null; paths?: readonly string[] } = {},
): Uint8Array {
  const kind = version.endsWith('-geometry') ? 'geometry' : 'full';
  const manifest = BundleManifestSchema.parse({
    format: 'citizenrun-bundle',
    kind,
    version,
    schema_version: BUNDLE_SCHEMA_VERSION,
    schema_revision: 0,
    created_at: '2027-01-01T00:00:00.000Z',
    git_sha: '0'.repeat(40),
    geometry_version: options.geometryVersion ?? null,
    tiger_vintage: kind === 'geometry' ? '2024' : null,
    states: ['ZZ'],
    files: (options.paths ?? []).map((path) => ({
      name: 'geometry',
      state: 'ZZ',
      path,
      sha256: '0'.repeat(64),
      bytes: 1,
      rows: 1,
    })),
    assets: [],
    datasets: {},
    checks: [],
    filing_sources: [],
    two_source_fields: 0,
    coverage_path: null,
    attribution_path: null,
  });
  return new TextEncoder().encode(JSON.stringify(manifest));
}

async function putDataObject(key: string, bytes?: Uint8Array): Promise<void> {
  await putTestObject(
    'data',
    key,
    bytes ?? new TextEncoder().encode('fixture object'),
    'application/octet-stream',
  );
}

// A bundle folder with one data file and, unless null, a manifest.
async function putBundleFolder(version: string, manifest: Uint8Array | null): Promise<void> {
  const file = version.endsWith('-geometry') ? 'geometry/ZZ.ndjson.gz' : 'offices.ndjson.gz';
  await putDataObject(`bundles/${version}/${file}`);
  if (manifest !== null) {
    await putDataObject(`bundles/${version}/manifest.json`, manifest);
  }
}

// The bundle versions with any object left in the data bucket.
async function bundleVersionsLeft(): Promise<string[]> {
  const keys = await listTestKeys('data', 'bundles/');
  return [...new Set(keys.map((key) => key.split('/')[1] ?? ''))].sort();
}

async function bundleChangeIds(bundleId: string): Promise<number[]> {
  const rows = await getTestDb()
    .select({ id: bundleChanges.id })
    .from(bundleChanges)
    .where(eq(bundleChanges.bundleId, bundleId));
  return rows.map((row) => row.id);
}

function yearsBefore(at: Date, years: number): Date {
  const shifted = new Date(at);
  shifted.setUTCFullYear(shifted.getUTCFullYear() - years);
  return shifted;
}

// A pipeline run record that started at `startedAt`.
async function insertDataOpsRun(startedAt: Date): Promise<string> {
  const id = newId();
  await getTestDb()
    .insert(dataOpsRuns)
    .values({
      id,
      recordId: newId(),
      runId: 'fixture-run',
      workflow: 'pipeline-crawl.yml',
      job: 'crawl',
      trigger: 'schedule',
      command: 'crawl daily',
      startedAt,
      finishedAt: shift(startedAt, MINUTE_MS),
      outcome: 'success',
      exitCode: 0,
    });
  return id;
}

// An empty ops snapshot generated at `generatedAt`.
async function insertDataOpsSnapshot(generatedAt: Date): Promise<string> {
  const id = newId();
  await getTestDb()
    .insert(dataOpsSnapshots)
    .values({
      id,
      generatedAt,
      body: {
        version: 1,
        generated_at: generatedAt.toISOString(),
        git_sha: null,
        schedules: [],
        sources: null,
        blockers: [],
        coverage: null,
        owner_saves: null,
      },
    });
  return id;
}

// An owner upload made at `createdAt`, its media object written, completed or copied when asked.
async function insertOwnerUploadRow(
  createdAt: Date,
  state: { completedAt?: Date; copiedAt?: Date } = {},
): Promise<{ id: string; mediaKey: string }> {
  const id = newId();
  const mediaKey = `owner-saves/u-${id}.pdf`;
  await getTestDb()
    .insert(dataOwnerUploads)
    .values({
      id,
      folder: 'zz',
      fileName: 'fixture.pdf',
      contentType: 'application/pdf',
      declaredBytes: 14,
      mediaKey,
      createdAt,
      completedAt: state.completedAt ?? null,
      copiedAt: state.copiedAt ?? null,
    });
  await putTestObject(
    'media',
    mediaKey,
    new TextEncoder().encode('fixture object'),
    'application/pdf',
  );
  return { id, mediaKey };
}

async function runScope(scope: 'hourly' | 'nightly' | 'weekly', clock: FakeClock): Promise<void> {
  const result = await runJob(cleanupRetention, { scope }, { clock });
  expect(result.outcome).toBe('completed');
}

/** A message of a chat that carries something, its objects and its original written to the store. */
async function sentInChat(
  clock: FakeClock,
  options: {
    in: 'discussion' | 'direct';
    age: number;
    state: 'processing' | 'ready' | 'blocked';
    kind?: 'video' | 'file';
  },
): Promise<ChatFixture & { all: string[] }> {
  const at = shift(clock.now(), -options.age);
  const video = options.kind === 'video';
  const fixture = await chatAttachment(new FakeClock(at), new TextEncoder().encode('fixture'), {
    in: options.in,
    kind: options.kind ?? 'file',
    contentType: video ? 'video/mp4' : 'application/pdf',
    name: `Fixture ${marker()}`,
  });
  const { object, thumb, poster } = fixture.keys;
  const written = [object, thumb, poster].filter((key) => key !== null);
  for (const key of written) {
    await putObject(key);
  }
  const db = getTestDb();
  if (options.state === 'ready') {
    await showChatAttachment(fixture, at);
  } else if (options.state === 'blocked') {
    await db.transaction(async (tx) => {
      const target = await lockAttachment(tx, fixture.attachmentId);
      if (target !== null) {
        await refuseAttachment(tx, target, at);
      }
    });
  }
  return { ...fixture, all: [...written, fixture.upload.key].sort() };
}

async function attachmentRow(id: string) {
  const [row] = await getTestDb().select().from(chatAttachments).where(eq(chatAttachments.id, id));
  return row;
}

async function stillStored(keys: readonly string[]): Promise<string[]> {
  const there: string[] = [];
  for (const key of keys) {
    if (await objectExists(key)) {
      there.push(key);
    }
  }
  return there;
}

// The rows each rule reported in the log lines captured so far.
function ruleRows(): Record<string, number> {
  const rows: Record<string, number> = {};
  for (const line of captureLogs().lines) {
    if (line.parsed.event === 'retention.rule_done') {
      const { rule, rows: count } = line.parsed;
      if (typeof rule === 'string' && typeof count === 'number') {
        rows[rule] = count;
      }
    }
  }
  return rows;
}

async function insertSession(
  userId: string,
  values: { id?: string; expiresAt: Date },
): Promise<string> {
  const id = values.id ?? newId();
  await getTestDb()
    .insert(sessions)
    .values({
      id,
      userId,
      tokenHash: fixture('session-token-hash'),
      platform: 'ios',
      expiresAt: values.expiresAt,
    });
  return id;
}

async function insertChallenge(expiresAt: Date): Promise<string> {
  const id = newId();
  await getTestDb()
    .insert(authChallenges)
    .values({ id, kind: 'nonce', secretHash: fixture('challenge-hash'), expiresAt });
  return id;
}

async function insertEmailCode(createdAt: Date): Promise<string> {
  const id = idAt(createdAt);
  await getTestDb()
    .insert(emailCodes)
    .values({
      id,
      email: `${fixture('code')}.${marker()}@example.test`,
      pendingTokenHash: fixture('pending-token-hash'),
      codeHash: fixture('code-hash'),
      expiresAt: shift(createdAt, 10 * MINUTE_MS),
      lastSentAt: createdAt,
      createdAt,
    });
  return id;
}

async function insertReservedHandle(reservedUntil: Date): Promise<string> {
  const handleHash = fixture('handle-hash');
  await getTestDb()
    .insert(reservedHandles)
    .values({ handleHash, reason: 'released', reservedUntil });
  return handleHash;
}

// A user begun with no age record (the four age columns are null together).
async function insertUnfinishedUser(createdAt: Date): Promise<string> {
  const user = await insertUser(getTestDb(), {
    createdAt,
    ageMethod: null,
    ageResult: null,
    ageSourceTier: null,
    ageCheckedAt: null,
    onboardingStep: 'photo',
    onboardedAt: null,
  });
  return user.id;
}

async function putObject(key: string): Promise<void> {
  await putTestObject('media', key, new TextEncoder().encode('fixture object'), 'image/jpeg');
}

// An attempt at a queued export, with its file; returns the file's key.
async function insertExportAttempt(over: {
  leaseEndsAt: Date;
  abandonedAt?: Date;
}): Promise<string> {
  const row = await insertDataExport(getTestDb(), { status: 'queued' });
  const id = newId();
  const objectKey = exportAttemptKey(row.userId, row.id, id);
  await getTestDb()
    .insert(dataExportAttempts)
    .values({ id, exportId: row.id, objectKey, ...over });
  await putObject(objectKey);
  return objectKey;
}

// A removed post whose one photo has its two objects in `media` and its original under incoming/.
async function insertRemovedPostWithMedia(
  removedAt: Date,
): Promise<{ postId: string; keys: string[]; uploadId: string; originalKey: string }> {
  const post = await insertPost(getTestDb(), { status: 'removed', removedAt });
  const upload = await insertUpload(getTestDb(), {
    userId: post.authorId,
    purpose: 'post',
    consumedAt: removedAt,
  });
  const media = await insertPostMedia(getTestDb(), { postId: post.id, uploadId: upload.id });
  const keys = [media.objectKey, ...(media.thumbKey === null ? [] : [media.thumbKey])];
  for (const key of [...keys, upload.key]) {
    await putObject(key);
  }
  return { postId: post.id, keys: keys.sort(), uploadId: upload.id, originalKey: upload.key };
}

// One tile object under the prefix of `version`, at an offices tile key.
async function putTile(version: string): Promise<string> {
  const key = `tiles/${version}/offices/3/1/2`;
  await putObject(key);
  return key;
}

// The tile prefixes with any object left in the media bucket.
async function tilePrefixesLeft(): Promise<string[]> {
  const keys = await listTestKeys('media', 'tiles/');
  return [...new Set(keys.map((key) => `tiles/${key.split('/')[1] ?? ''}/`))].sort();
}

function unknownPrefixWarnings(): unknown[] {
  return captureLogs()
    .lines.filter((line) => line.parsed.event === 'retention.unknown_prefix')
    .map((line) => ({ level: line.parsed.level, prefix: line.parsed.prefix }));
}

// Calls `after` with each media bucket call's input and output until the returned function removes
// it. The test media bucket's client is shared by the whole file, so every caller removes it.
async function watchMedia(
  name: string,
  after: (input: ServiceInputTypes, output: ServiceOutputTypes) => void,
): Promise<() => void> {
  const media = await getTestBucket('media');
  media.client.middlewareStack.add(
    (next) => async (args) => {
      const result = await next(args);
      after(args.input, result.output);
      return result;
    },
    { step: 'initialize', name },
  );
  return () => {
    media.client.middlewareStack.remove(name);
  };
}

// Does something the moment the object `key` has been deleted, before the job goes on.
async function onceDeleted(key: string, act: () => Promise<unknown>): Promise<void> {
  const media = await getTestBucket('media');
  const name = `fixture-deleted-${key}`;
  let done = false;
  media.client.middlewareStack.add(
    (next) => async (args) => {
      const result = await next(args);
      const input = args.input;
      if (!done && 'Delete' in input && input.Delete?.Objects?.some((item) => item.Key === key)) {
        done = true;
        await act();
      }
      return result;
    },
    { step: 'initialize', name },
  );
  onTestFinished(() => {
    media.client.middlewareStack.remove(name);
  });
}

// Puts `keys` into the first listing of `prefix`, as old as an object the sweep deletes.
async function pretendStored(prefix: string, keys: readonly string[]): Promise<void> {
  const stop = await watchMedia(`fixture-listed-${newId()}`, (input, output) => {
    if ('Prefix' in input && input.Prefix === prefix && 'KeyCount' in output) {
      const LastModified = new Date(Date.now() - 30 * DAY_MS);
      output.Contents = [
        ...(output.Contents ?? []),
        ...keys.map((Key) => ({ Key, LastModified, Size: 1 })),
      ];
    }
  });
  onTestFinished(stop);
}

// The store's own write time of a media object.
async function lastModified(key: string): Promise<Date> {
  const media = await getTestBucket('media');
  for await (const item of listKeys(media, key)) {
    if (item.key === key) {
      return item.lastModified;
    }
  }
  throw new Error('fixture object not found');
}

// The keys of each DeleteObjects call on the media bucket that named a key under `prefix`.
function deleteBatches(prefix: string, calls: ServiceInputTypes[]): number[] {
  return calls.flatMap((input) =>
    'Delete' in input && input.Delete?.Objects?.some((item) => item.Key?.startsWith(prefix))
      ? [input.Delete.Objects.length]
      : [],
  );
}

async function putPreviews(count: number): Promise<string[]> {
  const keys = Array.from(
    { length: count },
    (_, index) => `og/office/${newId()}/share-light-en-${String(index)}.png`,
  );
  const chunk = 50;
  for (let start = 0; start < keys.length; start += chunk) {
    await Promise.all(keys.slice(start, start + chunk).map((key) => putObject(key)));
  }
  return keys;
}

async function objectExists(key: string): Promise<boolean> {
  return (await getTestObject('media', key)) !== null;
}

// Creates the `app_events` partition of the UTC month starting at `start`, as the migration names
// it, unless it exists. Partitions outlive the per-test reset, so this never drops one. DDL takes
// no parameters, so the month travels as a transaction-local setting the block reads.
async function ensureEventPartition(start: Date): Promise<string> {
  await getTestDb().transaction(async (tx) => {
    await tx.execute(sql`select set_config('fixture.partition_month', ${isoDay(start)}, true)`);
    await tx.execute(
      sql`do $$
          declare
            lo date := current_setting('fixture.partition_month')::date;
            hi date := (lo + interval '1 month')::date;
          begin
            execute format(
              'create table if not exists %I partition of app_events for values from (%L) to (%L)',
              'app_events_' || to_char(lo, 'YYYYMM'),
              lo::text || ' 00:00:00+00',
              hi::text || ' 00:00:00+00');
          end
          $$`,
    );
  });
  return `app_events_${isoDay(start).slice(0, 4)}${isoDay(start).slice(5, 7)}`;
}

// A photo message of `status` created at `createdAt`, with an upload of purpose `message` as its
// upload, and objects at the upload's key and at media_key.
async function insertPhotoMessage(
  createdAt: Date,
  status: 'blocked' | 'processing',
): Promise<{ id: string; mediaKey: string; uploadId: string; uploadKey: string }> {
  const conversation = await insertConversation(getTestDb());
  const upload = await insertUpload(getTestDb(), {
    userId: conversation.userA,
    purpose: 'message',
    createdAt,
    consumedAt: createdAt,
  });
  const message = await insertMessage(getTestDb(), {
    conversationId: conversation.id,
    senderId: conversation.userA,
    photo: true,
    status,
    uploadId: upload.id,
    createdAt,
  });
  const mediaKey = message.mediaKey ?? '';
  await putObject(upload.key);
  await putObject(mediaKey);
  return { id: message.id, mediaKey, uploadId: upload.id, uploadKey: upload.key };
}

type StoredMessage = { body: string | null; mediaKey: string | null; hasMedia: boolean };

// The stored content of each message, read raw.
async function storedMessages(): Promise<Map<string, StoredMessage>> {
  const rows = await getTestDb().execute<{
    id: string;
    body: string | null;
    media_key: string | null;
    has_media: boolean;
  }>(
    sql`select id::text as id, body, media_key, media is not null as has_media from messages`,
    'objects',
  );
  return new Map(
    rows.map((row) => [
      row.id,
      { body: row.body, mediaKey: row.media_key, hasMedia: row.has_media },
    ]),
  );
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

async function uploadDeletedAt(uploadId: string): Promise<Date | null> {
  const [row] = await getTestDb()
    .select({ objectDeletedAt: uploads.objectDeletedAt })
    .from(uploads)
    .where(eq(uploads.id, uploadId));
  return row?.objectDeletedAt ?? null;
}

// A conversation with one text message removed at `removedAt`, and, when `report` is given, a
// `message` report on another message of the conversation, open or decided at that instant.
async function insertRemovedTextMessage(
  removedAt: Date,
  report?: { decidedAt: Date | null },
): Promise<{ id: string; body: string }> {
  const conversation = await insertConversation(getTestDb());
  const message = await insertMessage(getTestDb(), {
    conversationId: conversation.id,
    senderId: conversation.userA,
    deletedAt: removedAt,
  });
  if (report !== undefined) {
    const reported = await insertMessage(getTestDb(), {
      conversationId: conversation.id,
      senderId: conversation.userA,
    });
    await insertReport(getTestDb(), {
      reporterId: conversation.userB,
      targetType: 'message',
      targetId: reported.id,
      ...(report.decidedAt === null
        ? {}
        : { status: 'actioned' as const, decidedAt: report.decidedAt }),
    });
  }
  return { id: message.id, body: message.body ?? '' };
}

async function tableExists(name: string): Promise<boolean> {
  const rows = await getTestDb().execute<{ found: string | null }>(
    sql`select to_regclass(${name})::text as found`,
    'objects',
  );
  return rows[0]?.found !== null && rows[0]?.found !== undefined;
}

async function count(table: string): Promise<number> {
  const rows = await getTestDb().execute<{ n: number }>(
    sql`select count(*)::int as n from ${sql.identifier(table)}`,
    'objects',
  );
  return rows[0]?.n ?? 0;
}

async function exists(
  table: typeof sessions | typeof authChallenges | typeof emailCodes | typeof dataExports,
  id: string,
): Promise<boolean> {
  const rows = await getTestDb().select({ id: table.id }).from(table).where(eq(table.id, id));
  return rows.length === 1;
}

// The `media.deleted` lines captured so far (OPS-media-trash).
function mediaDeleted(): Record<string, unknown>[] {
  return captureLogs()
    .lines.filter((line) => line.parsed.event === 'media.deleted')
    .map((line) => line.parsed);
}

// Where a media object deleted for moderation or cleanup at `now` is kept.
function trashed(key: string, now: Date): string {
  return `trash/${isoDay(now)}/${key}`;
}

describe('J-cleanup.retention', () => {
  beforeEach(async () => {
    await resetStorage();
  });

  it(RULE_CASES.H1, async () => {
    const clock = new FakeClock();
    const now = clock.now();
    const windows = [
      ['1m', MINUTE_MS],
      ['1h', HOUR_MS],
      ['1d', DAY_MS],
    ] as const;
    const expected: { key: string; kept: boolean }[] = [];
    for (const [suffix, length] of windows) {
      // A window ends `length` after it starts.
      const goneKey = `u:${newId()}:fixture:${suffix}`;
      await insertRateCounter(getTestDb(), {
        key: goneKey,
        windowStart: shift(now, -DAY_MS - MINUTE_MS - length),
      });
      const keptKey = `u:${newId()}:fixture:${suffix}`;
      await insertRateCounter(getTestDb(), {
        key: keptKey,
        windowStart: shift(now, -DAY_MS + MINUTE_MS - length),
      });
      expected.push({ key: goneKey, kept: false }, { key: keptKey, kept: true });
    }
    await runScope('hourly', clock);
    const left = await getTestDb().select({ key: rateLimits.key }).from(rateLimits);
    const keys = new Set(left.map((row) => row.key));
    expect(expected.map(({ key }) => ({ key, kept: keys.has(key) }))).toEqual(expected);
    expect(ruleRows()['H1']).toBe(3);
  });

  it(RULE_CASES.H2, async () => {
    const clock = new FakeClock();
    const now = clock.now();
    const gone = await insertChallenge(shift(now, -DAY_MS - MINUTE_MS));
    const kept = await insertChallenge(shift(now, -DAY_MS + MINUTE_MS));
    await runScope('hourly', clock);
    expect(await exists(authChallenges, gone)).toBe(false);
    expect(await exists(authChallenges, kept)).toBe(true);
    expect(ruleRows()['H2']).toBe(1);
  });

  it(RULE_CASES.H3, async () => {
    const clock = new FakeClock();
    const now = clock.now();
    const gone = await insertEmailCode(shift(now, -DAY_MS - MINUTE_MS));
    const kept = await insertEmailCode(shift(now, -DAY_MS + MINUTE_MS));
    await runScope('hourly', clock);
    expect(await exists(emailCodes, gone)).toBe(false);
    expect(await exists(emailCodes, kept)).toBe(true);
    expect(ruleRows()['H3']).toBe(1);
  });

  it(RULE_CASES.H4, async () => {
    const clock = new FakeClock();
    const now = clock.now();
    const stale = await insertUpload(getTestDb(), { createdAt: shift(now, -DAY_MS - MINUTE_MS) });
    const fresh = await insertUpload(getTestDb(), { createdAt: shift(now, -DAY_MS + MINUTE_MS) });
    const consumedAt = shift(now, -2 * DAY_MS + MINUTE_MS);
    const consumed = await insertUpload(getTestDb(), {
      createdAt: shift(now, -2 * DAY_MS),
      consumedAt,
    });
    for (const upload of [stale, fresh, consumed]) {
      await putObject(upload.key);
    }
    await runScope('hourly', clock);

    const rows = await getTestDb()
      .select({ id: uploads.id, objectDeletedAt: uploads.objectDeletedAt })
      .from(uploads);
    const deletedAt = new Map(rows.map((row) => [row.id, row.objectDeletedAt?.getTime() ?? null]));
    expect({
      stale: { object: await objectExists(stale.key), deletedAt: deletedAt.get(stale.id) },
      fresh: { object: await objectExists(fresh.key), deletedAt: deletedAt.get(fresh.id) },
      consumed: { object: await objectExists(consumed.key), deletedAt: deletedAt.get(consumed.id) },
    }).toEqual({
      stale: { object: false, deletedAt: now.getTime() },
      fresh: { object: true, deletedAt: null },
      consumed: { object: true, deletedAt: null },
    });
    expect(ruleRows()['H4']).toBe(1);
  });

  it(RULE_CASES.H5, async () => {
    const clock = new FakeClock();
    const now = clock.now();
    const stale = await insertDataExport(getTestDb(), {
      status: 'ready',
      readyAt: shift(now, -DAY_MS - MINUTE_MS),
    });
    const fresh = await insertDataExport(getTestDb(), {
      status: 'ready',
      readyAt: shift(now, -DAY_MS + MINUTE_MS),
    });
    for (const row of [stale, fresh]) {
      await putObject(row.objectKey ?? '');
    }
    await runScope('hourly', clock);

    const rows = await getTestDb()
      .select({ id: dataExports.id, status: dataExports.status })
      .from(dataExports);
    const status = new Map(rows.map((row) => [row.id, row.status]));
    expect({
      stale: { object: await objectExists(stale.objectKey ?? ''), status: status.get(stale.id) },
      fresh: { object: await objectExists(fresh.objectKey ?? ''), status: status.get(fresh.id) },
    }).toEqual({
      stale: { object: false, status: 'expired' },
      fresh: { object: true, status: 'ready' },
    });
    expect(ruleRows()['H5']).toBe(1);
  });

  it(RULE_CASES.H8, async () => {
    const clock = new FakeClock();
    const now = clock.now();
    const old = shift(now, -24 * HOUR_MS - 10 * MINUTE_MS);
    const gone = await insertPhotoMessage(old, 'blocked');
    const recent = await insertPhotoMessage(shift(now, -23 * HOUR_MS - 50 * MINUTE_MS), 'blocked');
    const held = await insertPhotoMessage(old, 'blocked');
    await insertLegalHold(getTestDb(), { targetType: 'message', targetId: held.id });
    const processing = await insertPhotoMessage(old, 'processing');

    await runScope('hourly', clock);

    expect(await objectExists(gone.mediaKey)).toBe(false);
    expect(await objectExists(gone.uploadKey)).toBe(false);
    const stored = await storedMessages();
    expect(stored.get(gone.id)).toEqual({ body: null, mediaKey: null, hasMedia: false });
    expect((await uploadDeletedAt(gone.uploadId))?.getTime()).toBe(now.getTime());
    for (const kept of [recent, held, processing]) {
      expect(stored.get(kept.id)?.mediaKey).toBe(kept.mediaKey);
      expect(await objectExists(kept.mediaKey)).toBe(true);
      expect(await objectExists(kept.uploadKey)).toBe(true);
      expect(await uploadDeletedAt(kept.uploadId)).toBeNull();
    }
    // The cleared message and its upload's row.
    expect(ruleRows()['H8']).toBe(2);
  });

  it(RULE_CASES.N28, async () => {
    const clock = new FakeClock();
    const now = clock.now();
    const conversation = await insertConversation(getTestDb());
    const photo = await insertMessage(getTestDb(), {
      conversationId: conversation.id,
      senderId: conversation.userA,
      body: `Fixture caption ${marker()}`,
      photo: true,
      withObjects: true,
      deletedAt: shift(now, -14 * DAY_MS - HOUR_MS),
    });
    const photoKey = photo.mediaKey ?? '';
    const thumbKey = photoKey.replace(/1080\.jpg$/, '320.jpg');
    const live = await insertMessage(getTestDb(), {
      conversationId: conversation.id,
      senderId: conversation.userB,
    });
    const recent = await insertRemovedTextMessage(shift(now, -13 * DAY_MS - 23 * HOUR_MS));
    const openReport = await insertRemovedTextMessage(shift(now, -15 * DAY_MS), {
      decidedAt: null,
    });
    const decidedRecently = await insertRemovedTextMessage(shift(now, -15 * DAY_MS), {
      decidedAt: shift(now, -29 * DAY_MS),
    });
    const decidedLongAgo = await insertRemovedTextMessage(shift(now, -15 * DAY_MS), {
      decidedAt: shift(now, -31 * DAY_MS),
    });
    expect(await objectExists(photoKey)).toBe(true);
    expect(await objectExists(thumbKey)).toBe(true);

    await runScope('nightly', clock);

    const stored = await storedMessages();
    expect(stored.get(photo.id)).toEqual({ body: null, mediaKey: null, hasMedia: false });
    expect(await objectExists(photoKey)).toBe(false);
    expect(await objectExists(thumbKey)).toBe(false);
    expect(stored.get(decidedLongAgo.id)).toEqual({ body: null, mediaKey: null, hasMedia: false });
    for (const kept of [recent, openReport, decidedRecently]) {
      expect(stored.get(kept.id)).toEqual({ body: kept.body, mediaKey: null, hasMedia: false });
    }
    expect(stored.get(live.id)).toEqual({ body: live.body, mediaKey: null, hasMedia: false });
    expect(ruleRows()['N28']).toBe(2);
    // The rows stay: only their content goes.
    expect(stored.size).toBe(9);
  });

  it('H8 and N28 run twice safely', async () => {
    const clock = new FakeClock();
    const now = clock.now();
    const blocked = await insertPhotoMessage(shift(now, -25 * HOUR_MS), 'blocked');
    const removed = await insertRemovedTextMessage(shift(now, -15 * DAY_MS));

    await runScope('hourly', clock);
    await runScope('nightly', clock);
    expect(ruleRows()['H8']).toBe(2);
    expect(ruleRows()['N28']).toBe(1);
    const afterFirst = await storedMessages();
    const uploadAfterFirst = await uploadDeletedAt(blocked.uploadId);

    captureLogs().clear();
    await runScope('hourly', clock);
    await runScope('nightly', clock);

    expect(ruleRows()['H8']).toBe(0);
    expect(ruleRows()['N28']).toBe(0);
    expect(await storedMessages()).toEqual(afterFirst);
    expect(await uploadDeletedAt(blocked.uploadId)).toEqual(uploadAfterFirst);
    expect(afterFirst.get(removed.id)?.body).toBeNull();
  });

  it('a removed message under an open report keeps its body', async () => {
    const clock = new FakeClock();
    const now = clock.now();
    const conversation = await insertConversation(getTestDb());
    const removed = await insertMessage(getTestDb(), {
      conversationId: conversation.id,
      senderId: conversation.userA,
      id: idAt(shift(now, -16 * DAY_MS)),
      deletedAt: shift(now, -15 * DAY_MS),
    });
    await insertReport(getTestDb(), {
      reporterId: conversation.userB,
      targetType: 'message',
      targetId: removed.id,
    });
    expect(removed.body).not.toBeNull();

    await runScope('nightly', clock);

    expect((await storedMessages()).get(removed.id)).toEqual({
      body: removed.body,
      mediaKey: null,
      hasMedia: false,
    });
    expect(ruleRows()['N28']).toBe(0);
  });

  it('a removed photo a legal hold is asked for keeps its text and its files', async () => {
    const clock = new FakeClock();
    const now = clock.now();
    const conversation = await insertConversation(getTestDb());
    const removed = await insertMessage(getTestDb(), {
      conversationId: conversation.id,
      senderId: conversation.userA,
      photo: true,
      withObjects: true,
      body: `Fixture caption ${marker()}`,
      deletedAt: shift(now, -15 * DAY_MS),
    });
    const blocked = await insertPhotoMessage(shift(now, -25 * HOUR_MS), 'blocked');
    // The jobs failed for good; the holds are still asked for.
    for (const { id } of [removed, blocked]) {
      await queueLegalHold(id);
      await getTestDb().execute(
        sql`update pgboss.job set state = 'failed' where name = 'legal.hold'`,
      );
    }

    await runScope('hourly', clock);
    await runScope('nightly', clock);

    const stored = await storedMessages();
    expect(stored.get(removed.id)).toMatchObject({
      body: removed.body,
      mediaKey: removed.mediaKey,
    });
    expect(stored.get(blocked.id)?.mediaKey).toBe(blocked.mediaKey);
    for (const key of [removed.mediaKey ?? '', blocked.mediaKey, blocked.uploadKey]) {
      expect(await objectExists(key)).toBe(true);
    }
  });

  it('a report that is being stored while the night clears keeps the removed text', async () => {
    const clock = new FakeClock();
    const now = clock.now();
    const conversation = await insertConversation(getTestDb());
    const removed = await insertMessage(getTestDb(), {
      conversationId: conversation.id,
      senderId: conversation.userA,
      id: idAt(shift(now, -16 * DAY_MS)),
      deletedAt: shift(now, -15 * DAY_MS),
    });
    const running: Promise<void>[] = [];
    await getTestDb().transaction(async (tx) => {
      const report = await insertReport(tx, {
        reporterId: conversation.userB,
        targetType: 'message',
        targetId: removed.id,
      });
      await attachReportContext(tx, {
        reportId: report.id,
        reporterId: conversation.userB,
        conversationId: conversation.id,
        anchorMessageId: removed.id,
        kind: 'message',
      });
      running.push(runScope('nightly', clock));
      await untilSomebodyWaits();
    });
    await Promise.all(running);

    expect((await storedMessages()).get(removed.id)?.body).toBe(removed.body);
    expect(ruleRows()['N28']).toBe(0);
  });

  it('a removed body is cleared after 14 days, not before', async () => {
    const clock = new FakeClock();
    const now = clock.now();
    const conversation = await insertConversation(getTestDb(), { status: 'active' });
    const cleared = await insertMessage(getTestDb(), {
      conversationId: conversation.id,
      senderId: conversation.userA,
      id: idAt(shift(now, -15 * DAY_MS)),
      deletedAt: shift(now, -14 * DAY_MS - HOUR_MS),
    });
    const kept = await insertMessage(getTestDb(), {
      conversationId: conversation.id,
      senderId: conversation.userA,
      id: idAt(shift(now, -15 * DAY_MS + MINUTE_MS)),
      deletedAt: shift(now, -13 * DAY_MS - 23 * HOUR_MS),
    });
    expect(cleared.body).not.toBeNull();
    expect(kept.body).not.toBeNull();

    await runScope('nightly', clock);

    const stored = await storedMessages();
    expect(stored.get(cleared.id)).toEqual({ body: null, mediaKey: null, hasMedia: false });
    expect(stored.get(kept.id)).toEqual({ body: kept.body, mediaKey: null, hasMedia: false });
    expect(ruleRows()['N28']).toBe(1);
  });

  it(RULE_CASES.H9, async () => {
    const clock = new FakeClock();
    const now = clock.now();
    const unfinished = await insertUnfinishedUser(shift(now, -25 * HOUR_MS));
    const young = await insertUnfinishedUser(shift(now, -23 * HOUR_MS));
    const signedIn = await insertUnfinishedUser(shift(now, -25 * HOUR_MS));
    const session = await insertSession(signedIn, { expiresAt: shift(now, 30 * DAY_MS) });
    const aged = (await insertUser(getTestDb(), { createdAt: shift(now, -25 * HOUR_MS) })).id;
    await runScope('hourly', clock);

    const rows = await getTestDb().select({ id: users.id, status: users.status }).from(users);
    const status = new Map(rows.map((row) => [row.id, row.status]));
    expect({
      unfinished: status.get(unfinished),
      young: status.get(young),
      signedIn: status.get(signedIn),
      aged: status.get(aged),
    }).toEqual({ unfinished: 'deleting', young: 'active', signedIn: 'active', aged: 'active' });
    const unfinishedSessions = await getTestDb()
      .select({ id: sessions.id })
      .from(sessions)
      .where(eq(sessions.userId, unfinished));
    expect(unfinishedSessions).toEqual([]);
    expect(await exists(sessions, session)).toBe(true);
    const jobs = await peekQueue('account.delete');
    expect(jobs.map((job) => job.data)).toEqual([{ userId: unfinished, skipDeferral: false }]);
    expect(ruleRows()['H9']).toBe(1);
    // Rows are counted, never named.
    expect(captureLogs().lines.some((line) => line.raw.includes(unfinished))).toBe(false);
  });

  it(RULE_CASES.H15, async () => {
    const clock = new FakeClock();
    const now = clock.now();
    const db = getTestDb();
    const [due, early] = [await insertUser(db), await insertUser(db)];
    await db.update(users).set({ email: null });
    await db.delete(authIdentities);
    await db.insert(waitingWaysIn).values([
      { userId: due.id, email: 'due@example.test', startsAt: now },
      { userId: early.id, email: 'early@example.test', startsAt: shift(now, 1) },
    ]);
    await runScope('hourly', clock);
    const waiting = await db.select({ id: waitingWaysIn.userId }).from(waitingWaysIn);
    expect(waiting).toEqual([{ id: early.id }]);
    const [user] = await db.select().from(users).where(eq(users.id, due.id));
    expect(user?.email).toBe('due@example.test');
    expect(ruleRows()['H15']).toBe(1);
  });

  it(RULE_CASES.H16, async () => {
    const clock = new FakeClock();
    const now = clock.now();
    const db = getTestDb();
    const told = await insertUser(db);
    const bounced = await insertUser(db, { emailStatus: 'bounced' });
    const way = { createdAt: shift(now, -HOUR_MS - 1), agesFrom: null };
    const untold = await insertPasskey(db, { userId: told.id, ...way });
    await insertPasskey(db, { userId: told.id, createdAt: now, agesFrom: null });
    await insertPasskey(db, { userId: told.id, ...way, agesFrom: now });
    await insertPasskey(db, { userId: told.id, ...way, removedAt: now });
    const alone = await insertPasskey(db, { userId: bounced.id, ...way });
    await db
      .insert(authIdentities)
      .values({ userId: told.id, provider: 'google', subject: 'google-subject', ...way });
    await runScope('hourly', clock);
    expect((await peekQueue('notify.email')).map((job) => job.data)).toEqual(
      expect.arrayContaining([
        {
          template: 'signin_method_added',
          userId: told.id,
          provider: 'passkey',
          passkeyRef: wayRef(untold.credentialId),
        },
        { template: 'signin_method_added', userId: told.id, provider: 'google' },
      ]),
    );
    const [aged] = await db
      .select()
      .from(passkeys)
      .where(eq(passkeys.credentialId, alone.credentialId));
    expect(aged?.agesFrom).toEqual(now);
    expect(ruleRows()['H16']).toBe(3);
  });

  it(RULE_CASES.H17, async () => {
    const clock = new FakeClock();
    const later = shift(clock.now(), DAY_MS);
    const db = getTestDb();
    await db.insert(closedSessions).values([
      { tokenHash: fixture('told'), expiresAt: later },
      { tokenHash: fixture('over'), expiresAt: shift(clock.now(), -1), pushTokens: ['t1'] },
      { tokenHash: fixture('untold'), expiresAt: later, pushTokens: ['t2'] },
    ]);
    await runScope('hourly', clock);
    const left = await db.select({ tokens: closedSessions.pushTokens }).from(closedSessions);
    expect(left.flatMap(({ tokens }) => tokens ?? [])).toEqual(['t2']);
    expect((await peekQueue('notify.push')).map((job) => job.data)).toEqual([
      { kind: 'signed_out' },
    ]);
    expect(ruleRows()['H17']).toBe(1);
  });

  it(RULE_CASES.N1, async () => {
    const clock = new FakeClock();
    const now = clock.now();
    const userId = (await insertUser(getTestDb())).id;
    const expired = await insertSession(userId, { expiresAt: shift(now, -MINUTE_MS) });
    const live = await insertSession(userId, { expiresAt: shift(now, MINUTE_MS) });
    const later = shift(now, 30 * DAY_MS);
    const pastYear = await insertSession(userId, {
      id: idAt(shift(now, -365 * DAY_MS - MINUTE_MS)),
      expiresAt: later,
    });
    const underYear = await insertSession(userId, {
      id: idAt(shift(now, -365 * DAY_MS + MINUTE_MS)),
      expiresAt: later,
    });
    const [forgotten, kept] = [fixture('closed-hash'), fixture('closed-hash')];
    await getTestDb()
      .insert(closedSessions)
      .values([
        { tokenHash: forgotten, expiresAt: shift(now, -MINUTE_MS) },
        { tokenHash: kept, expiresAt: shift(now, MINUTE_MS) },
      ]);
    await runScope('nightly', clock);
    const left = await getTestDb().select({ hash: closedSessions.tokenHash }).from(closedSessions);
    expect(left).toEqual([{ hash: kept }]);
    expect({
      expired: await exists(sessions, expired),
      live: await exists(sessions, live),
      pastYear: await exists(sessions, pastYear),
      underYear: await exists(sessions, underYear),
    }).toEqual({ expired: false, live: true, pastYear: false, underYear: true });
    expect(ruleRows()['N1']).toBe(3);
  });

  it(RULE_CASES.N2, async () => {
    const clock = new FakeClock();
    const now = clock.now();
    const gone = await insertReservedHandle(shift(now, -MINUTE_MS));
    const kept = await insertReservedHandle(shift(now, MINUTE_MS));
    await runScope('nightly', clock);
    const rows = await getTestDb()
      .select({ handleHash: reservedHandles.handleHash })
      .from(reservedHandles);
    expect(rows.map((row) => row.handleHash)).toEqual([kept]);
    expect(rows.map((row) => row.handleHash)).not.toContain(gone);
    expect(ruleRows()['N2']).toBe(1);
  });

  it(RULE_CASES.N3, async () => {
    const clock = new FakeClock();
    const now = clock.now();
    const oldCreated = shift(now, -7 * DAY_MS - MINUTE_MS);
    const gone = await insertUpload(getTestDb(), {
      createdAt: oldCreated,
      objectDeletedAt: shift(oldCreated, DAY_MS),
    });
    const youngCreated = shift(now, -7 * DAY_MS + MINUTE_MS);
    const kept = await insertUpload(getTestDb(), {
      createdAt: youngCreated,
      objectDeletedAt: shift(youngCreated, DAY_MS),
    });
    const inUseCreated = shift(now, -8 * DAY_MS);
    const inUse = await insertUpload(getTestDb(), {
      createdAt: inUseCreated,
      consumedAt: shift(inUseCreated, MINUTE_MS),
    });
    await runScope('nightly', clock);
    const rows = await getTestDb().select({ id: uploads.id }).from(uploads);
    const ids = new Set(rows.map((row) => row.id));
    expect({ gone: ids.has(gone.id), kept: ids.has(kept.id), inUse: ids.has(inUse.id) }).toEqual({
      gone: false,
      kept: true,
      inUse: true,
    });
    expect(ruleRows()['N3']).toBe(1);
  });

  it(RULE_CASES.N4, async () => {
    const clock = new FakeClock();
    const now = clock.now();
    const gone = await insertDataExport(getTestDb(), {
      createdAt: shift(now, -30 * DAY_MS - MINUTE_MS),
      status: 'expired',
    });
    const kept = await insertDataExport(getTestDb(), {
      createdAt: shift(now, -30 * DAY_MS + MINUTE_MS),
      status: 'expired',
    });
    await runScope('nightly', clock);
    expect(await exists(dataExports, gone.id)).toBe(false);
    expect(await exists(dataExports, kept.id)).toBe(true);
    expect(ruleRows()['N4']).toBe(1);
  });

  it(RULE_CASES.N5, async () => {
    const clock = new FakeClock();
    const now = clock.now();
    const gone = await insertClientError(getTestDb(), {
      createdAt: shift(now, -14 * DAY_MS - MINUTE_MS),
    });
    const kept = await insertClientError(getTestDb(), {
      createdAt: shift(now, -13 * DAY_MS - 23 * HOUR_MS),
    });
    await runScope('nightly', clock);
    const rows = await getTestDb().execute<{ id: string }>(
      sql`select id::text as id from client_errors`,
      'objects',
    );
    expect(rows.map((row) => row.id)).toEqual([kept.id]);
    expect(rows.map((row) => row.id)).not.toContain(gone.id);
    expect(ruleRows()['N5']).toBe(1);
  });

  it(RULE_CASES.N6, async () => {
    const clock = new FakeClock();
    const now = clock.now();
    const oldStart = monthStart(now, 8);
    const keptStart = monthStart(now, 5);
    const oldName = await ensureEventPartition(oldStart);
    const keptName = await ensureEventPartition(keptStart);
    await insertAppEvent(getTestDb(), { createdAt: shift(oldStart, 14 * DAY_MS) });
    const kept = await insertAppEvent(getTestDb(), { createdAt: shift(keptStart, 14 * DAY_MS) });
    await runScope('nightly', clock);
    expect(await tableExists(oldName)).toBe(false);
    expect(await tableExists(keptName)).toBe(true);
    const rows = await getTestDb().execute<{ id: number }>(
      sql`select id::int as id from ${sql.identifier(keptName)}`,
      'objects',
    );
    expect(rows.map((row) => row.id)).toEqual([kept.id]);
    expect(ruleRows()['N6']).toBe(1);
  });

  it(RULE_CASES.N7, async () => {
    const clock = new FakeClock();
    const now = clock.now();
    const gone = isoDay(monthStart(now, 25));
    const kept = isoDay(monthStart(now, 23));
    await insertUsageCounter(getTestDb(), { name: 'email.month', period: gone, count: 5 });
    await insertUsageCounter(getTestDb(), { name: 'email.month', period: kept, count: 5 });
    await runScope('nightly', clock);
    const rows = await getTestDb().select({ period: usageCounters.period }).from(usageCounters);
    expect(rows.map((row) => row.period)).toEqual([kept]);
    expect(ruleRows()['N7']).toBe(1);
  });

  /** A change that a bundle wrote two days ago: N8 leaves those of the current day alone. */
  const changeOfBefore = (bundleId: string) =>
    insertBundleChange(getTestDb(), { bundleId, createdAt: new Date(Date.now() - 2 * DAY_MS) });

  it(RULE_CASES.N8, async () => {
    const clock = new FakeClock();
    const now = clock.now();
    const loaded: string[] = [];
    // Eight loaded full bundles, oldest first, two changes each.
    for (let index = 0; index < 8; index += 1) {
      const bundle = await insertDataBundle(getTestDb(), {
        status: 'loaded',
        loadedAt: shift(now, -(8 - index) * DAY_MS),
      });
      loaded.push(bundle.id);
      await changeOfBefore(bundle.id);
      await changeOfBefore(bundle.id);
    }
    const reverted = await insertDataBundle(getTestDb(), {
      status: 'reverted',
      loadedAt: shift(now, -HOUR_MS),
    });
    await changeOfBefore(reverted.id);
    // A load whose upsert committed and whose geometry is pending, older than the seven.
    const loading = await insertDataBundle(getTestDb(), { status: 'loading', loadedAt: null });
    await changeOfBefore(loading.id);
    await runScope('nightly', clock);

    const [oldest, ...newest] = loaded;
    expect(await bundleChangeIds(oldest ?? '')).toEqual([]);
    expect(await bundleChangeIds(reverted.id)).toEqual([]);
    for (const id of newest) {
      expect((await bundleChangeIds(id)).length, id).toBe(2);
    }
    expect((await bundleChangeIds(loading.id)).length).toBe(1);
    expect(ruleRows()['N8']).toBe(3);
  });

  it('N8 marks a bundle whose rows are in place before it deletes its changes, and no other', async () => {
    const db = getTestDb();
    const clock = new FakeClock();
    const now = clock.now();
    const loadedAt = shift(now, -30 * DAY_MS);
    const inPlace = await insertDataBundle(db, { status: 'rejected', loadedAt });
    const loadedLong = await insertDataBundle(db, { status: 'loaded', loadedAt });
    const unchanged = await insertDataBundle(db, { status: 'loaded', loadedAt });
    const notInPlace = await insertDataBundle(db, { status: 'rejected', loadedAt: null });
    const reverted = await insertDataBundle(db, { status: 'reverted', loadedAt: null });
    for (const { id } of [inPlace, loadedLong, notInPlace, reverted]) {
      await changeOfBefore(id);
    }
    const purged = async () =>
      (
        await db.execute<{ id: string }>(
          sql`select id from data_bundles where changes_purged_at is not null order by id`,
          'objects',
        )
      ).map((row) => row.id);
    // Fewer than seven newer loads: the records of the rows in place stay.
    await runScope('nightly', clock);
    expect(await purged()).toEqual([]);
    expect(await bundleChangeIds(inPlace.id)).toHaveLength(1);
    expect(await bundleChangeIds(loadedLong.id)).toHaveLength(1);
    expect(await bundleChangeIds(notInPlace.id)).toEqual([]);
    expect(await bundleChangeIds(reverted.id)).toEqual([]);

    for (let index = 0; index < 7; index += 1) {
      await insertDataBundle(db, { status: 'loaded', loadedAt: shift(now, -index * HOUR_MS) });
    }
    await runScope('nightly', clock);
    expect(await purged()).toEqual([inPlace.id, loadedLong.id].sort());
    expect(await purged()).not.toContain(unchanged.id);
    expect(await bundleChangeIds(inPlace.id)).toEqual([]);
    expect(await bundleChangeIds(loadedLong.id)).toEqual([]);
  });

  it('N8 keeps the changes of a held bundle, and once it settles treats it like any other', async () => {
    const db = getTestDb();
    const clock = new FakeClock();
    const now = clock.now();
    // Seven newer loads of its kind: the held bundle is not among the newest seven.
    const loaded: string[] = [];
    for (let index = 0; index < 7; index += 1) {
      const bundle = await insertDataBundle(db, {
        status: 'loaded',
        loadedAt: shift(now, -(7 - index) * DAY_MS),
      });
      loaded.push(bundle.id);
      await changeOfBefore(bundle.id);
    }
    const heldAt = shift(now, -30 * DAY_MS);
    const approved = await insertDataBundle(db, { status: 'held', loadedAt: heldAt });
    const rejected = await insertDataBundle(db, { status: 'held', loadedAt: heldAt });
    await changeOfBefore(approved.id);
    await changeOfBefore(rejected.id);
    await runScope('nightly', clock);
    for (const id of [approved.id, rejected.id, ...loaded]) {
      expect((await bundleChangeIds(id)).length, id).toBe(1);
    }

    await db
      .update(dataBundles)
      .set({ status: 'loaded', loadedAt: now })
      .where(eq(dataBundles.id, approved.id));
    await db.update(dataBundles).set({ status: 'rejected' }).where(eq(dataBundles.id, rejected.id));
    await runScope('nightly', clock);
    const [oldest, ...newest] = loaded;
    for (const id of [approved.id, ...newest]) {
      expect((await bundleChangeIds(id)).length, id).toBe(1);
    }
    expect(await bundleChangeIds(oldest ?? '')).toEqual([]);
    expect(await bundleChangeIds(rejected.id)).toEqual([]);
  });

  it('N8 keeps the changes of a bundle that wrote one in the current day of the loads', async () => {
    const db = getTestDb();
    // Midnight in Pago Pago is 11:00 UTC.
    const clock = new FakeClock('2027-01-15T10:30:00Z');
    const bundles: string[] = [];
    // Nine filings loads; the changes of the oldest two are past use but for their day.
    for (let index = 0; index < 9; index += 1) {
      const { id } = await insertDataBundle(db, {
        kind: 'filings',
        status: 'loaded',
        loadedAt: new Date(Date.UTC(2027, 0, 14, 10, 50 + index)),
      });
      bundles.push(id);
    }
    const [yesterday = '', today = ''] = bundles;
    const reverted = (await insertDataBundle(db, { status: 'reverted', loadedAt: null })).id;
    const before = new Date('2027-01-14T10:59:59Z');
    const after = new Date('2027-01-14T11:00:00Z');
    await insertBundleChange(db, { bundleId: yesterday, createdAt: before });
    await insertBundleChange(db, { bundleId: today, createdAt: before });
    await insertBundleChange(db, { bundleId: today, createdAt: after });
    await insertBundleChange(db, { bundleId: reverted, createdAt: after });
    await runScope('nightly', clock);
    expect(await bundleChangeIds(yesterday)).toEqual([]);
    expect(await bundleChangeIds(today)).toHaveLength(2);
    expect(await bundleChangeIds(reverted)).toHaveLength(1);

    clock.set('2027-01-15T11:00:00Z');
    await runScope('nightly', clock);
    expect(await bundleChangeIds(today)).toEqual([]);
    expect(await bundleChangeIds(reverted)).toEqual([]);
  });

  it(RULE_CASES.N9, async () => {
    const clock = new FakeClock();
    const now = clock.now();
    const daysAgo = (days: number, kind: 'full' | 'geometry', minutes = 0): string =>
      versionAt(shift(now, -days * DAY_MS - minutes * MINUTE_MS), kind);

    const unloaded31 = daysAgo(31, 'full');
    const recent29 = daysAgo(29, 'full');
    const loadedOlder = daysAgo(45, 'full');
    const loadedA = daysAgo(40, 'full', 1);
    const loadedB = daysAgo(40, 'full', 2);
    const held40 = daysAgo(40, 'full', 3);
    const geometryNamed = daysAgo(40, 'geometry', 4);
    const geometryEarlier = daysAgo(50, 'geometry');
    const geometryOrphan = daysAgo(40, 'geometry', 5);

    await putBundleFolder(unloaded31, manifestBytes(unloaded31));
    await putBundleFolder(recent29, manifestBytes(recent29));
    await putBundleFolder(loadedOlder, manifestBytes(loadedOlder));
    await putBundleFolder(loadedA, manifestBytes(loadedA));
    await putBundleFolder(loadedB, manifestBytes(loadedB, { geometryVersion: geometryNamed }));
    await putBundleFolder(held40, manifestBytes(held40));
    await putBundleFolder(
      geometryNamed,
      manifestBytes(geometryNamed, {
        paths: ['geometry/ZZ.ndjson.gz', `../${geometryEarlier}/geometry/ZZ.ndjson.gz`],
      }),
    );
    await putBundleFolder(geometryEarlier, manifestBytes(geometryEarlier));
    await putBundleFolder(geometryOrphan, manifestBytes(geometryOrphan));
    const untouched = [
      'bundles/index/full.json',
      'bundles/notes/readme.txt',
      `assets/photos/${'a'.repeat(64)}.jpg`,
    ];
    for (const key of untouched) {
      await putDataObject(key);
    }

    for (const [version, loadedAt] of [
      [loadedOlder, shift(now, -45 * DAY_MS)],
      [loadedA, shift(now, -40 * DAY_MS)],
      [loadedB, shift(now, -40 * DAY_MS)],
    ] as const) {
      await insertDataBundle(getTestDb(), { version, status: 'loaded', loadedAt });
    }
    await insertDataBundle(getTestDb(), { version: held40, status: 'held', loadedAt: null });
    // The seed's sample row sorts above every real version and never takes a place (D-458).
    await insertDataBundle(getTestDb(), {
      version: 'sample-20270101T000000Z-full',
      status: 'loaded',
      loadedAt: now,
    });
    await runScope('nightly', clock);

    expect(await bundleVersionsLeft()).toEqual(
      [recent29, loadedA, loadedB, held40, geometryNamed, geometryEarlier, 'index', 'notes'].sort(),
    );
    for (const key of untouched) {
      expect(await getTestObject('data', key), key).not.toBeNull();
    }
    // Two objects in each of the three folders deleted.
    expect(ruleRows()['N9']).toBe(6);
    expect(
      captureLogs().lines.some((line) => line.parsed.event === 'retention.manifest_unreadable'),
    ).toBe(false);
  });

  it('N9 prunes money folders and keeps the two newest loaded', async () => {
    const clock = new FakeClock();
    const now = clock.now();
    const daysAgo = (days: number, kind: 'money' | 'records'): string =>
      versionAt(shift(now, -days * DAY_MS), kind);

    const loaded40 = daysAgo(40, 'money');
    const loaded35 = daysAgo(35, 'money');
    const loaded31 = daysAgo(31, 'money');
    const held45 = daysAgo(45, 'money');
    const recent10 = daysAgo(10, 'money');
    const kindManifest = new TextEncoder().encode('{"fixture":"kind manifest"}');
    for (const version of [loaded40, loaded35, loaded31, held45, recent10]) {
      await putBundleFolder(version, kindManifest);
    }
    await putDataObject('bundles/index/money.json');

    for (const [version, days] of [
      [loaded40, 40],
      [loaded35, 35],
      [loaded31, 31],
    ] as const) {
      await insertDataBundle(getTestDb(), {
        version,
        kind: 'money',
        status: 'loaded',
        loadedAt: shift(now, -days * DAY_MS),
      });
    }
    await insertDataBundle(getTestDb(), {
      version: held45,
      kind: 'money',
      status: 'held',
      loadedAt: null,
    });
    await runScope('nightly', clock);

    expect(await bundleVersionsLeft()).toEqual(
      [loaded35, loaded31, held45, recent10, 'index'].sort(),
    );
    expect(await getTestObject('data', 'bundles/index/money.json')).not.toBeNull();
    // The data file and the manifest of the one folder deleted.
    expect(await listTestKeys('data', `bundles/${loaded40}/`)).toEqual([]);
    expect(ruleRows()['N9']).toBe(2);
  });

  it('N9 deletes a records folder 31 days old and keeps the two newest loaded and a held one', async () => {
    const clock = new FakeClock();
    const now = clock.now();
    const daysAgo = (days: number): string => versionAt(shift(now, -days * DAY_MS), 'records');

    const loaded50 = daysAgo(50);
    const loaded45 = daysAgo(45);
    const loaded40 = daysAgo(40);
    const held60 = daysAgo(60);
    const loading55 = daysAgo(55);
    const old31 = daysAgo(31);
    const recent29 = daysAgo(29);
    const kindManifest = new TextEncoder().encode('{"fixture":"kind manifest"}');
    for (const version of [loaded50, loaded45, loaded40, held60, loading55, old31, recent29]) {
      await putBundleFolder(version, kindManifest);
    }
    await putDataObject('bundles/index/records.json');
    for (const [version, days] of [
      [loaded50, 50],
      [loaded45, 45],
      [loaded40, 40],
    ] as const) {
      await insertDataBundle(getTestDb(), {
        version,
        kind: 'records',
        status: 'loaded',
        loadedAt: shift(now, -days * DAY_MS),
      });
    }
    await insertDataBundle(getTestDb(), {
      version: held60,
      kind: 'records',
      status: 'held',
      loadedAt: null,
    });
    await insertDataBundle(getTestDb(), {
      version: loading55,
      kind: 'records',
      status: 'loading',
      loadedAt: null,
    });
    await runScope('nightly', clock);

    expect(await bundleVersionsLeft()).toEqual(
      [loaded45, loaded40, held60, loading55, recent29, 'index'].sort(),
    );
    expect(await getTestObject('data', 'bundles/index/records.json')).not.toBeNull();
    // Two folders of two objects each: the oldest loaded one and the 31-day-old one with no row.
    expect(ruleRows()['N9']).toBe(4);
  });

  it('N9 never deletes records.json', async () => {
    const clock = new FakeClock();
    const now = clock.now();
    const old = versionAt(shift(now, -400 * DAY_MS), 'records');
    await putBundleFolder(old, null);
    await putDataObject('bundles/index/records.json');
    await putDataObject('bundles/index/money.json');
    await runScope('nightly', clock);
    expect(await listTestKeys('data', 'bundles/')).toEqual(
      ['bundles/index/money.json', 'bundles/index/records.json'].sort(),
    );
    expect(ruleRows()['N9']).toBe(1);
  });

  it('N9 keeps every geometry folder when a kept manifest is unreadable', async () => {
    const clock = new FakeClock();
    const now = clock.now();
    const loaded = versionAt(shift(now, -40 * DAY_MS), 'full');
    const geometryOld = versionAt(shift(now, -40 * DAY_MS - MINUTE_MS), 'geometry');
    const geometryOlder = versionAt(shift(now, -60 * DAY_MS), 'geometry');
    await putBundleFolder(loaded, new TextEncoder().encode('fixture, not JSON'));
    await putBundleFolder(geometryOld, manifestBytes(geometryOld));
    await putBundleFolder(geometryOlder, manifestBytes(geometryOlder));
    await insertDataBundle(getTestDb(), {
      version: loaded,
      status: 'loaded',
      loadedAt: shift(now, -40 * DAY_MS),
    });
    await runScope('nightly', clock);

    expect(await bundleVersionsLeft()).toEqual([loaded, geometryOld, geometryOlder].sort());
    const unreadable = captureLogs().lines.filter(
      (line) => line.parsed.event === 'retention.manifest_unreadable',
    );
    expect(unreadable.map((line) => line.parsed.version)).toEqual([loaded]);
    expect(ruleRows()['N9']).toBe(0);
  });

  it('N9 reads a folder with no object left as no folder', async () => {
    const clock = new FakeClock();
    const now = clock.now();
    // A recent full folder whose objects are gone; the local store may still list it.
    const emptied = versionAt(shift(now, -2 * DAY_MS - 7 * MINUTE_MS), 'full');
    await putBundleFolder(emptied, manifestBytes(emptied));
    await deleteKeys(
      await getTestBucket('data'),
      await listTestKeys('data', `bundles/${emptied}/`),
    );
    const orphan = versionAt(shift(now, -40 * DAY_MS - 7 * MINUTE_MS), 'geometry');
    await putBundleFolder(orphan, manifestBytes(orphan));
    await runScope('nightly', clock);

    expect(await listTestKeys('data', `bundles/${orphan}/`)).toEqual([]);
    const unreadable = captureLogs().lines.filter(
      (line) => line.parsed.event === 'retention.manifest_unreadable',
    );
    expect(unreadable.map((line) => line.parsed.version)).not.toContain(emptied);
    expect(ruleRows()['N9']).toBe(2);
  });

  it(RULE_CASES.N11, async () => {
    const clock = new FakeClock();
    const now = clock.now();
    const dayKey = (days: number): string =>
      `field-reports/${isoDay(shift(now, -days * DAY_MS))}/x.ndjson.gz`;
    for (const days of [91, 90, 89]) {
      await putDataObject(dayKey(days));
    }
    await putDataObject('field-reports/not-a-date/x.ndjson.gz');
    await runScope('nightly', clock);
    expect(await listTestKeys('data', 'field-reports/')).toEqual(
      [dayKey(90), dayKey(89), 'field-reports/not-a-date/x.ndjson.gz'].sort(),
    );
    expect(ruleRows()['N11']).toBe(1);
  });

  it(RULE_CASES.N12, async () => {
    const clock = new FakeClock();
    const now = clock.now();
    const yearAgo = yearsBefore(now, 1);
    const gone = await insertFieldReport(getTestDb(), {
      status: 'fixed',
      decidedAt: shift(yearAgo, -MINUTE_MS),
    });
    const kept = await insertFieldReport(getTestDb(), {
      status: 'rejected',
      decidedAt: shift(yearAgo, MINUTE_MS),
    });
    const open = await insertFieldReport(getTestDb(), { createdAt: shift(now, -3 * 365 * DAY_MS) });
    await runScope('nightly', clock);
    const rows = await getTestDb().select({ id: fieldReports.id }).from(fieldReports);
    const ids = new Set(rows.map((row) => row.id));
    expect({ gone: ids.has(gone.id), kept: ids.has(kept.id), open: ids.has(open.id) }).toEqual({
      gone: false,
      kept: true,
      open: true,
    });
    expect(ruleRows()['N12']).toBe(1);
  });

  it(RULE_CASES.N31, async () => {
    const clock = new FakeClock();
    const now = clock.now();
    const yearAgo = yearsBefore(now, 1);
    const decider = await insertUser(getTestDb(), { role: 'admin' });
    const gone = await insertRecordReport(getTestDb(), {
      status: 'upheld',
      decidedAt: shift(yearAgo, -MINUTE_MS),
      decidedBy: decider.id,
    });
    const kept = await insertRecordReport(getTestDb(), {
      status: 'rejected',
      decidedAt: shift(yearAgo, MINUTE_MS),
      decidedBy: decider.id,
    });
    const open = await insertRecordReport(getTestDb(), {
      createdAt: yearsBefore(now, 2),
      dueAt: shift(yearsBefore(now, 2), 7 * DAY_MS),
    });
    await runScope('nightly', clock);
    const rows = await getTestDb().execute<{ id: string }>(
      sql`select id from record_reports`,
      'objects',
    );
    const ids = new Set(rows.map((row) => row.id));
    expect({ gone: ids.has(gone.id), kept: ids.has(kept.id), open: ids.has(open.id) }).toEqual({
      gone: false,
      kept: true,
      open: true,
    });
    expect(ruleRows()['N31']).toBe(1);
  });

  it(RULE_CASES.N32, async () => {
    const clock = new FakeClock();
    const now = clock.now();
    const yearAgo = yearsBefore(now, 1);
    const gone = await insertRecordHold(getTestDb(), {
      targetKey: fixture('hold'),
      status: 'released',
      releasedAt: shift(yearAgo, -MINUTE_MS),
      releaseReason: 'admin',
    });
    const kept = await insertRecordHold(getTestDb(), {
      targetKey: fixture('hold'),
      status: 'released',
      releasedAt: shift(yearAgo, MINUTE_MS),
      releaseReason: 'rejected',
    });
    const active = await insertRecordHold(getTestDb(), {
      targetKey: fixture('hold'),
      createdAt: yearsBefore(now, 2),
    });
    await runScope('nightly', clock);
    const rows = await getTestDb().execute<{ id: string }>(
      sql`select id from record_holds`,
      'objects',
    );
    const ids = new Set(rows.map((row) => row.id));
    expect({
      gone: ids.has(gone.id),
      kept: ids.has(kept.id),
      active: ids.has(active.id),
    }).toEqual({ gone: false, kept: true, active: true });
    expect(ruleRows()['N32']).toBe(1);
  });

  it(RULE_CASES.N33, async () => {
    const clock = new FakeClock();
    const now = clock.now();
    const yearAgo = yearsBefore(now, 1);
    const gone = await insertRecordOverride(getTestDb(), {
      targetKey: fixture('override'),
      status: 'retired',
      retiredAt: shift(yearAgo, -MINUTE_MS),
      retireReason: 'withdrawn',
    });
    const kept = await insertRecordOverride(getTestDb(), {
      targetKey: fixture('override'),
      status: 'retired',
      retiredAt: shift(yearAgo, MINUTE_MS),
      retireReason: 'withdrawn',
    });
    const active = await insertRecordOverride(getTestDb(), {
      targetKey: fixture('override'),
      createdAt: yearsBefore(now, 2),
    });
    await runScope('nightly', clock);
    const rows = await getTestDb().execute<{ id: string }>(
      sql`select id from record_overrides`,
      'objects',
    );
    const ids = new Set(rows.map((row) => row.id));
    expect({
      gone: ids.has(gone.id),
      kept: ids.has(kept.id),
      active: ids.has(active.id),
    }).toEqual({ gone: false, kept: true, active: true });
    expect(ruleRows()['N33']).toBe(1);
  });

  it(RULE_CASES.N34, async () => {
    const clock = new FakeClock();
    const now = clock.now();
    const dayKey = (days: number): string =>
      `record-reports/${isoDay(shift(now, -days * DAY_MS))}/x.ndjson.gz`;
    for (const days of [91, 90, 89]) {
      await putDataObject(dayKey(days));
    }
    await putDataObject('record-reports/not-a-date/x.ndjson.gz');
    // The field-report folders are N11's: a 91-day-old one there is counted under N11, not N34.
    await putDataObject(`field-reports/${isoDay(shift(now, -91 * DAY_MS))}/x.ndjson.gz`);
    await runScope('nightly', clock);
    expect(await listTestKeys('data', 'record-reports/')).toEqual(
      [dayKey(90), dayKey(89), 'record-reports/not-a-date/x.ndjson.gz'].sort(),
    );
    expect(ruleRows()['N34']).toBe(1);
    expect(ruleRows()['N11']).toBe(1);
  });

  it(RULE_CASES.N35, async () => {
    const clock = new FakeClock();
    const now = clock.now();
    // A list run id `YYYYMMDDTHHMMSSZ` at `days` days before now.
    const listKey = (kind: string, days: number): string =>
      `notices-private/${kind}/${versionAt(shift(now, -days * DAY_MS), 'records').slice(0, 16)}.ndjson.gz`;
    const gone = [listKey('body_go_live', 91), listKey('committee_listed', 120)];
    const kept = [listKey('body_go_live', 89), listKey('committee_listed', 89)];
    for (const key of [...gone, ...kept]) {
      await putDataObject(key);
    }
    await runScope('nightly', clock);
    expect(await listTestKeys('data', 'notices-private/')).toEqual([...kept].sort());
    expect(ruleRows()['N35']).toBe(2);
  });

  it('N35 deletes in groups of at most 1,000 keys', async () => {
    const clock = new FakeClock();
    const now = clock.now();
    const base = shift(now, -200 * DAY_MS);
    const keys: string[] = [];
    for (let index = 0; index < 1001; index += 1) {
      const runId = versionAt(shift(base, -index * 1000), 'records').slice(0, 16);
      keys.push(`notices-private/committee_listed/${runId}.ndjson.gz`);
    }
    for (const key of keys) {
      await putDataObject(key);
    }
    const data = await getTestBucket('data');
    const send = vi.spyOn(data.client, 'send');
    try {
      await runJob(cleanupRetention, { scope: 'nightly' }, { clock, storage: { data } });
      const batches = send.mock.calls
        .map(([command]) => command.input as { Delete?: { Objects?: unknown[] } })
        .filter((input) => input.Delete !== undefined)
        .map((input) => input.Delete?.Objects?.length ?? 0);
      expect(batches.filter((size) => size > 0)).toEqual([1000, 1]);
    } finally {
      send.mockRestore();
    }
    expect(await listTestKeys('data', 'notices-private/')).toEqual([]);
    expect(ruleRows()['N35']).toBe(1001);
  }, 120_000);

  it('N35 leaves a key that is not a run id', async () => {
    const clock = new FakeClock();
    const odd = [
      'notices-private/body_go_live/not-a-run.ndjson.gz',
      'notices-private/body_go_live/20200101T000000Z.json',
      'notices-private/committee_listed/20201301T000000Z.ndjson.gz',
    ];
    for (const key of odd) {
      await putDataObject(key);
    }
    // A list under no kind's folder is never listed by the rule.
    await putDataObject('notices-private/other/20200101T000000Z.ndjson.gz');
    await runScope('nightly', clock);
    expect(await listTestKeys('data', 'notices-private/')).toEqual(
      [...odd, 'notices-private/other/20200101T000000Z.ndjson.gz'].sort(),
    );
    expect(ruleRows()['N35']).toBe(0);
    expect(
      captureLogs()
        .lines.filter((line) => line.parsed.event === 'retention.notice_list_unparsed')
        .map((line) => line.parsed.count),
    ).toEqual([3]);
  });

  it(RULE_CASES.N13, async () => {
    const clock = new FakeClock();
    const now = clock.now();
    const gone = await insertSearchLogRow(getTestDb(), {
      createdAt: shift(now, -90 * DAY_MS - MINUTE_MS),
    });
    const kept = await insertSearchLogRow(getTestDb(), {
      createdAt: shift(now, -89 * DAY_MS - 23 * HOUR_MS),
    });
    await runScope('nightly', clock);
    const rows = await getTestDb().select({ id: searchLog.id }).from(searchLog);
    expect(rows.map((row) => row.id)).toEqual([kept.id]);
    expect(rows.map((row) => row.id)).not.toContain(gone.id);
    expect(ruleRows()['N13']).toBe(1);
  });

  it(RULE_CASES.N14, async () => {
    const clock = new FakeClock();
    const now = clock.now();
    const gone = await insertTileVersion(getTestDb(), {
      status: 'retired',
      retiredAt: shift(now, -30 * DAY_MS - MINUTE_MS),
    });
    const retired = await insertTileVersion(getTestDb(), {
      status: 'retired',
      retiredAt: shift(now, -29 * DAY_MS - 23 * HOUR_MS),
    });
    const current = await insertTileVersion(getTestDb(), {
      status: 'current',
      createdAt: shift(now, -60 * DAY_MS),
    });
    const warming = await insertTileVersion(getTestDb(), {
      status: 'warming',
      createdAt: shift(now, -60 * DAY_MS),
    });
    await runScope('nightly', clock);
    const rows = await getTestDb().select({ id: tileVersions.id }).from(tileVersions);
    expect(rows.map((row) => row.id).sort()).toEqual([retired.id, current.id, warming.id].sort());
    expect(rows.map((row) => row.id)).not.toContain(gone.id);
    expect(ruleRows()['N14']).toBe(1);
  });

  it(RULE_CASES.N15, async () => {
    const clock = new FakeClock();
    const now = clock.now();
    const current = await insertTileVersion(getTestDb(), { status: 'current' });
    const retired = await insertTileVersion(getTestDb(), {
      status: 'retired',
      retiredAt: shift(now, -HOUR_MS),
    });
    const oldWarming = await insertTileVersion(getTestDb(), {
      status: 'warming',
      createdAt: shift(now, -3 * HOUR_MS),
    });
    const recentWarming = await insertTileVersion(getTestDb(), {
      status: 'warming',
      createdAt: shift(now, -10 * MINUTE_MS),
    });
    for (const row of [current, retired, oldWarming, recentWarming]) {
      await putTile(row.version);
      await getTestDb().execute(
        sql`insert into tile_mask_unions (version, band)
            values (${row.version}::text, 1::smallint), (${row.version}::text, 2::smallint)`,
      );
    }
    await putTile('abcdef123456');
    await putObject('tiles/Not_A_Version/x');
    await putObject('avatars/x');

    await runScope('nightly', clock);

    expect(await tilePrefixesLeft()).toEqual(
      [
        `tiles/${current.version}/`,
        `tiles/${recentWarming.version}/`,
        'tiles/Not_A_Version/',
      ].sort(),
    );
    expect(await listTestKeys('media', 'tiles/Not_A_Version/')).toEqual(['tiles/Not_A_Version/x']);
    expect(await objectExists('avatars/x')).toBe(true);
    expect(unknownPrefixWarnings()).toEqual([{ level: 'warn', prefix: 'tiles/Not_A_Version/' }]);
    // The stored mask unions go with the prefixes: those of the retired and the old warming version.
    const unions = await getTestDb().execute<{ version: string; band: number }>(
      sql`select version, band from tile_mask_unions order by version, band`,
      'objects',
    );
    expect(unions).toEqual(
      [current.version, recentWarming.version].sort().flatMap((version) => [
        { version, band: 1 },
        { version, band: 2 },
      ]),
    );
    expect(ruleRows()['N15']).toBe(3 + 4);
  });

  it('N15 deletes more than one batch of objects', { timeout: 120_000 }, async () => {
    const clock = new FakeClock();
    const stale = await insertTileVersion(getTestDb(), {
      status: 'retired',
      retiredAt: clock.now(),
    });
    const keys = Array.from(
      { length: 1001 },
      (_, index) => `tiles/${stale.version}/offices/8/${String(index)}/0`,
    );
    const chunk = 50;
    for (let start = 0; start < keys.length; start += chunk) {
      await Promise.all(keys.slice(start, start + chunk).map((key) => putObject(key)));
    }
    await runScope('nightly', clock);
    expect(await listTestKeys('media', 'tiles/')).toEqual([]);
    expect(ruleRows()['N15']).toBe(1001);
  });

  it('N15 with no current version keeps only recent warming prefixes', async () => {
    const clock = new FakeClock();
    const now = clock.now();
    const retired = await insertTileVersion(getTestDb(), {
      status: 'retired',
      retiredAt: shift(now, -HOUR_MS),
    });
    const oldWarming = await insertTileVersion(getTestDb(), {
      status: 'warming',
      createdAt: shift(now, -3 * HOUR_MS),
    });
    const recentWarming = await insertTileVersion(getTestDb(), {
      status: 'warming',
      createdAt: shift(now, -10 * MINUTE_MS),
    });
    for (const row of [retired, oldWarming, recentWarming]) {
      await putTile(row.version);
    }
    await putTile('abcdef123456');
    await runScope('nightly', clock);
    expect(await tilePrefixesLeft()).toEqual([`tiles/${recentWarming.version}/`]);
    expect(ruleRows()['N15']).toBe(3);
  });

  it(RULE_CASES.H6, async () => {
    const clock = new FakeClock();
    const now = clock.now();
    const gone = await insertPushTicket(getTestDb(), {
      id: idAt(shift(now, -48 * HOUR_MS - MINUTE_MS)),
    });
    const kept = await insertPushTicket(getTestDb(), {
      id: idAt(shift(now, -48 * HOUR_MS + MINUTE_MS)),
    });
    await runScope('hourly', clock);
    const left = await getTestDb().select({ id: pushTickets.id }).from(pushTickets);
    expect(left.map((row) => row.id)).toEqual([kept.id]);
    expect(left.map((row) => row.id)).not.toContain(gone.id);
    expect(ruleRows()['H6']).toBe(1);
  });

  it(RULE_CASES.H7, async () => {
    const clock = new FakeClock();
    const now = clock.now();
    const gone = await insertFeedSnapshot(getTestDb(), {
      createdAt: shift(now, -24 * HOUR_MS - MINUTE_MS),
    });
    const kept = await insertFeedSnapshot(getTestDb(), {
      createdAt: shift(now, -24 * HOUR_MS + MINUTE_MS),
    });
    await runScope('hourly', clock);
    const left = await getTestDb().select({ id: feedSnapshots.id }).from(feedSnapshots);
    expect(left.map((row) => row.id)).toEqual([kept.id]);
    expect(left.map((row) => row.id)).not.toContain(gone.id);
    expect(ruleRows()['H7']).toBe(1);
  });

  it(RULE_CASES.N25, async () => {
    const clock = new FakeClock();
    const now = clock.now();
    // Whole months well clear of the 180-day line: the function reads the database clock.
    const oldStart = monthStart(now, 8);
    const keptStart = monthStart(now, 5);
    const db = getTestDb();
    for (const start of [oldStart, keptStart]) {
      await ensureMonthPartition(db, 'feed_events', start);
      await ensureMonthPartition(db, 'feed_features', start);
    }
    const at = (start: Date): Date => shift(start, 14 * DAY_MS);
    await insertFeedEvent(db, { createdAt: at(oldStart) });
    await insertFeedFeature(db, { createdAt: at(oldStart) });
    const keptEvent = await insertFeedEvent(db, { createdAt: at(keptStart) });
    const keptFeature = await insertFeedFeature(db, { createdAt: at(keptStart) });
    const nowEvent = await insertFeedEvent(db, { createdAt: now });
    const nowFeature = await insertFeedFeature(db, { createdAt: now });
    await runScope('nightly', clock);
    for (const parent of ['feed_events', 'feed_features'] as const) {
      expect(await tableExists(monthPartitionName(parent, oldStart)), parent).toBe(false);
      expect(await tableExists(monthPartitionName(parent, keptStart)), parent).toBe(true);
      expect(await tableExists(monthPartitionName(parent, now)), parent).toBe(true);
    }
    const events = await db.execute<{ id: number }>(
      sql`select id::int as id from feed_events order by created_at`,
      'objects',
    );
    expect(events.map((row) => row.id)).toEqual([keptEvent.id, nowEvent.id]);
    const features = await db.execute<{ snapshot: string }>(
      sql`select snapshot_id::text as snapshot from feed_features order by created_at`,
      'objects',
    );
    expect(features.map((row) => row.snapshot)).toEqual([
      keptFeature.snapshotId,
      nowFeature.snapshotId,
    ]);
    expect(ruleRows()['N25']).toBe(2);
  });

  it(RULE_CASES.N26, async () => {
    const clock = new FakeClock();
    const now = clock.now();
    const gone = await insertFeedSeen(getTestDb(), {
      lastShownAt: shift(now, -30 * DAY_MS - MINUTE_MS),
    });
    const kept = await insertFeedSeen(getTestDb(), {
      lastShownAt: shift(now, -29 * DAY_MS - 23 * HOUR_MS),
    });
    await runScope('nightly', clock);
    const left = await getTestDb()
      .select({ userId: feedSeen.userId, itemKey: feedSeen.itemKey })
      .from(feedSeen);
    expect(left).toEqual([{ userId: kept.userId, itemKey: kept.itemKey }]);
    expect(left.map((row) => row.itemKey)).not.toContain(gone.itemKey);
    expect(ruleRows()['N26']).toBe(1);
  });

  it(RULE_CASES.N27, async () => {
    const clock = new FakeClock();
    const now = clock.now();
    const model = { format: 'fixture' };
    const cleared = await insertModelVersion(getTestDb(), {
      status: 'retired',
      model,
      activatedAt: shift(now, -400 * DAY_MS),
      retiredAt: shift(now, -90 * DAY_MS - MINUTE_MS),
    });
    const recent = await insertModelVersion(getTestDb(), {
      status: 'retired',
      model,
      activatedAt: shift(now, -400 * DAY_MS),
      retiredAt: shift(now, -89 * DAY_MS),
    });
    const active = await insertModelVersion(getTestDb(), {
      status: 'active',
      model,
      activatedAt: shift(now, -730 * DAY_MS),
    });
    const candidate = await insertModelVersion(getTestDb(), {
      status: 'candidate',
      model,
      createdAt: shift(now, -730 * DAY_MS),
    });
    await runScope('nightly', clock);
    const rows = await getTestDb()
      .select({ id: modelVersions.id, model: modelVersions.model, status: modelVersions.status })
      .from(modelVersions);
    const byId = Object.fromEntries(rows.map((row) => [row.id, row]));
    expect(byId[cleared.id]).toEqual({ id: cleared.id, model: null, status: 'retired' });
    expect(byId[recent.id]?.model).toEqual(model);
    expect(byId[active.id]?.model).toEqual(model);
    expect(byId[candidate.id]?.model).toEqual(model);
    expect(ruleRows()['N27']).toBe(1);
  });

  it(RULE_CASES.N29, async () => {
    const preview = `og/office/${newId()}/share-light-en.png`;
    const post = `posts/${newId()}/photo.jpg`;
    await putObject(preview);
    await putObject(post);
    const written = await lastModified(preview);
    const clock = new FakeClock(shift(written, 30 * DAY_MS - MINUTE_MS));

    await runScope('nightly', clock);
    expect(await objectExists(preview)).toBe(true);
    expect(ruleRows()['N29']).toBe(0);

    // The hourly scope never lists og/, whatever the age.
    captureLogs().clear();
    clock.set(shift(written, 30 * DAY_MS + MINUTE_MS));
    await runScope('hourly', clock);
    expect(await objectExists(preview)).toBe(true);
    expect(ruleRows()['N29']).toBeUndefined();

    await runScope('nightly', clock);
    expect(await objectExists(preview)).toBe(false);
    expect(await objectExists(post)).toBe(true);
    expect(ruleRows()['N29']).toBe(1);
    // The log lines carry the rule and the count, never a key.
    expect(captureLogs().lines.some((line) => line.raw.includes(preview))).toBe(false);
  });

  it('N29 pages through the listing', { timeout: 120_000 }, async () => {
    const keys = await putPreviews(1001);
    const clock = new FakeClock(shift(new Date(), 31 * DAY_MS));
    const calls: ServiceInputTypes[] = [];
    const listings: string[] = [];
    const stop = await watchMedia('fixture-n29-pages', (input) => {
      calls.push(input);
      if ('Prefix' in input && input.Prefix === 'og/') {
        listings.push(input.Prefix);
      }
    });
    try {
      await runScope('nightly', clock);
    } finally {
      stop();
    }
    expect(deleteBatches('og/', calls)).toEqual([1000, 1]);
    expect(listings.length).toBeGreaterThanOrEqual(2);
    expect(await listTestKeys('media', 'og/')).toEqual([]);
    expect(ruleRows()['N29']).toBe(keys.length);
  });

  it('N29 stops when the signal aborts', { timeout: 120_000 }, async () => {
    await putPreviews(1001);
    const clock = new FakeClock(shift(new Date(), 31 * DAY_MS));
    const abort = new AbortController();
    const calls: ServiceInputTypes[] = [];
    // The shutdown signal arrives once N29's first batch is deleted.
    const stop = await watchMedia('fixture-n29-abort', (input) => {
      calls.push(input);
      if (deleteBatches('og/', [input]).length > 0) {
        abort.abort();
      }
    });
    let outcome: string;
    try {
      outcome = (
        await runJob(cleanupRetention, { scope: 'nightly' }, { clock, signal: abort.signal })
      ).outcome;
    } finally {
      stop();
    }
    expect(outcome).toBe('failed');
    expect(deleteBatches('og/', calls)).toEqual([1000]);
    expect(await listTestKeys('media', 'og/')).toHaveLength(1);
  });

  it(RULE_CASES.N16, async () => {
    const clock = new FakeClock();
    const now = clock.now();
    const gone = await insertPushToken(getTestDb(), {
      lastSeenAt: shift(now, -180 * DAY_MS - MINUTE_MS),
    });
    const goneTicket = await insertPushTicket(getTestDb(), { token: gone.token }, { now });
    const kept = await insertPushToken(getTestDb(), {
      lastSeenAt: shift(now, -180 * DAY_MS + HOUR_MS),
    });
    const keptTicket = await insertPushTicket(getTestDb(), { token: kept.token }, { now });
    await runScope('nightly', clock);
    const tokens = await getTestDb().select({ token: pushTokens.token }).from(pushTokens);
    expect(tokens.map((row) => row.token)).toEqual([kept.token]);
    const tickets = await getTestDb().select({ id: pushTickets.id }).from(pushTickets);
    expect(tickets.map((row) => row.id)).toEqual([keptTicket.id]);
    expect(tickets.map((row) => row.id)).not.toContain(goneTicket.id);
    expect(ruleRows()['N16']).toBe(1);
  });

  it(RULE_CASES.N17, async () => {
    const clock = new FakeClock();
    const now = clock.now();
    const user = await insertUser(getTestDb());
    const target = { type: 'office', id: newId() };
    const kept = await insertNotification(getTestDb(), {
      userId: user.id,
      type: 'new_filing',
      target,
      createdAt: shift(now, -180 * DAY_MS + HOUR_MS),
    });
    const gone = await insertNotification(getTestDb(), {
      userId: user.id,
      type: 'new_filing',
      target,
      createdAt: shift(now, -180 * DAY_MS - MINUTE_MS),
    });
    const ticket = await insertPushTicket(getTestDb(), { notificationId: gone.id }, { now });
    await runScope('nightly', clock);
    const left = await getTestDb().select({ id: notifications.id }).from(notifications);
    expect(left.map((row) => row.id)).toEqual([kept.id]);
    const [named] = await getTestDb()
      .select({ notificationId: pushTickets.notificationId })
      .from(pushTickets)
      .where(eq(pushTickets.id, ticket.id));
    expect(named).toEqual({ notificationId: null });
    expect(ruleRows()['N17']).toBe(1);
  });

  it(RULE_CASES.N18, async () => {
    const clock = new FakeClock();
    const now = clock.now();
    const gone = await insertRemovedPostWithMedia(shift(now, -31 * DAY_MS));
    const kept = await insertRemovedPostWithMedia(shift(now, -29 * DAY_MS));
    // Past the 60-day window an earlier run already emptied the post: it is not read again.
    const past = await insertRemovedPostWithMedia(shift(now, -61 * DAY_MS));
    const live = await insertPost(getTestDb(), { createdAt: shift(now, -40 * DAY_MS) });
    await putObject(`posts/${live.id}/fixture/1080.jpg`);

    await runScope('nightly', clock);

    expect(await listTestKeys('media', `posts/${gone.postId}/`)).toEqual([]);
    expect(await objectExists(gone.originalKey)).toBe(false);
    const [marked] = await getTestDb()
      .select({ objectDeletedAt: uploads.objectDeletedAt })
      .from(uploads)
      .where(eq(uploads.id, gone.uploadId));
    expect(marked?.objectDeletedAt?.getTime()).toBe(now.getTime());
    for (const other of [kept, past]) {
      expect(await listTestKeys('media', `posts/${other.postId}/`)).toEqual(other.keys);
      expect(await objectExists(other.originalKey)).toBe(true);
      const [row] = await getTestDb()
        .select({ objectDeletedAt: uploads.objectDeletedAt })
        .from(uploads)
        .where(eq(uploads.id, other.uploadId));
      expect(row?.objectDeletedAt).toBeNull();
    }
    expect(await listTestKeys('media', `posts/${live.id}/`)).toHaveLength(1);
    // The two derivatives and the original's row.
    expect(ruleRows()['N18']).toBe(3);
    // The rows stay: a removed post is kept, only its media goes.
    expect(await count('posts')).toBe(4);
  });

  it(RULE_CASES.N19, async () => {
    const clock = new FakeClock();
    const now = clock.now();
    const gone = await insertReport(getTestDb(), {
      status: 'actioned',
      decidedAt: shift(now, -366 * DAY_MS - HOUR_MS),
    });
    const kept = await insertReport(getTestDb(), {
      status: 'dismissed',
      decidedAt: shift(now, -364 * DAY_MS),
    });
    const open = await insertReport(getTestDb(), { createdAt: shift(now, -3 * 365 * DAY_MS) });

    await runScope('nightly', clock);

    const ids = new Set(
      (await getTestDb().select({ id: reports.id }).from(reports)).map((row) => row.id),
    );
    expect({ gone: ids.has(gone.id), kept: ids.has(kept.id), open: ids.has(open.id) }).toEqual({
      gone: false,
      kept: true,
      open: true,
    });
    // The delete, and the context step marking the report kept at 364 days: clearReportContexts
    // stamps every report decided over 90 days ago that it has not cleared, with a context or not.
    expect(ruleRows()['N19']).toBe(2);
  });

  it('N19 clears context at 91 days and keeps it at 89', async () => {
    const clock = new FakeClock();
    const now = clock.now();
    const context = { fixture: true };
    const cleared = await insertReport(getTestDb(), {
      status: 'actioned',
      decidedAt: shift(now, -91 * DAY_MS),
      context,
    });
    const kept = await insertReport(getTestDb(), {
      status: 'actioned',
      decidedAt: shift(now, -89 * DAY_MS),
      context,
    });
    const open = await insertReport(getTestDb(), { context });

    await runScope('nightly', clock);

    const rows = await getTestDb()
      .select({
        id: reports.id,
        context: reports.context,
        contextClearedAt: reports.contextClearedAt,
      })
      .from(reports);
    const byId = new Map(rows.map((row) => [row.id, row]));
    const clearedRow = byId.get(cleared.id);
    expect(clearedRow?.context).toBeNull();
    // The message-body module stamps the database clock, which the FakeClock agrees with to seconds.
    const clearedAt = clearedRow?.contextClearedAt?.getTime() ?? 0;
    expect(Math.abs(clearedAt - now.getTime())).toBeLessThan(MINUTE_MS);
    expect(byId.get(kept.id)).toEqual({ id: kept.id, context, contextClearedAt: null });
    expect(byId.get(open.id)).toEqual({ id: open.id, context, contextClearedAt: null });
    expect(ruleRows()['N19']).toBe(1);
  });

  it('N19 clears reporter_addr_hash of a decided report', async () => {
    const clock = new FakeClock();
    const now = clock.now();
    const decided = await insertReport(getTestDb(), {
      status: 'dismissed',
      decidedAt: shift(now, -MINUTE_MS),
      reporterAddrHash: fixture('addr-hash'),
    });
    const open = await insertReport(getTestDb(), { reporterAddrHash: fixture('addr-hash') });

    await runScope('nightly', clock);

    const rows = await getTestDb()
      .select({ id: reports.id, hash: reports.reporterAddrHash })
      .from(reports);
    const byId = new Map(rows.map((row) => [row.id, row.hash]));
    expect(byId.get(decided.id)).toBeNull();
    expect(byId.get(open.id)).toBe(open.reporterAddrHash);
    expect(ruleRows()['N19']).toBe(1);
  });

  it('N19 hands over the photos that only decided reports kept', async () => {
    const clock = new FakeClock();
    const db = getTestDb();
    const decided = { status: 'dismissed', decidedAt: shift(clock.now(), -MINUTE_MS) } as const;
    type Shown = { avatarKey?: string; avatarPendingKey?: string };
    /** A person with a reported photo, and the reports on them. */
    const reported = async (
      said: readonly Parameters<typeof insertReport>[1][],
      shows: (key: string) => Shown = () => ({}),
    ): Promise<{ userId: string; uploadId: string }> => {
      const [userId, uploadId] = [newId(), newId()];
      const key = avatarKeys(userId, uploadId).small;
      await insertUser(db, { id: userId, ...shows(key) });
      const context = { name: null, handle: null, bio: null, link: null, avatar_key: key };
      for (const one of said) {
        await insertReport(db, { targetType: 'user', targetId: userId, context, ...one });
      }
      return { userId, uploadId };
    };
    const due = [
      await reported([decided]),
      // Two that name the same one: once.
      await reported([decided, decided]),
    ];
    await reported([{}]);
    await reported([decided, {}]);
    await reported([decided], (avatarKey) => ({ avatarKey }));
    await reported([decided], (avatarPendingKey) => ({ avatarPendingKey }));
    const held = await reported([decided]);
    await queueLegalHold(held.userId);

    await runScope('nightly', clock);

    const handed = (await peekQueue('uploads.cleanup')).map((job) => job.data);
    const byUser = (a: { userId: string }, b: { userId: string }): number =>
      a.userId.localeCompare(b.userId);
    expect((handed as { userId: string }[]).sort(byUser)).toEqual(
      due.map((one) => ({ scope: 'avatar', ...one })).sort(byUser),
    );
    expect(ruleRows()['N19']).toBe(due.length);
  });

  it('N19 clears the copy of a profile 90 days after the decision', async () => {
    const clock = new FakeClock();
    const user = await insertUser(getTestDb());
    const context = { name: 'Fixture Name', handle: null, bio: null, link: null, avatar_key: null };
    const copies = async (days: number): Promise<string> => {
      const decidedAt = shift(clock.now(), -days * DAY_MS);
      const said = { status: 'actioned', decidedAt, context } as const;
      return (await insertReport(getTestDb(), { targetType: 'user', targetId: user.id, ...said }))
        .id;
    };
    const [cleared, kept] = [await copies(91), await copies(89)];

    await runScope('nightly', clock);

    expect(await readReportedProfile(getTestDb(), cleared)).toBeNull();
    expect(await readReportedProfile(getTestDb(), kept)).toEqual(context);
  });

  it(RULE_CASES.N20, async () => {
    const clock = new FakeClock();
    const now = clock.now();
    const yearGone = await insertModerationFlag(getTestDb(), {
      resolution: 'removed',
      resolvedAt: shift(now, -366 * DAY_MS - HOUR_MS),
    });
    const yearKept = await insertModerationFlag(getTestDb(), {
      resolution: 'released',
      resolvedAt: shift(now, -364 * DAY_MS),
    });
    const allowGone = await insertModerationFlag(getTestDb(), {
      verdict: 'allow',
      source: 'ai',
      resolvedAt: shift(now, -91 * DAY_MS),
    });
    const allowKept = await insertModerationFlag(getTestDb(), {
      verdict: 'allow',
      source: 'ai',
      resolvedAt: shift(now, -89 * DAY_MS),
    });
    const open = await insertModerationFlag(getTestDb(), {
      createdAt: shift(now, -3 * 365 * DAY_MS),
    });

    await runScope('nightly', clock);

    const ids = new Set(
      (await getTestDb().select({ id: moderationFlags.id }).from(moderationFlags)).map(
        (row) => row.id,
      ),
    );
    expect({
      yearGone: ids.has(yearGone.id),
      yearKept: ids.has(yearKept.id),
      allowGone: ids.has(allowGone.id),
      allowKept: ids.has(allowKept.id),
      open: ids.has(open.id),
    }).toEqual({ yearGone: false, yearKept: true, allowGone: false, allowKept: true, open: true });
    expect(ruleRows()['N20']).toBe(2);
  });

  it(RULE_CASES.N21, async () => {
    const clock = new FakeClock();
    const now = clock.now();
    const yearAgo = yearsBefore(now, 1);
    const details = {
      statement: `Fixture statement ${marker()}`,
      description: `Fixture description ${marker()}`,
    };
    const cleared = await insertRemovalRequest(getTestDb(), {
      ...details,
      status: 'upheld',
      decidedAt: shift(yearAgo, -MINUTE_MS),
    });
    const kept = await insertRemovalRequest(getTestDb(), {
      ...details,
      status: 'rejected',
      decidedAt: shift(yearAgo, MINUTE_MS),
    });
    const open = await insertRemovalRequest(getTestDb(), {
      ...details,
      receivedAt: shift(now, -3 * 365 * DAY_MS),
    });

    await runScope('nightly', clock);

    const rows = await getTestDb().select().from(removalRequests);
    const byId = new Map(rows.map((row) => [row.id, row]));
    expect(byId.get(cleared.id)).toEqual({
      ...cleared,
      requesterName: null,
      requesterContact: null,
      statement: null,
      description: null,
    });
    // The number, kind, status and dates stay.
    expect(byId.get(cleared.id)?.number).toBe(cleared.number);
    expect(byId.get(kept.id)).toEqual(kept);
    expect(byId.get(open.id)).toEqual(open);
    expect(ruleRows()['N21']).toBe(1);
  });

  it(RULE_CASES.N22, async () => {
    const clock = new FakeClock();
    const now = clock.now();
    const gone = await insertBannedIdentity(getTestDb(), {
      reason: 'under_18',
      createdAt: shift(now, -366 * DAY_MS - HOUR_MS),
    });
    const young = await insertBannedIdentity(getTestDb(), {
      reason: 'under_18',
      createdAt: shift(now, -364 * DAY_MS),
    });
    const spam = await insertBannedIdentity(getTestDb(), {
      reason: 'spam',
      kind: 'email',
      createdAt: shift(now, -3 * 365 * DAY_MS),
    });

    await runScope('nightly', clock);

    const left = (
      await getTestDb().select({ hash: bannedIdentities.identityHash }).from(bannedIdentities)
    ).map((row) => row.hash);
    expect(left.sort()).toEqual([young.identityHash, spam.identityHash].sort());
    expect(left).not.toContain(gone.identityHash);
    expect(ruleRows()['N22']).toBe(1);
  });

  it(RULE_CASES.N23, async () => {
    const clock = new FakeClock();
    const now = clock.now();
    const gone = await insertAiSpend(getTestDb(), { month: isoDay(monthStart(now, 25)) });
    const edge = await insertAiSpend(getTestDb(), { month: isoDay(monthStart(now, 24)) });
    const kept = await insertAiSpend(getTestDb(), { month: isoDay(monthStart(now, 23)) });

    await runScope('nightly', clock);

    const ids = (await getTestDb().select({ id: aiSpend.id }).from(aiSpend)).map((row) => row.id);
    expect(ids.sort()).toEqual([edge.id, kept.id].sort());
    expect(ids).not.toContain(gone.id);
    expect(ruleRows()['N23']).toBe(1);
  });

  it(RULE_CASES.N24, async () => {
    const clock = new FakeClock();
    const now = clock.now();
    const first = await insertLegalHold(getTestDb(), {
      expiresAt: shift(now, -MINUTE_MS),
      objectKeys: [`holds/${newId()}/original.jpg`],
    });
    const second = await insertLegalHold(getTestDb(), { expiresAt: shift(now, -30 * DAY_MS) });
    const legalKey = first.objectKeys[0] ?? '';
    await putTestObject('legal', legalKey, new TextEncoder().encode('fixture'), 'image/jpeg');
    const before = await getTestDb().select().from(legalHolds);

    await runScope('nightly', clock);

    // One alert per hold, each under its own throttle key.
    const alerts = await peekQueue('ops.alert');
    expect(
      alerts
        .map((alert) => ({ data: alert.data, key: alert.singletonKey }))
        .sort((a, b) => (a.key ?? '').localeCompare(b.key ?? '')),
    ).toEqual(
      [first.id, second.id]
        .map((holdId) => ({
          data: { kind: 'legal_hold_expiring', values: { holdId } },
          key: `legal_hold:${holdId}`,
        }))
        .sort((a, b) => a.key.localeCompare(b.key)),
    );
    expect(ruleRows()['N24']).toBe(2);

    // The next night, within the week, raises nothing more.
    captureLogs().clear();
    await runScope('nightly', clock);
    expect(await peekQueue('ops.alert')).toHaveLength(2);
    expect(ruleRows()['N24']).toBe(0);

    // Nothing is deleted or changed.
    expect(await getTestDb().select().from(legalHolds)).toEqual(before);
    expect(await getTestObject('legal', legalKey)).not.toBeNull();
  });

  it('a destroyed or unexpired hold raises nothing', async () => {
    const clock = new FakeClock();
    const now = clock.now();
    await insertLegalHold(getTestDb(), {
      status: 'destroyed',
      expiresAt: shift(now, -DAY_MS),
    });
    await insertLegalHold(getTestDb(), { expiresAt: shift(now, MINUTE_MS) });

    await runScope('nightly', clock);

    expect(await peekQueue('ops.alert')).toEqual([]);
    expect(ruleRows()['N24']).toBe(0);
    expect(await count('legal_holds')).toBe(2);
  });

  it('replay entries under replay/ are not touched', async () => {
    const clock = new FakeClock();
    const old = isoDay(shift(clock.now(), -400 * DAY_MS));
    const keys = [
      `replay/deletions/${old}/${newId()}.json`,
      `replay/moderation/${old}/${newId()}.json`,
    ];
    for (const key of keys) {
      await putTestObject('backups', key, new TextEncoder().encode('{}'), 'application/json');
    }

    await runScope('hourly', clock);
    await runScope('nightly', clock);

    expect(await listTestKeys('backups', 'replay/')).toEqual([...keys].sort());
  });

  it(RULE_CASES.H11, async () => {
    const clock = new FakeClock();
    const now = clock.now();
    const lost = await insertExportAttempt({ leaseEndsAt: shift(now, -MINUTE_MS) });
    // Given up while its upload may still end: the file goes now, and once more after the lease.
    const abandoned = await insertExportAttempt({
      leaseEndsAt: shift(now, HOUR_MS / 2),
      abandonedAt: shift(now, -MINUTE_MS),
    });
    const running = await insertExportAttempt({ leaseEndsAt: shift(now, 2 * HOUR_MS) });

    await runScope('hourly', clock);

    expect(await listTestKeys('media', 'exports/')).toEqual([running]);
    expect(await objectExists(lost)).toBe(false);
    expect(await objectExists(abandoned)).toBe(false);
    const left = async (): Promise<string[]> =>
      (
        await getTestDb().select({ key: dataExportAttempts.objectKey }).from(dataExportAttempts)
      ).map((row) => row.key);
    expect((await left()).sort()).toEqual([abandoned, running].sort());

    clock.advance(HOUR_MS);
    await runScope('hourly', clock);
    expect(await left()).toEqual([running]);
    expect(await listTestKeys('media', 'exports/')).toEqual([running]);
  });

  it('an export row goes only after its file', async () => {
    const clock = new FakeClock();
    const now = clock.now();
    const createdAt = shift(now, -31 * DAY_MS);
    // The version before left the file of a failed export under the export's one key.
    const failed = await insertDataExport(getTestDb(), { createdAt, status: 'failed' });
    const failedKey = exportKey(failed.userId, failed.id);
    // A ready one whose file could never be deleted.
    const ready = await insertDataExport(getTestDb(), {
      createdAt,
      status: 'ready',
      readyAt: createdAt,
    });
    await putObject(failedKey);
    await putObject(ready.objectKey ?? '');

    // The store refuses: both rows stay.
    const media = await getTestBucket('media');
    const refused = await runJob(
      cleanupRetention,
      { scope: 'nightly' },
      { clock, media: { client: media.client, bucket: `${media.bucket}_gone` } },
    );
    expect(refused.outcome).toBe('failed');
    expect(await exists(dataExports, failed.id)).toBe(true);
    expect(await exists(dataExports, ready.id)).toBe(true);

    await runScope('nightly', clock);
    expect(await objectExists(failedKey)).toBe(false);
    expect(await exists(dataExports, failed.id)).toBe(false);
    expect(await objectExists(ready.objectKey ?? '')).toBe(true);
    expect(await exists(dataExports, ready.id)).toBe(true);

    await runScope('hourly', clock);
    expect(await objectExists(ready.objectKey ?? '')).toBe(false);
    await runScope('nightly', clock);
    expect(await exists(dataExports, ready.id)).toBe(false);
  });

  it('an expired export takes the file an older worker left beside it', async () => {
    const clock = new FakeClock();
    const now = clock.now();
    const user = await insertUser(getTestDb());
    const id = newId();
    const objectKey = exportAttemptKey(user.id, id, newId());
    await insertDataExport(getTestDb(), {
      id,
      userId: user.id,
      status: 'ready',
      objectKey,
      readyAt: shift(now, -25 * HOUR_MS),
    });
    await putObject(objectKey);
    await putObject(exportKey(user.id, id));

    await runScope('hourly', clock);

    expect(await listTestKeys('media', `exports/${user.id}/`)).toEqual([]);
  });

  it(RULE_CASES.H10, async () => {
    const clock = new FakeClock();
    const now = clock.now();
    const stale = await insertOwnerUploadRow(shift(now, -DAY_MS - MINUTE_MS));
    const fresh = await insertOwnerUploadRow(shift(now, -DAY_MS + MINUTE_MS));
    const completed = await insertOwnerUploadRow(shift(now, -2 * DAY_MS), {
      completedAt: shift(now, -2 * DAY_MS + MINUTE_MS),
    });
    const copied = await insertOwnerUploadRow(shift(now, -2 * DAY_MS), {
      completedAt: shift(now, -2 * DAY_MS + MINUTE_MS),
      copiedAt: shift(now, -2 * DAY_MS + 2 * MINUTE_MS),
    });
    await runScope('hourly', clock);
    const rows = await getTestDb()
      .select({ id: dataOwnerUploads.id, failedReason: dataOwnerUploads.failedReason })
      .from(dataOwnerUploads);
    const reason = new Map(rows.map((row) => [row.id, row.failedReason]));
    const state = async (upload: { id: string; mediaKey: string }) => ({
      object: await objectExists(upload.mediaKey),
      failedReason: reason.get(upload.id),
    });
    expect({
      stale: await state(stale),
      fresh: await state(fresh),
      completed: await state(completed),
      copied: await state(copied),
    }).toEqual({
      stale: { object: false, failedReason: 'abandoned' },
      fresh: { object: true, failedReason: null },
      completed: { object: true, failedReason: null },
      copied: { object: true, failedReason: null },
    });
    // Deleted through the media trash (OPS-media-trash).
    expect(await objectExists(`trash/${isoDay(now)}/${stale.mediaKey}`)).toBe(true);
    expect(ruleRows()['H10']).toBe(1);
  });

  it(RULE_CASES.N36, async () => {
    const clock = new FakeClock();
    const now = clock.now();
    const gone = await insertDataOpsRun(shift(now, -400 * DAY_MS - MINUTE_MS));
    const kept = await insertDataOpsRun(shift(now, -400 * DAY_MS + HOUR_MS));
    await runScope('nightly', clock);
    const ids = (await getTestDb().select({ id: dataOpsRuns.id }).from(dataOpsRuns)).map(
      (row) => row.id,
    );
    expect(ids).toEqual([kept]);
    expect(ids).not.toContain(gone);
    expect(ruleRows()['N36']).toBe(1);
  });

  it(RULE_CASES.N37, async () => {
    const clock = new FakeClock();
    const now = clock.now();
    const gone = await insertDataOpsSnapshot(shift(now, -30 * DAY_MS - MINUTE_MS));
    const kept = await insertDataOpsSnapshot(shift(now, -30 * DAY_MS + HOUR_MS));
    await runScope('nightly', clock);
    const ids = (await getTestDb().select({ id: dataOpsSnapshots.id }).from(dataOpsSnapshots)).map(
      (row) => row.id,
    );
    expect(ids).toEqual([kept]);
    expect(ids).not.toContain(gone);
    expect(ruleRows()['N37']).toBe(1);
  });

  it(RULE_CASES.N38, async () => {
    const clock = new FakeClock();
    const now = clock.now();
    const roomId = await insertDiscussion();
    const insertReadOnly = async (until: Date | null): Promise<string> => {
      const id = newId();
      const userId = (await insertUser(getTestDb())).id;
      const createdAt = shift(now, -400 * DAY_MS);
      await getTestDb()
        .insert(roomSanctions)
        .values({ id, roomId, userId, kind: 'read_only', reason: 'abuse', until, createdAt });
      return id;
    };
    const insertBan = async (liftedAt: Date | null): Promise<string> => {
      const id = newId();
      const userId = (await insertUser(getTestDb())).id;
      await getTestDb()
        .insert(roomSanctions)
        .values({ id, roomId, userId, kind: 'ban', reason: 'abuse', liftedAt });
      return id;
    };
    await insertBan(shift(now, -365 * DAY_MS - MINUTE_MS));
    // Nobody lifts one whose time ran out.
    await insertReadOnly(shift(now, -365 * DAY_MS - MINUTE_MS));
    const kept = [
      await insertBan(shift(now, -365 * DAY_MS + HOUR_MS)),
      await insertBan(null),
      await insertReadOnly(shift(now, -365 * DAY_MS + HOUR_MS)),
      await insertReadOnly(shift(now, DAY_MS)),
      await insertReadOnly(null),
    ];
    await runScope('nightly', clock);
    const ids = (await getTestDb().select({ id: roomSanctions.id }).from(roomSanctions)).map(
      (row) => row.id,
    );
    expect(ids.sort()).toEqual(kept.sort());
    expect(ruleRows()['N38']).toBe(2);
  });

  it(RULE_CASES.N39, async () => {
    const clock = new FakeClock();
    const now = clock.now();
    const roomId = await insertGroup('open', now);
    const invite = async (created: number, decided: number | null): Promise<string> => {
      const id = newId();
      const createdAt = shift(now, -created * DAY_MS);
      await getTestDb()
        .insert(roomInvitations)
        .values({
          id,
          roomId,
          inviterId: (await insertUser(getTestDb())).id,
          inviteeId: (await insertUser(getTestDb())).id,
          groupName: 'Fixture group',
          silent: false,
          status: decided === null ? 'pending' : 'declined',
          createdAt,
          decidedAt: decided === null ? null : shift(now, -decided * DAY_MS),
          expiresAt: shift(createdAt, 30 * DAY_MS),
        });
      return id;
    };
    await invite(61, null);
    await invite(40, 31);
    const kept = [await invite(59, null), await invite(40, 29), await invite(1, null)];
    await runScope('nightly', clock);
    const rows = await getTestDb().select({ id: roomInvitations.id }).from(roomInvitations);
    expect(rows.map(({ id }) => id).sort()).toEqual(kept.sort());
    expect(ruleRows()['N39']).toBe(2);
  });

  it(RULE_CASES.N40, async () => {
    const clock = new FakeClock();
    const now = clock.now();
    const group = await insertGroup('open', now);
    const discussion = await insertDiscussion();
    const member = async (roomId: string, ended: number | null): Promise<string> => {
      const userId = (await insertUser(getTestDb())).id;
      const at = shift(now, -500 * DAY_MS);
      await getTestDb()
        .insert(roomMembers)
        .values({
          roomId,
          userId,
          entry: roomId === group ? 'invite' : 'discuss',
          joinedAt: at,
          roleSince: at,
          status: ended === null ? 'active' : 'left',
          endedAt: ended === null ? null : shift(now, -ended * DAY_MS),
        });
      return userId;
    };
    await member(group, 366);
    const kept = [
      await member(group, 364),
      await member(group, null),
      // How a person's own exit from a discussion is remembered.
      await member(discussion, 499),
    ];
    await runScope('nightly', clock);
    const rows = await getTestDb().select({ id: roomMembers.userId }).from(roomMembers);
    expect(rows.map(({ id }) => id).sort()).toEqual(kept.sort());
    expect(ruleRows()['N40']).toBe(1);
  });

  it(RULE_CASES.N41, async () => {
    const clock = new FakeClock();
    const now = clock.now();
    const old = shift(now, -30 * DAY_MS - MINUTE_MS);
    await insertGroup('archived', old);
    // More than one transaction takes, each with an attachment or an answer to the one before.
    const full = await insertGroup('archived', old);
    const key = await insertRoomFile(full, null);
    await getTestDb().execute(
      sql`insert into room_messages (id, room_id, revision, send_key, body, status)
          select gen_random_uuid(), ${full}::uuid, n, gen_random_uuid(), ${marker()}, 'blocked'
          from generate_series(2, 1100) as n`,
    );
    await getTestDb().execute(
      sql`update room_messages a set reply_to_id = b.id from room_messages b
          where a.room_id = ${full}::uuid and b.room_id = a.room_id and b.revision = a.revision - 1`,
    );
    const [flagged] = await getTestDb()
      .select({ id: roomMessages.id })
      .from(roomMessages)
      .where(eq(roomMessages.roomId, full))
      .limit(1);
    await insertModerationFlag(getTestDb(), {
      targetType: 'room_message',
      targetId: flagged?.id ?? '',
    });

    // Somebody or something keeps each of these.
    const withMember = await insertGroup('archived', old);
    await getTestDb()
      .insert(roomMembers)
      .values({
        roomId: withMember,
        userId: (await insertUser(getTestDb())).id,
        entry: 'created',
      });
    const reported = await insertGroup('archived', old);
    await insertReport(getTestDb(), {
      targetType: 'room',
      targetId: reported,
      status: 'dismissed',
      decidedAt: shift(now, -29 * DAY_MS),
    });
    const messageReported = await insertGroup('archived', old);
    const inIt = await insertRoomMessageRow(getTestDb(), {
      roomId: messageReported,
      senderId: null,
    });
    await insertReport(getTestDb(), { targetType: 'room_message', targetId: inIt.id });
    const onHold = await insertGroup('archived', old);
    await insertLegalHold(getTestDb(), { targetType: 'room', targetId: onHold });
    const beingHeld = await insertGroup('archived', old);
    await queueLegalHold(beingHeld);
    const kept = [
      withMember,
      reported,
      messageReported,
      onHold,
      beingHeld,
      await insertGroup('archived', shift(now, -30 * DAY_MS + HOUR_MS)),
      await insertGroup('open', old),
    ];
    // A decision long ago, and a hold that has ended, keep nothing.
    const freed = await insertGroup('archived', old);
    await insertReport(getTestDb(), {
      targetType: 'room',
      targetId: freed,
      status: 'dismissed',
      decidedAt: shift(now, -31 * DAY_MS),
    });
    await insertLegalHold(getTestDb(), {
      targetType: 'room',
      targetId: freed,
      status: 'destroyed',
    });

    await runScope('nightly', clock);

    const rows = await getTestDb().select({ id: rooms.id }).from(rooms);
    expect(rows.map(({ id }) => id).sort()).toEqual(kept.sort());
    expect(ruleRows()['N41']).toBe(3);
    expect(await count('room_messages')).toBe(1);
    expect(await count('chat_attachments')).toBe(0);
    expect(await count('moderation_flags')).toBe(0);
    expect(await objectExists(key)).toBe(false);
    expect(captureLogs().lines.some((line) => line.raw.includes(marker()))).toBe(false);
  });

  it('a closed group that a report or a hold comes to keep meanwhile keeps its files', async () => {
    const clock = new FakeClock();
    const old = shift(clock.now(), -31 * DAY_MS);
    const ids = [
      await insertGroup('archived', old),
      await insertGroup('archived', old),
      await insertGroup('archived', old),
      await insertGroup('archived', old),
    ].sort();
    const [first, reported, beingHeld, last] = ids as [string, string, string, string];
    const keys = new Map<string, string>();
    for (const id of ids) {
      keys.set(id, await insertRoomFile(id, null));
    }
    const keyOf = (id: string) => keys.get(id) ?? '';
    await onceDeleted(keyOf(first), async () => {
      await insertReport(getTestDb(), { targetType: 'room', targetId: reported });
      await queueLegalHold(beingHeld);
    });
    // One that comes when the file is gone already still keeps what was written.
    await onceDeleted(keyOf(last), () =>
      insertReport(getTestDb(), { targetType: 'room', targetId: last }),
    );

    await runScope('nightly', clock);

    expect(await objectExists(keyOf(first))).toBe(false);
    expect(await stillStored([keyOf(reported), keyOf(beingHeld)])).toEqual([
      keyOf(reported),
      keyOf(beingHeld),
    ]);
    const rows = await getTestDb().select({ id: rooms.id }).from(rooms);
    expect(rows.map(({ id }) => id).sort()).toEqual([reported, beingHeld, last]);
    expect(await count('room_messages')).toBe(3);
    expect(ruleRows()['N41']).toBe(1);
  });

  it('a removed message that a report or a hold comes to keep meanwhile keeps its file', async () => {
    const clock = new FakeClock();
    const now = clock.now();
    const written = async (minutes: number) => {
      const roomId = await insertDiscussion();
      const key = await insertRoomFile(roomId, shift(now, -15 * DAY_MS + minutes * MINUTE_MS));
      const [message] = await getTestDb()
        .select({ id: roomMessages.id })
        .from(roomMessages)
        .where(eq(roomMessages.roomId, roomId));
      return { key, id: message?.id ?? '' };
    };
    // The one removed first goes first.
    const first = await written(0);
    const reported = await written(1);
    const beingHeld = await written(2);
    const last = await written(3);
    await onceDeleted(first.key, async () => {
      await insertReport(getTestDb(), { targetType: 'room_message', targetId: reported.id });
      await queueLegalHold(beingHeld.id);
    });
    await onceDeleted(last.key, () =>
      insertReport(getTestDb(), { targetType: 'room_message', targetId: last.id }),
    );

    await runScope('nightly', clock);

    expect(await objectExists(first.key)).toBe(false);
    expect(await stillStored([reported.key, beingHeld.key])).toEqual([reported.key, beingHeld.key]);
    const purged = await getTestDb()
      .select({ id: roomMessages.id })
      .from(roomMessages)
      .where(isNotNull(roomMessages.purgedAt));
    expect(purged).toEqual([{ id: first.id }]);
    expect(await count('chat_attachments')).toBe(3);
  });

  it('a refused file stays while a legal hold keeps the whole room', async () => {
    const clock = new FakeClock();
    const age = DAY_MS + 10 * MINUTE_MS;
    const waiting = await sentInChat(clock, { in: 'discussion', age, state: 'processing' });
    const refused = await sentInChat(clock, { in: 'discussion', age, state: 'blocked' });
    const beingHeld = await sentInChat(clock, { in: 'discussion', age, state: 'blocked' });
    const [heldRoom, otherRoom, copiedRoom] = await Promise.all(
      [waiting, refused, beingHeld].map(async (each) => {
        const [row] = await getTestDb()
          .select({ roomId: roomMessages.roomId })
          .from(roomMessages)
          .where(eq(roomMessages.id, each.messageId));
        return row?.roomId ?? '';
      }),
    );
    for (const targetId of new Set([heldRoom ?? '', otherRoom ?? ''])) {
      await insertLegalHold(getTestDb(), { targetType: 'room', targetId });
    }
    await queueLegalHold(copiedRoom ?? '');

    await runScope('hourly', clock);

    for (const kept of [waiting, refused, beingHeld]) {
      expect(await stillStored(kept.all)).toEqual(kept.all);
      expect((await attachmentRow(kept.attachmentId))?.objectDeletedAt).toBeNull();
    }
    expect(ruleRows()['H12']).toBe(0);
  });

  it(RULE_CASES.H12, async () => {
    const clock = new FakeClock();
    const now = clock.now();
    const old = DAY_MS + 10 * MINUTE_MS;
    const gone = [
      await sentInChat(clock, { in: 'discussion', age: old, state: 'blocked' }),
      await sentInChat(clock, { in: 'discussion', age: old, state: 'processing', kind: 'video' }),
      await sentInChat(clock, { in: 'direct', age: old, state: 'blocked', kind: 'video' }),
      await sentInChat(clock, { in: 'direct', age: old, state: 'processing' }),
    ];
    const recent = { age: DAY_MS - 10 * MINUTE_MS, state: 'blocked' } as const;
    const kept = [
      await sentInChat(clock, { in: 'discussion', ...recent }),
      await sentInChat(clock, { in: 'direct', ...recent }),
      await sentInChat(clock, { in: 'discussion', age: old, state: 'ready' }),
    ];
    const held = await sentInChat(clock, { in: 'discussion', age: old, state: 'blocked' });
    await insertLegalHold(getTestDb(), { targetType: 'room_message', targetId: held.messageId });
    const heldDirect = await sentInChat(clock, { in: 'direct', age: old, state: 'blocked' });
    await insertLegalHold(getTestDb(), { targetType: 'message', targetId: heldDirect.messageId });
    const beingHeld = await sentInChat(clock, { in: 'discussion', age: old, state: 'blocked' });
    await queueLegalHold(beingHeld.messageId);
    kept.push(held, heldDirect, beingHeld);
    // A photo of a direct message has the rule before this one, which finds the same original.
    captureLogs().clear();

    await runScope('hourly', clock);

    for (const each of gone) {
      expect(await stillStored(each.all)).toEqual([]);
      expect((await uploadDeletedAt(each.upload.id))?.getTime()).toBe(now.getTime());
      expect(await attachmentRow(each.attachmentId)).toMatchObject({
        state: 'blocked',
        objectDeletedAt: now,
      });
    }
    for (const each of kept) {
      expect(await stillStored(each.all)).toEqual(each.all);
      expect((await attachmentRow(each.attachmentId))?.objectDeletedAt).toBeNull();
    }
    const [waited] = await getTestDb()
      .select({ status: roomMessages.status })
      .from(roomMessages)
      .where(eq(roomMessages.id, gone[1]?.messageId ?? ''));
    expect(waited?.status).toBe('blocked');
    expect(await listTestKeys('media', 'trash/')).toEqual([]);
    expect(ruleRows()['H12']).toBe(4);

    await runScope('hourly', clock);
    expect(ruleRows()['H12']).toBe(0);
    expect(captureLogs().lines.some((line) => line.raw.includes(marker()))).toBe(false);
    expect(captureLogs().lines.some((line) => line.raw.includes('chats/'))).toBe(false);
  });

  it(RULE_CASES.N43, async () => {
    const clock = new FakeClock();
    const now = clock.now();
    const refused = { in: 'direct', age: 20 * DAY_MS, state: 'blocked' } as const;
    const removedAt = async (fixture: ChatFixture, daysAgo: number, body: string | null) => {
      await getTestDb()
        .update(messages)
        .set({ deletedAt: shift(now, -daysAgo * DAY_MS), body })
        .where(eq(messages.id, fixture.messageId));
    };
    const empty = await sentInChat(clock, refused);
    await removedAt(empty, 15, null);
    const withWords = await sentInChat(clock, refused);
    await removedAt(withWords, 15, 'Fixture words');
    const recent = await sentInChat(clock, refused);
    await removedAt(recent, 13, null);
    const never = await sentInChat(clock, refused);
    const held = await sentInChat(clock, refused);
    await removedAt(held, 15, null);

    await runScope('hourly', clock);
    await insertLegalHold(getTestDb(), { targetType: 'message', targetId: held.messageId });
    captureLogs().clear();
    await runScope('nightly', clock);

    // The one with words goes by the rule for removed messages.
    for (const gone of [empty, withWords]) {
      expect(await attachmentRow(gone.attachmentId)).toBeUndefined();
      expect(await stillStored(gone.all)).toEqual([]);
    }
    for (const kept of [recent, never, held]) {
      expect(await attachmentRow(kept.attachmentId)).toBeDefined();
    }
    expect(ruleRows()['N43']).toBe(1);
    expect(ruleRows()['N28']).toBe(1);
  });

  it('nothing sent in a chat leaves a copy in the trash', async () => {
    const clock = new FakeClock();
    const now = clock.now();
    const direct = await sentInChat(clock, {
      in: 'direct',
      age: 20 * DAY_MS,
      state: 'ready',
      kind: 'video',
    });
    await getTestDb()
      .update(messages)
      .set({ deletedAt: shift(now, -15 * DAY_MS) })
      .where(eq(messages.id, direct.messageId));
    const inRoom = await sentInChat(clock, {
      in: 'discussion',
      age: 20 * DAY_MS,
      state: 'ready',
      kind: 'video',
    });
    await getTestDb()
      .update(roomMessages)
      .set({ deletedAt: shift(now, -15 * DAY_MS), removedBy: 'group_admin' })
      .where(eq(roomMessages.id, inRoom.messageId));
    const unsent = await insertUpload(getTestDb(), {
      purpose: 'chat',
      createdAt: shift(now, -25 * HOUR_MS),
    });
    await putObject(unsent.key);

    await runScope('hourly', clock);
    await runScope('nightly', clock);

    expect(await listTestKeys('media', 'chats/')).toEqual([]);
    expect(await stillStored([...direct.all, ...inRoom.all, unsent.key])).toEqual([]);
    expect(await count('chat_attachments')).toBe(0);
    expect(await uploadDeletedAt(direct.upload.id)).toEqual(now);
    expect(await uploadDeletedAt(inRoom.upload.id)).toEqual(now);
    expect(await listTestKeys('media', 'trash/')).toEqual([]);
  });

  it(RULE_CASES.W1, async () => {
    const clock = new FakeClock();
    const shown = await sentInChat(clock, {
      in: 'discussion',
      age: HOUR_MS,
      state: 'ready',
      kind: 'video',
    });
    // Its objects were deleted, and a job that was slow wrote one again.
    const late = await sentInChat(clock, { in: 'direct', age: HOUR_MS, state: 'blocked' });
    await getTestDb()
      .update(chatAttachments)
      .set({ objectDeletedAt: clock.now() })
      .where(eq(chatAttachments.id, late.attachmentId));
    const noRow = [`chats/${newId()}/720.mp4`, `chats/${newId()}/file`];
    const elsewhere = `messages/${newId()}/${newId()}/1080.jpg`;
    for (const key of [...noRow, elsewhere]) {
      await putObject(key);
    }

    const own = shown.all.filter((key) => key !== shown.upload.key);

    clock.advance(47 * HOUR_MS);
    await runScope('weekly', clock);
    expect(ruleRows()['W1']).toBe(0);
    expect(await stillStored([...noRow, shown.upload.key])).toEqual([...noRow, shown.upload.key]);

    clock.advance(2 * HOUR_MS);
    await runScope('weekly', clock);
    // With the originals of both, whose messages wait for nothing any more.
    expect(ruleRows()['W1']).toBe(5);
    expect(await stillStored([...noRow, late.keys.object])).toEqual([]);
    expect(await stillStored([shown.upload.key, late.upload.key])).toEqual([]);
    expect(await uploadDeletedAt(shown.upload.id)).toEqual(clock.now());
    expect(await stillStored([...own, elsewhere])).toEqual([...own, elsewhere]);
    expect(await listTestKeys('media', 'trash/')).toEqual([]);
    // The rules of the night do not run with it.
    expect(Object.keys(ruleRows())).toEqual(['W1']);
  });

  it('an original goes from the store unless something waits for it or keeps it', async () => {
    const clock = new FakeClock();
    const now = clock.now();
    const db = getTestDb();
    const userId = (await insertUser(db)).id;
    const original = async (
      purpose: 'post' | 'avatar' | 'chat',
      objectDeletedAt: Date | null = null,
    ) => {
      const upload = await insertUpload(db, { userId, purpose, consumedAt: now, objectDeletedAt });
      await putObject(upload.key);
      return upload;
    };
    const ofPost = async (
      status: 'live' | 'processing' | 'held' | 'removed',
      removedDaysAgo: number | null = null,
    ) => {
      const upload = await original('post');
      const post = await insertPost(db, {
        authorId: userId,
        status,
        removedAt: removedDaysAgo === null ? null : shift(now, -removedDaysAgo * DAY_MS),
      });
      await insertPostMedia(db, { postId: post.id, uploadId: upload.id });
      return { key: upload.key, id: upload.id, postId: post.id };
    };
    // Sent again to its address after it was dealt with; deletions that failed; and one without a row.
    const again = await original('chat', now);
    const live = await ofPost('live');
    const longRemoved = await ofPost('removed', 61);
    const oldAvatar = await original('avatar');
    const noRow = `incoming/${newId()}/${newId()}.jpg`;
    await putObject(noRow);
    const gone = [again.key, live.key, longRemoved.key, oldAvatar.key, noRow];

    const reported = await ofPost('live');
    await insertReport(db, { targetType: 'post', targetId: reported.postId });
    const onHold = await ofPost('live');
    await insertLegalHold(db, { targetType: 'post', targetId: onHold.postId });
    const beingHeld = await ofPost('live');
    await queueLegalHold(beingHeld.postId);
    const pending = await original('avatar');
    await db
      .update(users)
      .set({ avatarPendingKey: `avatars/${userId}/${pending.id}/1080.jpg` })
      .where(eq(users.id, userId));
    const waiting = await sentInChat(clock, {
      in: 'discussion',
      age: MINUTE_MS,
      state: 'processing',
    });
    const inReported = await sentInChat(clock, { in: 'direct', age: MINUTE_MS, state: 'blocked' });
    await insertReport(db, { targetType: 'message', targetId: inReported.messageId });
    const inRoom = await sentInChat(clock, { in: 'discussion', age: MINUTE_MS, state: 'blocked' });
    await insertReport(db, { targetType: 'room_message', targetId: inRoom.messageId });
    const unused = await insertUpload(db, { userId, purpose: 'post' });
    await putObject(unused.key);
    const kept = [
      (await ofPost('processing')).key,
      (await ofPost('held')).key,
      (await ofPost('removed', 57)).key,
      reported.key,
      onHold.key,
      beingHeld.key,
      pending.key,
      waiting.upload.key,
      inReported.upload.key,
      inRoom.upload.key,
      unused.key,
    ];

    clock.advance(47 * HOUR_MS);
    await runScope('weekly', clock);
    expect(await stillStored(gone)).toEqual(gone);

    clock.advance(2 * HOUR_MS);
    captureLogs().clear();
    await runScope('weekly', clock);

    expect(await stillStored(gone)).toEqual([]);
    expect(await stillStored(kept)).toEqual(kept);
    expect(ruleRows()['W1']).toBe(gone.length);
    expect(await uploadDeletedAt(live.id)).toEqual(clock.now());
    expect(await uploadDeletedAt(again.id)).toEqual(now);
    // Of a post or a profile a copy stays for a week, as with every deletion of one; of a chat none.
    expect(await listTestKeys('media', 'trash/')).toEqual(
      [live.key, longRemoved.key, oldAvatar.key].map((key) => trashed(key, clock.now())).sort(),
    );
    expect(captureLogs().lines.some((line) => line.raw.includes('incoming/'))).toBe(false);
  });

  it('the weekly sweep takes a piece of a tree that no row names, and leaves those of groups', async () => {
    const clock = new FakeClock();
    const [kept, stray] = [treePieceKey(randomUUID()), treePieceKey(randomUUID())];
    await getTestDb().execute(
      sql`insert into chat_tree_pieces (hash, body, object_key, bytes, created_at)
          values (decode(repeat('ab', 48), 'hex'), null, ${kept}, 200000, ${clock.now().toISOString()})`,
    );
    for (const key of [kept, stray]) await putObject(key);
    await runScope('weekly', clock);
    // One that has just been put there may still get its row.
    expect(await stillStored([kept, stray])).toEqual([kept, stray]);
    clock.advance(3 * DAY_MS);
    captureLogs().clear();
    await runScope('weekly', clock);
    expect(await stillStored([kept, stray])).toEqual([kept]);
    // They hold public keys alone and are made again, so no copy of one is kept.
    expect(await listTestKeys('media', 'trash/')).toEqual([]);
    expect(captureLogs().lines.some((line) => line.raw.includes('trees/'))).toBe(false);
  });

  it('the weekly sweep takes a piece of a sealed copy that no row names', async () => {
    const clock = new FakeClock();
    const [kept, stray] = [copyPieceKey(randomUUID()), copyPieceKey(randomUUID())];
    const { id: userId } = await insertUser(getTestDb());
    await insertChatCopy(getTestDb(), { userId, objectKey: kept, now: clock.now() });
    for (const key of [kept, stray]) await putObject(key);
    clock.advance(3 * DAY_MS);
    captureLogs().clear();
    await runScope('weekly', clock);
    expect(await stillStored([kept, stray])).toEqual([kept]);
    expect(await listTestKeys('media', 'trash/')).toEqual([]);
    expect(captureLogs().lines.some((line) => line.raw.includes('copies/'))).toBe(false);
  });

  it('the weekly sweep deletes nothing and raises an alert when it finds too much', async () => {
    const clock = new FakeClock();
    const [strayInChats, strayOriginal] = [
      `chats/${newId()}/file`,
      `incoming/${newId()}/${newId()}.jpg`,
    ];
    await putObject(strayInChats);
    await putObject(strayOriginal);
    const pretended = Array.from({ length: 500 }, () => `incoming/${newId()}/${newId()}.jpg`);
    await pretendStored('incoming/', pretended);
    clock.advance(3 * DAY_MS);

    await runScope('weekly', clock);

    // One more than the 500 that may go; the other place is none the worse for it.
    expect(await stillStored([strayInChats, strayOriginal])).toEqual([strayOriginal]);
    expect(ruleRows()['W1']).toBe(1);
    const alerts = await peekQueue('ops.alert');
    expect(alerts.map((job) => job.data)).toEqual([
      {
        kind: 'sweep_stopped',
        values: { place: 'incoming', found: 501, objects: 501, threshold: 500 },
      },
    ]);
  });

  it(RULE_CASES.H13, async () => {
    const clock = new FakeClock();
    const now = clock.now();
    const db = getTestDb();
    const userId = (await insertUser(db)).id;
    const sent = async (ageMs: number, deletedAfterMs: number | null, purpose: 'post' | 'chat') => {
      const createdAt = shift(now, -ageMs);
      const objectDeletedAt = deletedAfterMs === null ? null : shift(createdAt, deletedAfterMs);
      const upload = await insertUpload(db, {
        userId,
        purpose,
        createdAt,
        consumedAt: createdAt,
        objectDeletedAt,
      });
      await putObject(upload.key);
      return upload;
    };
    const again = [await sent(66 * MINUTE_MS, 0, 'post'), await sent(DAY_MS, MINUTE_MS, 'chat')];
    // Its address still takes one; still waiting for its job.
    const soon = await sent(64 * MINUTE_MS, MINUTE_MS, 'post');
    const waiting = await sent(DAY_MS, null, 'post');
    const kept = [soon.key, waiting.key];
    captureLogs().clear();

    await runScope('hourly', clock);

    expect(await stillStored([...again.map(({ key }) => key), ...kept])).toEqual(kept);
    expect(ruleRows()['H13']).toBe(2);
    expect(await uploadDeletedAt(waiting.id)).toBeNull();
    expect(await listTestKeys('media', 'trash/')).toEqual([]);

    captureLogs().clear();
    clock.advance(2 * MINUTE_MS);
    await runScope('hourly', clock);
    // The first two once and no more.
    expect(ruleRows()['H13']).toBe(1);
    expect(await stillStored(kept)).toEqual([waiting.key]);
  });

  it(RULE_CASES.H14, async () => {
    const clock = new FakeClock();
    const now = clock.now();
    const db = getTestDb();
    const [ann, ben] = [await insertUser(db), await insertUser(db)];
    const hers = await insertChatDevice(db, { userId: ann.id, now });
    const [his, gone] = [
      await insertChatDevice(db, { userId: ben.id, now }),
      await insertChatDevice(db, { userId: ben.id, now }),
    ];
    // One of them has read on; the slowest device says what may go.
    const between = await insertConversation(db, { users: [ann.id, ben.id] });
    const chat = await insertChatQueue(db, {
      of: { conversationId: between.id },
      devices: [
        { id: hers, fetched: 4 },
        { id: his, fetched: 3 },
      ],
      texts: 3,
      now,
    });
    // Nobody fetches this one, and its texts are 61 days old.
    const old = await insertChatQueue(db, {
      of: { accountId: ben.id },
      devices: [{ id: gone, fetched: 0 }],
      texts: 2,
      now: shift(now, -61 * DAY_MS),
    });
    await db.insert(chatDeviceProofs).values([
      { sessionId: newId(), accountId: ann.id, value: randomBytes(32), expiresAt: shift(now, -1) },
      {
        sessionId: newId(),
        accountId: ann.id,
        value: randomBytes(32),
        expiresAt: shift(now, HOUR_MS),
      },
    ]);
    captureLogs().clear();

    await runScope('hourly', clock);

    const left = await db
      .select({ chat: chatEnvelopes.queueId, place: chatEnvelopes.place })
      .from(chatEnvelopes)
      .where(inArray(chatEnvelopes.queueId, [chat.id, old.id]));
    expect(left).toEqual([{ chat: chat.id, place: 4 }]);
    expect(await db.$count(chatDeviceProofs, eq(chatDeviceProofs.accountId, ann.id))).toBe(1);
    expect(ruleRows()['H14']).toBe(3 + 3 + 1);
  });

  it('H14 a sealed copy set aside goes after thirty days, with its keys, its pieces and their objects', async () => {
    const clock = new FakeClock();
    const now = clock.now();
    const db = getTestDb();
    const { id: userId } = await insertUser(db);
    const [over, aside, current, closed] = Array.from({ length: 4 }, () =>
      copyPieceKey(randomUUID()),
    ) as [string, string, string, string]; // four of them
    for (const key of [over, aside, current, closed]) await putObject(key);
    const asideFor = (ms: number) => shift(now, -ms);
    await insertChatCopy(db, { userId, objectKey: over, asideAt: asideFor(30 * DAY_MS), now });
    const kept = [
      await insertChatCopy(db, {
        ...{ userId, objectKey: aside, now },
        asideAt: asideFor(30 * DAY_MS - 1),
      }),
      await insertChatCopy(db, { userId, objectKey: current, now }),
    ];
    // Somebody closes the account: the rows of the copy go with it, and the objects within the hour.
    const { id: leaver } = await insertUser(db);
    await insertChatCopy(db, { userId: leaver, objectKey: closed, now });
    await db.delete(users).where(eq(users.id, leaver));
    captureLogs().clear();

    await runScope('hourly', clock);

    const left = await db.select({ id: chatCopies.id }).from(chatCopies);
    expect(left.map(({ id }) => id).sort()).toEqual([...kept].sort());
    expect(await db.$count(chatCopyKeys)).toBe(2);
    expect(await db.$count(chatPasskeyKeys)).toBe(2);
    expect(await db.$count(chatCopyPieces)).toBe(4);
    expect(await stillStored([over, aside, current, closed])).toEqual([aside, current]);
    // Nothing of it is kept in the trash, where a deleted chat would stand for another week.
    expect(await listTestKeys('media', 'trash/')).toEqual([]);
    expect(captureLogs().lines.some((line) => line.raw.includes('copies/'))).toBe(false);
  });

  it('H14 a kept answer to a request for keys goes after fifteen minutes', async () => {
    const clock = new FakeClock();
    const kept = (mark: string, ageMs: number) => ({
      mark,
      answer: randomBytes(40),
      createdAt: shift(clock.now(), -ageMs),
    });
    await getTestDb()
      .insert(chatKeyClaims)
      .values([kept('over', 15 * MINUTE_MS), kept('good', 15 * MINUTE_MS - 1)]);
    await runScope('hourly', clock);
    const left = await getTestDb().select({ mark: chatKeyClaims.mark }).from(chatKeyClaims);
    expect(left).toEqual([{ mark: 'good' }]);
  });

  it('H14 a request in a protected chat waits for its answer, thirty days and no longer', async () => {
    const clock = new FakeClock();
    const now = clock.now();
    const db = getTestDb();
    const ann = await insertUser(db);
    const hers = await insertChatDevice(db, { userId: ann.id, now });
    const asked = async (status: 'request' | 'active', ageMs: number): Promise<string> => {
      const ben = await insertUser(db);
      const his = await insertChatDevice(db, { userId: ben.id, now });
      const between = await insertConversation(db, {
        users: [ann.id, ben.id],
        status,
        requestedBy: ann.id,
      });
      const chat = await insertChatQueue(db, {
        of: { conversationId: between.id },
        devices: [
          { id: hers, fetched: 2 },
          { id: his, fetched: 2 },
        ],
        texts: 1,
        now: shift(now, -ageMs),
      });
      return chat.id;
    };
    const waiting = await asked('request', 30 * DAY_MS - 1);
    const answered = await asked('active', 30 * DAY_MS + 1);
    const over = await asked('request', 30 * DAY_MS + 1);

    await runScope('hourly', clock);

    const chats = [waiting, answered, over];
    const texts = await db
      .select({ chat: chatEnvelopes.queueId })
      .from(chatEnvelopes)
      .where(and(inArray(chatEnvelopes.queueId, chats), eq(chatEnvelopes.kind, 'text')));
    // Both devices have it. It stays all the same until the person who was asked has answered.
    expect(texts).toEqual([{ chat: waiting }]);
    const left = await db
      .select({ id: chatQueues.id })
      .from(chatQueues)
      .where(inArray(chatQueues.id, chats));
    expect(left.map(({ id }) => id).sort()).toEqual([waiting, answered].sort());
  });

  it('H14 the encrypted files that were taken back, never sent, or are out of reach', async () => {
    const clock = new FakeClock();
    const now = clock.now();
    const db = getTestDb();
    const [ann, ben] = [await insertUser(db), await insertUser(db)];
    const between = await insertConversation(db, { users: [ann.id, ben.id] });
    const chat = await insertChatQueue(db, {
      of: { conversationId: between.id },
      devices: [],
      texts: 0,
      now,
    });
    const file = async (
      state: 'uploading' | 'ready' | 'used' | 'gone',
      ageMs: number,
      of: { account?: string; chat?: string } = {},
    ): Promise<string> => {
      const key = sealedFileKey(randomUUID());
      await putObject(key);
      await db.insert(chatSealedFiles).values({
        id: randomUUID(),
        state,
        objectKey: key,
        sealedBytes: 20,
        accountId: of.account ?? null,
        queueId: of.chat ?? null,
        createdAt: shift(now, -ageMs),
      });
      return key;
    };
    const kept = [
      await file('uploading', DAY_MS - 1, { account: ann.id }),
      await file('ready', DAY_MS - 1, { account: ann.id }),
      await file('used', 60 * DAY_MS - 1, { chat: chat.id }),
      // Taken back a moment ago: its upload may still be on the way.
      await file('gone', HOUR_MS - 1, { chat: chat.id }),
    ];
    const dropped = [
      await file('uploading', DAY_MS + 1, { account: ann.id }),
      await file('ready', DAY_MS + 1, { account: ann.id }),
      // The account is gone, or the chat.
      await file('ready', 2 * HOUR_MS),
      await file('used', 2 * HOUR_MS),
      await file('used', 60 * DAY_MS + 1, { chat: chat.id }),
      await file('gone', HOUR_MS + 1, { chat: chat.id }),
    ];

    await runScope('hourly', clock);

    const left = await db.select({ key: chatSealedFiles.objectKey }).from(chatSealedFiles);
    expect(left.map(({ key }) => key).sort()).toEqual([...kept].sort());
    for (const key of kept) {
      expect(await objectExists(key), key).toBe(true);
    }
    for (const key of dropped) {
      expect(await objectExists(key), key).toBe(false);
    }
  });

  it(RULE_CASES.N45, async () => {
    const clock = new FakeClock();
    const now = clock.now();
    const db = getTestDb();
    const { id: userId } = await insertUser(db);
    const over = 30 * DAY_MS;
    await insertPasskey(db, { userId, credentialId: 'over', removedAt: shift(now, -over) });
    await insertPasskey(db, { userId, credentialId: 'removed', removedAt: shift(now, 1 - over) });
    await insertPasskey(db, { userId, credentialId: 'used', createdAt: shift(now, -2 * over) });
    await runScope('nightly', clock);
    const left = await db.select({ id: passkeys.credentialId }).from(passkeys);
    expect(left.map((row) => row.id).sort()).toEqual(['removed', 'used']);
    expect(ruleRows()['N45']).toBe(1);
  });

  it(RULE_CASES.N44, async () => {
    const clock = new FakeClock();
    const now = clock.now();
    const db = getTestDb();
    const ann = await insertUser(db);
    const [kept, removed] = [
      await insertChatDevice(db, { userId: ann.id, now }),
      await insertChatDevice(db, { userId: ann.id, now }),
    ];
    const own = await insertChatQueue(db, {
      of: { accountId: ann.id },
      devices: [kept, removed].map((id) => ({ id, fetched: 1 })),
      texts: 0,
      now,
    });
    await db
      .update(chatDevices)
      .set({ status: 'removed', removedAt: now })
      .where(eq(chatDevices.id, removed));
    await db.update(chatCursors).set({ status: 'out' }).where(eq(chatCursors.queueId, own.id));
    const piece = (createdAt: Date) => {
      const body = randomBytes(40);
      return { hash: randomBytes(48), body, bytes: body.length, createdAt };
    };
    const [loose, named, fresh] = [
      piece(shift(now, -2 * DAY_MS)),
      piece(shift(now, -2 * DAY_MS)),
      piece(now),
    ];
    await db.insert(chatTreePieces).values([loose, named, fresh]);
    await db.insert(chatInvitations).values({
      queueId: own.id,
      place: 1,
      welcome: randomBytes(8),
      roster: randomBytes(8),
      tree: [named.hash],
    });
    captureLogs().clear();

    await runScope('nightly', clock);

    const cursors = await db
      .select({ device: chatCursors.deviceId })
      .from(chatCursors)
      .where(eq(chatCursors.queueId, own.id));
    expect(cursors).toEqual([{ device: kept }]);
    expect(await db.$count(chatTreePieces, eq(chatTreePieces.hash, loose.hash))).toBe(0);
    expect(await db.$count(chatTreePieces)).toBe(2);
    expect(ruleRows()['N44']).toBe(2);
  });

  it('501 originals sent again are gone within hours, and the weekly sweep has nothing to stop at', async () => {
    const clock = new FakeClock();
    const db = getTestDb();
    const userId = (await insertUser(db)).id;
    const at = clock.now();
    for (let count = 0; count < 501; count += 1) {
      const upload = await insertUpload(db, {
        userId,
        purpose: 'post',
        createdAt: at,
        consumedAt: at,
        objectDeletedAt: at,
      });
      await putObject(upload.key);
    }
    clock.advance(2 * HOUR_MS);
    await runScope('hourly', clock);
    expect(await listTestKeys('media', 'incoming/')).toEqual([]);
    clock.advance(3 * DAY_MS);
    await runScope('weekly', clock);
    expect(await peekQueue('ops.alert')).toEqual([]);
  });

  it('an admin lets the sweep past its brake in one place, up to the number of the alert', async () => {
    const clock = new FakeClock();
    const [strayInChats, strayOriginal] = [
      `chats/${newId()}/file`,
      `incoming/${newId()}/${newId()}.jpg`,
    ];
    await putObject(strayInChats);
    await putObject(strayOriginal);
    const pretended = Array.from({ length: 500 }, () => `incoming/${newId()}/${newId()}.jpg`);
    clock.advance(3 * DAY_MS);
    await pretendStored('incoming/', pretended);
    const allowed = async (objects: number) => {
      const allow = { place: 'incoming' as const, objects };
      await runJob(cleanupRetention, { scope: 'weekly', allow }, { clock });
      return stillStored([strayInChats, strayOriginal]);
    };

    // There is one more than allowed by now: nothing goes, and each such run says so.
    const all = [strayInChats, strayOriginal];
    expect(await allowed(500)).toEqual(all);
    expect(await allowed(500)).toEqual(all);
    const alerts = await peekQueue('ops.alert');
    expect(alerts.map((job) => job.data)).toEqual(
      [1, 2].map(() => ({
        kind: 'sweep_stopped',
        values: { place: 'incoming', found: 501, objects: 501, threshold: 500 },
      })),
    );

    expect(await allowed(501)).toEqual([strayInChats]);
    expect(await peekQueue('ops.alert')).toHaveLength(2);
  });

  it('the weekly sweep takes 500 in one run, and more out of many', async () => {
    const clock = new FakeClock();
    const stray = `incoming/${newId()}/${newId()}.jpg`;
    await putObject(stray);
    const upload = await insertUpload(getTestDb(), { purpose: 'post' });
    const none = Array.from({ length: 499 }, () => `incoming/${newId()}/${newId()}.jpg`);
    await pretendStored('incoming/', none);
    clock.advance(3 * DAY_MS);
    await runScope('weekly', clock);
    expect(await objectExists(stray)).toBe(false);

    // 600 of 30,500 are less than two in a hundred. The needed ones are one key, listed often.
    await putObject(stray);
    await pretendStored('incoming/', [
      ...Array.from({ length: 100 }, () => `incoming/${newId()}/${newId()}.jpg`),
      ...Array.from({ length: 29_900 }, () => upload.key),
    ]);
    await runScope('weekly', clock);
    expect(await objectExists(stray)).toBe(false);
    expect(await peekQueue('ops.alert')).toEqual([]);
  });

  it(RULE_CASES.N42, async () => {
    const clock = new FakeClock();
    const now = clock.now();
    const roomId = await insertDiscussion();
    const author = (await insertUser(getTestDb())).id;
    const old = shift(now, -14 * DAY_MS - MINUTE_MS);
    const write = async (deletedAt: Date | null): Promise<string> =>
      (
        await insertRoomMessageRow(getTestDb(), {
          roomId,
          senderId: author,
          deletedAt,
          removedBy: deletedAt === null ? null : 'platform',
        })
      ).id;
    const gone = await write(old);
    const key = await insertRoomFile(roomId, old);
    const decided = await write(old);
    await insertReport(getTestDb(), {
      targetType: 'room_message',
      targetId: decided,
      status: 'actioned',
      decidedAt: shift(now, -31 * DAY_MS),
    });
    const kept = [await write(null), await write(shift(now, -14 * DAY_MS + HOUR_MS))];
    const open = await write(old);
    await insertReport(getTestDb(), { targetType: 'room_message', targetId: open });
    const underHold = await write(old);
    await insertLegalHold(getTestDb(), { targetType: 'room_message', targetId: underHold });
    const recent = await write(old);
    await insertReport(getTestDb(), {
      targetType: 'room_message',
      targetId: recent,
      status: 'actioned',
      decidedAt: shift(now, -29 * DAY_MS),
    });
    // One whose job failed for good, and one the queue has forgotten: the admin's request stays.
    const failed = await write(old);
    await queueLegalHold(failed);
    await getTestDb().execute(
      sql`update pgboss.job set state = 'failed' where name = 'legal.hold'`,
    );
    const forgotten = await write(old);
    await getTestDb()
      .insert(adminActions)
      .values({
        id: newId(),
        adminId: newId(),
        action: 'legal_hold.request',
        target: { type: 'room_message', id: forgotten, reason: 'ncmec_report', hold_id: newId() },
      });
    const beingHeld = await write(old);
    await queueLegalHold(beingHeld);
    const heldRoom = await insertDiscussion();
    const inHeldRoom = await insertRoomMessageRow(getTestDb(), {
      roomId: heldRoom,
      senderId: author,
      deletedAt: old,
      removedBy: 'author',
    });
    await insertLegalHold(getTestDb(), { targetType: 'room', targetId: heldRoom });
    kept.push(open, underHold, recent, failed, forgotten, beingHeld, inHeldRoom.id);
    const roomBefore = await getTestDb().select().from(rooms).where(eq(rooms.id, roomId));

    await runScope('nightly', clock);

    const rows = await getTestDb()
      .select({
        id: roomMessages.id,
        body: roomMessages.body,
        purgedAt: roomMessages.purgedAt,
        senderId: roomMessages.senderId,
      })
      .from(roomMessages);
    const cleared = rows.filter((row) => row.purgedAt !== null);
    expect(rows).toHaveLength(kept.length + 3);
    expect(cleared).toHaveLength(3);
    expect(cleared.map(({ id }) => id)).toEqual(expect.arrayContaining([gone, decided]));
    expect(cleared.every((row) => row.body === null)).toBe(true);
    // The author stays, unseen, until their account goes.
    expect(cleared.every((row) => row.senderId !== null)).toBe(true);
    expect(
      rows
        .filter((row) => row.body !== null)
        .map(({ id }) => id)
        .sort(),
    ).toEqual(kept.sort());
    expect(await count('chat_attachments')).toBe(0);
    expect(await objectExists(key)).toBe(false);
    expect(await listTestKeys('media', 'trash/')).toEqual([]);
    // Nobody sees a difference, so nobody is told to read again.
    expect(await getTestDb().select().from(rooms).where(eq(rooms.id, roomId))).toEqual(roomBefore);
    expect(ruleRows()['N42']).toBe(3);
    expect(captureLogs().lines.some((line) => line.raw.includes(marker()))).toBe(false);
  });

  it('data ops retention', async () => {
    const clock = new FakeClock();
    const now = clock.now();
    const run = await insertDataOpsRun(shift(now, -401 * DAY_MS));
    const snapshot = await insertDataOpsSnapshot(shift(now, -31 * DAY_MS));
    const unfinished = await insertOwnerUploadRow(shift(now, -25 * HOUR_MS));
    const copied = await insertOwnerUploadRow(shift(now, -25 * HOUR_MS), {
      completedAt: shift(now, -25 * HOUR_MS),
      copiedAt: shift(now, -24 * HOUR_MS),
    });
    await runScope('hourly', clock);
    await runScope('nightly', clock);
    expect(await getTestDb().select().from(dataOpsRuns).where(eq(dataOpsRuns.id, run))).toEqual([]);
    expect(
      await getTestDb().select().from(dataOpsSnapshots).where(eq(dataOpsSnapshots.id, snapshot)),
    ).toEqual([]);
    expect(await objectExists(unfinished.mediaKey)).toBe(false);
    const [abandoned] = await getTestDb()
      .select({ failedReason: dataOwnerUploads.failedReason })
      .from(dataOwnerUploads)
      .where(eq(dataOwnerUploads.id, unfinished.id));
    expect(abandoned).toEqual({ failedReason: 'abandoned' });
    expect(await objectExists(copied.mediaKey)).toBe(true);
    const [kept] = await getTestDb()
      .select({ failedReason: dataOwnerUploads.failedReason, copiedAt: dataOwnerUploads.copiedAt })
      .from(dataOwnerUploads)
      .where(eq(dataOwnerUploads.id, copied.id));
    expect(kept).toEqual({ failedReason: null, copiedAt: shift(now, -24 * HOUR_MS) });
  });

  it('is idempotent', async () => {
    const clock = new FakeClock();
    const now = clock.now();
    // One row past the limit of every rule, and one within it.
    await insertRateCounter(getTestDb(), {
      key: `u:${newId()}:fixture:1h`,
      windowStart: shift(now, -2 * DAY_MS),
    });
    await insertRateCounter(getTestDb(), { key: `u:${newId()}:fixture:1h`, windowStart: now });
    await insertChallenge(shift(now, -2 * DAY_MS));
    await insertChallenge(shift(now, MINUTE_MS));
    await insertEmailCode(shift(now, -2 * DAY_MS));
    const unreachable = await insertUser(getTestDb(), { emailStatus: 'bounced' });
    for (const createdAt of [shift(now, -2 * HOUR_MS), now]) {
      await insertPasskey(getTestDb(), { userId: unreachable.id, createdAt, agesFrom: null });
    }
    await insertEmailCode(now);
    const staleUpload = await insertUpload(getTestDb(), { createdAt: shift(now, -2 * DAY_MS) });
    await putObject(staleUpload.key);
    await insertUpload(getTestDb(), { createdAt: now });
    const staleExport = await insertDataExport(getTestDb(), {
      status: 'ready',
      readyAt: shift(now, -2 * DAY_MS),
    });
    await putObject(staleExport.objectKey ?? '');
    await insertDataExport(getTestDb(), { status: 'ready', readyAt: now });
    await insertExportAttempt({ leaseEndsAt: shift(now, -MINUTE_MS) });
    await insertExportAttempt({ leaseEndsAt: shift(now, HOUR_MS) });
    await insertUnfinishedUser(shift(now, -2 * DAY_MS));
    const userId = (await insertUser(getTestDb())).id;
    await insertSession(userId, { expiresAt: shift(now, -MINUTE_MS) });
    await insertSession(userId, { expiresAt: shift(now, DAY_MS) });
    await getTestDb()
      .insert(closedSessions)
      .values({
        tokenHash: fixture('closed-hash'),
        expiresAt: shift(now, -MINUTE_MS),
        pushTokens: ['ExponentPushToken[fixture]'],
      });
    await insertPasskey(getTestDb(), { userId, removedAt: shift(now, -31 * DAY_MS) });
    await insertPasskey(getTestDb(), { userId, removedAt: now });
    await insertWaitingWayIn(getTestDb(), { userId, startsAt: shift(now, -MINUTE_MS) });
    await insertWaitingWayIn(getTestDb(), { startsAt: shift(now, DAY_MS) });
    await insertReservedHandle(shift(now, -MINUTE_MS));
    await insertReservedHandle(shift(now, DAY_MS));
    const sentAgainCreated = shift(now, -2 * HOUR_MS);
    await insertUpload(getTestDb(), {
      createdAt: sentAgainCreated,
      consumedAt: sentAgainCreated,
      objectDeletedAt: shift(sentAgainCreated, MINUTE_MS),
    });
    const oldUploadCreated = shift(now, -8 * DAY_MS);
    await insertUpload(getTestDb(), {
      createdAt: oldUploadCreated,
      objectDeletedAt: shift(oldUploadCreated, DAY_MS),
    });
    await insertDataExport(getTestDb(), {
      createdAt: shift(now, -31 * DAY_MS),
      status: 'expired',
    });
    await insertClientError(getTestDb(), { createdAt: shift(now, -15 * DAY_MS) });
    await insertClientError(getTestDb(), { createdAt: now });
    const oldStart = monthStart(now, 8);
    await ensureEventPartition(oldStart);
    await insertAppEvent(getTestDb(), { createdAt: shift(oldStart, DAY_MS) });
    await insertAppEvent(getTestDb(), { createdAt: now });
    await insertUsageCounter(getTestDb(), {
      name: 'email.month',
      period: isoDay(monthStart(now, 30)),
    });
    await insertUsageCounter(getTestDb(), {
      name: 'email.month',
      period: isoDay(monthStart(now, 0)),
    });
    const reverted = await insertDataBundle(getTestDb(), { status: 'reverted', loadedAt: now });
    await insertBundleChange(getTestDb(), {
      bundleId: reverted.id,
      createdAt: shift(now, -2 * DAY_MS),
    });
    const kept = await insertDataBundle(getTestDb(), { status: 'loaded', loadedAt: now });
    await insertBundleChange(getTestDb(), { bundleId: kept.id });
    await putBundleFolder(versionAt(shift(now, -40 * DAY_MS), 'full'), null);
    await putDataObject(`field-reports/${isoDay(shift(now, -100 * DAY_MS))}/x.ndjson.gz`);
    await putDataObject(`field-reports/${isoDay(now)}/x.ndjson.gz`);
    await insertFieldReport(getTestDb(), {
      status: 'fixed',
      decidedAt: yearsBefore(now, 2),
    });
    await insertFieldReport(getTestDb(), { status: 'fixed', decidedAt: now });
    await insertSearchLogRow(getTestDb(), { createdAt: shift(now, -100 * DAY_MS) });
    await insertSearchLogRow(getTestDb(), { createdAt: now });
    const staleTiles = await insertTileVersion(getTestDb(), {
      status: 'retired',
      retiredAt: shift(now, -40 * DAY_MS),
    });
    await putTile(staleTiles.version);
    const currentTiles = await insertTileVersion(getTestDb(), { status: 'current' });
    await putTile(currentTiles.version);
    await insertPushTicket(getTestDb(), { id: idAt(shift(now, -3 * DAY_MS)) });
    await insertPushTicket(getTestDb(), { id: idAt(now) });
    await insertPushToken(getTestDb(), { lastSeenAt: shift(now, -181 * DAY_MS) });
    await insertPushToken(getTestDb(), { lastSeenAt: now });
    const notified = await insertUser(getTestDb());
    for (const createdAt of [shift(now, -181 * DAY_MS), now]) {
      await insertNotification(getTestDb(), {
        userId: notified.id,
        type: 'new_filing',
        target: { type: 'office', id: newId() },
        createdAt,
      });
    }

    const decider = await insertUser(getTestDb(), { role: 'admin' });
    await insertRecordReport(getTestDb(), {
      status: 'rejected',
      decidedAt: yearsBefore(now, 2),
      decidedBy: decider.id,
    });
    await insertRecordReport(getTestDb(), {
      status: 'rejected',
      decidedAt: now,
      decidedBy: decider.id,
    });
    await insertRecordHold(getTestDb(), {
      status: 'released',
      releasedAt: yearsBefore(now, 2),
      releaseReason: 'admin',
    });
    await insertRecordHold(getTestDb(), { targetKey: fixture('hold') });
    await insertRecordOverride(getTestDb(), {
      status: 'retired',
      retiredAt: yearsBefore(now, 2),
      retireReason: 'withdrawn',
    });
    await insertRecordOverride(getTestDb(), { targetKey: fixture('override') });
    await putDataObject(`record-reports/${isoDay(shift(now, -100 * DAY_MS))}/x.ndjson.gz`);
    await putDataObject(`record-reports/${isoDay(now)}/x.ndjson.gz`);
    const noticeList = (days: number): string =>
      `notices-private/body_go_live/${versionAt(shift(now, -days * DAY_MS), 'records').slice(0, 16)}.ndjson.gz`;
    await putDataObject(noticeList(100));
    await putDataObject(noticeList(1));
    await insertOwnerUploadRow(shift(now, -2 * DAY_MS));
    await insertOwnerUploadRow(now);
    await insertDataOpsRun(shift(now, -401 * DAY_MS));
    await insertDataOpsRun(now);
    await insertDataOpsSnapshot(shift(now, -31 * DAY_MS));
    await insertDataOpsSnapshot(now);
    // N3 runs before N18, so the original N18 marks has a recent id and outlives a second run.
    await insertRemovedPostWithMedia(shift(now, -31 * DAY_MS));
    await insertRemovedPostWithMedia(shift(now, -DAY_MS));
    await insertPhotoMessage(shift(now, -2 * DAY_MS), 'blocked');
    await insertPhotoMessage(now, 'blocked');
    await insertRemovedTextMessage(shift(now, -15 * DAY_MS));
    await insertRemovedTextMessage(shift(now, -DAY_MS));
    await insertReport(getTestDb(), { status: 'dismissed', decidedAt: yearsBefore(now, 2) });
    await insertReport(getTestDb(), { status: 'dismissed', decidedAt: now });
    await insertModerationFlag(getTestDb(), {
      resolution: 'released',
      resolvedAt: yearsBefore(now, 2),
    });
    await insertModerationFlag(getTestDb(), { resolution: 'released', resolvedAt: now });
    await insertRemovalRequest(getTestDb(), { status: 'upheld', decidedAt: yearsBefore(now, 2) });
    await insertRemovalRequest(getTestDb(), { status: 'upheld', decidedAt: now });
    await insertBannedIdentity(getTestDb(), {
      reason: 'under_18',
      createdAt: yearsBefore(now, 2),
    });
    await insertBannedIdentity(getTestDb(), { reason: 'under_18', createdAt: now });
    await insertAiSpend(getTestDb(), { month: isoDay(monthStart(now, 30)) });
    await insertAiSpend(getTestDb(), { month: isoDay(monthStart(now, 0)) });
    await insertLegalHold(getTestDb(), { expiresAt: shift(now, -DAY_MS) });
    await insertLegalHold(getTestDb(), { expiresAt: shift(now, DAY_MS) });
    await insertFeedSnapshot(getTestDb(), { createdAt: shift(now, -2 * DAY_MS) });
    await insertFeedSnapshot(getTestDb(), { createdAt: now });
    for (const parent of ['feed_events', 'feed_features'] as const) {
      await ensureMonthPartition(getTestDb(), parent, oldStart);
    }
    await insertFeedEvent(getTestDb(), { createdAt: shift(oldStart, DAY_MS) });
    await insertFeedEvent(getTestDb(), { createdAt: now });
    await insertFeedFeature(getTestDb(), { createdAt: shift(oldStart, DAY_MS) });
    await insertFeedFeature(getTestDb(), { createdAt: now });
    await insertFeedSeen(getTestDb(), { lastShownAt: shift(now, -31 * DAY_MS) });
    await insertFeedSeen(getTestDb(), { lastShownAt: now });
    await insertModelVersion(getTestDb(), {
      status: 'retired',
      model: { format: 'fixture' },
      retiredAt: shift(now, -91 * DAY_MS),
    });
    await insertModelVersion(getTestDb(), {
      status: 'retired',
      model: { format: 'fixture' },
      retiredAt: now,
    });

    // A sanction lifted more than a year ago, and one just lifted.
    for (const liftedAt of [shift(now, -366 * DAY_MS), now]) {
      await getTestDb()
        .insert(roomSanctions)
        .values({
          id: newId(),
          roomId: await insertDiscussion(),
          userId: (await insertUser(getTestDb())).id,
          kind: 'ban',
          reason: 'abuse',
          liftedAt,
        });
    }

    // Of a group: an invitation and a membership past their time beside two that are not, and two groups
    // nobody is in, closed 31 days ago and just now.
    const group = await insertGroup('open', now);
    for (const ended of [shift(now, -366 * DAY_MS), now]) {
      const createdAt = shift(ended, -30 * DAY_MS);
      await getTestDb()
        .insert(roomInvitations)
        .values({
          id: newId(),
          roomId: group,
          inviterId: (await insertUser(getTestDb())).id,
          inviteeId: (await insertUser(getTestDb())).id,
          groupName: 'Fixture group',
          silent: false,
          status: 'pending',
          createdAt,
          expiresAt: ended,
        });
      await getTestDb()
        .insert(roomMembers)
        .values({
          roomId: group,
          userId: (await insertUser(getTestDb())).id,
          entry: 'invite',
          joinedAt: createdAt,
          roleSince: createdAt,
          status: 'left',
          endedAt: ended,
        });
      await insertGroup('archived', ended);
      await insertRoomMessageRow(getTestDb(), {
        roomId: group,
        senderId: null,
        deletedAt: ended,
        removedBy: 'platform',
      });
    }

    // Two that a chat refused, one in a direct message removed since, and an object on no row.
    await sentInChat(clock, { in: 'discussion', age: 2 * DAY_MS, state: 'blocked' });
    const refused = await sentInChat(clock, { in: 'direct', age: 20 * DAY_MS, state: 'blocked' });
    await getTestDb()
      .update(messages)
      .set({ body: null, deletedAt: shift(now, -15 * DAY_MS) })
      .where(eq(messages.id, refused.messageId));
    const onNoRow = `chats/${newId()}/file`;
    await putObject(onNoRow);

    // The value of a sign-in that ran out, and a piece of a tree that nobody names.
    await getTestDb()
      .insert(chatDeviceProofs)
      .values({
        sessionId: newId(),
        accountId: userId,
        value: randomBytes(32),
        expiresAt: shift(now, -1),
      });
    await getTestDb()
      .insert(chatTreePieces)
      .values({
        hash: randomBytes(48),
        body: randomBytes(40),
        bytes: 40,
        createdAt: shift(now, -2 * DAY_MS),
      });

    // A media trash folder dated eight days ago (N30).
    await putObject(`trash/${isoDay(shift(now, -8 * DAY_MS))}/og/office/${newId()}/x.png`);

    // A preview image the store lists as 31 days old, and one just written.
    const oldPreview = `og/office/${newId()}/share-light-en.png`;
    await putObject(oldPreview);
    await putObject(`og/office/${newId()}/share-dark-en.png`);
    const stopAging = await watchMedia('fixture-aged-preview', (_input, output) => {
      if ('Contents' in output) {
        for (const item of output.Contents ?? []) {
          if ([oldPreview, onNoRow].includes(item.Key ?? '') && item.LastModified !== undefined) {
            item.LastModified = shift(item.LastModified, -31 * DAY_MS);
          }
        }
      }
    });
    onTestFinished(stopAging);

    const tables = Object.keys(RETENTION_CLASSIFICATION).filter(
      (table) => table !== 'spatial_ref_sys',
    );
    const snapshot = async (): Promise<Record<string, number>> => {
      const counts: Record<string, number> = {};
      for (const table of tables) {
        counts[table] = await count(table);
      }
      return counts;
    };

    await runScope('hourly', clock);
    await runScope('nightly', clock);
    await runScope('weekly', clock);
    const first = ruleRows();
    for (const rule of RETENTION_RULES) {
      expect({ rule: rule.id, changed: (first[rule.id] ?? 0) > 0 }).toEqual({
        rule: rule.id,
        changed: true,
      });
    }
    const afterFirst = await snapshot();
    const jobsAfterFirst = (await peekQueue('account.delete')).length;
    expect(jobsAfterFirst).toBe(1);

    captureLogs().clear();
    await runScope('hourly', clock);
    await runScope('nightly', clock);
    await runScope('weekly', clock);
    const second = ruleRows();
    expect(second).toEqual(Object.fromEntries(RETENTION_RULES.map((rule) => [rule.id, 0])));
    expect(await snapshot()).toEqual(afterFirst);
    expect((await peekQueue('account.delete')).length).toBe(jobsAfterFirst);
  });

  it('runs only the rules of its scope', async () => {
    const clock = new FakeClock();
    await runScope('hourly', clock);
    expect(Object.keys(ruleRows())).toEqual([
      'H1',
      'H2',
      'H3',
      'H4',
      'H5',
      'H6',
      'H7',
      'H8',
      'H9',
      'H10',
      'H12',
      'H13',
      'H14',
      'H15',
      'H16',
      'H17',
      'H11',
    ]);
    captureLogs().clear();
    await runScope('nightly', clock);
    expect(Object.keys(ruleRows())).toEqual([
      'N1',
      'N2',
      'N3',
      'N4',
      'N5',
      'N6',
      'N7',
      'N8',
      'N9',
      'N11',
      'N12',
      'N13',
      'N14',
      'N15',
      'N16',
      'N17',
      'N18',
      'N19',
      'N20',
      'N21',
      'N22',
      'N23',
      'N24',
      'N25',
      'N26',
      'N27',
      'N28',
      'N29',
      'N31',
      'N32',
      'N33',
      'N34',
      'N35',
      'N36',
      'N37',
      'N38',
      'N39',
      'N40',
      'N41',
      'N42',
      'N43',
      'N44',
      'N45',
      'N30',
    ]);
    captureLogs().clear();
    await runScope('weekly', clock);
    expect(Object.keys(ruleRows())).toEqual(['W1']);
  });

  it('unconsumed uploads move to the trash', async () => {
    const clock = new FakeClock();
    const now = clock.now();
    const stale = await insertUpload(getTestDb(), { createdAt: shift(now, -25 * HOUR_MS) });
    const fresh = await insertUpload(getTestDb(), { createdAt: shift(now, -23 * HOUR_MS) });
    for (const upload of [stale, fresh]) {
      await putObject(upload.key);
    }
    captureLogs().clear();

    await runScope('hourly', clock);

    expect(stale.key.startsWith('incoming/')).toBe(true);
    expect(await objectExists(stale.key)).toBe(false);
    expect(await listTestKeys('media', 'trash/')).toEqual([trashed(stale.key, now)]);
    expect((await uploadDeletedAt(stale.id))?.getTime()).toBe(now.getTime());
    expect(await objectExists(fresh.key)).toBe(true);
    expect(await uploadDeletedAt(fresh.id)).toBeNull();
    expect(mediaDeleted()).toEqual([
      expect.objectContaining({ reason: 'cleanup', requested: 1, deleted: 1, trashed: 1 }),
    ]);
  });

  it('expired export files are deleted at once', async () => {
    const clock = new FakeClock();
    const now = clock.now();
    const stale = await insertDataExport(getTestDb(), {
      status: 'ready',
      readyAt: shift(now, -25 * HOUR_MS),
    });
    const fresh = await insertDataExport(getTestDb(), {
      status: 'ready',
      readyAt: shift(now, -23 * HOUR_MS),
    });
    for (const row of [stale, fresh]) {
      await putObject(row.objectKey ?? '');
    }
    captureLogs().clear();

    await runScope('hourly', clock);

    expect(await objectExists(stale.objectKey ?? '')).toBe(false);
    expect(await objectExists(fresh.objectKey ?? '')).toBe(true);
    expect(await listTestKeys('media', 'trash/')).toEqual([]);
    const rows = await getTestDb()
      .select({ id: dataExports.id, status: dataExports.status })
      .from(dataExports);
    expect(new Map(rows.map((row) => [row.id, row.status]))).toEqual(
      new Map([
        [stale.id, 'expired'],
        [fresh.id, 'ready'],
      ]),
    );
    expect(mediaDeleted()).toEqual([
      expect.objectContaining({ reason: 'restricted', requested: 1, deleted: 1, trashed: 0 }),
    ]);
  });

  it('blocked message photos are deleted at once', async () => {
    const clock = new FakeClock();
    const now = clock.now();
    const gone = await insertPhotoMessage(shift(now, -25 * HOUR_MS), 'blocked');
    const held = await insertPhotoMessage(shift(now, -25 * HOUR_MS), 'blocked');
    await insertLegalHold(getTestDb(), { targetType: 'message', targetId: held.id });
    captureLogs().clear();

    await runScope('hourly', clock);

    expect(await objectExists(gone.mediaKey)).toBe(false);
    expect(await objectExists(gone.uploadKey)).toBe(false);
    expect(await listTestKeys('media', 'trash/')).toEqual([]);
    const stored = await storedMessages();
    expect(stored.get(gone.id)?.mediaKey).toBeNull();
    expect(stored.get(held.id)?.mediaKey).toBe(held.mediaKey);
    expect(await objectExists(held.mediaKey)).toBe(true);
    expect(await objectExists(held.uploadKey)).toBe(true);
    expect(mediaDeleted()).toEqual([
      expect.objectContaining({ reason: 'restricted', requested: 2, deleted: 2, trashed: 0 }),
    ]);
  });

  it('stale tile prefixes move to the trash', async () => {
    const clock = new FakeClock();
    const now = clock.now();
    const current = await insertTileVersion(getTestDb(), { status: 'current' });
    const retired = await insertTileVersion(getTestDb(), {
      status: 'retired',
      retiredAt: shift(now, -HOUR_MS),
    });
    const oldWarming = await insertTileVersion(getTestDb(), {
      status: 'warming',
      createdAt: shift(now, -3 * HOUR_MS),
    });
    const recentWarming = await insertTileVersion(getTestDb(), {
      status: 'warming',
      createdAt: shift(now, -10 * MINUTE_MS),
    });
    const tiles = new Map<string, string>();
    for (const version of [
      current.version,
      retired.version,
      oldWarming.version,
      recentWarming.version,
      'abcdef123456',
    ]) {
      tiles.set(version, await putTile(version));
    }
    captureLogs().clear();

    await runScope('nightly', clock);

    expect(await listTestKeys('media', 'trash/')).toEqual(
      [retired.version, oldWarming.version, 'abcdef123456']
        .map((version) => trashed(tiles.get(version) ?? '', now))
        .sort(),
    );
    expect(await tilePrefixesLeft()).toEqual(
      [`tiles/${current.version}/`, `tiles/${recentWarming.version}/`].sort(),
    );
    for (const version of [current.version, recentWarming.version]) {
      expect(await listTestKeys('media', `trash/${isoDay(now)}/tiles/${version}/`)).toEqual([]);
    }
    const lines = mediaDeleted();
    expect(lines).toHaveLength(3);
    for (const line of lines) {
      expect(line).toMatchObject({ reason: 'cleanup', requested: 1, deleted: 1, trashed: 1 });
    }
  });

  it('media of posts removed 30 days ago move to the trash', async () => {
    const clock = new FakeClock();
    const now = clock.now();
    const gone = await insertRemovedPostWithMedia(shift(now, -31 * DAY_MS));
    const kept = await insertRemovedPostWithMedia(shift(now, -29 * DAY_MS));
    captureLogs().clear();

    await runScope('nightly', clock);

    expect(await listTestKeys('media', `posts/${gone.postId}/`)).toEqual([]);
    expect(await objectExists(gone.originalKey)).toBe(false);
    expect(await listTestKeys('media', 'trash/')).toEqual(
      [...gone.keys, gone.originalKey].map((key) => trashed(key, now)).sort(),
    );
    expect((await uploadDeletedAt(gone.uploadId))?.getTime()).toBe(now.getTime());
    expect(await listTestKeys('media', `posts/${kept.postId}/`)).toEqual(kept.keys);
    expect(await objectExists(kept.originalKey)).toBe(true);
    expect(await uploadDeletedAt(kept.uploadId)).toBeNull();
    const objects = gone.keys.length + 1;
    expect(mediaDeleted()).toEqual([
      expect.objectContaining({
        reason: 'moderation',
        requested: objects,
        deleted: objects,
        trashed: objects,
      }),
    ]);
  });

  it('purged removed messages move their photos to the trash', async () => {
    const clock = new FakeClock();
    const now = clock.now();
    const removedAt = shift(now, -15 * DAY_MS);
    const purged = await insertConversation(getTestDb());
    const photo = await insertMessage(getTestDb(), {
      conversationId: purged.id,
      senderId: purged.userA,
      photo: true,
      withObjects: true,
      deletedAt: removedAt,
    });
    const reported = await insertConversation(getTestDb());
    const kept = await insertMessage(getTestDb(), {
      conversationId: reported.id,
      senderId: reported.userA,
      photo: true,
      withObjects: true,
      deletedAt: removedAt,
    });
    const other = await insertMessage(getTestDb(), {
      conversationId: reported.id,
      senderId: reported.userA,
    });
    await insertReport(getTestDb(), {
      reporterId: reported.userB,
      targetType: 'message',
      targetId: other.id,
    });
    const photoKeys = await listTestKeys('media', (photo.mediaKey ?? '').replace(/[^/]+$/, ''));
    const keptKeys = await listTestKeys('media', (kept.mediaKey ?? '').replace(/[^/]+$/, ''));
    expect(photoKeys.length).toBeGreaterThan(0);
    captureLogs().clear();

    await runScope('nightly', clock);

    const stored = await storedMessages();
    expect(stored.get(photo.id)).toEqual({ body: null, mediaKey: null, hasMedia: false });
    for (const key of photoKeys) {
      expect(await objectExists(key)).toBe(false);
    }
    expect(await listTestKeys('media', 'trash/')).toEqual(
      photoKeys.map((key) => trashed(key, now)).sort(),
    );
    expect(stored.get(kept.id)?.mediaKey).toBe(kept.mediaKey);
    for (const key of keptKeys) {
      expect(await objectExists(key)).toBe(true);
    }
    expect(mediaDeleted()).toEqual([
      expect.objectContaining({
        reason: 'moderation',
        deleted: photoKeys.length,
        trashed: photoKeys.length,
      }),
    ]);
  });

  it('old preview images move to the trash', async () => {
    const clock = new FakeClock();
    const now = clock.now();
    const oldPreview = `og/office/${newId()}/share-light-en.png`;
    const newPreview = `og/office/${newId()}/share-dark-en.png`;
    await putObject(oldPreview);
    await putObject(newPreview);
    const stopAging = await watchMedia('fixture-trashed-preview', (_input, output) => {
      if ('Contents' in output) {
        for (const item of output.Contents ?? []) {
          if (item.Key === oldPreview && item.LastModified !== undefined) {
            item.LastModified = shift(item.LastModified, -31 * DAY_MS);
          }
        }
      }
    });
    onTestFinished(stopAging);
    captureLogs().clear();

    await runScope('nightly', clock);

    expect(await objectExists(oldPreview)).toBe(false);
    expect(await objectExists(newPreview)).toBe(true);
    expect(await listTestKeys('media', 'trash/')).toEqual([trashed(oldPreview, now)]);
    expect(mediaDeleted()).toEqual([
      expect.objectContaining({ reason: 'cleanup', requested: 1, deleted: 1, trashed: 1 }),
    ]);
  });

  it(RULE_CASES.N30, async () => {
    const clock = new FakeClock('2027-03-10T02:00:00Z');
    const expired = [
      `trash/2027-03-02/posts/${newId()}/a.jpg`,
      `trash/2027-03-02/og/${newId()}.png`,
    ];
    const kept = [
      `trash/2027-03-03/posts/${newId()}/a.jpg`,
      `trash/2027-03-10/og/${newId()}.png`,
      'trash/notadate/x',
    ];
    for (const key of [...expired, ...kept]) {
      await putObject(key);
    }
    captureLogs().clear();

    await runScope('nightly', clock);

    expect(await listTestKeys('media', 'trash/')).toEqual([...kept].sort());
    expect(ruleRows()['N30']).toBe(2);
    const purged = captureLogs()
      .lines.filter((line) => line.parsed.event === 'media.trash_purged')
      .map((line) => line.parsed);
    expect(purged).toEqual([expect.objectContaining({ objects: 2, skipped: 1 })]);
    // The local store may still list a folder an earlier test emptied; it holds nothing.
    expect(purged[0]?.['folders']).toBeGreaterThanOrEqual(1);
    expect(mediaDeleted()).toEqual([]);
  });

  it('the nightly trash purge copies nothing back into the trash', async () => {
    const clock = new FakeClock('2027-03-10T02:00:00Z');
    await putObject(`trash/2027-03-02/posts/${newId()}/a.jpg`);
    await putObject(`trash/2027-03-09/og/${newId()}.png`);
    const copies: ServiceInputTypes[] = [];
    const stop = await watchMedia('fixture-trash-copies', (input) => {
      if ('CopySource' in input) {
        copies.push(input);
      }
    });
    try {
      await runScope('nightly', clock);
    } finally {
      stop();
    }

    expect(copies).toEqual([]);
    expect(await listTestKeys('media', 'trash/2027-03-10/trash/')).toEqual([]);
    expect(await listTestKeys('media', 'trash/2027-03-02/')).toEqual([]);
    expect(await listTestKeys('media', 'trash/2027-03-09/')).toHaveLength(1);
  });

  it("a failed copy leaves the rule's rows for the retry", async () => {
    const clock = new FakeClock();
    const now = clock.now();
    const stale = await insertUpload(getTestDb(), { createdAt: shift(now, -25 * HOUR_MS) });
    await putObject(stale.key);
    const media = await getTestBucket('media');
    const send = media.client.send.bind(media.client) as (...args: unknown[]) => Promise<unknown>;
    // The store's copy fails; every other call reaches it.
    const client = {
      send: (command: unknown, ...rest: unknown[]): Promise<unknown> =>
        command instanceof CopyObjectCommand
          ? Promise.reject(
              new S3ServiceException({
                name: 'InternalError',
                $fault: 'server',
                $metadata: { httpStatusCode: 500 },
                message: 'fixture failure',
              }),
            )
          : send(command, ...rest),
    } as unknown as S3Client;

    const result = await runJob(
      cleanupRetention,
      { scope: 'hourly' },
      { clock, media: { client, bucket: media.bucket } },
    );

    expect(result.outcome).toBe('failed');
    expect(await uploadDeletedAt(stale.id)).toBeNull();
    expect(await objectExists(stale.key)).toBe(true);
    expect(await listTestKeys('media', 'trash/')).toEqual([]);
  });

  it('content held for an open report outlasts every rule and goes with its report', async () => {
    const clock = new FakeClock();
    const author = await insertUser(getTestDb());
    const post = await insertPost(getTestDb(), { authorId: author.id });
    const media = await insertPostMedia(getTestDb(), { postId: post.id, withObject: true });
    const flag = await insertModerationFlag(getTestDb(), {
      targetType: 'post',
      targetId: post.id,
    });
    const report = await insertReport(getTestDb(), { targetType: 'post', targetId: post.id });
    await getTestDb().transaction((tx) => markAccountDeleting(tx, author.id, noJobs));
    const payload = { userId: author.id, skipDeferral: false };
    expect((await runJob(accountDelete, payload, { clock })).outcome).toBe('completed');
    const state = async (): Promise<unknown> => ({
      users: await getTestDb().select().from(users).where(eq(users.id, author.id)),
      posts: await getTestDb().select().from(posts).where(eq(posts.id, post.id)),
      flags: await getTestDb()
        .select()
        .from(moderationFlags)
        .where(eq(moderationFlags.id, flag.id)),
      reports: await getTestDb().select().from(reports).where(eq(reports.id, report.id)),
      objects: await listTestKeys('media', `posts/${post.id}/`),
    });
    const held = await state();
    expect(held).toMatchObject({ users: [{ email: null }], posts: [{ status: 'held' }] });

    // The emptied row has no age record and no session, as an unfinished sign-up has.
    clock.advance(29 * DAY_MS);
    for (const scope of ['hourly', 'nightly'] as const) {
      expect((await runJob(cleanupRetention, { scope }, { clock })).outcome).toBe('completed');
    }
    expect(await state()).toEqual(held);
    expect(await objectExists(media.objectKey)).toBe(true);

    await getTestDb()
      .update(reports)
      .set({ status: 'dismissed', decidedAt: clock.now() })
      .where(eq(reports.id, report.id));
    expect((await runJob(accountDelete, payload, { clock })).outcome).toBe('completed');
    expect(await state()).toMatchObject({
      users: [],
      posts: [],
      flags: [],
      reports: [{ id: report.id, status: 'dismissed' }],
      objects: [],
    });
  });

  it('every table with a retention rule has a case', async () => {
    const rows = await getTestDb().execute<{ name: string }>(
      sql`select c.relname::text as name
          from pg_class c
          join pg_namespace n on n.oid = c.relnamespace
          where n.nspname = 'public' and c.relkind in ('r', 'p') and not c.relispartition
          order by 1`,
      'objects',
    );
    const tables = rows.map((row) => row.name);
    const ruleIds = new Set<string>(RETENTION_RULES.map((rule) => rule.id));

    const unclassified = tables.filter((table) => !(table in RETENTION_CLASSIFICATION));
    expect(unclassified).toEqual([]);

    const unknownRules: string[] = [];
    for (const [table, classification] of Object.entries(RETENTION_CLASSIFICATION)) {
      if (typeof classification === 'object' && 'rules' in classification) {
        for (const rule of classification.rules) {
          if (!ruleIds.has(rule)) {
            unknownRules.push(`${table}: ${rule}`);
          }
          // The rule names the table among those it ages.
          const found = RETENTION_RULES.find((entry) => entry.id === rule);
          if (found !== undefined && !found.tables.includes(table)) {
            unknownRules.push(`${table}: ${rule} does not age it`);
          }
        }
      } else if (typeof classification === 'object') {
        expect(classification.none.trim().length, table).toBeGreaterThan(0);
        expect(classification.none.startsWith('pending:'), table).toBe(false);
      }
    }
    expect(unknownRules).toEqual([]);

    // Every table a rule ages is classified under that rule.
    const unlisted = RETENTION_RULES.flatMap((rule) =>
      rule.tables.flatMap((table) => {
        const classification = RETENTION_CLASSIFICATION[table];
        const listed =
          typeof classification === 'object' &&
          'rules' in classification &&
          classification.rules.includes(rule.id);
        return listed ? [] : [`${rule.id}: ${table}`];
      }),
    );
    expect(unlisted).toEqual([]);

    const withoutCase = RETENTION_RULES.filter(
      (rule) =>
        !Object.hasOwn(RULE_CASES, rule.id) || !RULE_CASES[rule.id].startsWith(`${rule.id} `),
    ).map((rule) => rule.id);
    expect(withoutCase).toEqual([]);
  });
});
