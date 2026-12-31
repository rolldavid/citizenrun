import { randomUUID } from 'node:crypto';
import {
  bookmarks,
  chatCopyKeys,
  chatCopyPieces,
  chatEnvelopes,
  chatPairings,
  declarations,
  enterDiscussion,
  issues,
  notifications,
  offices,
  pushTokens,
  roomMembers,
  roomMessages,
  roomSeats,
  rooms,
  sessions,
  userDistricts,
  users,
} from '@citizenrun/db';
import {
  insertBookmark,
  insertChatCopy,
  insertChatDevice,
  insertChatQueue,
  insertComment,
  insertConsents,
  insertConversation,
  insertDataExport,
  insertDeclaration,
  insertDistrict,
  insertMessage,
  insertMoneySurfaceFixture,
  insertNotification,
  insertRecordSurfaceFixture,
  insertOffice,
  insertOfficeholder,
  insertPerson,
  insertPost,
  insertPostMedia,
  insertPostTag,
  insertPushToken,
  insertUser,
  insertUserAffinity,
  registerScanValue,
  setUserDistricts,
  setUserIssues,
} from '@citizenrun/db/testing';
import type { MoneySurfaceFixture, RecordSurfaceFixture } from '@citizenrun/db/testing';
import { newId } from '@citizenrun/shared';
import { randomToken, sha256Hex } from '@citizenrun/shared/crypto';
import { marker } from '@citizenrun/shared/testing';
import { and, asc, eq, sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { buildOpenApiDocument } from '../openapi.ts';
import { calendarTokenHash } from '../services/calendar/calendar-token.ts';
import { resetRecordContextCache } from '../services/records/context.ts';
import { insertBallotShape } from '../services/run/__fixtures__/ballot-shapes.fixtures.ts';
import { createTestApp } from '../testing/app.ts';
import type { TestApp } from '../testing/app.ts';
import { signIn, signInAdmin } from '../testing/auth.ts';
import { insertIdentity, insertSession } from '../testing/factories.ts';
import type { TestAuth } from '../testing/request.ts';

// TEST-privacy-markers: a user with a marker in every private column that exists so far is read
// through every GET operation of the document, logged out and by a second user; no body holds it.
// The operations come from the document, so a later route is covered by adding nothing.

/** What B's device is told of the protected chat, the pairing and the message of others. */
const SEALED_ANSWERS: Readonly<Record<string, number>> = {
  getChatPairing: 404,
  listChatQueues: 200,
  getChatInvitation: 404,
  listChatPeople: 404,
  getMessageState: 200,
  getChatCopy: 200,
  listChatCopyKeys: 404,
  listChatCopyFronts: 404,
  listChatCopyPieces: 404,
};

/**
 * One call of an operation. `reads` names a body that may hold some of A's values by design:
 * `publicRunner`, a list of A's public declaration, which shows A's user id; `ownFeed`, A's own
 * calendar feed reached with A's link, which holds A's declaration ids in its `UID` lines;
 * `publicAuthor`, A's public profile or A's live post, comment or reply, which show A's user id.
 */
type CallParameters = {
  path?: Record<string, string>;
  query: Record<string, string>;
  reads?: 'publicRunner' | 'ownFeed' | 'publicAuthor';
};

/** Operations whose parameters the fixtures cannot fill, with the calls they are made with. */
function explicitParameters(
  target: Target,
  money: MoneySurfaceFixture,
  record: RecordSurfaceFixture,
): Readonly<Record<string, readonly CallParameters[]>> {
  const moneyPersonId = money.personIds[0] ?? '';
  const holder = { id: record.holderId };
  return {
    checkHandle: [{ query: { handle: 'fixture_b' } }],
    // The office A saved and runs for privately, and the office A runs for publicly.
    getOffice: [
      { path: { idOrSlug: target.officeSlug }, query: {} },
      { path: { idOrSlug: target.publicOfficeSlug }, query: {}, reads: 'publicRunner' },
    ],
    listOfficeCandidates: [{ path: { id: target.officeId }, query: {} }],
    listOfficePastHolders: [{ path: { id: target.officeId }, query: {} }],
    listOfficeDeclarations: [
      { path: { id: target.officeId }, query: {} },
      { path: { id: target.publicOfficeId }, query: {}, reads: 'publicRunner' },
    ],
    // A's declarations, private and public, asked for by someone who is not A.
    getDeclaration: declarationCalls(target),
    listDeclarationForms: declarationCalls(target),
    getDeclarationCalendar: declarationCalls(target),
    // A logged-out caller holding A's feed link.
    getCalendarFeed: [{ path: { file: `${target.feedToken}.ics` }, query: {}, reads: 'ownFeed' }],
    listMyDeclarations: [{ query: {} }, { query: { status: 'all' } }],
    listMyBookmarks: [{ query: {} }],
    // The default list, and the nation's, which holds the office A saved.
    listOffices: [{ query: {} }, { query: { scope: 'nation' } }],
    // The public district of the office A saved.
    getMapPlace: [{ path: { districtId: target.officeDistrictId }, query: {} }],
    // The holder of the office A saved.
    getPerson: [{ path: { idOrSlug: target.personSlug }, query: {} }],
    // A name search that reaches the factory's county and its offices.
    search: [{ query: { q: 'fixture county' } }],
    listExplore: [{ query: {} }],
    getLanding: [{ query: {} }],
    // B's own Activity, beside A's notifications about A's private declaration.
    listNotifications: [{ query: {} }],
    // B's own offers of help, received and made.
    listHelpOffers: [{ query: {} }, { query: { direction: 'made' } }],
    // The money fixture's person, committee and change log, whose report holds the marker in
    // its note.
    getPersonMoney: [
      { path: { id: moneyPersonId }, query: {} },
      { path: { id: moneyPersonId }, query: { cycle: '2026' } },
    ],
    listPersonMoneyRows: [
      {
        path: { id: moneyPersonId },
        query: { cycle: '2026', channel: 'direct', recipientKind: 'campaign' },
      },
    ],
    getCommittee: [{ path: { fecId: money.fecId }, query: {} }],
    listCorrections: [{ query: {} }],
    // The record fixture's officeholder, issue, measure and topic (records and topic lines on).
    getPersonRecord: [{ path: holder, query: {} }],
    listPersonRecordVotes: [{ path: { ...holder, issueId: record.issueId }, query: {} }],
    listPersonVotes: [{ path: holder, query: {} }],
    getMeasure: [{ path: { idOrSlug: record.measureSlug }, query: {} }],
    getRubric: [{ query: {} }],
    getRecordCoverage: [{ query: {} }, { query: { scope: 'US' } }],
    listPersonQuotes: [
      { path: holder, query: {} },
      { path: holder, query: { issueId: record.issueId } },
    ],
    // The record fixture's officeholder (disclosures_on stays off: the read answers 404).
    getPersonDocuments: [{ path: holder, query: {} }],
    // The record fixture's officeholder: committee seats and attendance.
    getPersonService: [{ path: holder, query: {} }],
    // The record fixture's officeholder: the issue lens, every issue and the fixture's issue.
    getPersonIssueLens: [
      { path: holder, query: {} },
      { path: holder, query: { issueIds: record.issueId } },
    ],
    // The record fixture's officeholder, and the office A saved.
    listPersonExecutiveActions: [{ path: holder, query: {} }],
    listOfficeExecutiveActions: [{ path: { id: target.officeId }, query: {} }],
    getTopicMoneyList: [{ path: { issueId: record.issueId }, query: {} }],
    // A's profile, A's lists, A's post with its comment and reply, and the office and person A's
    // post tags.
    getUser: [{ path: { handle: target.handle }, query: {}, reads: 'publicAuthor' }],
    listUserPosts: [{ path: { handle: target.handle }, query: {}, reads: 'publicAuthor' }],
    listUserFollowers: [{ path: { handle: target.handle }, query: {} }],
    listUserFollowing: [{ path: { handle: target.handle }, query: {} }],
    listMyBlocks: [{ query: {} }],
    getPost: [{ path: { id: target.postId }, query: {}, reads: 'publicAuthor' }],
    listComments: [{ path: { id: target.postId }, query: {}, reads: 'publicAuthor' }],
    listReplies: [{ path: { id: target.commentId }, query: {}, reads: 'publicAuthor' }],
    listOfficePosts: [{ path: { id: target.publicOfficeId }, query: {}, reads: 'publicAuthor' }],
    // The card of the office A saved, and of the record fixture's officeholder.
    previewShare: [
      { query: { type: 'office', key: target.officeId } },
      { query: { type: 'person', key: record.holderId } },
    ],
    listPersonPosts: [{ path: { id: target.personId }, query: {}, reads: 'publicAuthor' }],
    // A's conversation with a second user, whose message holds the marker, read by others; B's
    // own boxes; and B's lookup of A.
    listConversations: [{ query: {} }, { query: { box: 'requests' } }],
    getConversation: [{ path: { id: target.conversationId }, query: {} }],
    listMessages: [{ path: { id: target.conversationId }, query: {} }],
    // The protected chat of the same two, which B's device is not in.
    getChatPairing: [{ path: { id: target.pairingId }, query: {} }],
    listChatQueues: [{ query: {} }],
    getChatInvitation: [{ path: { id: target.queueId }, query: { place: '1' } }],
    listChatPeople: [{ path: { id: target.queueId }, query: {} }],
    getMessageState: [{ path: { id: target.sealedMessageId }, query: {} }],
    // A's own copy of the chats, which B asks for by its id.
    ...Object.fromEntries(
      ['listChatCopyKeys', 'listChatCopyFronts', 'listChatCopyPieces'].map((operation) => [
        operation,
        [{ query: { copy: target.copyId, before: '9' } }],
      ]),
    ),
    readChatLogState: [{ query: {} }],
    followChatLog: [{ query: { from: '0', to: '1' } }],
    readOwnChatLog: [{ query: { account: '0', handle: '0' } }],
    lookupConversation: [{ path: { userId: target.userId }, query: {} }],
    // The discussion of the office A saved, which A is in, and A's own group.
    getDiscussion: [{ path: { kind: 'office', id: target.officeId }, query: {} }],
    getRoom: [
      { path: { id: target.discussionId }, query: {} },
      { path: { id: target.groupId }, query: {} },
    ],
    // What is written in them and who is in the group; B is in neither.
    ...Object.fromEntries(
      ['listRoomMessages', 'listGroupMembers', 'listSentInvitations'].map((operation) => [
        operation,
        [target.discussionId, target.groupId].map((id) => ({ path: { id }, query: {} })),
      ]),
    ),
    listRoomChanges: [target.discussionId, target.groupId].map((id) => ({
      path: { id },
      query: { after: '0' },
    })),
    // B's own chats and invitations.
    listChats: [{ query: {} }],
    getChatsUnread: [{ query: {} }],
    listInvitations: [{ query: {} }],
    // B's own feed: its first page, built from B's follows and places.
    getFeed: [{ query: {} }],
    // B's own suggestions, the right column's three and the longest list.
    listSuggestions: [{ query: {} }, { query: { limit: '30' } }],
  };
}

/** A call with each of A's declaration ids. */
function declarationCalls(target: Target): CallParameters[] {
  return [target.privateDeclarationId, target.linedDeclarationId, target.publicDeclarationId].map(
    (id) => ({
      path: { id },
      query: {},
    }),
  );
}

/** The document's path with each `{name}` replaced by its explicit value. */
function filledPath(path: string, values: Record<string, string> = {}): string {
  return path.replaceAll(/\{(.+?)\}/g, (whole, name: string) => values[name] ?? whole);
}

// An instant that appears nowhere else: target user A's age record.
const AGE_CHECKED_AT = '1999-01-02T03:04:05.678Z';
// Another such instant: when A's districts went stale.
const DISTRICTS_STALE_AT = '1999-02-03T04:05:06.789Z';
// What a response would say if it told another viewer that A saved an office.
const BOOKMARKED = '"bookmarked":true';
// What a response would say if it told another viewer that A runs for an office.
const RUNNING = '"running":true';
// The keys of a declaration that only its owner is shown (INV-06), as a body holds them.
const OWNER_ONLY_KEYS = ['"ballotline"', '"planstate"', '"nameinalerts"'];
// The one GET whose body names every schema property: the document itself.
const DOCUMENT_OPERATION = 'getOpenApiDocument';
// A's petition count, stored in plan_state.
const PETITION_COLLECTED = 7;
// The 0-based `sort` positions of the two users' issue picks; A stars the last of its three.
const A_PICK_POSITIONS = [16, 17, 18] as const;
const A_STARRED_POSITION = 18;
const B_PICK_POSITIONS = [0, 1, 2] as const;
const IOS = 'ios/1.4.0';
// The money and correction reads, each called on the money fixture (Funding on).
const MONEY_OPERATIONS: readonly string[] = [
  'getPersonMoney',
  'listPersonMoneyRows',
  'getCommittee',
  'getMoneyMethod',
  'listCorrections',
];
// The record reads, each called on the record fixture (records and topic lines on).
const RECORD_OPERATIONS: readonly string[] = [
  'getPersonRecord',
  'listPersonRecordVotes',
  'listPersonVotes',
  'getMeasure',
  'getRubric',
  'getRecordCoverage',
  'listPersonQuotes',
  'getTopicMoneyList',
];
// The operations that read one declaration by its id.
const DECLARATION_OPERATIONS: readonly string[] = [
  'getDeclaration',
  'listDeclarationForms',
  'getDeclarationCalendar',
];

type GetOperation = {
  path: string;
  operationId: string;
  hasParameters: boolean;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Every GET operation of the document, and whether it takes a path or query parameter. */
function getOperations(): GetOperation[] {
  const paths = buildOpenApiDocument()['paths'];
  if (!isRecord(paths)) {
    throw new Error('The document has no paths.');
  }
  const found: GetOperation[] = [];
  for (const [path, item] of Object.entries(paths)) {
    const operation = isRecord(item) ? item['get'] : undefined;
    if (!isRecord(operation)) {
      continue;
    }
    const operationId = operation['operationId'];
    if (typeof operationId !== 'string') {
      throw new Error(`GET ${path} has no operation id.`);
    }
    const parameters = operation['parameters'];
    const hasParameters =
      path.includes('{') ||
      (Array.isArray(parameters) &&
        parameters.some((parameter) => isRecord(parameter) && parameter['in'] === 'query'));
    found.push({ path, operationId, hasParameters });
  }
  return found;
}

// A value's base64 forms, one per byte alignment of the value inside the encoded text.
function base64Forms(value: string): string[] {
  const bytes = Buffer.from(value, 'utf8');
  return [0, 1, 2].map((offset) => {
    const shifted = Buffer.concat([Buffer.alloc(offset), bytes]);
    const encoded = shifted.toString('base64');
    const skipGroups = offset === 0 ? 0 : 1;
    const wholeGroups = Math.floor(shifted.length / 3) - skipGroups;
    return encoded.slice(skipGroups * 4, (skipGroups + wholeGroups) * 4);
  });
}

type Target = {
  userId: string;
  handle: string;
  picks: { issueId: string; starred: boolean }[];
  districtIds: string[];
  officeId: string;
  officeDistrictId: string;
  officeSlug: string;
  personId: string;
  personSlug: string;
  postId: string;
  commentId: string;
  privateDeclarationId: string;
  linedDeclarationId: string;
  publicDeclarationId: string;
  publicOfficeId: string;
  publicOfficeSlug: string;
  feedToken: string;
  conversationId: string;
  queueId: string;
  sealedMessageId: string;
  pairingId: string;
  copyId: string;
  discussionId: string;
  groupId: string;
};

/** Target user A, with the marker in every private column of an account. */
async function insertTarget(testApp: TestApp, issueIds: readonly string[]): Promise<Target> {
  const { db } = testApp.deps;
  const value = marker();
  // The factory's email is `test_<seq>.<marker>@example.test`.
  const user = await insertUser(db, {
    ageCheckedAt: new Date(AGE_CHECKED_AT),
    locationPrecision: 'exact',
    districtsStaleAt: new Date(DISTRICTS_STALE_AT),
  });
  expect(user.email).toContain(value);
  await insertIdentity(db, {
    userId: user.id,
    provider: 'google',
    subject: `sub-${value}`,
    email: `g.${value}@example.test`,
    emailVerified: true,
  });
  await insertIdentity(db, {
    userId: user.id,
    provider: 'apple',
    subject: `apple-${value}`,
    email: null,
    clientId: 'fixture.client',
    refreshTokenEnc: new Uint8Array(Buffer.from(value, 'utf8')),
  });
  const version = `v-${value}`;
  await insertConsents(db, user.id, {
    terms: version,
    content_policy: version,
    privacy_policy: version,
  });
  const picks = A_PICK_POSITIONS.map((position) => ({
    issueId: issueIds[position] ?? '',
    starred: position === A_STARRED_POSITION,
  }));
  await setUserIssues(db, user.id, picks);
  await insertDataExport(db, { userId: user.id, status: 'ready' });
  // Two exact districts made for A alone, which no office uses, so no public response may name
  // them; their names carry the marker. Only their ids are stored for A.
  const districts = [
    await insertDistrict(db, { name: `Fixture District ${value} 1` }),
    await insertDistrict(db, { name: `Fixture District ${value} 2` }),
  ];
  const districtIds = districts.map((district) => district.id);
  await setUserDistricts(db, user.id, districtIds);
  // The office is public and carries no marker; only the fact that A saved it is private. It has an
  // election and filing tracks, so A's feed holds events for it.
  const shape = await insertBallotShape(db, 'NONPARTISAN_WITH_INCUMBENT', testApp.deps.clock);
  const [office] = await db
    .select({ id: offices.id, slug: offices.slug, districtId: offices.districtId })
    .from(offices)
    .where(eq(offices.id, shape.officeId));
  if (office === undefined) {
    throw new Error('The shape wrote no office.');
  }
  await insertBookmark(db, { userId: user.id, officeId: office.id });
  const holder = await insertPerson(db);
  await insertOfficeholder(db, { personId: holder.id, officeId: office.id });
  // A runs privately for that office and publicly for another, with the marker in the ballot line
  // and in plan_state.
  const doneAt = new Date().toISOString();
  const planState = {
    steps: { [value.toLowerCase()]: { done: true, done_at: doneAt } },
    petition: { collected: PETITION_COLLECTED, updated_at: doneAt },
  };
  const privateDeclaration = await insertDeclaration(db, {
    userId: user.id,
    officeId: office.id,
    planState,
    nameInAlerts: true,
  });
  // A second private declaration, on an office of its own, with the marker in its ballot line and
  // its name kept out of alerts.
  const linedOffice = await insertOffice(db);
  const linedDeclaration = await insertDeclaration(db, {
    userId: user.id,
    officeId: linedOffice.id,
    ballotLine: `party:${value.toLowerCase()}`,
    planState,
    nameInAlerts: false,
  });
  const publicOffice = await insertOffice(db);
  const publicDeclaration = await insertDeclaration(db, {
    userId: user.id,
    officeId: publicOffice.id,
    public: true,
    ballotLine: `party:${value.toLowerCase()}`,
    planState,
    nameInAlerts: true,
  });
  // A's calendar feed: only the hash is stored; the token is a credential the scan looks for.
  const feedToken = randomToken();
  registerScanValue(feedToken);
  await db
    .update(users)
    .set({ calendarTokenHash: calendarTokenHash(feedToken) })
    .where(eq(users.id, user.id));
  // A's notification settings: a key named by the marker, which no route writes, beside a real
  // setting.
  await db.execute(
    sql`update users set notification_settings = jsonb_build_object(
          ${value}::text, jsonb_build_object('push', true),
          'deadline_reminder', jsonb_build_object('push', true, 'email', true))
        where id = ${user.id}::uuid`,
  );
  // A's phone: an Expo push token carrying the marker.
  await insertPushToken(db, { userId: user.id, token: `ExponentPushToken[${value}]` });
  // A's live post, older than Explore's 14 days, tagging the public office and the holder, with a
  // comment of A's and A's reply to it. None of their text holds the marker.
  const postedAt = new Date(Date.now() - 20 * 24 * 60 * 60 * 1000);
  const post = await insertPost(db, {
    authorId: user.id,
    caption: 'Fixture post by A.',
    createdAt: postedAt,
  });
  await insertPostMedia(db, { postId: post.id, createdAt: postedAt });
  await insertPostTag(db, { postId: post.id, targetType: 'office', targetId: publicOffice.id });
  await insertPostTag(db, { postId: post.id, targetType: 'person', targetId: holder.id });
  const comment = await insertComment(db, {
    postId: post.id,
    authorId: user.id,
    body: 'Fixture comment by A.',
  });
  await insertComment(db, {
    postId: post.id,
    authorId: user.id,
    parentId: comment.id,
    body: 'Fixture reply by A.',
  });
  // A's own reminder about the office A runs for privately, which names the private declaration.
  await insertNotification(db, {
    userId: user.id,
    type: 'deadline_reminder',
    target: {
      type: 'election',
      id: Object.values(shape.elections)[0] ?? office.id,
      office_id: office.id,
      declaration_id: privateDeclaration.id,
      days: 14,
      threshold: 14,
      closes_on: '2027-04-01',
      closes_time: null,
    },
  });
  // A's affinity weights, with the marker in a key.
  await insertUserAffinity(db, { userId: user.id, kind: 'issue', key: value, weight: 0.3 });
  // A's conversation with a second user: the factory's message body holds the marker.
  const partner = await insertUser(db);
  const conversation = await insertConversation(db, { users: [user.id, partner.id] });
  const message = await insertMessage(db, { conversationId: conversation.id, senderId: user.id });
  expect(message.body).toContain(value);
  // The protected chat of the two, and a device of A that asks to be let in: their bytes are the marker.
  const now = testApp.deps.clock.now();
  const { row: session } = await insertSession(db, { userId: user.id });
  const devices = [
    await insertChatDevice(db, { userId: user.id, sessionId: session.id, now }),
    await insertChatDevice(db, { userId: partner.id, now }),
  ];
  const { id: queueId, messageIds } = await insertChatQueue(db, {
    of: { conversationId: conversation.id },
    devices: devices.map((id) => ({ id, fetched: 0 })),
    texts: 1,
    now,
  });
  const bytes = Buffer.from(value, 'utf8');
  await db
    .update(chatEnvelopes)
    .set({ bytes })
    .where(and(eq(chatEnvelopes.queueId, queueId), eq(chatEnvelopes.kind, 'text')));
  const pairingId = randomUUID();
  await db.insert(chatPairings).values({
    id: pairingId,
    sessionId: session.id,
    accountId: user.id,
    offer: bytes,
    expiresAt: new Date(now.getTime() + 600_000),
  });
  // A's copy of the chats: its keys and the front piece are the marker too, and so is the name of the large one.
  const copyId = await insertChatCopy(db, { userId: user.id, objectKey: `copies/${value}`, now });
  await db.update(chatCopyKeys).set({ sealed: bytes }).where(eq(chatCopyKeys.copyId, copyId));
  await db
    .update(chatCopyPieces)
    .set({ data: bytes })
    .where(and(eq(chatCopyPieces.copyId, copyId), eq(chatCopyPieces.number, 0)));
  // A's chats: in the discussion of the office, with a message, and in a group with A's own name.
  const entered = await db.transaction((tx) =>
    enterDiscussion(tx, {
      subject: { kind: 'office', id: office.id },
      userIds: [user.id],
      source: 'discuss',
      joinsOpen: true,
      now,
    }),
  );
  const discussionId = entered?.get(user.id)?.roomId ?? '';
  const groupId = newId();
  await db.insert(rooms).values({ id: groupId, kind: 'group', name: value });
  await db.insert(roomSeats).values({ roomId: groupId, memberLimit: 256, activeCount: 1 });
  await db
    .insert(roomMembers)
    .values({ roomId: groupId, userId: user.id, role: 'owner', entry: 'created' });
  await db.insert(roomMessages).values({
    id: newId(),
    roomId: discussionId,
    position: 1,
    revision: 1,
    sentRevision: 1,
    senderId: user.id,
    sendKey: newId(),
    body: value,
    status: 'sent',
    postedAt: now,
  });
  return {
    userId: user.id,
    handle: user.handle ?? '',
    picks,
    districtIds,
    officeId: office.id,
    officeDistrictId: office.districtId,
    officeSlug: office.slug,
    personId: holder.id,
    personSlug: holder.slug,
    postId: post.id,
    commentId: comment.id,
    privateDeclarationId: privateDeclaration.id,
    linedDeclarationId: linedDeclaration.id,
    publicDeclarationId: publicDeclaration.id,
    publicOfficeId: publicOffice.id,
    publicOfficeSlug: publicOffice.slug,
    feedToken,
    conversationId: conversation.id,
    queueId,
    sealedMessageId: messageIds[0] ?? '',
    pairingId,
    copyId,
    discussionId,
    groupId,
  };
}

/** Second user B, with its own picks and the current consents, freshly signed in by bearer. */
async function insertViewer(testApp: TestApp, issueIds: readonly string[]): Promise<TestAuth> {
  const { db } = testApp.deps;
  // B's own email carries no marker, so its own account answer can be read for A's.
  const user = await insertUser(db, {
    handle: 'fixture_viewer',
    email: 'fixture.viewer@example.test',
  });
  await insertConsents(db, user.id);
  await setUserIssues(
    db,
    user.id,
    B_PICK_POSITIONS.map((position) => ({ issueId: issueIds[position] ?? '', starred: false })),
  );
  const auth = await signIn(db, user, 'bearer');
  // B's own device, so that the protected chats answer B and not only refuse a session without one.
  const [session] = await db
    .select({ id: sessions.id })
    .from(sessions)
    .where(eq(sessions.tokenHash, sha256Hex(auth.token)));
  await insertChatDevice(db, {
    userId: user.id,
    sessionId: session?.id ?? null,
    now: testApp.deps.clock.now(),
  });
  return auth;
}

/** The texts no body may hold, compared lower-cased. */
function forbiddenTexts(target: Target): string[] {
  const value = marker();
  return [
    value,
    encodeURIComponent(value),
    ...base64Forms(value),
    ...base64Forms(value.toLowerCase()),
    target.userId,
    AGE_CHECKED_AT,
    ...target.districtIds,
    DISTRICTS_STALE_AT,
    BOOKMARKED,
    RUNNING,
    JSON.stringify(target.picks),
    ...target.picks.map((pick) => JSON.stringify(pick)),
    target.privateDeclarationId,
    target.linedDeclarationId,
    target.feedToken,
    calendarTokenHash(target.feedToken),
  ].map((text) => text.toLowerCase());
}

/** The texts A's own feed may not hold, compared lower-cased: it may hold A's declaration ids. */
function feedForbiddenTexts(target: Target): string[] {
  const value = marker();
  return [
    value,
    encodeURIComponent(value),
    ...base64Forms(value),
    ...base64Forms(value.toLowerCase()),
    'party:',
    target.feedToken,
    calendarTokenHash(target.feedToken),
  ].map((text) => text.toLowerCase());
}

describe('the private columns', () => {
  it('private columns stay private', async () => {
    const testApp = await createTestApp();
    await testApp.deps.db.execute(
      sql`update app_flags set enabled = true
          where key in ('protected_chats', 'protected_linking', 'protected_recovery')`,
    );
    const issueRows = await testApp.deps.db
      .select({ id: issues.id })
      .from(issues)
      .orderBy(asc(issues.sort));
    const issueIds = issueRows.map((row) => row.id);
    expect(issueIds.length).toBeGreaterThan(A_STARRED_POSITION);

    const target = await insertTarget(testApp, issueIds);
    const viewer = await insertViewer(testApp, issueIds);
    // An admin reads A's columns through no GET route either.
    const admin = (await signInAdmin(testApp.deps.db, 'bearer')).auth;
    const forbidden = forbiddenTexts(target);
    const feedForbidden = feedForbiddenTexts(target);

    // The marker is where the test put it: A's own account answer holds A's email.
    const own = await signIn(testApp.deps.db, { id: target.userId }, 'bearer');
    const ownBody = await (await testApp.request.get('/v1/me', { auth: own, client: IOS })).text();
    expect(ownBody.toLowerCase()).toContain(marker().toLowerCase());
    const stored = await testApp.deps.db
      .select({ districtId: userDistricts.districtId })
      .from(userDistricts)
      .where(eq(userDistricts.userId, target.userId));
    expect(stored.map((row) => row.districtId).sort()).toEqual([...target.districtIds].sort());
    const saved = await testApp.deps.db
      .select()
      .from(bookmarks)
      .where(eq(bookmarks.userId, target.userId));
    expect(saved).toHaveLength(1);
    const declared = await testApp.deps.db
      .select({ ballotLine: declarations.ballotLine, planState: declarations.planState })
      .from(declarations)
      .where(eq(declarations.userId, target.userId));
    expect(declared).toHaveLength(3);
    expect(JSON.stringify(declared)).toContain(`party:${marker().toLowerCase()}`);
    const [account] = await testApp.deps.db
      .select({ hash: users.calendarTokenHash })
      .from(users)
      .where(eq(users.id, target.userId));
    expect(account?.hash).toBe(calendarTokenHash(target.feedToken));
    const [settings] = await testApp.deps.db
      .select({ stored: users.notificationSettings })
      .from(users)
      .where(eq(users.id, target.userId));
    expect(Object.keys(settings?.stored ?? {})).toContain(marker());
    const tokens = await testApp.deps.db
      .select({ token: pushTokens.token })
      .from(pushTokens)
      .where(eq(pushTokens.userId, target.userId));
    expect(tokens.map((row) => row.token)).toEqual([`ExponentPushToken[${marker()}]`]);
    const reminders = await testApp.deps.db
      .select({ target: notifications.target })
      .from(notifications)
      .where(eq(notifications.userId, target.userId));
    expect(JSON.stringify(reminders)).toContain(target.privateDeclarationId);
    const affinities = await testApp.deps.db.execute<{ key: string }>(
      sql`select key from user_affinities where user_id = ${target.userId}::uuid`,
      'objects',
    );
    expect(affinities.map((row) => row.key)).toEqual([marker()]);

    // The money fixture, with Funding on: its open report's note holds the marker.
    const money = await insertMoneySurfaceFixture(testApp.deps.db);
    // The record fixture, with records and topic lines on.
    const record = await insertRecordSurfaceFixture(testApp.deps.db);
    resetRecordContextCache();
    testApp.deps.clock.advance(30_000);
    const explicit = explicitParameters(target, money, record);
    const operations = getOperations();
    const unfillable = operations
      .filter((operation) => operation.hasParameters)
      .filter((operation) => !(operation.operationId in explicit))
      .map((operation) => operation.operationId);
    expect(unfillable).toEqual([]);
    const known = new Set(operations.map((operation) => operation.operationId));
    expect(Object.keys(explicit).filter((id) => !known.has(id))).toEqual([]);

    const called = new Set<string>();
    for (const operation of operations) {
      for (const parameters of explicit[operation.operationId] ?? [{ query: {} }]) {
        const path = filledPath(operation.path, parameters.path);
        const { query } = parameters;
        for (const auth of [null, viewer, admin]) {
          const response = await testApp.request.get(path, { auth, client: IOS, query });
          const body = (await response.text()).toLowerCase();
          const who = auth === null ? 'logged out' : auth === admin ? 'an admin' : 'B';
          const label = `${operation.operationId} as ${who}`;
          if (parameters.reads === 'ownFeed') {
            // A's own calendar, with A's link: events, and none of the private values.
            expect(response.status, label).toBe(200);
            expect(body).toContain('begin:vevent');
            for (const text of feedForbidden) {
              expect(body, label).not.toContain(text);
            }
            continue;
          }
          if (parameters.reads === 'publicRunner') {
            // A's public declaration is listed, without its ballot line.
            expect(response.status, label).toBe(200);
            expect(body).toContain(target.publicDeclarationId);
          }
          if (DECLARATION_OPERATIONS.includes(operation.operationId)) {
            // A's declaration is A's alone: no session is 401, another user gets not found.
            expect(response.status, label).toBe(auth === null ? 401 : 404);
          }
          if (operation.operationId !== DOCUMENT_OPERATION) {
            for (const key of OWNER_ONLY_KEYS) {
              expect(body, label).not.toContain(key);
            }
          }
          const sealed = SEALED_ANSWERS[operation.operationId];
          if (sealed !== undefined && auth === viewer) {
            expect(response.status, label).toBe(sealed);
          }
          if (operation.operationId === 'getOffice') {
            // INV-06: the office A saved is not saved for anyone else.
            expect(response.status).toBe(200);
            expect(body).toContain('"bookmarked":false');
          }
          if (operation.operationId === 'getMapPlace') {
            // The place is public, to a visitor too (D-1088), and a real answer is read here.
            expect(response.status, label).toBe(200);
          }
          if (operation.operationId === 'listOffices') {
            // Anyone's list holds the office A saved, not saved for B or for a visitor.
            expect(response.status).toBe(200);
            expect(body).toContain(target.officeId);
            expect(body).toContain('"bookmarked":false');
          }
          if (operation.operationId === 'getPerson') {
            expect(response.status).toBe(200);
          }
          if (MONEY_OPERATIONS.includes(operation.operationId)) {
            // Funding is on: each money read answers, logged out and signed in.
            expect(response.status, label).toBe(200);
          }
          if (RECORD_OPERATIONS.includes(operation.operationId)) {
            // Records and topic lines are on: each record read answers, logged out and signed in.
            expect(response.status, label).toBe(200);
          }
          // A public listing shows who runs, and A's public profile and content show their author:
          // A's user id is public there by A's choice.
          const shown =
            parameters.reads === 'publicRunner' || parameters.reads === 'publicAuthor'
              ? target.userId.toLowerCase()
              : null;
          for (const text of forbidden) {
            if (text !== shown) {
              expect(body, label).not.toContain(text);
            }
          }
        }
      }
      called.add(operation.operationId);
    }
    expect([...called].sort()).toEqual([...known].sort());
    expect(called).toContain('getMe');
    expect(called).toContain('getExport');
    expect(called).toContain('listIssues');
    expect(called).toContain('listOfficeTypes');
    expect(called).toContain('getOffice');
    expect(called).toContain('listOfficeCandidates');
    expect(called).toContain('listOfficePastHolders');
    expect(called).toContain('listOffices');
    expect(called).toContain('getPerson');
    for (const operationId of [
      'listMyDeclarations',
      'getDeclaration',
      'listDeclarationForms',
      'getDeclarationCalendar',
      'getCalendarFeed',
      'getCalendarToken',
      'listOfficeDeclarations',
      'listMyBookmarks',
      'listNotifications',
      ...MONEY_OPERATIONS,
      ...RECORD_OPERATIONS,
    ]) {
      expect(called).toContain(operationId);
    }
  });

  it('dm_policy stays private', async () => {
    const testApp = await createTestApp();
    const issueRows = await testApp.deps.db
      .select({ id: issues.id })
      .from(issues)
      .orderBy(asc(issues.sort));
    const issueIds = issueRows.map((row) => row.id);
    const target = await insertTarget(testApp, issueIds);
    const viewer = await insertViewer(testApp, issueIds);
    // users_dm_policy_check admits three values only, so A's policy is one no other row holds here.
    await testApp.deps.db
      .update(users)
      .set({ dmPolicy: 'following' })
      .where(eq(users.id, target.userId));
    const money = await insertMoneySurfaceFixture(testApp.deps.db);
    const record = await insertRecordSurfaceFixture(testApp.deps.db);
    resetRecordContextCache();
    testApp.deps.clock.advance(30_000);
    const explicit = explicitParameters(target, money, record);

    // A's own account answers carry the policy.
    const own = await signIn(testApp.deps.db, { id: target.userId }, 'bearer');
    const ownMe = await testApp.request.get('/v1/me', { auth: own, client: IOS });
    expect(ownMe.status).toBe(200);
    expect(await ownMe.json()).toMatchObject({ dmPolicy: 'following' });
    const patched = await testApp.request.patch('/v1/me', {
      auth: own,
      client: IOS,
      body: { dmPolicy: 'following' },
    });
    expect(patched.status).toBe(200);
    expect(await patched.json()).toMatchObject({ dmPolicy: 'following' });

    let checked = 0;
    for (const operation of getOperations()) {
      for (const parameters of explicit[operation.operationId] ?? [{ query: {} }]) {
        const path = filledPath(operation.path, parameters.path);
        for (const auth of [null, viewer]) {
          const response = await testApp.request.get(path, {
            auth,
            client: IOS,
            query: parameters.query,
          });
          const body = (await response.text()).toLowerCase();
          const label = `${operation.operationId} as ${auth === null ? 'logged out' : 'B'}`;
          checked += 1;
          if (operation.operationId === DOCUMENT_OPERATION) {
            // The API document describes the key; it holds no one's value.
            continue;
          }
          if (operation.operationId === 'getMe' && auth === viewer) {
            // B's own account answer carries B's own policy, never A's.
            expect(JSON.parse(body), label).toMatchObject({ dmpolicy: 'everyone' });
            continue;
          }
          expect(body, label).not.toContain('"dmpolicy"');
        }
      }
    }
    expect(checked).toBeGreaterThan(0);

    // A's profile, read by B, carries canMessage and no other key derived from the policy.
    const profile = await testApp.request.get(`/v1/users/${target.handle}`, {
      auth: viewer,
      client: IOS,
    });
    expect(profile.status).toBe(200);
    const read: Record<string, unknown> = await profile.json();
    // A follows no one, so the `following` policy refuses B.
    expect(read['canMessage']).toBe(false);
    expect(Object.keys(read).filter((key) => /dm|policy|message/i.test(key))).toEqual([
      'canMessage',
    ]);
  });
});
