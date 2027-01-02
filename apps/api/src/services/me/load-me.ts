import type { Db, PrivatePart, Tx } from '@citizenrun/db';
import {
  authIdentities,
  areChatsPrivate,
  isPartSaidOpen,
  passkeys,
  issues,
  sessions,
  uploads,
  userConsents,
  userIssues,
  users,
} from '@citizenrun/db';
import {
  HANDLE_CHANGE_DAYS,
  LEGAL_VERSIONS,
  LEGAL_VERSIONS_ENOUGH,
  MeSchema,
  NEW_ACCOUNT_DAYS,
  SENSITIVE_RECENT_SIGNIN_MS,
  agreementStands,
  resolveNotificationSettings,
} from '@citizenrun/shared';
import { ApiError } from '@citizenrun/shared';
import type { ConsentState, FlagState, KillSwitches, Me } from '@citizenrun/shared';
import { and, asc, desc, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { flagsOf } from '../../deps.ts';
import type { Deps } from '../../deps.ts';
import type { ClientValue } from '../../middleware/client-version.ts';
import { toAvatarMedia } from '../../lib/media.ts';
import { hasOldOtherWay } from '../auth/confirmations.ts';
import { waitingWayInOf } from '../auth/waiting-way-in.ts';
import { noticeReaderOf } from '../notifications/reader.ts';
import { countUnreadNotifications } from '../notifications/unread.ts';
import { loadLocationState } from './location-state.ts';

const DAY_MS = 24 * 60 * 60 * 1000;

// users.location_precision, a checked text column.
const PrecisionSchema = z.enum(['exact', 'approx']);

// The three agreements, in the order `consents.needed` lists them.
const AGREEMENTS = ['terms', 'content_policy', 'privacy_policy'] as const;
type Agreement = (typeof AGREEMENTS)[number];

function addMs(at: Date, ms: number): Date {
  return new Date(at.getTime() + ms);
}

function iso(at: Date | null): string | null {
  return at === null ? null : at.toISOString();
}

/**
 * ConsentState of L-age-consent for one user. A document is needed only where the recorded version is
 * older than the oldest one that is still enough, or where there is none (D-1220).
 */
export async function loadConsentState(db: Db | Tx, userId: string): Promise<ConsentState> {
  // index: user_consents_user
  const agreed = await db
    .selectDistinctOn([userConsents.kind], {
      kind: userConsents.kind,
      version: userConsents.version,
    })
    .from(userConsents)
    .where(
      and(
        eq(userConsents.userId, userId),
        eq(userConsents.granted, true),
        inArray(userConsents.kind, [...AGREEMENTS]),
      ),
    )
    .orderBy(asc(userConsents.kind), desc(userConsents.id));

  const agreedVersions = new Map<string, string>(agreed.map((row) => [row.kind, row.version]));
  const consentOf = (kind: Agreement) => ({
    agreedVersion: agreedVersions.get(kind) ?? null,
    currentVersion: LEGAL_VERSIONS[kind],
  });
  return {
    terms: consentOf('terms'),
    contentPolicy: consentOf('content_policy'),
    privacyPolicy: consentOf('privacy_policy'),
    needed: AGREEMENTS.filter(
      (kind) => !agreementStands(agreedVersions.get(kind), LEGAL_VERSIONS_ENOUGH[kind]),
    ),
  };
}

/**
 * The user-facing kill switches, read only through the server flag helper and its 30-second cache. What
 * is open of private chats is asked anew: no switch closes them again, and with them open the one of
 * messages closes nothing, which an installed app of before is told by its own switch.
 * `ai_screening_on`, the logging switches and the notice rows are never sent.
 */
async function loadKillSwitches(deps: Deps): Promise<KillSwitches> {
  const flags = await flagsOf(deps).clientFlags();
  const state = (key: keyof typeof flags): FlagState => ({
    enabled: flags[key].enabled,
    message: flags[key].message,
  });
  const OPEN: FlagState = { enabled: true, message: null };
  const part = async (key: PrivatePart): Promise<FlagState> =>
    (await isPartSaidOpen(deps.db, key)) ? OPEN : { enabled: false, message: state(key).message };
  const chats = await part('protected_chats');
  return {
    signupsOpen: state('signups_open'),
    postingOpen: state('posting_open'),
    uploadsOpen: state('uploads_open'),
    webVideoOpen: state('web_video_open'),
    dmsOpen: chats.enabled ? OPEN : state('dms_open'),
    sharesOpen: state('shares_open'),
    protectedChats: chats,
    protectedFiles: await part('protected_files'),
    protectedGroups: await part('protected_groups'),
    protectedLinking: await part('protected_linking'),
    protectedRecovery: await part('protected_recovery'),
    // True also while a database that was put back waits for its lists: nothing goes in plain words then.
    protectedOnly: { enabled: await areChatsPrivate(deps.db), message: null },
  };
}

/**
 * The signed-in user's `Me` (E-ME-01), read by the user's id and the session in use.
 * `Me` carries no admin key (D-801). Throws `unauthenticated` when the user row is gone or
 * `deleting`, or the session row is gone. `client` is the asking app: the unread count is of what it lists.
 */
export async function loadMe(
  deps: Deps,
  input: { userId: string; sessionId: string; now: Date; client: ClientValue | null },
): Promise<Me> {
  const { db } = deps;
  const { userId, sessionId, now } = input;

  // The columns Me reads. The calendar token's hash never leaves the database: only whether
  // one is set (E-ME-01).
  // index: users_pkey
  const [user] = await db
    .select({
      id: users.id,
      handle: users.handle,
      name: users.name,
      bio: users.bio,
      link: users.link,
      avatarKey: users.avatarKey,
      avatarPendingKey: users.avatarPendingKey,
      email: users.email,
      emailStatus: users.emailStatus,
      role: users.role,
      status: users.status,
      suspendedReason: users.suspendedReason,
      suspendedAt: users.suspendedAt,
      onboardingStep: users.onboardingStep,
      onboardedAt: users.onboardedAt,
      createdAt: users.createdAt,
      handleChangedAt: users.handleChangedAt,
      locale: users.locale,
      ageMethod: users.ageMethod,
      ageSourceTier: users.ageSourceTier,
      ageCheckedAt: users.ageCheckedAt,
      locationPrecision: users.locationPrecision,
      districtsStaleAt: users.districtsStaleAt,
      notificationSettings: users.notificationSettings,
      tagPolicy: users.tagPolicy,
      bioHeld: users.bioHeld,
      personalize: users.personalize,
      dmPolicy: users.dmPolicy,
      acceptsHelp: users.acceptsHelp,
      calendarFeedEnabled: sql<boolean>`users.calendar_token_hash is not null`,
    })
    .from(users)
    .where(eq(users.id, userId));
  if (user === undefined || user.status === 'deleting') {
    throw new ApiError('unauthenticated');
  }
  const [session] = await db
    .select({
      platform: sessions.platform,
      authenticatedAt: sessions.authenticatedAt,
      expiresAt: sessions.expiresAt,
    })
    .from(sessions)
    .where(and(eq(sessions.id, sessionId), eq(sessions.userId, userId)));
  if (session === undefined) {
    throw new ApiError('unauthenticated');
  }
  // index: auth_identities_user
  const methods = await db
    .selectDistinct({ provider: authIdentities.provider })
    .from(authIdentities)
    .where(eq(authIdentities.userId, userId))
    .orderBy(asc(authIdentities.provider));
  // index: passkeys_user
  const passkeyCount = await db.$count(
    passkeys,
    and(eq(passkeys.userId, userId), isNull(passkeys.removedAt)),
  );
  // index: user_issues_pkey
  const picks = await db
    .select({ issueId: userIssues.issueId, starred: userIssues.starred })
    .from(userIssues)
    .innerJoin(issues, eq(issues.id, userIssues.issueId))
    .where(eq(userIssues.userId, userId))
    .orderBy(asc(issues.sort));
  const consents = await loadConsentState(db, userId);
  let avatarPending = user.avatarPendingKey !== null;
  if (!avatarPending) {
    // index: uploads_user
    const [pending] = await db
      .select({ id: uploads.id })
      .from(uploads)
      .where(
        and(
          eq(uploads.userId, userId),
          eq(uploads.purpose, 'avatar'),
          isNotNull(uploads.consumedAt),
          isNull(uploads.bytes),
          isNull(uploads.objectDeletedAt),
        ),
      )
      .limit(1);
    avatarPending = pending !== undefined;
  }

  // E-ME-01 step 3, from the users row above.
  const location = await loadLocationState(db, {
    userId,
    locationPrecision:
      user.locationPrecision === null ? null : PrecisionSchema.parse(user.locationPrecision),
    districtsStaleAt: user.districtsStaleAt,
  });

  const handleChangeAvailableAt =
    user.handleChangedAt === null ? null : addMs(user.handleChangedAt, HANDLE_CHANGE_DAYS * DAY_MS);

  const waitingWayIn = await waitingWayInOf(db, { userId, sessionId });
  return MeSchema.parse({
    id: user.id,
    handle: user.handle,
    name: user.name,
    bio: user.bio,
    link: user.link,
    // Only avatar_key: a pending avatar is shown to nobody (INV-42).
    avatar: await toAvatarMedia(user.avatarKey, deps.storage.media, now),
    avatarPending,
    email: user.email,
    emailStatus: user.emailStatus,
    signInMethods: methods.map((row) => row.provider),
    passkeyCount,
    waitingWayIn,
    mayAskForWayIn:
      passkeyCount > 0 && waitingWayIn === null && !(await hasOldOtherWay(db, { userId, now })),
    role: user.role,
    status: user.status,
    suspension:
      user.status === 'suspended'
        ? { reason: user.suspendedReason, since: iso(user.suspendedAt) }
        : null,
    onboardingStep: user.onboardingStep,
    onboardedAt: iso(user.onboardedAt),
    createdAt: user.createdAt.toISOString(),
    newAccountUntil: addMs(user.createdAt, NEW_ACCOUNT_DAYS * DAY_MS).toISOString(),
    handleChangeAvailableAt:
      handleChangeAvailableAt !== null && handleChangeAvailableAt.getTime() > now.getTime()
        ? handleChangeAvailableAt.toISOString()
        : null,
    issues: picks,
    locale: user.locale,
    age:
      user.ageMethod === null
        ? null
        : {
            method: user.ageMethod,
            sourceTier: user.ageSourceTier,
            checkedAt: iso(user.ageCheckedAt),
          },
    consents,
    session: {
      platform: session.platform,
      authenticatedAt: session.authenticatedAt.toISOString(),
      expiresAt: session.expiresAt.toISOString(),
      sensitiveActionsUntil: addMs(
        session.authenticatedAt,
        SENSITIVE_RECENT_SIGNIN_MS,
      ).toISOString(),
    },
    location,
    notificationSettings: resolveNotificationSettings(user.notificationSettings),
    unreadNotifications: await countUnreadNotifications(
      db,
      userId,
      flagsOf(deps),
      now,
      noticeReaderOf(deps, input.client),
    ),
    calendarFeedEnabled: user.calendarFeedEnabled,
    tagPolicy: user.tagPolicy,
    bioHeld: user.bioHeld,
    flags: await loadKillSwitches(deps),
    personalize: user.personalize,
    dmPolicy: user.dmPolicy,
    acceptsHelp: user.acceptsHelp,
  });
}
