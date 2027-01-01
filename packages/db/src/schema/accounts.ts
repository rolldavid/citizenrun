import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  char,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { bytea, citext } from '../types.ts';
import { districts } from './geo.ts';
import { issues } from './reference.ts';

/** A person who signed up (T-users). */
export const users = pgTable(
  'users',
  {
    id: uuid('id').primaryKey(),
    handle: citext('handle'),
    name: text('name'),
    bio: text('bio'),
    bioHeld: boolean('bio_held').notNull().default(false),
    bioAiScreenStatus: text('bio_ai_screen_status'),
    link: text('link'),
    avatarKey: text('avatar_key'),
    avatarPendingKey: text('avatar_pending_key'),
    email: citext('email'),
    emailStatus: text('email_status').notNull().default('ok'),
    role: text('role').notNull().default('user'),
    status: text('status').notNull().default('active'),
    suspendedAt: timestamp('suspended_at', { withTimezone: true, mode: 'date' }),
    suspendedReason: text('suspended_reason'),
    under13: boolean('under_13').notNull().default(false),
    deletionRequestedAt: timestamp('deletion_requested_at', { withTimezone: true, mode: 'date' }),
    ageMethod: text('age_method'),
    ageResult: text('age_result'),
    ageSourceTier: text('age_source_tier'),
    ageCheckedAt: timestamp('age_checked_at', { withTimezone: true, mode: 'date' }),
    onboardingStep: text('onboarding_step').notNull().default('photo'),
    onboardedAt: timestamp('onboarded_at', { withTimezone: true, mode: 'date' }),
    dmPolicy: text('dm_policy').notNull().default('everyone'),
    tagPolicy: text('tag_policy').notNull().default('everyone'),
    personalize: boolean('personalize').notNull().default(true),
    locale: text('locale').notNull().default('en'),
    acceptsHelp: boolean('accepts_help').notNull().default(true),
    notificationSettings: jsonb('notification_settings')
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    locationPrecision: text('location_precision'),
    districtsStaleAt: timestamp('districts_stale_at', { withTimezone: true, mode: 'date' }),
    /** Raised with every change after which the stored feeds of the user may not be served again. */
    feedRevision: integer('feed_revision').notNull().default(0),
    handleChangedAt: timestamp('handle_changed_at', { withTimezone: true, mode: 'date' }),
    calendarTokenHash: text('calendar_token_hash'),
    /** Whether Google or Apple join the account by its address alone; not after "This wasn't me" (D-1251). */
    linksProviders: boolean('links_providers').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    unique('users_handle_key').on(table.handle),
    unique('users_email_key').on(table.email),
    unique('users_calendar_token_hash_key').on(table.calendarTokenHash),
    check('users_handle_check', sql`${table.handle}::text ~ '^[a-z0-9_.]{3,20}$'`),
    check('users_link_check', sql`${table.link} like 'https://%'`),
    check(
      'users_bio_ai_screen_status_check',
      sql`${table.bioAiScreenStatus} in ('ok', 'refused', 'error', 'budget')`,
    ),
    check(
      'users_email_status_check',
      sql`${table.emailStatus} in ('ok', 'bounced', 'complained', 'disabled')`,
    ),
    check('users_role_check', sql`${table.role} in ('user', 'admin')`),
    check('users_status_check', sql`${table.status} in ('active', 'suspended', 'deleting')`),
    check(
      'users_suspended_reason_check',
      sql`${table.suspendedReason} in ('content_policy', 'spam', 'impersonation', 'copyright', 'under_18', 'legal', 'other')`,
    ),
    check(
      'users_suspended_at_check',
      sql`${table.status} <> 'suspended' or ${table.suspendedAt} is not null`,
    ),
    check(
      'users_age_method_check',
      sql`${table.ageMethod} in ('store_signal', 'self_declared', 'none')`,
    ),
    check('users_age_result_check', sql`${table.ageResult} in ('adult')`),
    check(
      'users_age_source_tier_check',
      sql`${table.ageSourceTier} in ('confirmed', 'declared', 'self')`,
    ),
    check(
      'users_age_record_check',
      sql`case when ${table.ageMethod} is null then num_nulls(${table.ageResult}, ${table.ageSourceTier}, ${table.ageCheckedAt}) = 3 when ${table.ageMethod} = 'none' then ${table.ageResult} is null and ${table.ageSourceTier} is null and ${table.ageCheckedAt} is not null else num_nulls(${table.ageResult}, ${table.ageSourceTier}, ${table.ageCheckedAt}) = 0 end`,
    ),
    check(
      'users_onboarding_step_check',
      sql`${table.onboardingStep} in ('photo', 'handle', 'issues', 'location', 'done')`,
    ),
    check('users_dm_policy_check', sql`${table.dmPolicy} in ('everyone', 'following', 'none')`),
    check('users_tag_policy_check', sql`${table.tagPolicy} in ('everyone', 'following', 'none')`),
    check('users_locale_check', sql`${table.locale} ~ '^[a-z]{2}(-[A-Z]{2})?$'`),
    check('users_location_precision_check', sql`${table.locationPrecision} in ('exact', 'approx')`),
    index('users_handle_trgm').using('gin', sql`(${table.handle}::text) gin_trgm_ops`),
    index('users_name_trgm').using('gin', sql`lower(${table.name}) gin_trgm_ops`),
    index('users_not_active')
      .on(table.status, table.deletionRequestedAt)
      .where(sql`${table.status} <> 'active'`),
    index('users_bio_held')
      .on(table.id)
      .where(sql`${table.bioHeld}`),
    index('users_age_unset')
      .on(table.createdAt)
      .where(sql`${table.ageMethod} is null`),
  ],
);

export type UserRow = typeof users.$inferSelect;
export type NewUserRow = typeof users.$inferInsert;

/** The sign-in methods attached to a user (T-auth_identities). */
export const authIdentities = pgTable(
  'auth_identities',
  {
    userId: uuid('user_id').notNull(),
    provider: text('provider').notNull(),
    subject: text('subject').notNull(),
    refreshTokenEnc: bytea('refresh_token_enc'),
    clientId: text('client_id'),
    isPrivateEmail: boolean('is_private_email'),
    email: citext('email'),
    emailVerified: boolean('email_verified'),
    /** When its seven days began; null until the email about it was taken (D-1251). */
    agesFrom: timestamp('ages_from', { withTimezone: true, mode: 'date' }).defaultNow(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ name: 'auth_identities_pkey', columns: [table.provider, table.subject] }),
    foreignKey({
      name: 'auth_identities_user_id_fkey',
      columns: [table.userId],
      foreignColumns: [users.id],
    }).onDelete('cascade'),
    check('auth_identities_provider_check', sql`${table.provider} in ('email', 'apple', 'google')`),
    index('auth_identities_user').on(table.userId),
    index('auth_identities_untold')
      .on(table.createdAt)
      .where(sql`${table.agesFrom} is null`),
  ],
);

export type AuthIdentityRow = typeof authIdentities.$inferSelect;
export type NewAuthIdentityRow = typeof authIdentities.$inferInsert;

/** Pending email sign-in codes, one row per challenge (T-email_codes). */
export const emailCodes = pgTable(
  'email_codes',
  {
    id: uuid('id').primaryKey(),
    email: citext('email').notNull(),
    pendingTokenHash: text('pending_token_hash').notNull(),
    codeHash: text('code_hash').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true, mode: 'date' }).notNull(),
    attempts: integer('attempts').notNull().default(0),
    sendCount: integer('send_count').notNull().default(1),
    lastSentAt: timestamp('last_sent_at', { withTimezone: true, mode: 'date' })
      .notNull()
      .defaultNow(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    unique('email_codes_pending_token_hash_key').on(table.pendingTokenHash),
    index('email_codes_email').on(table.email, table.createdAt),
  ],
);

export type EmailCodeRow = typeof emailCodes.$inferSelect;
export type NewEmailCodeRow = typeof emailCodes.$inferInsert;

/**
 * The passkeys an account signs in with (T-passkeys, D-1231). `user_handle` is random and names nobody.
 * A row with `removed_at` no longer signs in; it stays for a while to open what was sealed to it.
 */
export const passkeys = pgTable(
  'passkeys',
  {
    credentialId: text('credential_id').primaryKey(),
    userId: uuid('user_id').notNull(),
    userHandle: bytea('user_handle').notNull(),
    publicKey: bytea('public_key').notNull(),
    algorithm: integer('algorithm').notNull(),
    counter: bigint('counter', { mode: 'number' }).notNull().default(0),
    transports: text('transports').array().notNull(),
    backupEligible: boolean('backup_eligible').notNull(),
    backedUp: boolean('backed_up').notNull(),
    aaguid: uuid('aaguid'),
    givesSecret: boolean('gives_secret'),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true, mode: 'date' }),
    removedAt: timestamp('removed_at', { withTimezone: true, mode: 'date' }),
    /** When its seven days began; null until the email about it was taken (D-1251). */
    agesFrom: timestamp('ages_from', { withTimezone: true, mode: 'date' }).defaultNow(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'passkeys_user_id_fkey',
      columns: [table.userId],
      foreignColumns: [users.id],
    }).onDelete('cascade'),
    check('passkeys_algorithm_check', sql`${table.algorithm} in (-7, -257)`),
    check('passkeys_counter_check', sql`${table.counter} >= 0`),
    index('passkeys_user').on(table.userId),
    index('passkeys_untold')
      .on(table.createdAt)
      .where(sql`${table.agesFrom} is null`),
    index('passkeys_removed')
      .on(table.removedAt)
      .where(sql`${table.removedAt} is not null`),
  ],
);

export type PasskeyRow = typeof passkeys.$inferSelect;
export type NewPasskeyRow = typeof passkeys.$inferInsert;

/** Signed-in sessions for phones and the website (T-sessions). */
export const sessions = pgTable(
  'sessions',
  {
    id: uuid('id').primaryKey(),
    userId: uuid('user_id').notNull(),
    tokenHash: text('token_hash').notNull(),
    platform: text('platform').notNull(),
    authenticatedAt: timestamp('authenticated_at', { withTimezone: true, mode: 'date' })
      .notNull()
      .defaultNow(),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true, mode: 'date' }),
    expiresAt: timestamp('expires_at', { withTimezone: true, mode: 'date' }).notNull(),
    /** The passkey last touched in this session, and when. */
    passkeyCredentialId: text('passkey_credential_id'),
    passkeyProvedAt: timestamp('passkey_proved_at', { withTimezone: true, mode: 'date' }),
    /** The one thing this sign-in was made for, until it is done; and since when the account has the way it used. */
    confirms: text('confirms'),
    waySince: timestamp('way_since', { withTimezone: true, mode: 'date' }),
    /** When that touch gave the key of the sealed copy of the chats, which it does once (D-1232). */
    passkeyCopyReadAt: timestamp('passkey_copy_read_at', { withTimezone: true, mode: 'date' }),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'sessions_user_id_fkey',
      columns: [table.userId],
      foreignColumns: [users.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'sessions_passkey_credential_id_fkey',
      columns: [table.passkeyCredentialId],
      foreignColumns: [passkeys.credentialId],
    }).onDelete('set null'),
    unique('sessions_token_hash_key').on(table.tokenHash),
    check('sessions_platform_check', sql`${table.platform} in ('ios', 'android', 'web')`),
    index('sessions_user').on(table.userId),
    index('sessions_expires').on(table.expiresAt),
    check(
      'sessions_confirms_check',
      sql`${table.confirms} is null or ${table.waySince} is not null`,
    ),
    index('sessions_passkey')
      .on(table.passkeyCredentialId)
      .where(sql`${table.passkeyCredentialId} is not null`),
  ],
);

/**
 * A new way to sign in that an account whose only passkey is lost has asked for: a passkey or an
 * address (T-waiting_ways_in, D-1235, D-1241). It signs nobody in and counts nowhere before
 * `starts_at`, when it moves to the account; any sign-in ends it before.
 */
export const waitingWaysIn = pgTable(
  'waiting_ways_in',
  {
    userId: uuid('user_id').primaryKey(),
    sessionId: uuid('session_id'),
    email: citext('email'),
    credentialId: text('credential_id'),
    userHandle: bytea('user_handle'),
    publicKey: bytea('public_key'),
    algorithm: integer('algorithm'),
    counter: bigint('counter', { mode: 'number' }),
    transports: text('transports').array(),
    backupEligible: boolean('backup_eligible'),
    backedUp: boolean('backed_up'),
    aaguid: uuid('aaguid'),
    givesSecret: boolean('gives_secret'),
    startsAt: timestamp('starts_at', { withTimezone: true, mode: 'date' }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'waiting_ways_in_user_id_fkey',
      columns: [table.userId],
      foreignColumns: [users.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'waiting_ways_in_session_id_fkey',
      columns: [table.sessionId],
      foreignColumns: [sessions.id],
    }).onDelete('set null'),
    unique('waiting_ways_in_credential_id_key').on(table.credentialId),
    check(
      'waiting_ways_in_kind_check',
      sql`num_nonnulls(${table.credentialId}, ${table.userHandle}, ${table.publicKey}, ${table.algorithm}, ${table.counter}, ${table.transports}, ${table.backupEligible}, ${table.backedUp}) = case when ${table.email} is null then 8 else 0 end`,
    ),
    index('waiting_ways_in_session').on(table.sessionId),
    index('waiting_ways_in_email').on(table.email),
    index('waiting_ways_in_starts').on(table.startsAt),
  ],
);

export type WaitingWayInRow = typeof waitingWaysIn.$inferSelect;
export type NewWaitingWayInRow = typeof waitingWaysIn.$inferInsert;

/**
 * The hash of the token of a session that was ended on purpose, until it would have run out
 * (T-closed_sessions). It names no account and outlives a deleted one.
 */
export const closedSessions = pgTable(
  'closed_sessions',
  {
    tokenHash: text('token_hash').primaryKey(),
    expiresAt: timestamp('expires_at', { withTimezone: true, mode: 'date' }).notNull(),
    /** Why it was ended, where the person is to read it on the device (D-1251). */
    reason: text('reason'),
    /** Where its device is told of it by push; null once it was, or where nobody is to tell (D-1257). */
    pushTokens: text('push_tokens').array(),
  },
  (table) => [
    index('closed_sessions_expires').on(table.expiresAt),
    index('closed_sessions_untold')
      .on(table.expiresAt)
      .where(sql`${table.pushTokens} is not null`),
    check('closed_sessions_reason_check', sql`${table.reason} in ('way_in_removed')`),
  ],
);

export type SessionRow = typeof sessions.$inferSelect;
export type NewSessionRow = typeof sessions.$inferInsert;

/**
 * The public key of an Android restore key, one per session: it signs the same user in again on a new
 * phone and ends with its session (T-restore_credentials, D-1078). The user comes from the session.
 */
export const restoreCredentials = pgTable(
  'restore_credentials',
  {
    credentialId: text('credential_id').primaryKey(),
    sessionId: uuid('session_id').notNull(),
    publicKey: bytea('public_key').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    unique('restore_credentials_session_id_key').on(table.sessionId),
    foreignKey({
      name: 'restore_credentials_session_id_fkey',
      columns: [table.sessionId],
      foreignColumns: [sessions.id],
    }).onDelete('cascade'),
  ],
);

export type RestoreCredentialRow = typeof restoreCredentials.$inferSelect;
export type NewRestoreCredentialRow = typeof restoreCredentials.$inferInsert;

/** Single-use sign-in secrets every API replica agrees on (T-auth_challenges). */
export const authChallenges = pgTable(
  'auth_challenges',
  {
    id: uuid('id').primaryKey(),
    kind: text('kind').notNull(),
    secretHash: text('secret_hash').notNull(),
    userId: uuid('user_id'),
    sessionId: uuid('session_id'),
    platform: text('platform'),
    /** The user handle of the passkey that is to be made. */
    passkeyHandle: bytea('passkey_handle'),
    expiresAt: timestamp('expires_at', { withTimezone: true, mode: 'date' }).notNull(),
    usedAt: timestamp('used_at', { withTimezone: true, mode: 'date' }),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'auth_challenges_user_id_fkey',
      columns: [table.userId],
      foreignColumns: [users.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'auth_challenges_session_id_fkey',
      columns: [table.sessionId],
      foreignColumns: [sessions.id],
    }).onDelete('cascade'),
    unique('auth_challenges_secret_hash_key').on(table.secretHash),
    check(
      'auth_challenges_kind_check',
      sql`${table.kind} in ('nonce', 'apple_handoff', 'ws_ticket', 'passkey_sign_in', 'passkey_sign_up', 'passkey_add', 'passkey_prove', 'passkey_wait', 'not_me')`,
    ),
    check('auth_challenges_platform_check', sql`${table.platform} in ('ios', 'android', 'web')`),
    check(
      'auth_challenges_session_id_check',
      sql`${table.sessionId} is null or ${table.kind} in ('ws_ticket', 'passkey_add', 'passkey_prove', 'passkey_wait')`,
    ),
    index('auth_challenges_expires').on(table.expiresAt),
    index('auth_challenges_session')
      .on(table.sessionId)
      .where(sql`${table.sessionId} is not null`),
  ],
);

export type AuthChallengeRow = typeof authChallenges.$inferSelect;
export type NewAuthChallengeRow = typeof authChallenges.$inferInsert;

/** What a user agreed to and which version of the document; append-only (T-user_consents). */
export const userConsents = pgTable(
  'user_consents',
  {
    id: uuid('id').primaryKey(),
    userId: uuid('user_id').notNull(),
    kind: text('kind').notNull(),
    version: text('version').notNull(),
    granted: boolean('granted').notNull(),
    platform: text('platform').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'user_consents_user_id_fkey',
      columns: [table.userId],
      foreignColumns: [users.id],
    }).onDelete('cascade'),
    // `ai_screening` stays readable for rows written before D-900; nothing writes it now.
    check(
      'user_consents_kind_check',
      sql`${table.kind} in ('terms', 'content_policy', 'privacy_policy', 'ai_screening')`,
    ),
    check('user_consents_platform_check', sql`${table.platform} in ('ios', 'android', 'web')`),
    index('user_consents_user').on(table.userId, table.kind, table.id.desc().nullsFirst()),
  ],
);

export type UserConsentRow = typeof userConsents.$inferSelect;
export type NewUserConsentRow = typeof userConsents.$inferInsert;

/** Handles held for 90 days after release or deletion, by keyed hash (T-reserved_handles). */
export const reservedHandles = pgTable(
  'reserved_handles',
  {
    handleHash: text('handle_hash').primaryKey(),
    reason: text('reason').notNull(),
    reservedUntil: timestamp('reserved_until', { withTimezone: true, mode: 'date' }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    check('reserved_handles_reason_check', sql`${table.reason} in ('released', 'deleted')`),
    index('reserved_handles_until').on(table.reservedUntil),
  ],
);

export type ReservedHandleRow = typeof reservedHandles.$inferSelect;
export type NewReservedHandleRow = typeof reservedHandles.$inferInsert;

/** The issues a user picked, up to 3 starred; private to the user (T-user_issues). */
export const userIssues = pgTable(
  'user_issues',
  {
    userId: uuid('user_id').notNull(),
    issueId: text('issue_id').notNull(),
    starred: boolean('starred').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ name: 'user_issues_pkey', columns: [table.userId, table.issueId] }),
    foreignKey({
      name: 'user_issues_user_id_fkey',
      columns: [table.userId],
      foreignColumns: [users.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'user_issues_issue_id_fkey',
      columns: [table.issueId],
      foreignColumns: [issues.id],
    }),
  ],
);

export type UserIssueRow = typeof userIssues.$inferSelect;
export type NewUserIssueRow = typeof userIssues.$inferInsert;

/**
 * The districts a user lives in: ids only, never the point, the ZIP code or the address they came
 * from; private to the user (T-user_districts). Of a ZIP code (D-1233) two things are kept, never a
 * share: `share_rank` orders its districts, the one with the largest part of it first, and
 * `certain_outline` marks one that held it whole, with the start of the `geom_hash` it had then. Both
 * are null for a place that was not measured.
 */
export const userDistricts = pgTable(
  'user_districts',
  {
    userId: uuid('user_id').notNull(),
    districtId: uuid('district_id').notNull(),
    shareRank: smallint('share_rank'),
    certainOutline: char('certain_outline', { length: 16 }),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ name: 'user_districts_pkey', columns: [table.userId, table.districtId] }),
    foreignKey({
      name: 'user_districts_user_id_fkey',
      columns: [table.userId],
      foreignColumns: [users.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'user_districts_district_id_fkey',
      columns: [table.districtId],
      foreignColumns: [districts.id],
    }).onDelete('cascade'),
    index('user_districts_district').on(table.districtId),
    check('user_districts_share_rank_check', sql`${table.shareRank} >= 1`),
    check(
      'user_districts_certain_outline_check',
      sql`${table.certainOutline} is null or ${table.shareRank} is not null`,
    ),
  ],
);

export type UserDistrictRow = typeof userDistricts.$inferSelect;
export type NewUserDistrictRow = typeof userDistricts.$inferInsert;

/**
 * Each phone's Expo push token, with the device's IANA time zone for quiet hours (T-push_tokens).
 * A token ends with its session; tokens unseen for 180 days are deleted by the cleanup.
 */
export const pushTokens = pgTable(
  'push_tokens',
  {
    token: text('token').primaryKey(),
    userId: uuid('user_id').notNull(),
    sessionId: uuid('session_id').notNull(),
    platform: text('platform').notNull(),
    timezone: text('timezone'),
    /** The app's version when it registered; null for one from before the column. */
    clientVersion: text('client_version'),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true, mode: 'date' })
      .notNull()
      .defaultNow(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'push_tokens_user_id_fkey',
      columns: [table.userId],
      foreignColumns: [users.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'push_tokens_session_id_fkey',
      columns: [table.sessionId],
      foreignColumns: [sessions.id],
    }).onDelete('cascade'),
    check('push_tokens_platform_check', sql`${table.platform} in ('ios', 'android')`),
    index('push_tokens_user').on(table.userId),
    index('push_tokens_session').on(table.sessionId),
    index('push_tokens_last_seen').on(table.lastSeenAt),
  ],
);

export type PushTokenRow = typeof pushTokens.$inferSelect;
export type NewPushTokenRow = typeof pushTokens.$inferInsert;

/** A user's export requests; the file is built by the worker (T-data_exports). */
export const dataExports = pgTable(
  'data_exports',
  {
    id: uuid('id').primaryKey(),
    userId: uuid('user_id').notNull(),
    status: text('status').notNull().default('queued'),
    objectKey: text('object_key'),
    readyAt: timestamp('ready_at', { withTimezone: true, mode: 'date' }),
    expiresAt: timestamp('expires_at', { withTimezone: true, mode: 'date' }),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'data_exports_user_id_fkey',
      columns: [table.userId],
      foreignColumns: [users.id],
    }).onDelete('cascade'),
    check(
      'data_exports_status_check',
      sql`${table.status} in ('queued', 'ready', 'failed', 'expired')`,
    ),
    index('data_exports_user').on(table.userId, table.id.desc().nullsFirst()),
    index('data_exports_ready')
      .on(table.readyAt)
      .where(sql`${table.status} = 'ready'`),
  ],
);

export type DataExportRow = typeof dataExports.$inferSelect;
export type NewDataExportRow = typeof dataExports.$inferInsert;

/**
 * An export file that no ready export owns yet (T-data_export_attempts): written before the upload,
 * gone once the export is ready with this file or the file is known to be deleted. It has no foreign
 * key, because it must outlive the export and the user until then.
 */
export const dataExportAttempts = pgTable('data_export_attempts', {
  id: uuid('id').primaryKey(),
  exportId: uuid('export_id').notNull(),
  objectKey: text('object_key').notNull(),
  leaseEndsAt: timestamp('lease_ends_at', { withTimezone: true, mode: 'date' }).notNull(),
  abandonedAt: timestamp('abandoned_at', { withTimezone: true, mode: 'date' }),
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
});

export type DataExportAttemptRow = typeof dataExportAttempts.$inferSelect;
export type NewDataExportAttemptRow = typeof dataExportAttempts.$inferInsert;
