import type { Db } from '@citizenrun/db';
import { insertRateCounter, insertUser } from '@citizenrun/db/testing';
import { PersonDocumentsSchema, RecordReportCreatedSchema } from '@citizenrun/shared';
import type { PersonDocuments } from '@citizenrun/shared';
import { reasonsFor } from '@citizenrun/shared/record';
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
import { insertDocumentSet } from '../../services/records/testing/person-documents.ts';
import type { FixtureDocument } from '../../services/records/testing/person-documents.ts';
import {
  insertRecordFixture,
  turnRecordSwitches,
} from '../../services/records/testing/record-fixture.ts';
import type { RecordFixture } from '../../services/records/testing/record-fixture.ts';
import { signIn } from '../../testing/auth.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import type { TestAuth, TestRequestOptions, TestResponse } from '../../testing/request.ts';
import { buildOpenApiDocument } from '../../openapi.ts';
import { getPersonDocumentsRoute } from './get-person-documents.ts';

// E-REC-11: TEST-api-REC for GET /v1/people/:id/documents, and a dispute on a person document
// through E-REC-05.

const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const DAY_MS = 24 * 60 * MINUTE_MS;
/** record.read: 600 a minute per signed-in user. */
const RECORD_READS_PER_MINUTE = 600;
const UNKNOWN_ID = '00000000-0000-7000-8000-00000000ffff';

let testApp: TestApp;
let db: Db;
let f: RecordFixture;
let held: FixtureDocument;

beforeEach(async () => {
  resetRecordContextCache();
  testApp = await createTestApp();
  earlyInMinute(testApp);
  db = testApp.deps.db;
  f = await insertRecordFixture(db);
  const set = await insertDocumentSet(db, f.member.id);
  const first = set.ethics[1];
  if (first === undefined) throw new Error('no fixture document');
  held = first;
});

async function on(disclosures = true): Promise<void> {
  await turnRecordSwitches(db, testApp.deps.clock, { disclosures });
  resetRecordContextCache();
}

function get(personId: string, options: TestRequestOptions = {}): Promise<TestResponse> {
  return testApp.request.get(`/v1/people/${personId}/documents`, options);
}

async function documents(personId: string = f.member.id): Promise<PersonDocuments> {
  return PersonDocumentsSchema.parse(await okBody(await get(personId)));
}

/** A finished user a month old, signed in by bearer. */
async function reporter(): Promise<TestAuth> {
  const createdAt = new Date(testApp.deps.clock.now().getTime() - 30 * DAY_MS);
  const row = await insertUser(db, { createdAt, onboardedAt: createdAt });
  return signIn(db, row, 'bearer');
}

function dispute(sourceUrl: string, reason = 'wrong_person'): Promise<TestResponse> {
  return reporter().then((auth) =>
    testApp.request.post('/v1/record-reports', {
      auth,
      body: { targetType: 'person_document', targetKey: held.sourceKey, reason, sourceUrl },
    }),
  );
}

describe('GET /v1/people/:id/documents', () => {
  it('ok', async () => {
    await on();
    const body = await documents();
    expect(body.ethics).toHaveLength(2);
    expect(body.financialDisclosures).toHaveLength(2);
  });

  it("the route's schema and rate limit", () => {
    expect(getPersonDocumentsRoute.operationId).toBe('getPersonDocuments');
    expect(getPersonDocumentsRoute.path).toBe('/people/{id}/documents');
    expect(getPersonDocumentsRoute['x-route']).toEqual({
      auth: 'optional',
      rateLimit: 'record.read',
      public: true,
    });
    const operation = (
      buildOpenApiDocument()['paths'] as Record<string, Record<string, Record<string, unknown>>>
    )['/v1/people/{id}/documents']?.['get'];
    expect(operation?.['operationId']).toBe('getPersonDocuments');
    expect(operation?.['x-route']).toEqual({
      auth: 'optional',
      rateLimit: 'record.read',
      public: true,
    });
    expect(JSON.stringify(operation?.['responses'])).toContain(
      '#/components/schemas/PersonDocuments',
    );
  });

  it('rejects invalid input', async () => {
    await on();
    expect(await invalidFields(await get('not-a-uuid'))).toContain('id');
  });

  it('envelope on every error', async () => {
    await on();
    await expectEnvelope(await get('not-a-uuid'), 'invalid_request');
    await expectEnvelope(await get(UNKNOWN_ID), 'not_found');
  });

  it('allows logged-out reads', async () => {
    await on();
    expect((await get(f.member.id)).status).toBe(200);
  });

  it('rate-limited', async () => {
    await on();
    const { userId, auth } = await viewerAuth(testApp);
    const now = testApp.deps.clock.now();
    const windowStart = new Date(Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS);
    await insertRateCounter(db, {
      key: `u:${userId}:record_read:1m`,
      windowStart,
      count: RECORD_READS_PER_MINUTE,
    });
    const response = await get(f.member.id, { auth });
    await expectEnvelope(response, 'rate_limited');
    expect(Number(response.headers.get('retry-after'))).toBeGreaterThan(0);
  });

  it('switch off is 404 with the body of an unknown id, never an empty list', async () => {
    const off = await expectEnvelope(await get(f.member.id), 'not_found');
    const unknown = await expectEnvelope(await get(UNKNOWN_ID), 'not_found');
    expect(off).toEqual(unknown);
  });

  it('no-store on a 200 and on a 404', async () => {
    await expectEnvelope(await get(f.member.id), 'not_found');
    await on();
    await okBody(await get(f.member.id));
  });

  it('no forbidden key', async () => {
    await on();
    await documents();
  });
});

describe('a dispute on a person document (E-REC-05)', () => {
  it('a person_document dispute holds the document at once', async () => {
    await on();
    expect(reasonsFor('person_document')).toEqual(['wrong_person', 'wrong_value']);
    const response = await dispute('https://ethics.house.gov/fixture-statement-2/');
    const text = await response.text();
    expect(response.status, text).toBe(201);
    const created = RecordReportCreatedSchema.parse(JSON.parse(text));
    expect(created.held).toBe(true);
    const holds = await db.execute<{ target_id: string; person_id: string; status: string }>(
      sql`select target_id, person_id, status from record_holds
          where target_type = 'person_document' and target_key = ${held.sourceKey}`,
      'objects',
    );
    expect(holds).toEqual([{ target_id: held.id, person_id: f.member.id, status: 'active' }]);
    // The next read shows the document under review with no quote, at once.
    const doc = (await documents()).ethics.find((d) => d.key === held.sourceKey);
    expect(doc).toMatchObject({ underReview: true, quote: null });
    // A second report joins the hold.
    const again = await dispute('https://ethics.house.gov/press-releases/', 'wrong_value');
    expect(again.status).toBe(201);
    const count = await db.execute<{ n: number }>(
      sql`select count(*)::int as n from record_holds where target_key = ${held.sourceKey}`,
      'objects',
    );
    expect(count[0]?.n).toBe(1);
  });

  it("a link off the document's own hosts is 422 source_not_official", async () => {
    await on();
    await expectEnvelope(
      await dispute('https://news.example.org/fixture-story'),
      'source_not_official',
    );
  });

  it('with the switch off the document is 404 to a dispute', async () => {
    await expectEnvelope(
      await dispute('https://ethics.house.gov/fixture-statement-2/'),
      'not_found',
    );
  });
});
