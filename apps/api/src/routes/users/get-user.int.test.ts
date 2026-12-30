import { users } from '@citizenrun/db';
import {
  insertBlock,
  insertCandidacy,
  insertConversation,
  insertDeclaration,
  insertElection,
  insertFollow,
  insertHelpOffer,
  insertJurisdiction,
  insertOffice,
  insertPerson,
  insertPost,
  insertRateCounter,
  insertUser,
  itWithFeedOpen,
  setUserIssues,
} from '@citizenrun/db/testing';
import {
  ERROR_CODES,
  ErrorEnvelopeSchema,
  UserProfileSchema,
  localDateTimeIn,
} from '@citizenrun/shared';
import type { ErrorCode, UserProfile } from '@citizenrun/shared';
import { marker } from '@citizenrun/shared/testing';
import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { flagsOf } from '../../deps.ts';
import { signIn } from '../../testing/auth.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import type { TestAuth, TestResponse } from '../../testing/request.ts';

// E-USR-01: TEST-api-USR for GET /v1/users/:handle (INV-18, CTL-42).
const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const DAY_MS = 24 * 60 * MINUTE_MS;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
// social.publicRead: 300 a minute per user.
const PUBLIC_READS_PER_MINUTE = 300;

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp();
  const now = testApp.deps.clock.now();
  testApp.deps.clock.set(
    new Date(Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS + 5 * SECOND_MS),
  );
});

type Signed = { id: string; handle: string; auth: TestAuth };

async function member(overrides: Parameters<typeof insertUser>[1] = {}): Promise<Signed> {
  const row = await insertUser(testApp.deps.db, overrides);
  return {
    id: row.id,
    handle: row.handle ?? '',
    auth: await signIn(testApp.deps.db, row, 'bearer'),
  };
}

function get(handle: string, auth: TestAuth | null = null): Promise<TestResponse> {
  return testApp.request.get(`/v1/users/${handle}`, { auth });
}

async function profileOf(handle: string, auth: TestAuth | null = null): Promise<UserProfile> {
  const response = await get(handle, auth);
  expect(response.status).toBe(200);
  return UserProfileSchema.parse(await response.json());
}

async function expectEnvelope(response: TestResponse, code: ErrorCode): Promise<string> {
  expect(response.status).toBe(ERROR_CODES[code].status);
  expect(response.headers.get('x-request-id')).toMatch(UUID_PATTERN);
  const text = await response.text();
  const body: unknown = JSON.parse(text);
  expect(ErrorEnvelopeSchema.safeParse(body).success).toBe(true);
  expect(body).toMatchObject({ error: { code, message: ERROR_CODES[code].message } });
  return text;
}

/** Today's date in the zone where the day ends last, moved by `days`. */
function pagoDatePlus(days: number): string {
  const today = localDateTimeIn('Pacific/Pago_Pago', testApp.deps.clock.now()).date;
  return new Date(Date.parse(`${today}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

describe('GET /v1/users/:handle', () => {
  it('ok', async () => {
    const viewer = await member();
    const target = await member();
    const profile = await profileOf(target.handle, viewer.auth);
    expect(profile).toMatchObject({
      id: target.id,
      handle: target.handle,
      isSelf: false,
      counts: { posts: 0, followers: 0, following: 0 },
      running: [],
      bio: null,
      link: null,
      linkDomain: null,
    });
    expect((await profileOf(target.handle, target.auth)).isSelf).toBe(true);
  });

  it('rejects invalid input', async () => {
    for (const bad of ['a%20b', 'ab', 'a'.repeat(21), 'semi%3Bcolon']) {
      const text = await expectEnvelope(await get(bad), 'invalid_request');
      expect(JSON.parse(text)).toMatchObject({ error: { fields: { handle: 'invalid_format' } } });
    }
  });

  it('envelope on every error', async () => {
    await expectEnvelope(await get('a%20b'), 'invalid_request');
    await expectEnvelope(await get('fixture_nobody'), 'not_found');
  });

  it('allows logged-out reads', async () => {
    const target = await member();
    const profile = await profileOf(target.handle);
    expect(profile.viewer).toEqual({ following: false });
    expect(profile.isSelf).toBe(false);
  });

  it('logged out sees the profile with every viewer flag false', async () => {
    const target = await member({ link: 'https://www.Example.test/about' });
    const fan = await member();
    await insertFollow(testApp.deps.db, {
      followerId: fan.id,
      targetType: 'user',
      targetId: target.id,
    });
    const profile = await profileOf(target.handle);
    expect(profile.viewer).toEqual({ following: false });
    expect(profile.isSelf).toBe(false);
    expect(profile.link).toBe('https://www.Example.test/about');
    expect(profile.linkDomain).toBe('example.test');
    expect(profile.counts.followers).toBe(1);
    // The follower sees their own follow.
    expect((await profileOf(target.handle, fan.auth)).viewer).toEqual({ following: true });
  });

  it('hides what the viewer may not see', async () => {
    const viewer = await member();
    const missing = await expectEnvelope(await get('fixture_nobody', viewer.auth), 'not_found');
    const suspended = await member({
      status: 'suspended',
      suspendedAt: testApp.deps.clock.now(),
      suspendedReason: 'other',
    });
    const blocked = await member();
    await insertBlock(testApp.deps.db, { blockerId: viewer.id, blockedId: blocked.id });
    expect(await expectEnvelope(await get(suspended.handle, viewer.auth), 'not_found')).toBe(
      missing,
    );
    expect(await expectEnvelope(await get(blocked.handle, viewer.auth), 'not_found')).toBe(missing);
  });

  it('suspended and deleting users are 404', async () => {
    const missing = await expectEnvelope(await get('fixture_nobody'), 'not_found');
    const suspended = await member({
      status: 'suspended',
      suspendedAt: testApp.deps.clock.now(),
      suspendedReason: 'other',
    });
    const deleting = await member({ status: 'deleting' });
    expect(await expectEnvelope(await get(suspended.handle), 'not_found')).toBe(missing);
    expect(await expectEnvelope(await get(deleting.handle), 'not_found')).toBe(missing);
  });

  it('a blocked pair is 404 both ways while logged out sees it', async () => {
    const blocker = await member();
    const blocked = await member();
    await insertBlock(testApp.deps.db, { blockerId: blocker.id, blockedId: blocked.id });
    await expectEnvelope(await get(blocked.handle, blocker.auth), 'not_found');
    await expectEnvelope(await get(blocker.handle, blocked.auth), 'not_found');
    expect((await get(blocked.handle)).status).toBe(200);
    expect((await get(blocker.handle)).status).toBe(200);
  });

  it('a held bio is hidden from others and shown to the user', async () => {
    const author = await member({ bio: 'Fixture bio waiting for review', bioHeld: true });
    const other = await member();
    expect((await profileOf(author.handle)).bio).toBeNull();
    expect((await profileOf(author.handle, other.auth)).bio).toBeNull();
    expect((await profileOf(author.handle, author.auth)).bio).toBe(
      'Fixture bio waiting for review',
    );
    const open = await member({ bio: 'Fixture bio shown' });
    expect((await profileOf(open.handle, other.auth)).bio).toBe('Fixture bio shown');
  });

  it('a claimed user carries the person and its name, and a follower of both counts once', async () => {
    const owner = await member();
    const person = await insertPerson(testApp.deps.db, { claimedBy: owner.id });
    const both = await member();
    const personOnly = await member();
    await insertFollow(testApp.deps.db, {
      followerId: both.id,
      targetType: 'user',
      targetId: owner.id,
    });
    await insertFollow(testApp.deps.db, {
      followerId: both.id,
      targetType: 'person',
      targetId: person.id,
    });
    await insertFollow(testApp.deps.db, {
      followerId: personOnly.id,
      targetType: 'person',
      targetId: person.id,
    });
    const profile = await profileOf(owner.handle);
    expect(profile.claimedPerson).toEqual({ id: person.id, slug: person.slug });
    expect(profile.name).toBe(person.name);
    expect(profile.counts.followers).toBe(2);
    // A follower of the person alone follows the user.
    expect((await profileOf(owner.handle, personOnly.auth)).viewer.following).toBe(true);
  });

  it('another viewer sees only public declarations', async () => {
    const runner = await member();
    const viewer = await member();
    const { db } = testApp.deps;
    const now = testApp.deps.clock.now();
    const office = async () => (await insertOffice(db)).id;
    await insertDeclaration(db, { userId: runner.id, officeId: await office() });
    await insertDeclaration(db, {
      userId: runner.id,
      officeId: await office(),
      public: true,
      endedAt: now,
    });
    await insertDeclaration(db, {
      userId: runner.id,
      officeId: await office(),
      public: true,
      hiddenAt: now,
    });
    const expiredOffice = await office();
    const expired = await insertElection(db, {
      officeId: expiredOffice,
      filingDeadline: pagoDatePlus(-15),
    });
    await insertDeclaration(db, {
      userId: runner.id,
      officeId: expiredOffice,
      electionId: expired.id,
      public: true,
    });
    const openOffice = await office();
    const openDeclaration = await insertDeclaration(db, {
      userId: runner.id,
      officeId: openOffice,
      public: true,
    });
    // Fourteen days after the deadline still counts.
    const lateOffice = await office();
    const late = await insertElection(db, {
      officeId: lateOffice,
      filingDeadline: pagoDatePlus(-14),
    });
    const lateDeclaration = await insertDeclaration(db, {
      userId: runner.id,
      officeId: lateOffice,
      electionId: late.id,
      public: true,
    });
    const filedOffice = await office();
    const filedElection = await insertElection(db, {
      officeId: filedOffice,
      filingDeadline: pagoDatePlus(-15),
    });
    const candidacy = await insertCandidacy(db, { electionId: filedElection.id });
    const filedDeclaration = await insertDeclaration(db, {
      userId: runner.id,
      officeId: filedOffice,
      electionId: filedElection.id,
      candidacyId: candidacy.id,
      public: true,
    });
    const { running } = await profileOf(runner.handle, viewer.auth);
    const shown = new Map(running.map((entry) => [entry.declarationId, entry]));
    expect([...shown.keys()].sort()).toEqual(
      [openDeclaration.id, lateDeclaration.id, filedDeclaration.id].sort(),
    );
    expect(shown.get(openDeclaration.id)).toMatchObject({
      filed: false,
      office: { id: openOffice },
    });
    expect(shown.get(filedDeclaration.id)).toMatchObject({
      filed: true,
      office: { id: filedOffice },
    });
  });

  it('running stops at ten, newest first', async () => {
    const runner = await member();
    const ids: string[] = [];
    for (let index = 0; index < 12; index += 1) {
      const office = await insertOffice(testApp.deps.db);
      const declaration = await insertDeclaration(testApp.deps.db, {
        userId: runner.id,
        officeId: office.id,
        public: true,
      });
      ids.push(declaration.id);
    }
    const { running } = await profileOf(runner.handle);
    expect(running.map((entry) => entry.declarationId)).toEqual(
      [...ids].sort().reverse().slice(0, 10),
    );
  });

  it('an upper-case handle resolves', async () => {
    const target = await member();
    const profile = await profileOf(target.handle.toUpperCase());
    expect(profile.id).toBe(target.id);
    expect(profile.handle).toBe(target.handle);
  });

  it('a handle with a space is 400', async () => {
    const text = await expectEnvelope(await get('a%20b'), 'invalid_request');
    expect(JSON.parse(text)).toMatchObject({ error: { fields: { handle: 'invalid_format' } } });
  });

  itWithFeedOpen('counts are rows', async () => {
    const target = await member();
    const { db } = testApp.deps;
    for (const status of ['live', 'live', 'processing', 'held', 'removed', 'failed'] as const) {
      await insertPost(db, { authorId: target.id, status });
    }
    const office = await insertOffice(db);
    await insertFollow(db, { followerId: target.id, targetType: 'office', targetId: office.id });
    const followed = await member();
    await insertFollow(db, { followerId: target.id, targetType: 'user', targetId: followed.id });
    // A follow of someone now suspended still counts: counts have no visibility filter.
    const gone = await member({
      status: 'suspended',
      suspendedAt: testApp.deps.clock.now(),
      suspendedReason: 'other',
    });
    await insertFollow(db, { followerId: target.id, targetType: 'user', targetId: gone.id });
    const profile = await profileOf(target.handle);
    expect(profile.counts).toEqual({ posts: 2, followers: 0, following: 3 });
  });

  it('rate-limited', async () => {
    const viewer = await member();
    const target = await member();
    const now = testApp.deps.clock.now();
    const windowStart = new Date(Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS);
    await insertRateCounter(testApp.deps.db, {
      key: `u:${viewer.id}:pub_read:1m`,
      windowStart,
      count: PUBLIC_READS_PER_MINUTE,
    });
    const response = await get(target.handle, viewer.auth);
    await expectEnvelope(response, 'rate_limited');
    const left = Math.ceil((windowStart.getTime() + MINUTE_MS - now.getTime()) / SECOND_MS);
    expect(response.headers.get('retry-after')).toBe(String(left));
  });

  it('no private value leaks', async () => {
    const value = marker();
    const { db } = testApp.deps;
    const target = await member();
    await db
      .update(users)
      .set({ notificationSettings: { [value]: true } })
      .where(eq(users.id, target.id));
    const [stored] = await db
      .select({ email: users.email })
      .from(users)
      .where(eq(users.id, target.id));
    expect(stored?.email).toContain(value);
    const picks = await setUserIssues(db, target.id);
    expect(picks.length).toBeGreaterThan(0);
    const office = await insertOffice(db);
    await insertDeclaration(db, {
      userId: target.id,
      officeId: office.id,
      public: true,
      ballotLine: `party:${value.toLowerCase()}`,
    });
    const other = await member();
    for (const auth of [null, other.auth, target.auth]) {
      const response = await get(target.handle, auth);
      expect(response.status).toBe(200);
      const body = await response.text();
      expect(body.toLowerCase()).not.toContain(value.toLowerCase());
      expect(body).toContain(office.id);
      for (const pick of picks) {
        expect(body).not.toContain(pick.issueId);
      }
    }
  });

  it('canMessage follows L-can-message for a signed-in viewer', async () => {
    const { db } = testApp.deps;
    const viewer = await member();
    const open = await member({ dmPolicy: 'everyone' });
    const following = await member({ dmPolicy: 'following' });
    const followsViewer = await member({ dmPolicy: 'following' });
    const closed = await member({ dmPolicy: 'none' });
    const partner = await member({ dmPolicy: 'none' });
    const blocker = await member({ dmPolicy: 'everyone' });
    await insertFollow(db, {
      followerId: followsViewer.id,
      targetType: 'user',
      targetId: viewer.id,
    });
    // The viewer following the profile user does not count.
    await insertFollow(db, { followerId: viewer.id, targetType: 'user', targetId: following.id });
    await insertConversation(db, { users: [viewer.id, partner.id] });
    expect((await profileOf(open.handle, viewer.auth)).canMessage).toBe(true);
    expect((await profileOf(following.handle, viewer.auth)).canMessage).toBe(false);
    expect((await profileOf(followsViewer.handle, viewer.auth)).canMessage).toBe(true);
    expect((await profileOf(closed.handle, viewer.auth)).canMessage).toBe(false);
    expect((await profileOf(partner.handle, viewer.auth)).canMessage).toBe(true);
    // A block hides the profile itself.
    await insertBlock(db, { blockerId: blocker.id, blockedId: viewer.id });
    expect((await get(blocker.handle, viewer.auth)).status).toBe(404);
    // With messages paused nobody gets the button.
    await db.execute(sql`update app_flags set enabled = false where key = 'dms_open'`);
    flagsOf(testApp.deps).invalidate();
    for (const user of [open, followsViewer, partner]) {
      expect((await profileOf(user.handle, viewer.auth)).canMessage).toBe(false);
    }
    await db.execute(sql`update app_flags set enabled = true where key = 'dms_open'`);
    flagsOf(testApp.deps).invalidate();
    expect((await profileOf(open.handle, viewer.auth)).canMessage).toBe(true);
  });

  it("canMessage is false logged out and on one's own profile", async () => {
    const target = await member({ dmPolicy: 'everyone' });
    expect((await profileOf(target.handle)).canMessage).toBe(false);
    expect((await profileOf(target.handle, target.auth)).canMessage).toBe(false);
  });

  it("the profile's other keys are unchanged", async () => {
    const viewer = await member();
    const target = await member({ dmPolicy: 'following' });
    const response = await get(target.handle, viewer.auth);
    expect(response.status).toBe(200);
    const body: Record<string, unknown> = await response.json();
    expect(Object.keys(body)).toEqual([
      'id',
      'handle',
      'name',
      'avatar',
      'claimedPerson',
      'viewer',
      'bio',
      'link',
      'linkDomain',
      'counts',
      'running',
      'isSelf',
      'canMessage',
      'help',
    ]);
    // The policy itself is never part of a profile.
    expect(JSON.stringify(body)).not.toContain('dmPolicy');
  });

  it('help is null for oneself', async () => {
    const self = await helpCandidate();
    expect((await profileOf(self.handle, self.auth)).help).toBeNull();
  });

  it('help is null for a user who cannot receive offers', async () => {
    const viewer = await member();
    const plain = await member();
    const optedOut = await helpCandidate({ acceptsHelp: false });
    for (const target of [plain, optedOut]) {
      expect((await profileOf(target.handle, viewer.auth)).help).toBeNull();
      expect((await profileOf(target.handle)).help).toBeNull();
    }
  });

  it("help.offered follows the viewer's standing offer", async () => {
    const viewer = await member();
    const target = await helpCandidate();
    expect((await profileOf(target.handle, viewer.auth)).help).toEqual({
      available: true,
      offered: false,
    });
    await insertHelpOffer(testApp.deps.db, { userId: viewer.id, candidateUserId: target.id });
    expect((await profileOf(target.handle, viewer.auth)).help).toEqual({
      available: true,
      offered: true,
    });
    await testApp.deps.db.execute(
      sql`update help_offers set withdrawn_at = now()
          where user_id = ${viewer.id}::uuid and candidate_user_id = ${target.id}::uuid`,
    );
    expect((await profileOf(target.handle, viewer.auth)).help?.offered).toBe(false);
  });

  it('logged out, help.offered is false', async () => {
    const target = await helpCandidate();
    const fan = await member();
    await insertHelpOffer(testApp.deps.db, { userId: fan.id, candidateUserId: target.id });
    expect((await profileOf(target.handle)).help).toEqual({ available: true, offered: false });
  });
});

/** A user who owns a claimed person with a candidacy in the fixture state ZZ. */
async function helpCandidate(overrides: Parameters<typeof insertUser>[1] = {}): Promise<Signed> {
  const user = await member(overrides);
  const jurisdiction = await insertJurisdiction(testApp.deps.db, { state: 'ZZ' });
  const office = await insertOffice(testApp.deps.db, { jurisdictionId: jurisdiction.id });
  const election = await insertElection(testApp.deps.db, { officeId: office.id });
  const person = await insertPerson(testApp.deps.db, { claimedBy: user.id });
  await insertCandidacy(testApp.deps.db, { personId: person.id, electionId: election.id });
  return user;
}
