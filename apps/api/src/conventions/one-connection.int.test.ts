import { createDb, createPool } from '@citizenrun/db';
import {
  getTestDatabaseUrl,
  insertCandidacy,
  insertElection,
  insertJurisdiction,
  insertOffice,
  insertPerson,
  insertUpload,
} from '@citizenrun/db/testing';
import { sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  insertRecordFixture,
  turnRecordSwitches,
} from '../services/records/testing/record-fixture.ts';
import { resetRecordContextCache } from '../services/records/context.ts';
import { candidateIn, memberOf } from '../services/people/testing/candidates.ts';
import { createTestApp } from '../testing/app.ts';
import type { TestApp } from '../testing/app.ts';

// D-138: a request holds one database connection at a time. Each write here runs on an app whose
// pool has a single connection and which has read no flag yet. A read on the pool from inside the
// write's transaction would wait for the connection the transaction holds, and never answer; with the
// service's pool of ten, ten such requests at once wait on each other in the same way.

const CLAIMS_EMAIL = 'claims@example.test';

let pool: ReturnType<typeof createPool>;
let testApp: TestApp;

beforeEach(async () => {
  resetRecordContextCache();
  pool = createPool(getTestDatabaseUrl(), { max: 1, applicationName: 'os-test-one' });
  testApp = await createTestApp({ db: createDb(pool), env: { CLAIMS_EMAIL } });
});

afterEach(async () => {
  resetRecordContextCache();
  await pool.end();
});

describe('writes on a pool of one connection', () => {
  it('a claim answers', async () => {
    const person = await candidateIn(testApp);
    const { auth } = await memberOf(testApp);
    const response = await testApp.request.post(`/v1/people/${person.id}/claims`, {
      auth,
      body: {
        website: 'https://www.jane-for-council.example.test/about',
        senderEmail: 'press@jane-for-council.example.test',
      },
    });
    expect(response.status).toBe(201);
  });

  it('a change of links answers', async () => {
    const { user, auth } = await memberOf(testApp);
    const person = await candidateIn(testApp, 'ZZ', { claimedBy: user.id });
    const response = await testApp.request.patch(`/v1/people/${person.id}/links`, {
      auth,
      body: { website: 'https://example.test/fixture-site' },
    });
    expect(response.status).toBe(200);
  });

  it('a new photo answers', async () => {
    const { user, auth } = await memberOf(testApp);
    const person = await candidateIn(testApp, 'ZZ', { claimedBy: user.id });
    const upload = await insertUpload(testApp.deps.db, {
      userId: user.id,
      purpose: 'person_photo',
    });
    const response = await testApp.request.put(`/v1/people/${person.id}/photo`, {
      auth,
      body: { uploadKey: upload.key },
    });
    expect(response.status).toBe(200);
  });

  it('an offer of help answers', async () => {
    const { db } = testApp.deps;
    const { auth } = await memberOf(testApp);
    const { user: candidate } = await memberOf(testApp, {
      overrides: { dmPolicy: 'everyone' },
    });
    const jurisdiction = await insertJurisdiction(db, { state: 'ZZ' });
    const office = await insertOffice(db, { jurisdictionId: jurisdiction.id });
    const election = await insertElection(db, { officeId: office.id });
    const person = await insertPerson(db, { claimedBy: candidate.id });
    await insertCandidacy(db, { personId: person.id, electionId: election.id });
    const response = await testApp.request.post(`/v1/users/${candidate.id}/help`, { auth });
    expect(response.status).toBe(200);
  });

  it('a reply on the record answers', async () => {
    const { db, clock } = testApp.deps;
    const fixture = await insertRecordFixture(db);
    await db.execute(
      sql`insert into state_rules (state) values ('ZZ') on conflict (state) do nothing`,
    );
    await turnRecordSwitches(db, clock, {
      records: true,
      lists: { US: 'on' },
      directions: ['US'],
    });
    const { user, auth } = await memberOf(testApp);
    await db.execute(
      sql`update people set claimed_by = ${user.id}::uuid where id = ${fixture.member.id}::uuid`,
    );
    resetRecordContextCache();
    const response = await testApp.request.put(
      `/v1/people/${fixture.member.id}/replies/${fixture.issueId}`,
      { auth, body: { text: 'Fixture reply: my vote followed the committee text.' } },
    );
    expect(response.status).toBe(200);
  });
});
