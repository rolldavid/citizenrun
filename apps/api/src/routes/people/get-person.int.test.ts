import { claims, people, users } from '@citizenrun/db';
import {
  insertBlock,
  insertCandidacy,
  insertClaim,
  insertDataBundle,
  insertElection,
  insertFollow,
  insertHelpOffer,
  insertJurisdiction,
  insertOffice,
  insertOfficeholder,
  insertPerson,
  insertPersonMerge,
  insertRateCounter,
  insertResult,
  insertUser,
  setUserIssues,
} from '@citizenrun/db/testing';
import {
  ERROR_CODES,
  ErrorEnvelopeSchema,
  PersonDetailSchema,
  PersonSummarySchema,
} from '@citizenrun/shared';
import type { ErrorCode, PersonDetail } from '@citizenrun/shared';
import { civicPhotoKey } from '@citizenrun/shared/storage';
import { marker } from '@citizenrun/shared/testing';
import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { civicReadContextOf, loadPersonSummaries } from '../../services/civic/loaders.ts';
import { candidateIn, memberOf, switchToolsOff } from '../../services/people/testing/candidates.ts';
import {
  insertCoveredCycle,
  insertFederalScope,
  turnFundingOn,
} from '../../services/funding/testing/worked-examples.ts';
import { resetRecordContextCache } from '../../services/records/context.ts';
import {
  insertRecordFixture,
  turnRecordSwitches,
} from '../../services/records/testing/record-fixture.ts';
import { signIn } from '../../testing/auth.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import type { TestAuth, TestRequestOptions, TestResponse } from '../../testing/request.ts';

// E-PPL-01: TEST-api-PPL's cases for GET /v1/people/:idOrSlug, on factory rows of ZZ.
const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const DAY_MS = 24 * 60 * MINUTE_MS;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
// civic_read: 600 a minute per signed-in user.
const CIVIC_PER_MINUTE = 600;
const UNKNOWN_ID = '00000000-0000-7000-8000-00000000ffff';
// The claims address of the test environment (D-798).
const CLAIMS_EMAIL = 'claims@example.test';

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp({ env: { CLAIMS_EMAIL } });
  // Early in a minute, so a burst of requests shares one window.
  const now = testApp.deps.clock.now();
  testApp.deps.clock.set(
    new Date(Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS + 5 * SECOND_MS),
  );
});

function get(idOrSlug: string, options: TestRequestOptions = {}): Promise<TestResponse> {
  return testApp.request.get(`/v1/people/${encodeURIComponent(idOrSlug)}`, options);
}

async function detailOf(idOrSlug: string, options: TestRequestOptions = {}): Promise<PersonDetail> {
  const response = await get(idOrSlug, options);
  const text = await response.text();
  expect(response.status, text).toBe(200);
  return PersonDetailSchema.parse(JSON.parse(text));
}

async function expectEnvelope(response: TestResponse, code: ErrorCode): Promise<void> {
  expect(response.status).toBe(ERROR_CODES[code].status);
  expect(response.headers.get('x-request-id')).toMatch(UUID_PATTERN);
  expect(response.headers.get('cache-control')).toBe('no-store');
  const body: unknown = await response.json();
  expect(ErrorEnvelopeSchema.safeParse(body).success).toBe(true);
  expect(body).toMatchObject({ error: { code, message: ERROR_CODES[code].message } });
}

async function viewerAuth(): Promise<{ userId: string; auth: TestAuth }> {
  const user = await insertUser(testApp.deps.db);
  return { userId: user.id, auth: await signIn(testApp.deps.db, user, 'bearer') };
}

/** A person holding a new office of ZZ since 2021. */
async function holder(overrides: Parameters<typeof insertPerson>[1] = {}) {
  const person = await insertPerson(testApp.deps.db, overrides);
  const office = await insertOffice(testApp.deps.db);
  await insertOfficeholder(testApp.deps.db, {
    personId: person.id,
    officeId: office.id,
    since: '2021-01-04',
  });
  return { person, office };
}

describe('GET /v1/people/:idOrSlug', () => {
  it('ok', async () => {
    const { person, office } = await holder({ party: 'democratic' });
    const detail = await detailOf(person.slug);
    expect(detail).toMatchObject({
      id: person.id,
      slug: person.slug,
      name: person.name,
      party: 'democratic',
      claimed: false,
      rosterOnly: false,
      retiredAt: null,
      followerCount: 0,
      candidacies: [],
    });
    expect(detail.seats).toEqual([
      {
        office: {
          id: office.id,
          slug: office.slug,
          title: office.title,
          state: 'ZZ',
          jurisdictionName: expect.any(String),
          retiredAt: null,
        },
        jurisdictionKind: 'county',
        seatLabel: null,
        since: '2021-01-04',
        until: null,
        termEnd: null,
        termEndedOn: null,
        governmentEndedOn: null,
        fieldMeta: {},
        nameProof: null,
        roles: [],
        timezone: null,
        current: true,
        // The office's partisan is not known, so the seat keeps the person's own party (D-944).
        partyLabel: {
          kind: 'party',
          key: 'democratic',
          name: null,
          lines: [],
          sourceUrl: null,
          asOf: null,
          stale: false,
          conflict: false,
        },
      },
    ]);
  });

  it('a name its source printed in capitals is shown as people write it, with the source form beside it', async () => {
    const { person } = await holder({ name: 'MARLOWE D FIXTURE-MCCRANE JR' });
    const detail = await detailOf(person.slug);
    expect(detail.name).toBe('Marlowe D Fixture-McCrane Jr');
    expect(detail.nameAsFiled).toBe('MARLOWE D FIXTURE-MCCRANE JR');
  });

  it('a name the source wrote with its own capitals has no second form', async () => {
    const { person } = await holder({ name: 'Marlowe de Fixture' });
    expect(await detailOf(person.slug)).toMatchObject({
      name: 'Marlowe de Fixture',
      nameAsFiled: null,
    });
  });

  it('rejects invalid input', async () => {
    await expectEnvelope(await get('a'.repeat(201)), 'invalid_request');
  });

  it('envelope on every error', async () => {
    await expectEnvelope(await get('a'.repeat(201)), 'invalid_request');
    await expectEnvelope(await get(UNKNOWN_ID), 'not_found');
    await expectEnvelope(await get('Not A Slug'), 'not_found');
  });

  it('allows logged-out reads', async () => {
    const { person } = await holder();
    const response = await get(person.slug);
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('private, no-cache');
  });

  it('logged out answers 200 with no viewer flag', async () => {
    const { person } = await holder();
    const { userId, auth } = await viewerAuth();
    await insertFollow(testApp.deps.db, {
      followerId: userId,
      targetType: 'person',
      targetId: person.id,
    });
    const response = await get(person.slug);
    expect(response.headers.get('cache-control')).toBe('private, no-cache');
    const loggedOut = PersonDetailSchema.parse(await response.json());
    expect(loggedOut.viewer).toEqual({
      following: false,
      isOwner: false,
      claimStatus: null,
      photoPending: false,
      pendingClaim: null,
    });
    const signedIn = await get(person.slug, { auth });
    expect(signedIn.headers.get('cache-control')).toBe('no-store');
    const own = PersonDetailSchema.parse(await signedIn.json());
    expect(own.viewer.following).toBe(true);
    expect(own.followerCount).toBe(1);
  });

  it('hides what the viewer may not see', async () => {
    const unknownText = await (await get(UNKNOWN_ID)).text();
    const director = await insertPerson(testApp.deps.db, { rosterOnly: true });
    const roster = await get(director.id);
    expect(roster.status).toBe(404);
    expect(await roster.text()).toBe(unknownText);
  });

  it('rate-limited', async () => {
    const { person } = await holder();
    const { userId, auth } = await viewerAuth();
    const now = testApp.deps.clock.now();
    const windowStart = new Date(Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS);
    await insertRateCounter(testApp.deps.db, {
      key: `u:${userId}:civic:1m`,
      windowStart,
      count: CIVIC_PER_MINUTE,
    });
    const response = await get(person.slug, { auth });
    await expectEnvelope(response, 'rate_limited');
    const left = Math.ceil((windowStart.getTime() + MINUTE_MS - now.getTime()) / SECOND_MS);
    expect(response.headers.get('retry-after')).toBe(String(left));
  });

  it('by id and by slug give the same body', async () => {
    const { person } = await holder();
    const byId = await (await get(person.id)).text();
    const bySlug = await (await get(person.slug)).text();
    expect(byId).toBe(bySlug);
    expect(JSON.parse(byId)).toMatchObject({ id: person.id });
  });

  it('a merged person resolves to the survivor', async () => {
    const { person: survivor } = await holder();
    const merged = await insertPerson(testApp.deps.db, { mergedInto: survivor.id });
    const detail = await detailOf(merged.slug);
    expect(detail.id).toBe(survivor.id);
    expect(detail.slug).toBe(survivor.slug);
    expect(detail).toEqual(await detailOf(survivor.slug));
  });

  it('two records joined by an edition say nothing of what showed them to be one', async () => {
    const { db } = testApp.deps;
    const { person: survivor } = await holder();
    const gone = await insertPerson(db, { mergedInto: survivor.id });
    const shown = {
      proof: 'official_page',
      source_url: 'https://example.test/joined',
      quote: 'Fixture words of the source',
    };
    await insertPersonMerge(db, {
      kind: 'merge',
      fromPersonId: gone.id,
      toPersonId: survivor.id,
      bundleId: (await insertDataBundle(db)).id,
      moved: { shown },
    });
    for (const key of [gone.id, gone.slug, survivor.id, survivor.slug]) {
      const response = await get(key);
      expect(response.status).toBe(200);
      const body = await response.text();
      expect(body).not.toContain(shown.quote);
      expect(body).not.toContain(shown.source_url);
      expect(body).not.toContain(shown.proof);
    }
  });

  it('a chain of six merges answers 404', async () => {
    const survivor = await insertPerson(testApp.deps.db);
    let next = survivor.id;
    const chain: string[] = [];
    for (let n = 0; n < 6; n += 1) {
      next = (await insertPerson(testApp.deps.db, { mergedInto: next })).id;
      chain.push(next);
    }
    await expectEnvelope(await get(next), 'not_found');
    // Five hops still resolve.
    expect((await detailOf(chain[4] ?? '')).id).toBe(survivor.id);
  });

  it('a merge cycle answers 404', async () => {
    const a = await insertPerson(testApp.deps.db);
    const b = await insertPerson(testApp.deps.db, { mergedInto: a.id });
    await testApp.deps.db.update(people).set({ mergedInto: b.id }).where(eq(people.id, a.id));
    await expectEnvelope(await get(a.slug), 'not_found');
    await expectEnvelope(await get(b.id), 'not_found');
  });

  it('a roster-only director answers 404', async () => {
    const director = await insertPerson(testApp.deps.db, { rosterOnly: true });
    const office = await insertOffice(testApp.deps.db);
    await insertOfficeholder(testApp.deps.db, { personId: director.id, officeId: office.id });
    await expectEnvelope(await get(director.slug), 'not_found');
    await expectEnvelope(await get(director.id), 'not_found');
  });

  it('a retired person answers 200 with retiredAt', async () => {
    const { person } = await holder({ retiredAt: new Date('2026-06-01T12:00:00.000Z') });
    expect((await detailOf(person.slug)).retiredAt).toBe('2026-06-01T12:00:00.000Z');
  });

  it('seats list the current one first, then by end date', async () => {
    const { db } = testApp.deps;
    const person = await insertPerson(db);
    const jurisdiction = await insertJurisdiction(db, { name: 'Fixture Seat County' });
    const oldest = await insertOffice(db, { jurisdictionId: jurisdiction.id });
    const recent = await insertOffice(db, {
      jurisdictionId: jurisdiction.id,
      retiredAt: new Date('2025-01-01T00:00:00.000Z'),
    });
    const current = await insertOffice(db, { jurisdictionId: jurisdiction.id });
    await insertOfficeholder(db, {
      personId: person.id,
      officeId: oldest.id,
      since: '2012-01-02',
      until: '2016-01-04',
    });
    await insertOfficeholder(db, {
      personId: person.id,
      officeId: current.id,
      since: '2024-01-08',
      seatLabel: 'Seat 3',
    });
    await insertOfficeholder(db, {
      personId: person.id,
      officeId: recent.id,
      since: '2016-01-04',
      until: '2024-01-08',
    });
    const detail = await detailOf(person.id);
    expect(detail.seats.map((seat) => seat.office.id)).toEqual([current.id, recent.id, oldest.id]);
    expect(detail.seats.map((seat) => seat.current)).toEqual([true, false, false]);
    expect(detail.seats[0]).toMatchObject({
      seatLabel: 'Seat 3',
      since: '2024-01-08',
      until: null,
    });
    expect(detail.seats[1]?.office).toEqual({
      id: recent.id,
      slug: recent.slug,
      title: recent.title,
      state: 'ZZ',
      jurisdictionName: 'Fixture Seat County',
      retiredAt: '2025-01-01T00:00:00.000Z',
    });
  });

  it('candidacies are newest first with their history', async () => {
    const { db } = testApp.deps;
    const person = await insertPerson(db);
    const office = await insertOffice(db);
    const older = await insertElection(db, { officeId: office.id, electionDate: '2025-11-04' });
    const newer = await insertElection(db, { officeId: office.id, electionDate: '2027-11-02' });
    const past = await insertCandidacy(db, {
      personId: person.id,
      electionId: older.id,
      status: 'lost',
    });
    const history = [
      { status: 'committee_registered', on: '2027-01-05', source_url: null },
      { status: 'qualified', on: '2027-03-01', source_url: 'https://example.test/fixture-list' },
    ];
    const next = await insertCandidacy(db, {
      personId: person.id,
      electionId: newer.id,
      status: 'qualified',
      statusHistory: history,
    });
    const detail = await detailOf(person.slug);
    expect(detail.candidacies.map((candidacy) => candidacy.id)).toEqual([next.id, past.id]);
    expect(detail.candidacies[0]?.statusHistory).toEqual([
      { status: 'committee_registered', on: '2027-01-05', dayKnown: false, sourceUrl: null },
      {
        status: 'qualified',
        on: '2027-03-01',
        dayKnown: false,
        sourceUrl: 'https://example.test/fixture-list',
      },
    ]);
    expect(detail.candidacies[0]).toMatchObject({
      electionDate: '2027-11-02',
      office: { id: office.id },
      person: { id: person.id },
    });
  });

  it('a race says whether its office lists its result, by the contest and never by a name', async () => {
    const { db } = testApp.deps;
    const person = await insertPerson(db);
    const office = await insertOffice(db);
    const other = await insertOffice(db);
    const raceOn = async (
      officeId: string,
      electionDate: string,
      kind: 'general' | 'primary',
      party: string | null = null,
    ): Promise<string> => {
      const election = await insertElection(db, { officeId, electionDate, kind, party });
      const race = await insertCandidacy(db, { personId: person.id, electionId: election.id });
      return race.id;
    };
    const counted = await raceOn(office.id, '2025-11-04', 'general');
    const primary = await raceOn(office.id, '2025-05-06', 'primary', 'democratic');
    const otherParty = await raceOn(office.id, '2023-05-02', 'primary', 'democratic');
    const elsewhere = await raceOn(other.id, '2025-11-04', 'general');
    const upcoming = await raceOn(office.id, '2027-11-02', 'general');
    const old = await raceOn(office.id, '2003-11-04', 'general');
    // Each names someone else, or no one: the name says nothing about whose race it was.
    await insertResult(db, { officeId: office.id, electionDate: '2025-11-04', kind: 'general' });
    await insertResult(db, {
      officeId: office.id,
      electionDate: '2025-05-06',
      kind: 'primary',
      party: 'democratic',
    });
    await insertResult(db, {
      officeId: office.id,
      electionDate: '2023-05-02',
      kind: 'primary',
      party: 'republican',
    });
    await insertResult(db, { officeId: office.id, electionDate: '2003-11-04', kind: 'general' });
    const onFile = async (): Promise<Record<string, boolean>> =>
      Object.fromEntries(
        (await detailOf(person.slug)).candidacies.map((race) => [race.id, race.resultOnFile]),
      );
    expect(await onFile()).toEqual({
      [counted]: true,
      [primary]: true,
      [otherParty]: false,
      [elsewhere]: false,
      [upcoming]: false,
      [old]: true,
    });
    // The office's page lists the ten newest: a result it does not list is no place to lead to.
    for (let year = 2005; year <= 2019; year += 2) {
      await insertResult(db, {
        officeId: office.id,
        electionDate: `${String(year)}-11-05`,
        kind: 'general',
      });
    }
    expect(await onFile()).toMatchObject({ [counted]: true, [old]: false });
  });

  it('of two races on one day the one the person is on the ballot for comes first', async () => {
    const { db } = testApp.deps;
    // Both ways round, so that no order of the ids can stand in for the rule.
    for (const statuses of [
      ['withdrawn', 'on_ballot'],
      ['on_ballot', 'withdrawn'],
    ] as const) {
      const person = await insertPerson(db);
      const ids: Record<string, string> = {};
      for (const status of statuses) {
        const office = await insertOffice(db);
        const election = await insertElection(db, {
          officeId: office.id,
          electionDate: '2027-11-02',
        });
        const race = await insertCandidacy(db, {
          personId: person.id,
          electionId: election.id,
          status,
        });
        ids[status] = race.id;
      }
      const detail = await detailOf(person.slug);
      expect(detail.candidacies.map((race) => race.id)).toEqual([ids.on_ballot, ids.withdrawn]);
    }
  });

  it('one follower of the person and of its claimed user counts once', async () => {
    const { db } = testApp.deps;
    const owner = await insertUser(db);
    const { person } = await holder({ claimedBy: owner.id });
    const both = await insertUser(db);
    const one = await insertUser(db);
    await insertFollow(db, { followerId: both.id, targetType: 'person', targetId: person.id });
    await insertFollow(db, { followerId: both.id, targetType: 'user', targetId: owner.id });
    await insertFollow(db, { followerId: one.id, targetType: 'user', targetId: owner.id });
    const detail = await detailOf(person.slug);
    expect(detail.followerCount).toBe(2);
    expect(detail.claimed).toBe(true);
    expect(detail.claimedBy?.id).toBe(owner.id);
  });

  it("a seat carries the zone of its office's place", async () => {
    const { db } = testApp.deps;
    const person = await insertPerson(db);
    const place = await insertJurisdiction(db, { timezone: 'Pacific/Honolulu' });
    const office = await insertOffice(db, { jurisdictionId: place.id });
    await insertOfficeholder(db, {
      personId: person.id,
      officeId: office.id,
      termEnd: '2026-12-31',
    });
    const detail = await detailOf(person.slug);
    expect(detail.seats[0]).toMatchObject({ termEnd: '2026-12-31', timezone: 'Pacific/Honolulu' });
  });

  it('the photo has no blurhash and the stored size', async () => {
    const { person } = await holder({
      photoKey: civicPhotoKey('c'.repeat(64)),
      photoWidth: 320,
      photoHeight: 400,
      photoCredit: 'Fixture Credit',
      photoLicense: 'CC-BY-4.0',
      photoSourceUrl: 'https://example.test/fixture-photo',
    });
    const detail = await detailOf(person.slug);
    expect(detail.photo).toMatchObject({
      kind: 'image',
      key: civicPhotoKey('c'.repeat(64)),
      width: 320,
      height: 400,
      blurhash: null,
    });
    expect(detail.photoLicense).toBe('CC-BY-4.0');
    expect(detail.photoSourceUrl).toBe('https://example.test/fixture-photo');
  });

  it('the photo credit is sent', async () => {
    const { person } = await holder({
      photoKey: civicPhotoKey('d'.repeat(64)),
      photoWidth: 200,
      photoHeight: 200,
      photoCredit: 'Fixture Credit',
    });
    expect((await detailOf(person.slug)).photoCredit).toBe('Fixture Credit');
    const { person: bare } = await holder();
    const detail = await detailOf(bare.slug);
    expect(detail.photo).toBeNull();
    expect(detail.photoCredit).toBeNull();
  });

  it('an unclaimed profile has the unclaimed forms of the candidate keys', async () => {
    const { person } = await holder({
      website: 'https://example.test/fixture-site',
      donateUrl: 'https://example.test/fixture-donate',
      volunteerUrl: 'https://example.test/fixture-volunteer',
      origin: { created_by: 'filing' },
    });
    const { auth } = await viewerAuth();
    for (const options of [{}, { auth }]) {
      const detail = await detailOf(person.slug, options);
      expect(detail).toMatchObject({
        photoSource: null,
        origin: 'filing',
        website: 'https://example.test/fixture-site',
        donateUrl: null,
        volunteerUrl: null,
        pendingLinks: null,
        claimedBy: null,
        // A seat but no candidacy: nothing to claim.
        tools: { claims: false, links: false, help: false },
        help: null,
        viewer: { isOwner: false, claimStatus: null, photoPending: false, pendingClaim: null },
      });
    }
  });

  it('the claimant sees their pending claim and nobody else does', async () => {
    const { db } = testApp.deps;
    const person = await candidateIn(testApp);
    const claimant = await memberOf(testApp);
    const claim = await insertClaim(db, {
      userId: claimant.user.id,
      personId: person.id,
      code: 'K7QM-2XRP',
      senderEmail: 'press@campaign.example.test',
    });
    const mine = await detailOf(person.slug, { auth: claimant.auth });
    expect(mine.viewer.claimStatus).toBe('pending');
    expect(mine.viewer.pendingClaim).toEqual({
      code: 'K7QM-2XRP',
      senderEmail: 'press@campaign.example.test',
      sendTo: CLAIMS_EMAIL,
    });
    const other = await memberOf(testApp);
    const theirs = await detailOf(person.slug, { auth: other.auth });
    expect(theirs.viewer.pendingClaim).toBeNull();
    expect(theirs.viewer.claimStatus).toBeNull();
    const loggedOut = await detailOf(person.slug);
    expect(loggedOut.viewer.pendingClaim).toBeNull();
    for (const response of [theirs, loggedOut]) {
      expect(JSON.stringify(response)).not.toContain('K7QM-2XRP');
    }
    await db
      .update(claims)
      .set({ status: 'approved', decidedAt: testApp.deps.clock.now() })
      .where(eq(claims.id, claim.id));
    const decided = await detailOf(person.slug, { auth: claimant.auth });
    expect(decided.viewer.pendingClaim).toBeNull();
    expect(decided.viewer.claimStatus).toBe('approved');
  });

  it('pendingClaim is null while the claims address is unset', async () => {
    const off = await createTestApp({ env: { CLAIMS_EMAIL: undefined } });
    const person = await candidateIn(off);
    const claimant = await memberOf(off);
    await insertClaim(off.deps.db, { userId: claimant.user.id, personId: person.id });
    const response = await off.request.get(`/v1/people/${person.slug}`, { auth: claimant.auth });
    const detail = PersonDetailSchema.parse(await response.json());
    expect(detail.viewer.claimStatus).toBe('pending');
    expect(detail.viewer.pendingClaim).toBeNull();
  });

  it('a claimed profile with stored links sends Donate and Volunteer in NC, WA and DC', async () => {
    for (const state of ['NC', 'WA', 'DC']) {
      const owner = await memberOf(testApp);
      const person = await candidateIn(testApp, state, {
        claimedBy: owner.user.id,
        donateUrl: `https://example.test/fixture-donate-${state}`,
        volunteerUrl: `https://example.test/fixture-volunteer-${state}`,
      });
      const detail = await detailOf(person.slug);
      expect(detail.donateUrl, state).toBe(`https://example.test/fixture-donate-${state}`);
      expect(detail.volunteerUrl, state).toBe(`https://example.test/fixture-volunteer-${state}`);
      expect(detail.tools.links, state).toBe(true);
      expect(detail.claimedBy?.id, state).toBe(owner.user.id);
    }
  });

  it('an unclaimed candidate has tools.claims true', async () => {
    for (const state of ['NC', 'WA', 'DC']) {
      const person = await candidateIn(testApp, state, {
        donateUrl: 'https://example.test/fixture-donate',
      });
      const detail = await detailOf(person.slug);
      expect(detail.tools, state).toEqual({ claims: true, links: false, help: false });
      // Unclaimed: the stored link is not sent.
      expect(detail.donateUrl, state).toBeNull();
    }
    // An approved claim closes the tool.
    const owner = await memberOf(testApp);
    const claimed = await candidateIn(testApp, 'ZZ', { claimedBy: owner.user.id });
    await insertClaim(testApp.deps.db, {
      userId: owner.user.id,
      personId: claimed.id,
      status: 'approved',
    });
    expect((await detailOf(claimed.slug)).tools.claims).toBe(false);
  });

  it('Donate and Volunteer are null when the state is switched off, even when stored', async () => {
    const owner = await memberOf(testApp);
    const person = await candidateIn(testApp, 'NC', {
      claimedBy: owner.user.id,
      donateUrl: 'https://example.test/fixture-donate',
      volunteerUrl: 'https://example.test/fixture-volunteer',
    });
    expect((await detailOf(person.slug)).donateUrl).toBe('https://example.test/fixture-donate');
    const restore = await switchToolsOff(testApp, 'NC');
    try {
      for (const options of [{}, { auth: owner.auth }]) {
        const detail = await detailOf(person.slug, options);
        expect(detail.donateUrl).toBeNull();
        expect(detail.volunteerUrl).toBeNull();
        expect(detail.tools).toEqual({ claims: false, links: false, help: false });
        expect(detail.help).toBeNull();
      }
    } finally {
      await restore();
    }
  });

  it('pendingLinks are shown to the owner only and are null for others, an admin among them, and logged out', async () => {
    const { db } = testApp.deps;
    const owner = await memberOf(testApp);
    const requestedAt = '2027-03-01T12:00:00.000Z';
    const person = await candidateIn(testApp, 'ZZ', {
      claimedBy: owner.user.id,
      pendingLinks: {
        website: 'https://example.test/fixture-site',
        donate_url: 'https://example.test/fixture-donate',
        volunteer_url: null,
        requested_at: requestedAt,
      },
    });
    expect((await detailOf(person.slug, { auth: owner.auth })).pendingLinks).toEqual({
      website: 'https://example.test/fixture-site',
      donateUrl: 'https://example.test/fixture-donate',
      volunteerUrl: null,
      requestedAt,
    });
    const other = await memberOf(testApp);
    const admin = await memberOf(testApp, {
      overrides: { role: 'admin', email: 'admin@example.test' },
    });
    for (const options of [{}, { auth: other.auth }, { auth: admin.auth }]) {
      expect((await detailOf(person.slug, options)).pendingLinks).toBeNull();
    }
    // With no pending set the owner gets null too.
    await db.update(people).set({ pendingLinks: null }).where(eq(people.id, person.id));
    expect((await detailOf(person.slug, { auth: owner.auth })).pendingLinks).toBeNull();
  });

  it('a blocked viewer sees the public record with claimedBy and help null', async () => {
    const { db } = testApp.deps;
    const owner = await memberOf(testApp);
    const person = await candidateIn(testApp, 'ZZ', { claimedBy: owner.user.id });
    const blocked = await memberOf(testApp);
    await insertBlock(db, { blockerId: owner.user.id, blockedId: blocked.user.id });
    const blocker = await memberOf(testApp);
    await insertBlock(db, { blockerId: blocker.user.id, blockedId: owner.user.id });
    const other = await memberOf(testApp);
    const visible = await detailOf(person.slug, { auth: other.auth });
    expect(visible.claimedBy?.id).toBe(owner.user.id);
    expect(visible.help).toEqual({ available: true, offered: false });
    expect(visible.tools.help).toBe(true);
    for (const viewer of [blocked, blocker]) {
      const detail = await detailOf(person.slug, { auth: viewer.auth });
      expect(detail.id).toBe(person.id);
      expect(detail.candidacies).toHaveLength(1);
      expect(detail.claimed).toBe(true);
      expect(detail.claimedBy).toBeNull();
      expect(detail.help).toBeNull();
      expect(detail.tools.help).toBe(false);
    }
  });

  it('photoSource is owner for an owner override, public_record for a bundle photo and null with none', async () => {
    const { person: owned } = await holder({
      photoKey:
        'people/0195d2c4-7a1e-7c3b-9f00-1b2c3d4e5f60/0195d2c4-7a1e-7c3b-9f00-1b2c3d4e5f61/320.jpg',
      photoWidth: 320,
      photoHeight: 320,
      overrides: { photo_key: { role: 'owner', at: '2027-03-01T12:00:00.000Z' } },
    });
    const { person: bundle } = await holder({
      photoKey: civicPhotoKey('f'.repeat(64)),
      photoWidth: 320,
      photoHeight: 400,
    });
    const { person: none } = await holder();
    expect((await detailOf(owned.slug)).photoSource).toBe('owner');
    expect((await detailOf(bundle.slug)).photoSource).toBe('public_record');
    expect((await detailOf(none.slug)).photoSource).toBeNull();
  });

  it("claimStatus is the viewer's newest claim and null logged out", async () => {
    const { db } = testApp.deps;
    const person = await candidateIn(testApp);
    const claimant = await memberOf(testApp);
    const now = testApp.deps.clock.now().getTime();
    await insertClaim(db, {
      userId: claimant.user.id,
      personId: person.id,
      status: 'rejected',
      createdAt: new Date(now - 20 * DAY_MS),
    });
    await insertClaim(db, {
      userId: claimant.user.id,
      personId: person.id,
      status: 'revoked',
      createdAt: new Date(now - 10 * DAY_MS),
    });
    expect((await detailOf(person.slug, { auth: claimant.auth })).viewer.claimStatus).toBe(
      'revoked',
    );
    expect((await detailOf(person.slug)).viewer.claimStatus).toBeNull();
    // Another person's claim is not this one's.
    const elsewhere = await candidateIn(testApp);
    expect((await detailOf(elsewhere.slug, { auth: claimant.auth })).viewer.claimStatus).toBeNull();
  });

  it('photoPending is true for the owner only', async () => {
    const owner = await memberOf(testApp);
    const person = await candidateIn(testApp, 'ZZ', {
      claimedBy: owner.user.id,
      photoPendingKey:
        'people/0195d2c4-7a1e-7c3b-9f00-1b2c3d4e5f60/0195d2c4-7a1e-7c3b-9f00-1b2c3d4e5f62/320.jpg',
    });
    const mine = await detailOf(person.slug, { auth: owner.auth });
    expect(mine.viewer.isOwner).toBe(true);
    expect(mine.viewer.photoPending).toBe(true);
    const other = await memberOf(testApp);
    for (const options of [{}, { auth: other.auth }]) {
      const detail = await detailOf(person.slug, options);
      expect(detail.viewer.isOwner).toBe(false);
      expect(detail.viewer.photoPending).toBe(false);
    }
  });

  it('viewer.following of a claimed person means the follow that Campaigns lists', async () => {
    const owner = await memberOf(testApp);
    const person = await candidateIn(testApp, 'ZZ', { claimedBy: owner.user.id });
    const follower = await memberOf(testApp);
    const { auth } = follower;
    const listed = async (): Promise<unknown[]> => {
      const response = await testApp.request.post('/v1/me/campaigns/query', { auth, body: {} });
      expect(response.status).toBe(200);
      const { items } = await response.json<{ items: { person: { id: string } }[] }>();
      return items.map((item) => item.person.id);
    };
    // A follow of the account alone is a follow of the account.
    await insertFollow(testApp.deps.db, {
      followerId: follower.user.id,
      targetType: 'user',
      targetId: owner.user.id,
    });
    const before = await detailOf(person.slug, { auth });
    expect(before.viewer.following).toBe(false);
    expect(before.followerCount).toBe(1);
    expect(before.claimedBy?.viewer.following).toBe(true);
    expect(await listed()).toEqual([]);

    const pressed = await testApp.request.post(`/v1/people/${person.id}/follow`, { auth });
    expect(pressed.status).toBe(200);
    expect((await detailOf(person.slug, { auth })).viewer.following).toBe(true);
    expect(await listed()).toEqual([person.id]);
  });

  it('help is null when unclaimed, for the owner and when the owner turned offers off', async () => {
    const viewer = await memberOf(testApp);
    const unclaimed = await candidateIn(testApp);
    expect((await detailOf(unclaimed.slug, { auth: viewer.auth })).help).toBeNull();

    const owner = await memberOf(testApp);
    const person = await candidateIn(testApp, 'ZZ', { claimedBy: owner.user.id });
    expect((await detailOf(person.slug, { auth: viewer.auth })).help).toEqual({
      available: true,
      offered: false,
    });
    expect((await detailOf(person.slug)).help).toEqual({ available: true, offered: false });
    await insertHelpOffer(testApp.deps.db, {
      userId: viewer.user.id,
      candidateUserId: owner.user.id,
    });
    expect((await detailOf(person.slug, { auth: viewer.auth })).help).toEqual({
      available: true,
      offered: true,
    });
    const own = await detailOf(person.slug, { auth: owner.auth });
    expect(own.help).toBeNull();
    expect(own.tools.help).toBe(false);

    await testApp.deps.db
      .update(users)
      .set({ acceptsHelp: false })
      .where(eq(users.id, owner.user.id));
    const off = await detailOf(person.slug, { auth: viewer.auth });
    expect(off.help).toBeNull();
    expect(off.tools.help).toBe(false);
  });

  it('no response contains photo_pending_key or a marker in pending_links for a logged-out or cross-user viewer', async () => {
    const owner = await memberOf(testApp);
    const secret = marker();
    const pendingKey = `people/0195d2c4-7a1e-7c3b-9f00-1b2c3d4e5f60/${secret}/320.jpg`;
    const person = await candidateIn(testApp, 'ZZ', {
      claimedBy: owner.user.id,
      photoPendingKey: pendingKey,
      pendingLinks: {
        website: `https://example.test/${secret}`,
        donate_url: null,
        volunteer_url: null,
        requested_at: '2027-03-01T12:00:00.000Z',
      },
    });
    const other = await memberOf(testApp);
    const admin = await memberOf(testApp, {
      overrides: { role: 'admin', email: 'admin@example.test' },
    });
    for (const options of [{}, { auth: other.auth }, { auth: admin.auth }]) {
      const text = await (await get(person.slug, options)).text();
      expect(text).not.toContain(secret);
      expect(text).not.toContain('photo_pending_key');
      expect(text).not.toContain('photoPendingKey');
    }
    // The owner is sent the pending links, never the pending photo key.
    const mine = await (await get(person.slug, { auth: owner.auth })).text();
    expect(mine).toContain(`https://example.test/${secret}`);
    expect(mine).not.toContain(pendingKey);
  });

  it('the loader gives the same summary as the page', async () => {
    const { person } = await holder({
      photoKey: civicPhotoKey('e'.repeat(64)),
      photoWidth: 100,
      photoHeight: 120,
    });
    const { userId, auth } = await viewerAuth();
    await insertFollow(testApp.deps.db, {
      followerId: userId,
      targetType: 'person',
      targetId: person.id,
    });
    const detail = await detailOf(person.slug, { auth });
    const loaded = await loadPersonSummaries(testApp.deps.db, {
      ids: [person.id],
      viewerId: userId,
      now: testApp.deps.clock.now(),
      ctx: civicReadContextOf(testApp.deps),
    });
    const summaryKeys = Object.keys(PersonSummarySchema.shape);
    const fromPage = Object.fromEntries(
      summaryKeys.map((key) => [
        key,
        key === 'viewer'
          ? { following: detail.viewer.following }
          : detail[key as keyof PersonDetail],
      ]),
    );
    expect(loaded.get(person.id)).toEqual(fromPage);
    expect(fromPage['viewer']).toEqual({ following: true });
  });
});

describe('GET /v1/people/:idOrSlug funding', () => {
  it("funding appears on a person's detail when on and is null when off", async () => {
    const { person } = await holder();
    const uncovered = (await holder()).person;
    await insertFederalScope(testApp.deps.db);
    await insertCoveredCycle(testApp.deps.db, { id: person.id, sourceKey: person.sourceKey });
    await turnRecordSwitches(testApp.deps.db, testApp.fakes.clock, { funding: false });
    expect((await detailOf(person.slug)).funding).toBeNull();
    await turnFundingOn(testApp);
    expect((await detailOf(person.slug)).funding).toEqual({ cycle: 2026 });
    expect((await detailOf(uncovered.slug)).funding).toEqual({ cycle: null });
  });
});

describe('GET /v1/people/:idOrSlug record', () => {
  it("record appears on a person's detail when on and is null when off", async () => {
    resetRecordContextCache();
    const f = await insertRecordFixture(testApp.deps.db);
    await turnRecordSwitches(testApp.deps.db, testApp.fakes.clock, { records: false });
    expect((await detailOf(f.member.slug)).record).toBeNull();
    await turnRecordSwitches(testApp.deps.db, testApp.fakes.clock, {
      records: true,
      directions: ['US'],
    });
    expect((await detailOf(f.member.slug)).record).toEqual({
      coverage: 'covered',
      countedVotes: 6,
      topicsWithCounts: 1,
    });
    expect((await detailOf(f.candidate.slug)).record).toEqual({
      coverage: 'no_covered_office',
      countedVotes: null,
      topicsWithCounts: null,
    });
    // A person with no record scope has no Record section.
    const { person } = await holder();
    expect((await detailOf(person.slug)).record).toBeNull();
    // The person's funding key sits beside it, null while Funding is off.
    expect((await detailOf(f.member.slug)).funding).toBeNull();
    await turnRecordSwitches(testApp.deps.db, testApp.fakes.clock, { records: false });
    expect((await detailOf(f.member.slug)).record).toBeNull();
  });
});

describe('GET /v1/people/:idOrSlug positions', () => {
  it('PersonDetail carries positions', async () => {
    resetRecordContextCache();
    const f = await insertRecordFixture(testApp.deps.db);
    await turnRecordSwitches(testApp.deps.db, testApp.fakes.clock, { records: false });
    expect((await detailOf(f.member.slug)).positions).toBeNull();
    await turnRecordSwitches(testApp.deps.db, testApp.fakes.clock, {
      records: true,
      lists: { US: 'on' },
      directions: ['US'],
    });
    // Logged out: the person's issues with at least two shown items.
    const loggedOut = await detailOf(f.member.slug);
    expect(loggedOut.positions?.map((entry) => [entry.issueId, entry.method])).toEqual([
      [f.issueId, 'template'],
    ]);
    expect(loggedOut.positions?.[0]?.basis).toEqual({ votes: 8, bills: 0, statements: 1 });
    // Signed in: the viewer's own issues, one with nothing shown left out.
    const { userId, auth } = await viewerAuth();
    const second =
      (
        await testApp.deps.db.execute<{ id: string }>(
          sql`select id from issues where id <> ${f.issueId} order by sort limit 1`,
          'objects',
        )
      )[0]?.id ?? '';
    await setUserIssues(testApp.deps.db, userId, [{ issueId: second }]);
    expect((await detailOf(f.member.slug, { auth })).positions).toEqual([]);
    await setUserIssues(testApp.deps.db, userId, [{ issueId: second }, { issueId: f.issueId }]);
    expect(
      (await detailOf(f.member.slug, { auth })).positions?.map((entry) => entry.issueId),
    ).toEqual([f.issueId]);
    // A person with no record scope has no Record section, and no positions.
    const { person } = await holder();
    expect((await detailOf(person.slug)).positions).toBeNull();
  });

  it('no-store when positions are sent', async () => {
    resetRecordContextCache();
    const f = await insertRecordFixture(testApp.deps.db);
    await turnRecordSwitches(testApp.deps.db, testApp.fakes.clock, { records: false });
    const hidden = await get(f.member.slug);
    expect(hidden.headers.get('cache-control')).toBe('private, no-cache');
    await turnRecordSwitches(testApp.deps.db, testApp.fakes.clock, {
      records: true,
      lists: { US: 'on' },
    });
    const shown = await get(f.member.slug);
    expect(shown.status).toBe(200);
    expect(shown.headers.get('cache-control')).toBe('no-store');
    expect(PersonDetailSchema.parse(await shown.json()).positions).not.toBeNull();
    // A person whose positions are null keeps the logged-out header.
    const { person } = await holder();
    expect((await get(person.slug)).headers.get('cache-control')).toBe('private, no-cache');
  });
});
