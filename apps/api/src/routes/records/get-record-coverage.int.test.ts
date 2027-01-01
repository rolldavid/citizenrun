import { insertJurisdiction, insertRateCounter, insertRecordBody } from '@citizenrun/db/testing';
import { RecordCoverageSchema } from '@citizenrun/shared';
import type { RecordCoverage } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  earlyInMinute,
  expectEnvelope,
  invalidFields,
  okBody,
  viewerAuth,
} from '../../services/funding/testing/routes.ts';
import { resetRecordContextCache } from '../../services/records/context.ts';
import {
  insertRecordFixture,
  turnRecordSwitches,
} from '../../services/records/testing/record-fixture.ts';
import type { RecordFixture } from '../../services/records/testing/record-fixture.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import type { TestRequestOptions, TestResponse } from '../../testing/request.ts';

// E-REC-07: TEST-api-REC for GET /v1/records/coverage, on the shared record fixture.

const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
/** record.read: 600 a minute per signed-in user. */
const RECORD_READS_PER_MINUTE = 600;
const NO_DATA_REASON = 'Fixture reason: the chamber publishes no roll calls.';
const COMPOSITION = {
  since_year: 2025,
  measures_counted: 12,
  r_for_d_against: 5,
  d_for_r_against: 4,
  both_majorities: 2,
  procedural_only: 1,
  signed_on: null,
};

let testApp: TestApp;
let f: RecordFixture;

beforeEach(async () => {
  testApp = await createTestApp();
  // The scope rules are cached per database handle, which the suites of this file share.
  resetRecordContextCache();
  earlyInMinute(testApp);
  f = await insertRecordFixture(testApp.deps.db);
});

async function turnOn(): Promise<void> {
  await turnRecordSwitches(testApp.deps.db, testApp.fakes.clock, {
    records: true,
    directions: ['US'],
  });
}

function get(query = '', options: TestRequestOptions = {}): Promise<TestResponse> {
  return testApp.request.get(`/v1/records/coverage${query}`, options);
}

async function coverage(query = ''): Promise<RecordCoverage> {
  return RecordCoverageSchema.parse(await okBody(await get(query)));
}

function bodyOf(body: RecordCoverage, key: string): RecordCoverage['bodies'][number] | undefined {
  return body.bodies.find((item) => item.bodyKey === key);
}

/** Two North Carolina chambers, both off: one with no vote data, one with numbers stored. */
async function ncBodies(): Promise<void> {
  await insertRecordBody(testApp.deps.db, {
    sourceKey: 'nc-senate',
    name: 'Fixture North Carolina Senate',
    scope: 'NC',
    state: 'NC',
    officeTypeIds: ['state-senate'],
    coverage: 'no_vote_data',
    coverageReason: NO_DATA_REASON,
    minutesUrl: 'https://fixture.example.test/nc-senate/minutes',
  });
  await insertRecordBody(testApp.deps.db, {
    sourceKey: 'nc-house',
    name: 'Fixture North Carolina House',
    scope: 'NC',
    state: 'NC',
    asOf: '2026-10-01',
    composition: COMPOSITION,
  });
}

describe('GET /v1/records/coverage', () => {
  it('ok', async () => {
    await turnOn();
    const body = await coverage();
    expect(body.bodies).toEqual([
      {
        bodyKey: 'us-house',
        name: expect.any(String) as unknown,
        tier: 'congress',
        scope: 'US',
        coverage: 'votes',
        stage: 'directed',
        asOf: '2026-11-01',
        minutesUrl: null,
        reason: null,
        composition: {
          counted: 7,
          rBackedDOpposed: 3,
          dBackedROpposed: 2,
          both: 1,
          proceduralOnly: 1,
          sinceYear: 2023,
        },
        asymmetry: null,
      },
    ]);
  });

  it('rejects invalid input', async () => {
    await turnOn();
    expect(await invalidFields(await get('?scope=us'))).toEqual(['scope']);
    expect(await invalidFields(await get('?scope=USA'))).toEqual(['scope']);
  });

  it('envelope on every error', async () => {
    await turnRecordSwitches(testApp.deps.db, testApp.fakes.clock, { records: false });
    await expectEnvelope(await get(), 'not_found');
    await turnOn();
    await expectEnvelope(await get('?scope=nc'), 'invalid_request');
  });

  it('a local body that is not shown is left out; a chamber that is not shown stays, with its reason', async () => {
    await turnOn();
    await ncBodies();
    for (const [n, stage] of (['off', 'listed'] as const).entries()) {
      await insertRecordBody(testApp.deps.db, {
        sourceKey: `legistar:fixture-city-${String(n)}`,
        name: `Fixture City Council ${String(n)}`,
        tier: 'local',
        scope: 'NC',
        state: 'NC',
        officeTypeIds: ['city-council'],
        legistarClient: `fixture-city-${String(n)}`,
        jurisdictionId: (await insertJurisdiction(testApp.deps.db, { kind: 'city' })).id,
        stage,
        listedOn: stage === 'listed' ? '2026-10-01' : null,
      });
    }
    const body = await coverage('?scope=NC');
    expect(body.bodies.map((item) => item.bodyKey).sort()).toEqual([
      'legistar:fixture-city-1',
      'nc-house',
      'nc-senate',
    ]);
    expect(bodyOf(body, 'nc-senate')?.reason).toBe(NO_DATA_REASON);
  });

  it('allows logged-out reads', async () => {
    await turnOn();
    const loggedOut = await get();
    expect(loggedOut.status).toBe(200);
    const { auth } = await viewerAuth(testApp);
    expect(await (await get('', { auth })).text()).toBe(await loggedOut.text());
  });

  it('rate-limited', async () => {
    await turnOn();
    const { userId, auth } = await viewerAuth(testApp);
    const now = testApp.deps.clock.now();
    const windowStart = new Date(Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS);
    await insertRateCounter(testApp.deps.db, {
      key: `u:${userId}:record_read:1m`,
      windowStart,
      count: RECORD_READS_PER_MINUTE,
    });
    const response = await get('', { auth });
    await expectEnvelope(response, 'rate_limited');
    const left = Math.ceil((windowStart.getTime() + MINUTE_MS - now.getTime()) / SECOND_MS);
    expect(response.headers.get('retry-after')).toBe(String(left));
  });

  it('switch off is 404', async () => {
    await turnRecordSwitches(testApp.deps.db, testApp.fakes.clock, { records: false });
    const off = await get();
    expect(off.status).toBe(404);
    const offText = await off.text();
    await turnOn();
    expect((await get()).status).toBe(200);
    const unknown = await testApp.request.get('/v1/measures/fixture-measure-unknown');
    expect(offText).toBe(await unknown.text());
  });

  it('no-store', async () => {
    await turnRecordSwitches(testApp.deps.db, testApp.fakes.clock, { records: false });
    await expectEnvelope(await get(), 'not_found');
    await turnOn();
    await okBody(await get());
    await expectEnvelope(await get('?scope=us'), 'invalid_request');
  });

  it('no forbidden key', async () => {
    await turnOn();
    await ncBodies();
    await okBody(await get());
  });

  it('records off is 404', async () => {
    await turnOn();
    expect((await get()).status).toBe(200);
    await turnRecordSwitches(testApp.deps.db, testApp.fakes.clock, { records: false });
    await expectEnvelope(await get(), 'not_found');
  });

  it('a body off appears with stage off and no numbers', async () => {
    await turnOn();
    await ncBodies();
    const body = await coverage();
    expect(bodyOf(body, 'nc-senate')).toEqual({
      bodyKey: 'nc-senate',
      name: 'Fixture North Carolina Senate',
      tier: 'state',
      scope: 'NC',
      coverage: 'no_vote_data',
      stage: 'off',
      asOf: null,
      minutesUrl: 'https://fixture.example.test/nc-senate/minutes',
      reason: NO_DATA_REASON,
      composition: null,
      asymmetry: null,
    });
    // A body with stored numbers that is off shows none of them.
    expect(bodyOf(body, 'nc-house')).toMatchObject({
      stage: 'off',
      asOf: '2026-10-01',
      reason: null,
      composition: null,
      asymmetry: null,
    });
  });

  it("composition numbers equal the bundle's", async () => {
    await turnOn();
    await ncBodies();
    await testApp.deps.db.execute(
      sql`update record_bodies set stage = 'listed', listed_on = '2026-10-01'
          where source_key = 'nc-house'`,
    );
    const house = bodyOf(await coverage(), 'nc-house');
    expect(house?.stage).toBe('listed');
    expect(house?.composition).toEqual({
      counted: COMPOSITION.measures_counted,
      rBackedDOpposed: COMPOSITION.r_for_d_against,
      dBackedROpposed: COMPOSITION.d_for_r_against,
      both: COMPOSITION.both_majorities,
      proceduralOnly: COMPOSITION.procedural_only,
      sinceYear: COMPOSITION.since_year,
    });
  });

  it('asymmetry keeps neither and its date', async () => {
    await turnOn();
    const asymmetry = {
      as_of: '2026-10-15',
      by_yes_majority: [
        { majority: 'republican', labels: 40, audit_errors: 2, disputes_upheld: 1 },
        { majority: 'democratic', labels: 38, audit_errors: 1, disputes_upheld: 0 },
        { majority: 'both', labels: 12, audit_errors: 0, disputes_upheld: 0 },
        { majority: 'neither', labels: 3, audit_errors: 0, disputes_upheld: 0 },
      ],
    };
    await testApp.deps.db.execute(
      sql`update record_bodies set asymmetry = ${JSON.stringify(asymmetry)}::jsonb
          where id = ${f.bodyId}::uuid`,
    );
    expect(bodyOf(await coverage(), 'us-house')?.asymmetry).toEqual({
      asOf: '2026-10-15',
      byMajority: [
        { majority: 'republican', labels: 40, errors: 2, upheldDisputes: 1 },
        { majority: 'democratic', labels: 38, errors: 1, upheldDisputes: 0 },
        { majority: 'both', labels: 12, errors: 0, upheldDisputes: 0 },
        { majority: 'neither', labels: 3, errors: 0, upheldDisputes: 0 },
      ],
    });
  });

  it('the scope filter keeps one scope', async () => {
    await turnOn();
    await ncBodies();
    expect((await coverage()).bodies.map((body) => body.bodyKey)).toEqual([
      'us-house',
      'nc-senate',
      'nc-house',
    ]);
    expect((await coverage('?scope=NC')).bodies.map((body) => body.bodyKey)).toEqual([
      'nc-senate',
      'nc-house',
    ]);
    expect((await coverage('?scope=US')).bodies.map((body) => body.bodyKey)).toEqual(['us-house']);
    expect((await coverage('?scope=WA')).bodies).toEqual([]);
  });
});
