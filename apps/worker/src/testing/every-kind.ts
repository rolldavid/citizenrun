import { randomBytes } from 'node:crypto';
import {
  authChallenges,
  authIdentities,
  bookmarks,
  chatDeviceProofs,
  chatInvitations,
  chatPairings,
  chatPeople,
  chatSealedFiles,
  chatWelcomes,
  emailCodes,
  issues,
  roomBackfills,
  insertGroupRoom,
  insertInvitation,
  roomJoinIntents,
  roomMembers,
  roomSanctions,
  roomSeats,
  rooms,
  sessions,
  users,
} from '@citizenrun/db';
import type { Db, UserRow } from '@citizenrun/db';
import {
  insertAdminAction,
  insertAppEvent,
  insertBlock,
  insertBookmark,
  insertChatDevice,
  insertChatQueue,
  insertClaim,
  insertComment,
  insertConsents,
  insertConversation,
  insertCopyrightStrike,
  insertDataExport,
  insertDeclaration,
  insertDistrict,
  insertElection,
  insertFeedEvent,
  insertFeedFeature,
  insertFeedHide,
  insertFeedSeen,
  insertFeedSnapshot,
  insertFieldReport,
  insertFilingTrack,
  insertFollow,
  insertHelpOffer,
  insertLike,
  insertMessage,
  insertModelVersion,
  insertModerationFlag,
  insertNotification,
  insertOffice,
  insertPerson,
  insertPersonMerge,
  insertPersonReply,
  insertPost,
  insertPostMedia,
  insertPostTag,
  insertPushTicket,
  insertPushToken,
  insertRateCounter,
  insertRecordHold,
  insertRecordNotice,
  insertRecordOverride,
  insertRecordReport,
  insertReport,
  insertPasskey,
  insertWaitingWayIn,
  insertRestoreCredential,
  insertRoomMessageRow,
  insertRepost,
  insertSuggestion,
  insertUnmatchedFiling,
  insertUpload,
  insertUser,
  insertUserAffinity,
  setUserDistricts,
  setUserIssues,
} from '@citizenrun/db/testing';
import { newId, officeItemKey, WAY_IN_WAIT_MS } from '@citizenrun/shared';
import {
  emailCodeHash,
  encryptRefreshToken,
  randomToken,
  sha256Hex,
} from '@citizenrun/shared/crypto';
import type { KeyRing } from '@citizenrun/shared/crypto';
import { avatarKeys } from '@citizenrun/shared/storage';
import { and, asc, eq, sql } from 'drizzle-orm';
import { putObject } from '../lib/bucket-ops.ts';
import type { Bucket } from '../lib/storage.ts';

// TEST-account-deletion's scenario, which TEST-account-export reads too: one user with a row of
// every kind of owned data that exists, and a second user with rows of their own. One step per
// table; a table added later adds its step at the end of EVERY_KIND_STEPS.

/** What the scenario made, for the deletion and export tests. */
export type EveryKind = {
  user: { id: string; email: string; handle: string };
  other: { id: string };
  apple: { subject: string; clientId: string; refreshToken: string };
  /** Secrets and hashes no export may contain. */
  forbidden: readonly string[];
  objectKeys: { user: readonly string[]; other: readonly string[] };
  /** The user's civic rows, and the rows that name the user as an admin. */
  civic: {
    districtIds: readonly string[];
    officeId: string;
    fieldReportId: string;
    adminActionId: string;
    unmatchedFilingId: string;
    recordReportId: string;
    decidedRecordReportId: string;
    /** The person the user replied about, the reply's text, and the other user's reply's text. */
    replyPersonId: string;
    replyPersonSlug: string;
    replyBody: string;
    otherReplyBody: string;
  };
  /** The run and notification rows: the user's, and the other user's that must survive. */
  run: EveryKindRun;
  /** The social rows: the user's, the other user's about the user, and those that must survive. */
  social: EveryKindSocial;
  /** The feed and learning rows: the user's, the other user's about the user, and the survivors. */
  feed: EveryKindFeed;
  /** The candidate rows: the user's claims, the person the user owns, help offers and a merge. */
  candidate: EveryKindCandidate;
  /** What the user and the other user wrote in rooms. */
  rooms: EveryKindRooms;
};

/** The ids the room step records; empty until it has run. */
export type EveryKindRooms = {
  /** The discussion both are in, and the group the user made. */
  discussionId: string;
  groupId: string;
  /** The user's messages in the discussion: an answer to the other user, and one they took back. */
  answerId: string;
  takenBackId: string;
  /** The user's message in the group, and the other user's in the discussion. */
  groupMessageId: string;
  otherMessageId: string;
};

/** The ids and values the candidate step records as it runs; empty until its step has run. */
export type EveryKindCandidate = {
  /** The person the user's approved claim owns. */
  personId: string;
  personSlug: string;
  /** The user's pending claim on another person, and the approved one. */
  pendingClaimId: string;
  approvedClaimId: string;
  /** The links the user set as the owner, and the Volunteer link an admin set. */
  ownerWebsite: string;
  ownerDonateUrl: string;
  adminVolunteerUrl: string;
  /** The owner-set photo's upload and its object under `people/<person id>/<upload id>/`. */
  photoUploadId: string;
  photoKeys: string[];
  /** The user the user offered help to, and that user's handle; the other user offered help to the user. */
  helpedId: string;
  helpedHandle: string;
  /** The merge whose moved followers list the user and one more id. */
  mergeId: string;
  mergeOtherFollowerId: string;
};

/** The ids and values the feed step records as it runs; empty until its step has run. */
export type EveryKindFeed = {
  /** The user's snapshot, and the feed session of their logged event. */
  snapshotId: string;
  sessionId: string;
  /** The item the user hid, and when, as the export writes it. */
  hiddenKey: string;
  hiddenAt: string;
  /** The item keys of the user's event, feature and seen rows, each distinct from the hidden key. */
  eventKey: string;
  featureKey: string;
  seenKey: string;
  /** The user's one feed weight. */
  affinity: { kind: string; key: string; weight: number };
  /** The account suggested to the other user, which is not the user, so the row survives. */
  otherSuggestedId: string;
  /** The model version the user activated as an admin. */
  modelVersionId: string;
};

/** The ids the social steps record as they run; empty until their step has run. */
export type EveryKindSocial = {
  /** The user's two posts, each with one photo, its original and a preview image. */
  postIds: string[];
  /** The media rows of the user's posts, in the order of `postIds`. */
  postMediaIds: string[];
  /** The upload originals of the user's posts, under incoming/<user id>/. */
  uploadIds: string[];
  /** Every object under posts/<post id>/ and og/post/<post id>/ of the user's posts. */
  postObjectKeys: string[];
  /** The user's live repost of the other user's post. */
  repostId: string;
  /** The other user's live post the user likes, comments on and reposts. */
  otherPostId: string;
  /** The office the user's first post tags. */
  taggedOfficeId: string;
  /** The user's live comment on the other user's post, and the other user's reply under it. */
  userCommentId: string;
  otherReplyId: string;
  /** The other user's live comment on the user's first post. */
  otherCommentId: string;
  /** The user who follows the user and whom the user follows. */
  friendId: string;
  /** The user blocked both ways, and their handle. */
  blockedId: string;
  blockedHandle: string;
  /** The open report the user filed on the other user's post. */
  reportFiledId: string;
  /** The other user's dismissed report about the user's first post, and its note. */
  reportAboutId: string;
  reportAboutNote: string;
  /** The flags about the user and their content, and one about the other user's post. */
  flagIds: string[];
  otherFlagId: string;
  /** The user's copyright strike. */
  strikeId: string;
  noticeRef: string;
  /** The user's active conversation with the other user, and the request the user started with a third user. */
  activeConversationId: string;
  requestConversationId: string;
  /** The other user's own text message in the active conversation. */
  otherMessageId: string;
  /** The user's delivered photo in the active conversation, with its objects under `messages/`. */
  userPhotoMessageId: string;
  userPhotoKeys: string[];
  /** The other user's blocked photo in the active conversation: its upload and stored original. */
  otherBlockedMessageId: string;
  otherBlockedUploadId: string;
  otherBlockedOriginalKey: string;
  /**
   * The other user's conversation with a third user: the third user's text message, then the
   * other user's message sharing the user's profile as the conversation's last message.
   */
  sharedCardConversationId: string;
  sharedCardThirdUserId: string;
  sharedCardEarlierMessageId: string;
  sharedCardMessageId: string;
};

/** The variants of the scenario. */
export type EveryKindOptions = {
  /** The user signed up one day before `now`, so none of their actions counts as ranked. */
  newAccount?: boolean;
  /** The user is suspended for spam, so deleting the account leaves a ban. */
  suspended?: boolean;
};

/** The ids the run and notification steps record as they run; empty until their step has run. */
export type EveryKindRun = {
  /** The user's private declaration, its ballot line and plan state set. */
  privateDeclarationId: string;
  /** The user's public declaration. */
  publicDeclarationId: string;
  /** The other user's public declaration. */
  otherDeclarationId: string;
  /** The office of the private declaration, and the office both public declarations name. */
  privateOfficeId: string;
  publicOfficeId: string;
  /** The user's `deadline_reminder` row. */
  reminderId: string;
  /** The user's `public_declaration` row caused by the other user. */
  toUserId: string;
  /** The other user's `public_declaration` row caused by the user. */
  toOtherId: string;
  /** The user's push token, on the user's iOS session; a secret, never exported. */
  userPushToken: string;
  /** The other user's push token. */
  otherPushToken: string;
  userTicketId: string;
  otherTicketId: string;
};

/** The ids the civic steps record as they run; empty until their step has run. */
type EveryKindCivic = {
  districtIds: string[];
  officeId: string;
  fieldReportId: string;
  adminActionId: string;
  unmatchedFilingId: string;
  /** The record report the user filed. */
  recordReportId: string;
  /** The other user's record report, which the user decided as an admin. */
  decidedRecordReportId: string;
  /** The person the user replied about, the reply's text, and the other user's reply's text. */
  replyPersonId: string;
  replyPersonSlug: string;
  replyBody: string;
  otherReplyBody: string;
};

/** The scenario while its steps run: each step adds its rows, objects and forbidden values. */
export type EveryKindBuild = {
  db: Db;
  media: Bucket;
  keys: KeyRing;
  now: Date;
  /** This scenario's number, in fixture values that must differ between scenarios. */
  seq: number;
  user: UserRow & { email: string; handle: string };
  other: UserRow & { email: string };
  apple: { subject: string; clientId: string; refreshToken: string };
  forbidden: string[];
  objectKeys: { user: string[]; other: string[] };
  civic: EveryKindCivic;
  run: EveryKindRun;
  social: EveryKindSocial;
  feed: EveryKindFeed;
  candidate: EveryKindCandidate;
  rooms: EveryKindRooms;
};

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;
const APPLE_CLIENT_ID = 'fixture.services.id';
const FIXTURE_CODE = '123456';
// A few bytes stand for each object: nothing decodes them.
const FIXTURE_JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
const FIXTURE_JSON = new TextEncoder().encode('{"fixture":true}');

let scenarios = 0;

function after(now: Date, ms: number): Date {
  return new Date(now.getTime() + ms);
}

// The start of the UTC day of `at`.
function utcDay(at: Date): Date {
  return new Date(Math.floor(at.getTime() / DAY_MS) * DAY_MS);
}

/** `users`: the two users, each with the verified `email` identity of the factory. */
export async function everyKindUsers(
  db: Db,
  media: Bucket,
  keys: KeyRing,
  now: Date,
  options: EveryKindOptions = {},
): Promise<EveryKindBuild> {
  scenarios += 1;
  const seq = scenarios;
  const calendarTokenHash = sha256Hex(`fixture-calendar-${String(seq)}`);
  const user = await insertUser(
    db,
    { calendarTokenHash, newAccount: options.newAccount === true },
    { now },
  );
  const other = await insertUser(db, {}, { now });
  if (user.email === null || user.handle === null || other.email === null) {
    throw new Error('The user factory gave no email or handle.');
  }
  return {
    db,
    media,
    keys,
    now,
    seq,
    user: { ...user, email: user.email, handle: user.handle },
    other: { ...other, email: other.email },
    apple: { subject: '', clientId: APPLE_CLIENT_ID, refreshToken: '' },
    forbidden: [calendarTokenHash],
    objectKeys: { user: [], other: [] },
    civic: {
      districtIds: [],
      officeId: '',
      fieldReportId: '',
      adminActionId: '',
      unmatchedFilingId: '',
      recordReportId: '',
      decidedRecordReportId: '',
      replyPersonId: '',
      replyPersonSlug: '',
      replyBody: '',
      otherReplyBody: '',
    },
    run: {
      privateDeclarationId: '',
      publicDeclarationId: '',
      otherDeclarationId: '',
      privateOfficeId: '',
      publicOfficeId: '',
      reminderId: '',
      toUserId: '',
      toOtherId: '',
      userPushToken: '',
      otherPushToken: '',
      userTicketId: '',
      otherTicketId: '',
    },
    social: {
      postIds: [],
      postMediaIds: [],
      uploadIds: [],
      postObjectKeys: [],
      repostId: '',
      otherPostId: '',
      taggedOfficeId: '',
      userCommentId: '',
      otherReplyId: '',
      otherCommentId: '',
      friendId: '',
      blockedId: '',
      blockedHandle: '',
      reportFiledId: '',
      reportAboutId: '',
      reportAboutNote: '',
      flagIds: [],
      otherFlagId: '',
      strikeId: '',
      noticeRef: '',
      activeConversationId: '',
      requestConversationId: '',
      otherMessageId: '',
      userPhotoMessageId: '',
      userPhotoKeys: [],
      otherBlockedMessageId: '',
      otherBlockedUploadId: '',
      otherBlockedOriginalKey: '',
      sharedCardConversationId: '',
      sharedCardThirdUserId: '',
      sharedCardEarlierMessageId: '',
      sharedCardMessageId: '',
    },
    feed: {
      snapshotId: '',
      sessionId: '',
      hiddenKey: '',
      hiddenAt: '',
      eventKey: '',
      featureKey: '',
      seenKey: '',
      affinity: { kind: '', key: '', weight: 0 },
      otherSuggestedId: '',
      modelVersionId: '',
    },
    rooms: {
      discussionId: '',
      groupId: '',
      answerId: '',
      takenBackId: '',
      groupMessageId: '',
      otherMessageId: '',
    },
    candidate: {
      personId: '',
      personSlug: '',
      pendingClaimId: '',
      approvedClaimId: '',
      ownerWebsite: '',
      ownerDonateUrl: '',
      adminVolunteerUrl: '',
      photoUploadId: '',
      photoKeys: [],
      helpedId: '',
      helpedHandle: '',
      mergeId: '',
      mergeOtherFollowerId: '',
    },
  };
}

/** `auth_identities`: an Apple identity with an encrypted refresh token and a Google identity. */
export async function everyKindAuthIdentities(build: EveryKindBuild): Promise<void> {
  const seq = String(build.seq);
  const subject = `fixture-apple-${seq}`;
  const refreshToken = `fixture-refresh-${seq}`;
  const googleSubject = `fixture-google-${seq}`;
  const refreshTokenEnc = encryptRefreshToken(build.keys, refreshToken, subject);
  await build.db.insert(authIdentities).values([
    {
      userId: build.user.id,
      provider: 'apple',
      subject,
      refreshTokenEnc,
      clientId: APPLE_CLIENT_ID,
      isPrivateEmail: false,
      email: build.user.email,
      emailVerified: true,
      createdAt: build.now,
    },
    {
      userId: build.user.id,
      provider: 'google',
      subject: googleSubject,
      email: build.user.email,
      emailVerified: true,
      createdAt: build.now,
    },
  ]);
  build.apple = { subject, clientId: APPLE_CLIENT_ID, refreshToken };
  const blob = Buffer.from(refreshTokenEnc);
  build.forbidden.push(
    subject,
    googleSubject,
    APPLE_CLIENT_ID,
    refreshToken,
    blob.toString('hex'),
    blob.toString('base64'),
  );
}

/** `email_codes`: a pending sign-in code for each user's address. */
export async function everyKindEmailCodes(build: EveryKindBuild): Promise<void> {
  for (const email of [build.user.email, build.other.email]) {
    const codeHash = emailCodeHash(build.keys, email, FIXTURE_CODE);
    const pendingToken = randomToken();
    const pendingTokenHash = sha256Hex(pendingToken);
    await build.db.insert(emailCodes).values({
      id: newId(),
      email,
      codeHash,
      pendingTokenHash,
      expiresAt: after(build.now, 10 * MINUTE_MS),
    });
    build.forbidden.push(codeHash, pendingToken, pendingTokenHash);
  }
}

/** `auth_challenges`: an Apple hand-off for the user and a nonce that names no one. */
export async function everyKindAuthChallenges(build: EveryKindBuild): Promise<void> {
  for (const kind of ['apple_handoff', 'nonce'] as const) {
    const secret = randomToken();
    const secretHash = sha256Hex(secret);
    await build.db.insert(authChallenges).values({
      id: newId(),
      kind,
      secretHash,
      userId: kind === 'apple_handoff' ? build.user.id : null,
      expiresAt: after(build.now, 10 * MINUTE_MS),
    });
    build.forbidden.push(secret, secretHash);
  }
}

/** `sessions`: an iOS and a web session for the user, an iOS session for the other user. */
export async function everyKindSessions(build: EveryKindBuild): Promise<void> {
  const rows = [
    { userId: build.user.id, platform: 'ios' },
    { userId: build.user.id, platform: 'web' },
    { userId: build.other.id, platform: 'ios' },
  ] as const;
  for (const row of rows) {
    const token = randomToken();
    const tokenHash = sha256Hex(token);
    await build.db.insert(sessions).values({
      id: newId(),
      userId: row.userId,
      platform: row.platform,
      tokenHash,
      expiresAt: after(build.now, 90 * DAY_MS),
    });
    build.forbidden.push(token, tokenHash);
  }
}

/** `user_consents`: the three consents of sign-up for each user. */
export async function everyKindUserConsents(build: EveryKindBuild): Promise<void> {
  await insertConsents(build.db, build.user.id);
  await insertConsents(build.db, build.other.id);
}

/** `user_issues`: three picks for each user, the user's second one starred. */
export async function everyKindUserIssues(build: EveryKindBuild): Promise<void> {
  const firstThree = await build.db
    .select({ id: issues.id })
    .from(issues)
    .orderBy(asc(issues.sort))
    .limit(3);
  await setUserIssues(
    build.db,
    build.user.id,
    firstThree.map((issue, index) => ({ issueId: issue.id, starred: index === 1 })),
  );
  await setUserIssues(build.db, build.other.id);
}

// A consumed avatar upload: its original under incoming/, the two renditions under avatars/, and
// the user's avatar_key on the small one.
async function insertAvatar(build: EveryKindBuild, userId: string, keys: string[]): Promise<void> {
  const upload = await insertUpload(build.db, { userId, consumedAt: build.now });
  const { small, large } = avatarKeys(userId, upload.id);
  await putObject(build.media, upload.key, FIXTURE_JPEG, { contentType: 'image/jpeg' });
  await putObject(build.media, large, FIXTURE_JPEG, { contentType: 'image/jpeg' });
  await putObject(build.media, small, FIXTURE_JPEG, { contentType: 'image/jpeg' });
  await build.db.update(users).set({ avatarKey: small }).where(eq(users.id, userId));
  keys.push(upload.key, large, small);
}

/** `uploads`: an avatar for each user, and an upload the user never attached. */
export async function everyKindUploads(build: EveryKindBuild): Promise<void> {
  await insertAvatar(build, build.user.id, build.objectKeys.user);
  await insertAvatar(build, build.other.id, build.objectKeys.other);
  const unconsumed = await insertUpload(build.db, { userId: build.user.id });
  await putObject(build.media, unconsumed.key, FIXTURE_JPEG, { contentType: 'image/jpeg' });
  build.objectKeys.user.push(unconsumed.key);
}

/** `rate_limits`: the user's email cap for today and yesterday, and the other user's for today. */
export async function everyKindRateLimits(build: EveryKindBuild): Promise<void> {
  const today = utcDay(build.now);
  const yesterday = after(today, -DAY_MS);
  await insertRateCounter(build.db, { key: `u:${build.user.id}:email:1d`, windowStart: today });
  await insertRateCounter(build.db, { key: `u:${build.user.id}:email:1d`, windowStart: yesterday });
  await insertRateCounter(build.db, { key: `u:${build.other.id}:email:1d`, windowStart: today });
}

/** `app_events`: one event for each user. */
export async function everyKindAppEvents(build: EveryKindBuild): Promise<void> {
  await insertAppEvent(build.db, { userId: build.user.id }, { now: build.now });
  await insertAppEvent(build.db, { userId: build.other.id }, { now: build.now });
}

/** `data_exports`: a ready export with its file under exports/<user id>/ for each user. */
export async function everyKindDataExports(build: EveryKindBuild): Promise<void> {
  const targets = [
    { userId: build.user.id, keys: build.objectKeys.user },
    { userId: build.other.id, keys: build.objectKeys.other },
  ];
  for (const target of targets) {
    const row = await insertDataExport(
      build.db,
      { userId: target.userId, status: 'ready' },
      { now: build.now },
    );
    if (row.objectKey === null) {
      throw new Error('A ready export has no object key.');
    }
    await putObject(build.media, row.objectKey, FIXTURE_JSON, {
      contentType: 'application/json',
    });
    target.keys.push(row.objectKey);
  }
}

/**
 * `user_districts`: two exact districts for the user, `Fixture District One` and `Fixture District
 * Two`, and one for the other user. Ids only: no point or address is stored anywhere.
 */
export async function everyKindUserDistricts(build: EveryKindBuild): Promise<void> {
  const one = await insertDistrict(build.db, { name: 'Fixture District One' });
  const two = await insertDistrict(build.db, { name: 'Fixture District Two' });
  await setUserDistricts(build.db, build.user.id, [one.id, two.id]);
  await setUserDistricts(build.db, build.other.id);
  build.civic.districtIds = [one.id, two.id];
}

/**
 * `follows`: the user and the other user each follow an office, and the other user follows the
 * user, a row the table allows before the user follow route exists.
 */
export async function everyKindFollows(build: EveryKindBuild): Promise<void> {
  const office = await insertOffice(build.db);
  const rows = [
    { followerId: build.user.id, targetType: 'office', targetId: office.id },
    { followerId: build.other.id, targetType: 'office', targetId: office.id },
    { followerId: build.other.id, targetType: 'user', targetId: build.user.id },
  ];
  for (const row of rows) {
    await insertFollow(build.db, { ...row, createdAt: build.now });
  }
  build.civic.officeId = office.id;
}

/** `bookmarks`: the user saves the followed office; the other user saves another office. */
export async function everyKindBookmarks(build: EveryKindBuild): Promise<void> {
  await insertBookmark(build.db, {
    userId: build.user.id,
    officeId: build.civic.officeId,
    createdAt: build.now,
  });
  const another = await insertOffice(build.db);
  await insertBookmark(build.db, {
    userId: build.other.id,
    officeId: another.id,
    createdAt: build.now,
  });
}

/**
 * `field_reports`: the user reports the followed office with a link, the note carrying the run
 * marker; the other user reports the office they saved.
 */
export async function everyKindFieldReports(build: EveryKindBuild): Promise<void> {
  const report = await insertFieldReport(build.db, {
    userId: build.user.id,
    officeId: build.civic.officeId,
    sourceUrl: 'https://example.test/fixture-report',
    createdAt: build.now,
  });
  const [saved] = await build.db
    .select({ officeId: bookmarks.officeId })
    .from(bookmarks)
    .where(eq(bookmarks.userId, build.other.id));
  if (saved === undefined) {
    throw new Error("The other user's bookmark is missing.");
  }
  await insertFieldReport(build.db, {
    userId: build.other.id,
    officeId: saved.officeId,
    createdAt: build.now,
  });
  build.civic.fieldReportId = report.id;
}

/** `admin_actions`: one row written in the user's name, as if the user were an admin. */
export async function everyKindAdminActions(build: EveryKindBuild): Promise<void> {
  const row = await insertAdminAction(build.db, { adminId: build.user.id, createdAt: build.now });
  build.civic.adminActionId = row.id;
}

/** `unmatched_filings`: one row the user rejected, as if the user were an admin. */
export async function everyKindUnmatchedFilings(build: EveryKindBuild): Promise<void> {
  const row = await insertUnmatchedFiling(
    build.db,
    { decidedBy: build.user.id, resolution: 'rejected', resolvedAt: build.now },
    { now: build.now },
  );
  build.civic.unmatchedFilingId = row.id;
}

/**
 * `declarations`: the user's private run for one office, with the ballot line `independent` and
 * one step done, and a public run for a second office; the other user's public run for the second
 * office.
 */
export async function everyKindDeclarations(build: EveryKindBuild): Promise<void> {
  const ctx = { now: build.now };
  const first = await insertOffice(build.db);
  const second = await insertOffice(build.db);
  const own = await insertDeclaration(
    build.db,
    {
      userId: build.user.id,
      officeId: first.id,
      ballotLine: 'independent',
      planState: { steps: { check_eligibility: { done: true, done_at: build.now.toISOString() } } },
      createdAt: build.now,
    },
    ctx,
  );
  const announced = await insertDeclaration(
    build.db,
    { userId: build.user.id, officeId: second.id, public: true, createdAt: build.now },
    ctx,
  );
  const theirs = await insertDeclaration(
    build.db,
    { userId: build.other.id, officeId: second.id, public: true, createdAt: build.now },
    ctx,
  );
  build.run.privateDeclarationId = own.id;
  build.run.publicDeclarationId = announced.id;
  build.run.otherDeclarationId = theirs.id;
  build.run.privateOfficeId = first.id;
  build.run.publicOfficeId = second.id;
}

/**
 * `notifications`: a deadline reminder to the user about the private run's office, a public
 * declaration of the other user shown to the user, and the user's public declaration shown to the
 * other user. Targets hold ids and small scalars only.
 */
export async function everyKindNotifications(build: EveryKindBuild): Promise<void> {
  const ctx = { now: build.now };
  const election = await insertElection(build.db, { officeId: build.run.privateOfficeId }, ctx);
  const track = await insertFilingTrack(build.db, { electionId: election.id }, ctx);
  const reminder = await insertNotification(
    build.db,
    {
      userId: build.user.id,
      type: 'deadline_reminder',
      target: {
        type: 'election',
        id: election.id,
        office_id: build.run.privateOfficeId,
        declaration_id: build.run.privateDeclarationId,
        days: 14,
        threshold: 14,
        closes_on: track.closesOn,
        closes_time: null,
      },
      createdAt: build.now,
    },
    ctx,
  );
  const toUser = await insertNotification(
    build.db,
    {
      userId: build.user.id,
      type: 'public_declaration',
      actorId: build.other.id,
      target: {
        type: 'declaration',
        id: build.run.otherDeclarationId,
        office_id: build.run.publicOfficeId,
      },
      createdAt: build.now,
    },
    ctx,
  );
  const toOther = await insertNotification(
    build.db,
    {
      userId: build.other.id,
      type: 'public_declaration',
      actorId: build.user.id,
      target: {
        type: 'declaration',
        id: build.run.publicDeclarationId,
        office_id: build.run.publicOfficeId,
      },
      createdAt: build.now,
    },
    ctx,
  );
  build.run.reminderId = reminder.id;
  build.run.toUserId = toUser.id;
  build.run.toOtherId = toOther.id;
}

// The iOS session of a user, which the sessions step made.
async function iosSessionOf(build: EveryKindBuild, userId: string): Promise<string> {
  const [session] = await build.db
    .select({ id: sessions.id })
    .from(sessions)
    .where(and(eq(sessions.userId, userId), eq(sessions.platform, 'ios')));
  if (session === undefined) {
    throw new Error('The scenario has no iOS session for a user.');
  }
  return session.id;
}

/** `push_tokens`: a token on the user's iOS session and one on the other user's session. */
export async function everyKindPushTokens(build: EveryKindBuild): Promise<void> {
  const ctx = { now: build.now };
  const own = await insertPushToken(
    build.db,
    { userId: build.user.id, sessionId: await iosSessionOf(build, build.user.id) },
    ctx,
  );
  const theirs = await insertPushToken(
    build.db,
    { userId: build.other.id, sessionId: await iosSessionOf(build, build.other.id) },
    ctx,
  );
  build.run.userPushToken = own.token;
  build.run.otherPushToken = theirs.token;
  build.forbidden.push(own.token, theirs.token);
}

/** `push_tickets`: a ticket for the user's reminder on the user's token; one for the other user. */
export async function everyKindPushTickets(build: EveryKindBuild): Promise<void> {
  const ctx = { now: build.now };
  const own = await insertPushTicket(
    build.db,
    { token: build.run.userPushToken, notificationId: build.run.reminderId },
    ctx,
  );
  const theirs = await insertPushTicket(
    build.db,
    { token: build.run.otherPushToken, notificationId: build.run.toOtherId },
    ctx,
  );
  build.run.userTicketId = own.id;
  build.run.otherTicketId = theirs.id;
}

/**
 * `record_reports`, `record_holds`, `record_overrides`, `record_notices`: the user's report on a
 * money row, the note carrying the run marker; and, as if the user were an admin, the other
 * user's report the user upheld, a hold the user placed and released, an override the user wrote,
 * one the user withdrew, and a notice the user sent by hand.
 */
export async function everyKindRecordReports(build: EveryKindBuild): Promise<void> {
  const ctx = { now: build.now };
  const key = (part: string): string => `fixture:every-kind-${String(build.seq)}:${part}`;
  const own = await insertRecordReport(
    build.db,
    { reporterId: build.user.id, targetKey: key('reported'), createdAt: build.now },
    ctx,
  );
  const decided = await insertRecordReport(
    build.db,
    {
      reporterId: build.other.id,
      targetKey: key('decided'),
      status: 'upheld',
      decidedAt: build.now,
      decidedBy: build.user.id,
      createdAt: build.now,
    },
    ctx,
  );
  await insertRecordHold(build.db, {
    reportId: decided.id,
    targetKey: key('decided'),
    status: 'released',
    placedByUser: build.user.id,
    releasedAt: build.now,
    releasedBy: build.user.id,
    releaseReason: 'admin',
    createdAt: build.now,
  });
  await insertRecordOverride(build.db, {
    reportId: decided.id,
    targetKey: key('decided'),
    createdBy: build.user.id,
    createdAt: build.now,
  });
  await insertRecordOverride(build.db, {
    targetKey: key('withdrawn'),
    status: 'retired',
    retiredAt: build.now,
    retireReason: 'withdrawn',
    withdrawnBy: build.user.id,
    createdAt: build.now,
  });
  await insertRecordNotice(build.db, {
    delivery: 'web_form',
    contactRef: '20261116T120000Z/1',
    sentAt: build.now,
    sentBy: build.user.id,
    createdAt: build.now,
  });
  build.civic.recordReportId = own.id;
  build.civic.decidedRecordReportId = decided.id;
}

/**
 * `person_replies`, `record_scope_rules`: the user's reply on a person's record, the text carrying
 * the run marker, and the other user's reply on another person; and, as if the user were an
 * admin, the `NC` scope rule last changed by the user.
 */
export async function everyKindPersonReplies(build: EveryKindBuild): Promise<void> {
  const person = await insertPerson(build.db);
  const own = await insertPersonReply(build.db, {
    person: { id: person.id, sourceKey: person.sourceKey },
    authorId: build.user.id,
    createdAt: build.now,
    updatedAt: build.now,
  });
  const otherPerson = await insertPerson(build.db);
  const theirs = await insertPersonReply(build.db, {
    person: { id: otherPerson.id, sourceKey: otherPerson.sourceKey },
    authorId: build.other.id,
    createdAt: build.now,
    updatedAt: build.now,
  });
  await build.db.execute(
    sql`update record_scope_rules set updated_by = ${build.user.id} where scope = 'NC'`,
  );
  build.civic.replyPersonId = person.id;
  build.civic.replyPersonSlug = person.slug;
  build.civic.replyBody = own.body;
  build.civic.otherReplyBody = theirs.body;
}

/**
 * `posts`: the other user's live post; the user's two live posts, each with a cached preview image
 * under og/post/<post id>/; and the user's live repost of the other user's post, which moves the
 * original's counters.
 */
export async function everyKindPosts(build: EveryKindBuild): Promise<void> {
  const ctx = { now: build.now };
  const theirs = await insertPost(
    build.db,
    { authorId: build.other.id, createdAt: build.now },
    ctx,
  );
  for (let n = 0; n < 2; n += 1) {
    const post = await insertPost(build.db, { authorId: build.user.id, createdAt: build.now }, ctx);
    const preview = `og/post/${post.id}/card.jpg`;
    await putObject(build.media, preview, FIXTURE_JPEG, { contentType: 'image/jpeg' });
    build.social.postIds.push(post.id);
    build.social.postObjectKeys.push(preview);
  }
  const repost = await insertRepost(
    build.db,
    { original: theirs.id, authorId: build.user.id, status: 'live', createdAt: build.now },
    ctx,
  );
  build.social.otherPostId = theirs.id;
  build.social.repostId = repost.id;
}

/** `post_media`: one photo on each of the user's posts, its objects and its upload original. */
export async function everyKindPostMedia(build: EveryKindBuild): Promise<void> {
  const ctx = { now: build.now };
  for (const postId of build.social.postIds) {
    const upload = await insertUpload(
      build.db,
      { userId: build.user.id, purpose: 'post', consumedAt: build.now },
      ctx,
    );
    await putObject(build.media, upload.key, FIXTURE_JPEG, { contentType: 'image/jpeg' });
    const media = await insertPostMedia(
      build.db,
      { postId, uploadId: upload.id, withObject: true },
      ctx,
    );
    build.objectKeys.user.push(upload.key);
    build.social.uploadIds.push(upload.id);
    build.social.postMediaIds.push(media.id);
    build.social.postObjectKeys.push(
      media.objectKey,
      ...(media.thumbKey === null ? [] : [media.thumbKey]),
    );
  }
}

/** `post_tags`: the user's first post tags an office; the other user's post tags the user. */
export async function everyKindPostTags(build: EveryKindBuild): Promise<void> {
  const office = await insertOffice(build.db);
  const [first] = build.social.postIds;
  if (first === undefined) {
    throw new Error('The scenario has no post of the user.');
  }
  await insertPostTag(build.db, { postId: first, targetType: 'office', targetId: office.id });
  await insertPostTag(build.db, {
    postId: build.social.otherPostId,
    targetType: 'user',
    targetId: build.user.id,
  });
  build.social.taggedOfficeId = office.id;
}

/** `likes`: the user likes the other user's post, which raises its counters. */
export async function everyKindLikes(build: EveryKindBuild): Promise<void> {
  await insertLike(
    build.db,
    { userId: build.user.id, postId: build.social.otherPostId, createdAt: build.now },
    { now: build.now },
  );
}

/**
 * `comments`: the user's live comment on the other user's post with the other user's live reply
 * under it, and the other user's live comment on the user's first post; each raises its counters.
 */
export async function everyKindComments(build: EveryKindBuild): Promise<void> {
  const ctx = { now: build.now };
  const own = await insertComment(
    build.db,
    { postId: build.social.otherPostId, authorId: build.user.id, createdAt: build.now },
    ctx,
  );
  const reply = await insertComment(
    build.db,
    {
      postId: build.social.otherPostId,
      authorId: build.other.id,
      parentId: own.id,
      createdAt: build.now,
    },
    ctx,
  );
  const theirs = await insertComment(
    build.db,
    { postId: build.social.postIds[0] ?? '', authorId: build.other.id, createdAt: build.now },
    ctx,
  );
  build.social.userCommentId = own.id;
  build.social.otherReplyId = reply.id;
  build.social.otherCommentId = theirs.id;
}

/** `follows` between users: the user and a third user follow each other. */
export async function everyKindUserFollows(build: EveryKindBuild): Promise<void> {
  const friend = await insertUser(build.db, {}, { now: build.now });
  await insertFollow(build.db, {
    followerId: build.user.id,
    targetType: 'user',
    targetId: friend.id,
    createdAt: build.now,
  });
  await insertFollow(build.db, {
    followerId: friend.id,
    targetType: 'user',
    targetId: build.user.id,
    createdAt: build.now,
  });
  build.social.friendId = friend.id;
}

/** `blocks`: the user and a fourth user block each other. */
export async function everyKindBlocks(build: EveryKindBuild): Promise<void> {
  const blocked = await insertUser(build.db, {}, { now: build.now });
  if (blocked.handle === null) {
    throw new Error('The user factory gave no handle.');
  }
  await insertBlock(build.db, {
    blockerId: build.user.id,
    blockedId: blocked.id,
    createdAt: build.now,
  });
  await insertBlock(build.db, {
    blockerId: blocked.id,
    blockedId: build.user.id,
    createdAt: build.now,
  });
  build.social.blockedId = blocked.id;
  build.social.blockedHandle = blocked.handle;
}

/**
 * `reports`: the user's open report on the other user's post, its note carrying the run marker,
 * and the other user's dismissed report about the user's first post, which no export of the user
 * holds. A decided report defers no deletion.
 */
export async function everyKindReports(build: EveryKindBuild): Promise<void> {
  const ctx = { now: build.now };
  const filed = await insertReport(
    build.db,
    {
      reporterId: build.user.id,
      targetType: 'post',
      targetId: build.social.otherPostId,
      createdAt: build.now,
    },
    ctx,
  );
  const note = `Fixture report about the post ${String(build.seq)}`;
  const about = await insertReport(
    build.db,
    {
      reporterId: build.other.id,
      targetType: 'post',
      targetId: build.social.postIds[0] ?? '',
      status: 'dismissed',
      note,
      createdAt: build.now,
    },
    ctx,
  );
  build.social.reportFiledId = filed.id;
  build.social.reportAboutId = about.id;
  build.social.reportAboutNote = note;
  build.forbidden.push(about.id, note);
}

/**
 * `moderation_flags`: holds on the user, their first post, its photo and their comment, and one on
 * the other user's post. No flag is exported.
 */
export async function everyKindModerationFlags(build: EveryKindBuild): Promise<void> {
  const ctx = { now: build.now };
  const targets = [
    { targetType: 'user', targetId: build.user.id },
    { targetType: 'post', targetId: build.social.postIds[0] ?? '' },
    { targetType: 'post_media', targetId: build.social.postMediaIds[0] ?? '' },
    { targetType: 'comment', targetId: build.social.userCommentId },
  ];
  for (const target of targets) {
    const flag = await insertModerationFlag(build.db, { ...target, createdAt: build.now }, ctx);
    build.social.flagIds.push(flag.id);
    build.forbidden.push(flag.id);
  }
  const theirs = await insertModerationFlag(
    build.db,
    { targetType: 'post', targetId: build.social.otherPostId, createdAt: build.now },
    ctx,
  );
  build.social.otherFlagId = theirs.id;
  build.forbidden.push(theirs.id);
}

/** `copyright_strikes`: one upheld strike against the user's second post. */
export async function everyKindCopyrightStrikes(build: EveryKindBuild): Promise<void> {
  const strike = await insertCopyrightStrike(
    build.db,
    { userId: build.user.id, postId: build.social.postIds[1] ?? null, createdAt: build.now },
    { now: build.now },
  );
  build.social.strikeId = strike.id;
  build.social.noticeRef = strike.noticeRef;
}

/**
 * The feed and learning tables: for the user a snapshot, a logged impression and its features
 * under that snapshot, a hidden item, a seen item, a feed weight and a suggestion; the other user's
 * own event, a suggestion of the user to the other user, and one of a third account to the other
 * user that survives; and a model version the user once activated as an admin. The ids and keys of the
 * rows no export holds join the forbidden values.
 */
export async function everyKindFeed(build: EveryKindBuild): Promise<void> {
  const ctx = { now: build.now };
  const snapshot = await insertFeedSnapshot(
    build.db,
    { userId: build.user.id, createdAt: build.now },
    ctx,
  );
  const event = await insertFeedEvent(
    build.db,
    { userId: build.user.id, snapshotId: snapshot.id, createdAt: build.now },
    ctx,
  );
  await insertFeedEvent(build.db, { userId: build.other.id, createdAt: build.now }, ctx);
  const feature = await insertFeedFeature(
    build.db,
    { userId: build.user.id, snapshotId: snapshot.id, createdAt: build.now },
    ctx,
  );
  const hide = await insertFeedHide(
    build.db,
    { userId: build.user.id, itemKey: officeItemKey(newId()), createdAt: build.now },
    ctx,
  );
  const seen = await insertFeedSeen(
    build.db,
    { userId: build.user.id, itemKey: officeItemKey(newId()), lastShownAt: build.now },
    ctx,
  );
  const affinity = await insertUserAffinity(
    build.db,
    { userId: build.user.id, kind: 'issue', key: 'schools', weight: 0.1 },
    ctx,
  );
  await insertSuggestion(
    build.db,
    { userId: build.user.id, targetType: 'user', targetId: build.other.id },
    ctx,
  );
  await insertSuggestion(
    build.db,
    { userId: build.other.id, targetType: 'user', targetId: build.user.id },
    ctx,
  );
  const third = await insertUser(build.db, {}, ctx);
  await insertSuggestion(
    build.db,
    { userId: build.other.id, targetType: 'user', targetId: third.id },
    ctx,
  );
  // Retired, so two scenarios in one database never hold two active versions of one name.
  const version = await insertModelVersion(build.db, {
    name: 'feed_engage',
    status: 'retired',
    activatedAt: after(build.now, -DAY_MS),
    activatedBy: build.user.id,
    retiredAt: build.now,
  });
  if (event.sessionId === null) {
    throw new Error('The feed event factory gave no session id.');
  }
  build.feed = {
    snapshotId: snapshot.id,
    sessionId: event.sessionId,
    hiddenKey: hide.itemKey,
    hiddenAt: hide.createdAt.toISOString(),
    eventKey: event.itemKey,
    featureKey: feature.itemKey,
    seenKey: seen.itemKey,
    affinity: { kind: affinity.kind, key: affinity.key, weight: affinity.weight },
    otherSuggestedId: third.id,
    modelVersionId: version.id,
  };
  build.forbidden.push(snapshot.id, event.sessionId, event.itemKey, feature.itemKey, seen.itemKey);
}

/**
 * `conversations`, `conversation_members` and `messages`: an active conversation between the user
 * and the other user with one text message from each, the user's delivered photo with its objects
 * and the other user's blocked photo whose original is still stored under the other user's
 * `incoming/` prefix (the derivative was never written); a request the user started with a third
 * user holding one text message from the user; and the other user's conversation with another user,
 * whose last message shares the user's profile. The user row's cascade removes the first two
 * conversations; the third stays. No open report is added: it would defer every deletion.
 */
export async function everyKindConversations(build: EveryKindBuild): Promise<void> {
  const active = await insertConversation(build.db, {
    users: [build.user.id, build.other.id],
    status: 'active',
  });
  await insertMessage(build.db, { conversationId: active.id, senderId: build.user.id });
  const theirs = await insertMessage(build.db, {
    conversationId: active.id,
    senderId: build.other.id,
  });
  const third = await insertUser(build.db, {}, { now: build.now });
  const request = await insertConversation(build.db, {
    users: [build.user.id, third.id],
    status: 'request',
    requestedBy: build.user.id,
  });
  await insertMessage(build.db, { conversationId: request.id, senderId: build.user.id });
  build.social.activeConversationId = active.id;
  build.social.requestConversationId = request.id;
  build.social.otherMessageId = theirs.id;

  const photo = await insertMessage(build.db, {
    conversationId: active.id,
    senderId: build.user.id,
    photo: true,
    withObjects: true,
  });
  const photoKey = photo.mediaKey ?? '';
  build.social.userPhotoMessageId = photo.id;
  build.social.userPhotoKeys = [photoKey, photoKey.replace(/1080\.jpg$/, '320.jpg')];

  const blockedUpload = await insertUpload(build.db, {
    userId: build.other.id,
    purpose: 'message',
    kind: 'photo',
    consumedAt: build.now,
  });
  await putObject(build.media, blockedUpload.key, FIXTURE_JPEG, { contentType: 'image/jpeg' });
  const blocked = await insertMessage(build.db, {
    conversationId: active.id,
    senderId: build.other.id,
    photo: true,
    status: 'blocked',
    uploadId: blockedUpload.id,
  });
  build.social.otherBlockedMessageId = blocked.id;
  build.social.otherBlockedUploadId = blockedUpload.id;
  build.social.otherBlockedOriginalKey = blockedUpload.key;

  const fourth = await insertUser(build.db, {}, { now: build.now });
  const shared = await insertConversation(build.db, {
    users: [build.other.id, fourth.id],
    status: 'active',
  });
  const earlier = await insertMessage(build.db, {
    conversationId: shared.id,
    senderId: fourth.id,
  });
  const card = await insertMessage(build.db, {
    conversationId: shared.id,
    senderId: build.other.id,
    shared: { type: 'user', id: build.user.id },
  });
  build.social.sharedCardConversationId = shared.id;
  build.social.sharedCardThirdUserId = fourth.id;
  build.social.sharedCardEarlierMessageId = earlier.id;
  build.social.sharedCardMessageId = card.id;
}

/**
 * `claims`, `help_offers`, `person_merges` and the claimed profile (02 section 10.1 step 5): a
 * pending claim on one person and an approved claim on the person the user owns, whose website,
 * Donate link and photo (with its object) the user set and whose Volunteer link an admin set; an
 * offer of help from the user to a third user and one from the other user to the user; and a merge
 * whose moved followers list the user.
 */
export async function everyKindCandidates(build: EveryKindBuild): Promise<void> {
  const { db, now, user } = build;
  const at = now.toISOString();
  const adminId = newId();
  const ownerEntry = (value: string | number | null, suppressed = false) => ({
    value,
    suppressed,
    by: user.id,
    role: 'owner',
    at,
  });
  const upload = await insertUpload(db, {
    userId: user.id,
    purpose: 'person_photo',
    kind: 'photo',
    consumedAt: now,
    objectDeletedAt: now,
  });
  const personId = newId();
  const photoKey = `people/${personId}/${upload.id}/320.jpg`;
  const website = `https://campaign-${String(build.seq)}.example.test`;
  const donateUrl = `https://campaign-${String(build.seq)}.example.test/donate`;
  const volunteerUrl = `https://campaign-${String(build.seq)}.example.test/volunteer`;
  const person = await insertPerson(db, {
    id: personId,
    claimedBy: user.id,
    website,
    donateUrl,
    volunteerUrl,
    photoKey,
    photoWidth: 320,
    photoHeight: 400,
    photoCredit: null,
    photoLicense: null,
    photoSourceUrl: null,
    pendingLinks: { website: `${website}/new` },
    overrides: {
      website: ownerEntry(website),
      donate_url: ownerEntry(donateUrl),
      volunteer_url: { value: volunteerUrl, suppressed: false, by: adminId, role: 'admin', at },
      photo_key: ownerEntry(photoKey),
      photo_width: ownerEntry(320),
      photo_height: ownerEntry(400),
      photo_credit: ownerEntry(null, true),
      photo_license: ownerEntry(null, true),
      photo_source_url: ownerEntry(null, true),
    },
  });
  await putObject(build.media, photoKey, FIXTURE_JPEG, { contentType: 'image/jpeg' });
  const approved = await insertClaim(db, {
    userId: user.id,
    personId: person.id,
    status: 'approved',
    decidedAt: now,
    website,
  });
  const pending = await insertClaim(db, { userId: user.id });

  const helped = await insertUser(db, {}, { now });
  await insertHelpOffer(db, { userId: user.id, candidateUserId: helped.id });
  await insertHelpOffer(db, { userId: build.other.id, candidateUserId: user.id });

  const otherFollowerId = newId();
  const merge = await insertPersonMerge(db, {
    moved: {
      candidacy_ids: [],
      officeholder_ids: [],
      aliases: [],
      follower_ids: [user.id, otherFollowerId],
      both_follower_ids: [user.id],
      tag_post_ids: [],
      claim_id: null,
    },
  });

  build.candidate.personId = person.id;
  build.candidate.personSlug = person.slug;
  build.candidate.pendingClaimId = pending.id;
  build.candidate.approvedClaimId = approved.id;
  build.candidate.ownerWebsite = website;
  build.candidate.ownerDonateUrl = donateUrl;
  build.candidate.adminVolunteerUrl = volunteerUrl;
  build.candidate.photoUploadId = upload.id;
  build.candidate.photoKeys = [photoKey];
  build.candidate.helpedId = helped.id;
  build.candidate.helpedHandle = helped.handle ?? '';
  build.candidate.mergeId = merge.id;
  build.candidate.mergeOtherFollowerId = otherFollowerId;
}

/** `restore_credentials`: a key of one phone session of the user and one of the other user's. */
export async function everyKindRestoreCredentials(build: EveryKindBuild): Promise<void> {
  for (const userId of [build.user.id, build.other.id]) {
    const key = await insertRestoreCredential(build.db, {
      sessionId: await iosSessionOf(build, userId),
    });
    build.forbidden.push(key.credentialId, Buffer.from(key.publicKey).toString('base64url'));
  }
}

/** `passkeys`: one of the user, with which a session was made, one they removed, and one of the other user. */
export async function everyKindPasskeys(build: EveryKindBuild): Promise<void> {
  const { db, now, user, other } = build;
  for (const [userId, removedAt] of [
    [user.id, null],
    [user.id, now],
    [other.id, null],
  ] as const) {
    const key = await insertPasskey(db, { userId, removedAt });
    build.forbidden.push(
      Buffer.from(key.userHandle).toString('base64url'),
      Buffer.from(key.publicKey).toString('base64url'),
    );
    if (removedAt === null) {
      await db
        .update(sessions)
        .set({ passkeyCredentialId: key.credentialId, passkeyProvedAt: now })
        .where(eq(sessions.id, await iosSessionOf(build, userId)));
    }
  }
}

/** `waiting_ways_in`: a passkey the user asked for, and an address the other user did. */
export async function everyKindWaitingWaysIn(build: EveryKindBuild): Promise<void> {
  const { db, now, user, other, forbidden } = build;
  const startsAt = new Date(now.getTime() + WAY_IN_WAIT_MS);
  const own = await insertWaitingWayIn(db, { userId: user.id, startsAt });
  for (const bytes of [own.userHandle, own.publicKey]) {
    forbidden.push(Buffer.from(bytes ?? []).toString('base64url'));
  }
  const email = `waiting-${other.handle ?? other.id}@example.test`;
  await insertWaitingWayIn(db, { userId: other.id, email, startsAt });
  forbidden.push(email);
}

/**
 * The rooms: the user and the other user are in the discussion of the followed office, the user has
 * left another one and waits for a third, was read-only once in the first, and each has invited the
 * other to a group of theirs; the other user is in the user's too. Both wrote in the discussion, and
 * the user in their group. The user, as an admin, started a fill-in and lifted a sanction.
 */
export async function everyKindRooms(build: EveryKindBuild): Promise<void> {
  const { db, now, user, other } = build;
  const [discussion, leftOne, groupA, groupB] = [newId(), newId(), newId(), newId()];
  const day = 24 * 60 * 60 * 1000;
  await db.insert(rooms).values([
    {
      id: discussion,
      kind: 'discussion',
      subjectKind: 'office',
      subjectId: build.civic.officeId,
    },
    { id: leftOne, kind: 'discussion', subjectKind: 'person', subjectId: newId() },
  ]);
  await db.transaction(async (tx) => {
    await insertGroupRoom(tx, { roomId: groupA, name: 'Fixture group one', now });
    await insertGroupRoom(tx, { roomId: groupB, name: 'Fixture group two', now });
  });
  await db.insert(roomSeats).values([
    { roomId: discussion, memberLimit: 10, activeCount: 2 },
    { roomId: leftOne, memberLimit: 10, activeCount: 0 },
    { roomId: groupA, memberLimit: 10, activeCount: 2 },
    { roomId: groupB, memberLimit: 10, activeCount: 1 },
  ]);
  const member = { joinedAt: now, roleSince: now };
  await db.insert(roomMembers).values([
    { ...member, roomId: discussion, userId: user.id, entry: 'follow' },
    { ...member, roomId: discussion, userId: other.id, entry: 'discuss' },
    {
      ...member,
      roomId: leftOne,
      userId: user.id,
      entry: 'discuss',
      status: 'left',
      endedAt: now,
    },
    { ...member, roomId: groupA, userId: user.id, entry: 'created', role: 'owner' },
    { ...member, roomId: groupA, userId: other.id, entry: 'invite' },
    { ...member, roomId: groupB, userId: other.id, entry: 'created', role: 'owner' },
  ]);
  const invitation = { status: 'pending', silent: false, now } as const;
  const expiresAt = new Date(now.getTime() + 30 * day);
  await db.transaction(async (tx) => {
    for (const [roomId, inviter, invitee] of [
      [groupA, user, other],
      [groupB, other, user],
    ] as const) {
      await insertInvitation(tx, {
        ...invitation,
        id: newId(),
        roomId,
        inviterId: inviter.id,
        inviteeId: invitee.id,
        expiresAt,
      });
    }
  });
  const wrote = { createdAt: now };
  const theirs = await insertRoomMessageRow(db, {
    ...wrote,
    roomId: discussion,
    senderId: other.id,
    body: 'Fixture words of the other one',
  });
  const mine = { ...wrote, senderId: user.id };
  const answer = await insertRoomMessageRow(db, {
    ...mine,
    roomId: discussion,
    replyToId: theirs.id,
  });
  const takenBack = await insertRoomMessageRow(db, {
    ...mine,
    roomId: discussion,
    body: 'Fixture words taken back',
    deletedAt: now,
    removedBy: 'author',
  });
  const inGroup = await insertRoomMessageRow(db, { ...mine, roomId: groupA });
  build.forbidden.push(theirs.id, theirs.body ?? theirs.id, takenBack.id, takenBack.body ?? '');
  build.rooms = {
    discussionId: discussion,
    groupId: groupA,
    answerId: answer.id,
    takenBackId: takenBack.id,
    groupMessageId: inGroup.id,
    otherMessageId: theirs.id,
  };
  await db.insert(roomJoinIntents).values({
    userId: user.id,
    subjectKind: 'office',
    subjectId: newId(),
    source: 'follow',
    nextAt: now,
    createdAt: now,
  });
  const sanction = { roomId: discussion, kind: 'read_only', reason: 'spam', liftedAt: now };
  await db.insert(roomSanctions).values([
    { ...sanction, id: newId(), userId: user.id },
    { ...sanction, id: newId(), userId: other.id, createdBy: user.id, liftedBy: user.id },
  ]);
  await db.insert(roomBackfills).values({
    id: newId(),
    mode: 'dry',
    status: 'done',
    startedBy: user.id,
    finishedAt: now,
  });
}

/** Two people with a device each: the chat between them, the own one of each, and what is on its way. */
export async function everyKindProtected(build: EveryKindBuild): Promise<void> {
  const { db, now, user, other } = build;
  const later = new Date(now.getTime() + 600_000);
  const devices: string[] = [];
  for (const { id: userId } of [user, other]) {
    const device = await insertChatDevice(db, { userId, now });
    devices.push(device);
    await insertChatQueue(db, {
      of: { accountId: userId },
      devices: [{ id: device, fetched: 0 }],
      texts: 0,
      now,
    });
    const session = { sessionId: newId(), accountId: userId, expiresAt: later };
    await db.insert(chatDeviceProofs).values({ ...session, value: randomBytes(32) });
    await db.insert(chatPairings).values({ ...session, id: newId(), offer: randomBytes(32) });
  }
  const between = await insertChatQueue(db, {
    of: { conversationId: build.social.activeConversationId },
    devices: devices.map((id) => ({ id, fetched: 0 })),
    texts: 1,
    now,
  });
  await db
    .insert(chatPeople)
    .values([user, other].map(({ id: accountId }) => ({ queueId: between.id, accountId })));
  await db.insert(chatInvitations).values({
    queueId: between.id,
    place: 1,
    welcome: randomBytes(32),
    roster: randomBytes(32),
    tree: [randomBytes(48)],
  });
  await db.insert(chatWelcomes).values(
    devices.map((deviceId) => ({
      queueId: between.id,
      place: 1,
      deviceId,
      secrets: randomBytes(32),
    })),
  );
  await db.insert(chatSealedFiles).values(
    [user, other].map(({ id: accountId }) => ({
      id: newId(),
      accountId,
      objectKey: `sealed/${newId()}`,
      sealedBytes: 10,
    })),
  );
}

/** The steps after `users`, in table order. */
export const EVERY_KIND_STEPS: readonly ((build: EveryKindBuild) => Promise<void>)[] = [
  everyKindAuthIdentities,
  everyKindEmailCodes,
  everyKindAuthChallenges,
  everyKindSessions,
  everyKindUserConsents,
  everyKindUserIssues,
  everyKindUploads,
  everyKindRateLimits,
  everyKindAppEvents,
  everyKindDataExports,
  everyKindUserDistricts,
  everyKindFollows,
  everyKindBookmarks,
  everyKindFieldReports,
  everyKindAdminActions,
  everyKindUnmatchedFilings,
  everyKindDeclarations,
  everyKindNotifications,
  everyKindPushTokens,
  everyKindPushTickets,
  everyKindRecordReports,
  everyKindPersonReplies,
  everyKindPosts,
  everyKindPostMedia,
  everyKindPostTags,
  everyKindLikes,
  everyKindComments,
  everyKindUserFollows,
  everyKindBlocks,
  everyKindReports,
  everyKindModerationFlags,
  everyKindCopyrightStrikes,
  everyKindFeed,
  everyKindConversations,
  everyKindCandidates,
  everyKindRestoreCredentials,
  everyKindPasskeys,
  everyKindWaitingWaysIn,
  everyKindRooms,
  everyKindProtected,
];

/**
 * Gives one user a row of every kind of owned data that exists, and a second user rows of their
 * own. One step function per table. With `suspended` the user is last suspended for spam.
 */
export async function insertEveryKind(
  db: Db,
  media: Bucket,
  keys: KeyRing,
  now: Date,
  options: EveryKindOptions = {},
): Promise<EveryKind> {
  const build = await everyKindUsers(db, media, keys, now, options);
  for (const step of EVERY_KIND_STEPS) {
    await step(build);
  }
  if (options.suspended === true) {
    await db
      .update(users)
      .set({ status: 'suspended', suspendedAt: now, suspendedReason: 'spam' })
      .where(eq(users.id, build.user.id));
  }
  return {
    user: { id: build.user.id, email: build.user.email, handle: build.user.handle },
    other: { id: build.other.id },
    apple: { ...build.apple },
    forbidden: [...build.forbidden],
    objectKeys: { user: [...build.objectKeys.user], other: [...build.objectKeys.other] },
    civic: { ...build.civic, districtIds: [...build.civic.districtIds] },
    run: { ...build.run },
    social: {
      ...build.social,
      postIds: [...build.social.postIds],
      postMediaIds: [...build.social.postMediaIds],
      uploadIds: [...build.social.uploadIds],
      postObjectKeys: [...build.social.postObjectKeys],
      flagIds: [...build.social.flagIds],
      userPhotoKeys: [...build.social.userPhotoKeys],
    },
    feed: { ...build.feed, affinity: { ...build.feed.affinity } },
    candidate: { ...build.candidate, photoKeys: [...build.candidate.photoKeys] },
    rooms: { ...build.rooms },
  };
}
