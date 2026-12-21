import type { UserRow } from '@citizenrun/db';
import {
  insertCandidacy,
  insertDeclaration,
  insertElection,
  insertJurisdiction,
  insertOffice,
  insertPerson,
  insertUpload,
} from '@citizenrun/db/testing';
import {
  ERROR_CODES,
  PersonDetailSchema,
  STATE_CODES,
  UserProfileSchema,
} from '@citizenrun/shared';
import type { ErrorCode, PersonDetail, UserProfile } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  FLAG_CACHE_PASSED_MS,
  memberOf,
  switchToolsOff,
} from '../services/people/testing/candidates.ts';
import { createTestApp } from '../testing/app.ts';
import type { TestApp } from '../testing/app.ts';
import type { TestAuth, TestResponse } from '../testing/request.ts';

// TEST-flags `candidate tools per state` (CTL-73, D-095, D-415 row 12): the per-state switch
// gates claims, "I'll help", Donate, Volunteer, the owner's links and the owner's photo in the
// state it is off in, and nowhere else. The flag reader caches state_rules for 30 seconds.

const CLAIMS_EMAIL = 'claims@example.test';
const CLAIM_BODY = {
  website: 'https://campaign.example.test',
  senderEmail: 'press@campaign.example.test',
};
const LINKS = {
  website: 'https://example.test/fixture-site',
  donateUrl: 'https://example.test/fixture-donate',
  volunteerUrl: 'https://example.test/fixture-volunteer',
};
type State = 'NC' | 'WA' | 'DC';

type Member = { user: UserRow; auth: TestAuth };

/** One state's fixtures: a claimed candidate and its owner, an unclaimed candidate, a declarer. */
type StateWorld = {
  owner: Member;
  claimedId: string;
  unclaimedId: string;
  declarer: Member;
};

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp({ env: { CLAIMS_EMAIL } });
});

async function stateWorld(state: State): Promise<StateWorld> {
  const { db } = testApp.deps;
  const jurisdiction = await insertJurisdiction(db, {
    state,
    name: `Fixture ${state} Jurisdiction`,
  });
  const office = await insertOffice(db, { jurisdictionId: jurisdiction.id });
  const election = await insertElection(db, { officeId: office.id });
  const owner = await memberOf(testApp, { overrides: { acceptsHelp: true } });
  const claimed = await insertPerson(db, { claimedBy: owner.user.id, ...LINKS });
  await insertCandidacy(db, { personId: claimed.id, electionId: election.id });
  const unclaimed = await insertPerson(db);
  await insertCandidacy(db, { personId: unclaimed.id, electionId: election.id });
  const declarer = await memberOf(testApp, { overrides: { acceptsHelp: true } });
  await insertDeclaration(db, {
    userId: declarer.user.id,
    officeId: office.id,
    electionId: null,
    public: true,
  });
  return { owner, claimedId: claimed.id, unclaimedId: unclaimed.id, declarer };
}

async function worlds(): Promise<Record<State, StateWorld>> {
  return {
    NC: await stateWorld('NC'),
    WA: await stateWorld('WA'),
    DC: await stateWorld('DC'),
  };
}

async function expectError(response: TestResponse, code: ErrorCode, label: string): Promise<void> {
  const text = await response.text();
  expect(response.status, `${label}: ${text}`).toBe(ERROR_CODES[code].status);
  expect(JSON.parse(text), label).toMatchObject({ error: { code } });
}

async function personAs(id: string, auth: TestAuth): Promise<PersonDetail> {
  const response = await testApp.request.get(`/v1/people/${id}`, { auth });
  const text = await response.text();
  expect(response.status, text).toBe(200);
  return PersonDetailSchema.parse(JSON.parse(text));
}

async function profileAs(handle: string, auth: TestAuth): Promise<UserProfile> {
  const response = await testApp.request.get(`/v1/users/${handle}`, { auth });
  const text = await response.text();
  expect(response.status, text).toBe(200);
  return UserProfileSchema.parse(JSON.parse(text));
}

function handleOf(member: Member): string {
  const handle = member.user.handle;
  if (handle === null) {
    throw new Error('the fixture member has no handle');
  }
  return handle;
}

/** Every route of the switch, as one state's viewer sees it, refused. */
async function expectRefused(world: StateWorld, viewer: Member, label: string): Promise<void> {
  const { db } = testApp.deps;
  await expectError(
    await testApp.request.post(`/v1/people/${world.unclaimedId}/claims`, {
      auth: viewer.auth,
      body: CLAIM_BODY,
    }),
    'candidate_tools_off',
    `${label} claim`,
  );
  for (const target of [world.owner, world.declarer]) {
    await expectError(
      await testApp.request.post(`/v1/users/${target.user.id}/help`, { auth: viewer.auth }),
      'help_not_available',
      `${label} help`,
    );
  }
  const detail = await personAs(world.claimedId, viewer.auth);
  expect(detail.tools, label).toEqual({ claims: false, links: false, help: false });
  expect(detail.help, label).toBeNull();
  expect(detail.donateUrl, label).toBeNull();
  expect(detail.volunteerUrl, label).toBeNull();
  // The columns still hold the links: the switch hides them, it never clears them.
  const [stored] = await db.execute<{ donate_url: string | null; volunteer_url: string | null }>(
    sql`select donate_url, volunteer_url from people where id = ${world.claimedId}::uuid`,
    'objects',
  );
  expect(stored, label).toEqual({ donate_url: LINKS.donateUrl, volunteer_url: LINKS.volunteerUrl });
  expect((await profileAs(handleOf(world.owner), viewer.auth)).help, label).toBeNull();
  await expectError(
    await testApp.request.patch(`/v1/people/${world.claimedId}/links`, {
      auth: world.owner.auth,
      body: { website: LINKS.website },
    }),
    'candidate_tools_off',
    `${label} links`,
  );
  const upload = await insertUpload(db, { userId: world.owner.user.id, purpose: 'person_photo' });
  await expectError(
    await testApp.request.put(`/v1/people/${world.claimedId}/photo`, {
      auth: world.owner.auth,
      body: { uploadKey: upload.key },
    }),
    'candidate_tools_off',
    `${label} photo`,
  );
}

/** Every route of the switch, as one state's viewer sees it, available. */
async function expectAvailable(world: StateWorld, viewer: Member, label: string): Promise<void> {
  const { db } = testApp.deps;
  const detail = await personAs(world.claimedId, viewer.auth);
  expect(detail.tools, label).toEqual({ claims: true, links: true, help: true });
  expect(detail.help, label).toEqual({ available: true, offered: false });
  expect(detail.donateUrl, label).toBe(LINKS.donateUrl);
  expect(detail.volunteerUrl, label).toBe(LINKS.volunteerUrl);
  expect((await profileAs(handleOf(world.owner), viewer.auth)).help, label).toEqual({
    available: true,
    offered: false,
  });
  for (const target of [world.owner, world.declarer]) {
    const offered = await testApp.request.post(`/v1/users/${target.user.id}/help`, {
      auth: viewer.auth,
    });
    expect(offered.status, `${label} help: ${await offered.text()}`).toBe(200);
  }
  const claimed = await testApp.request.post(`/v1/people/${world.unclaimedId}/claims`, {
    auth: viewer.auth,
    body: CLAIM_BODY,
  });
  expect(claimed.status, `${label} claim: ${await claimed.text()}`).toBe(201);
  // One open claim per user: the next state's claim needs this one decided.
  await db.execute(
    sql`update claims set status = 'rejected' where user_id = ${viewer.user.id}::uuid`,
  );
  const links = await testApp.request.patch(`/v1/people/${world.claimedId}/links`, {
    auth: world.owner.auth,
    body: { website: LINKS.website },
  });
  expect(links.status, `${label} links: ${await links.text()}`).toBe(200);
  const upload = await insertUpload(db, { userId: world.owner.user.id, purpose: 'person_photo' });
  const photo = await testApp.request.put(`/v1/people/${world.claimedId}/photo`, {
    auth: world.owner.auth,
    body: { uploadKey: upload.key },
  });
  expect(photo.status, `${label} photo: ${await photo.text()}`).toBe(200);
}

describe('candidate tools per state', () => {
  it('every row has candidate_tools on after the migration', async () => {
    const rows = await testApp.deps.db.execute<{ state: string; candidate_tools: boolean }>(
      sql`select state::text as state, candidate_tools from state_rules order by state`,
      'objects',
    );
    // The 50 states, DC and the five territories of the migration, and the harness's test row.
    expect(STATE_CODES).toHaveLength(56);
    expect(rows.map((row) => row.state).sort()).toEqual([...STATE_CODES, 'ZZ'].sort());
    expect(rows.filter((row) => !row.candidate_tools)).toEqual([]);
  });

  it('with candidate_tools off, the claim and help routes refuse', async () => {
    const world = await stateWorld('NC');
    const viewer = await memberOf(testApp);
    await switchToolsOff(testApp, 'NC');
    await expectRefused(world, viewer, 'NC off');
  });

  it('candidate tools per state', async () => {
    const all = await worlds();
    const viewer = await memberOf(testApp);
    const restore = await switchToolsOff(testApp, 'NC');
    await expectRefused(all.NC, viewer, 'NC off');
    // Every other state keeps every tool.
    await expectAvailable(all.WA, viewer, 'WA');
    await expectAvailable(all.DC, viewer, 'DC');
    // An admin who does not own the person is refused for that reason, never for the switch: the
    // admin path is the admin service's (D-801).
    const admin = await memberOf(testApp, {
      overrides: { role: 'admin', email: 'admin@example.test' },
    });
    await expectError(
      await testApp.request.patch(`/v1/people/${all.NC.claimedId}/links`, {
        auth: admin.auth,
        body: { donateUrl: 'https://example.test/admin-donate' },
      }),
      'forbidden',
      'NC admin links',
    );
    // Back on, and past the cache: NC works again.
    await restore();
    testApp.deps.clock.set(new Date(testApp.deps.clock.now().getTime() + FLAG_CACHE_PASSED_MS));
    await expectAvailable(all.NC, viewer, 'NC on again');
  });
});
