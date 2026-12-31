import type { Db } from '@citizenrun/db';
import {
  insertJurisdiction,
  insertMeasure,
  insertOffice,
  insertPerson,
  insertRateCounter,
} from '@citizenrun/db/testing';
import { ExecutiveActionRowPageSchema, newId } from '@citizenrun/shared';
import type { ExecutiveActionRowPage } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { buildOpenApiDocument } from '../../openapi.ts';
import {
  earlyInMinute,
  expectEnvelope,
  invalidFields,
  okBody,
  viewerAuth,
} from '../../services/funding/testing/routes.ts';
import { resetRecordContextCache } from '../../services/records/context.ts';
import { turnRecordSwitches } from '../../services/records/testing/record-fixture.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import type { TestRequestOptions, TestResponse } from '../../testing/request.ts';
import { listOfficeExecutiveActionsRoute } from './list-office-executive-actions.ts';

// E-REC-13: TEST-api-REC for GET /v1/offices/:id/executive-actions. Made-up rows named "Fixture":
// a chief executive's office with acts by a known holder, by an unknown one and by one the source
// names otherwise (a conflict), and an NC governor's office with one veto and one 287(g) row kept
// apart on a sheriff's office.

const MINUTE_MS = 60_000;
/** record.read: 600 a minute per signed-in user. */
const RECORD_READS_PER_MINUTE = 600;
const UNKNOWN_ID = '00000000-0000-7000-8000-00000000ffff';
const CHECKED_AT = '2026-12-01T12:00:00.000Z';
const SOURCE = 'https://fixture.example.gov/actions/';

type Fixture = {
  person: { id: string };
  chief: { id: string };
  governor: { id: string };
  sheriff: { id: string };
  measure: { key: string; slug: string };
};

type ActionInput = {
  key: string;
  kind: string;
  scope: string;
  officeId: string;
  date: string;
  personId?: string | null;
  conflict?: boolean;
  measureKey?: string | null;
  measureId?: string | null;
  agreementModel?: string | null;
};

let testApp: TestApp;
let db: Db;
let f: Fixture;

async function insertAction(a: ActionInput): Promise<void> {
  const personId = a.personId ?? null;
  await db.execute(
    sql`insert into executive_actions (
          id, source_key, kind, scope, office_id, person_id, holder_basis, holder_conflict,
          measure_key, measure_id, identifier, title, action_date, action_text, number,
          agreement_model, source_url, document_url, checked_at)
        values (
          ${newId()}::uuid, ${a.key}, ${a.kind}, ${a.scope}, ${a.officeId}::uuid,
          ${personId}::uuid, ${personId === null ? null : 'term_dates'}, ${a.conflict ?? false},
          ${a.measureKey ?? null}, ${a.measureId ?? null}::uuid, null, ${`Fixture act ${a.key}`},
          ${a.date}::date, 'Fixture words', null, ${a.agreementModel ?? null}, ${SOURCE}, null,
          ${CHECKED_AT}::timestamptz)`,
  );
}

async function insertFixture(): Promise<Fixture> {
  const nation = await insertJurisdiction(db, { state: 'US' });
  const nc = await insertJurisdiction(db, { state: 'NC' });
  const chief = await insertOffice(db, {
    jurisdictionId: nation.id,
    officeTypeId: 'us-president',
    title: 'Fixture Chief Executive',
  });
  const governor = await insertOffice(db, {
    jurisdictionId: nc.id,
    officeTypeId: 'governor',
    title: 'Fixture Governor',
  });
  const sheriff = await insertOffice(db, {
    jurisdictionId: nc.id,
    officeTypeId: 'sheriff',
    title: 'Fixture Sheriff',
  });
  const person = await insertPerson(db, { name: 'Fixture Executive' });
  const measure = await insertMeasure(db, { sourceKey: 'congress:119:hr:9101' });
  await insertAction({
    key: 'exec:US:bill_signed:congress:119:hr:9101',
    kind: 'bill_signed',
    scope: 'US',
    officeId: chief.id,
    date: '2025-03-03',
    personId: person.id,
    measureKey: measure.sourceKey,
    measureId: measure.id,
  });
  await insertAction({
    key: 'exec:US:bill_pocket_veto:congress:119:hr:9102',
    kind: 'bill_pocket_veto',
    scope: 'US',
    officeId: chief.id,
    date: '2025-02-14',
    personId: person.id,
    measureKey: 'congress:119:hr:9102',
  });
  await insertAction({
    key: 'exec:US:executive_order:99002',
    kind: 'executive_order',
    scope: 'US',
    officeId: chief.id,
    date: '2025-01-25',
    conflict: true,
  });
  await insertAction({
    key: 'exec:US:executive_order:99001',
    kind: 'executive_order',
    scope: 'US',
    officeId: chief.id,
    date: '2025-01-10',
  });
  await insertAction({
    key: 'exec:NC:bill_vetoed:openstates:ocd-bill/fixture-9',
    kind: 'bill_vetoed',
    scope: 'NC',
    officeId: governor.id,
    date: '2024-04-01',
    measureKey: 'openstates:ocd-bill/fixture-9',
  });
  await insertAction({
    key: `exec:NC:agreement_287g:fixture-sheriff@2025-05-01`,
    kind: 'agreement_287g',
    scope: 'NC',
    officeId: sheriff.id,
    date: '2025-05-01',
    agreementModel: 'jail_enforcement',
  });
  return {
    person: { id: person.id },
    chief: { id: chief.id },
    governor: { id: governor.id },
    sheriff: { id: sheriff.id },
    measure: { key: measure.sourceKey, slug: measure.slug },
  };
}

beforeEach(async () => {
  resetRecordContextCache();
  testApp = await createTestApp();
  earlyInMinute(testApp);
  db = testApp.deps.db;
  f = await insertFixture();
});

async function on(lists: Record<string, 'on' | 'off'> = {}): Promise<void> {
  await turnRecordSwitches(db, testApp.deps.clock, { records: true, lists });
  resetRecordContextCache();
}

function get(
  officeId: string,
  query = '',
  options: TestRequestOptions = {},
): Promise<TestResponse> {
  return testApp.request.get(`/v1/offices/${officeId}/executive-actions${query}`, options);
}

async function page(officeId: string, query = ''): Promise<ExecutiveActionRowPage> {
  return ExecutiveActionRowPageSchema.parse(await okBody(await get(officeId, query)));
}

describe('GET /v1/offices/:id/executive-actions', () => {
  it('ok', async () => {
    await on();
    const body = await page(f.chief.id);
    expect(body.items.map((row) => row.key)).toEqual([
      'exec:US:bill_signed:congress:119:hr:9101',
      'exec:US:bill_pocket_veto:congress:119:hr:9102',
      'exec:US:executive_order:99002',
      'exec:US:executive_order:99001',
    ]);
    expect(body.items.every((row) => row.office.id === f.chief.id)).toBe(true);
    expect(body.items[0]?.measure).toEqual(f.measure);
    expect(body.nextCursor).toBeNull();
  });

  it("the route's schema and rate limit", () => {
    expect(listOfficeExecutiveActionsRoute.operationId).toBe('listOfficeExecutiveActions');
    expect(listOfficeExecutiveActionsRoute.path).toBe('/offices/{id}/executive-actions');
    expect(listOfficeExecutiveActionsRoute['x-route']).toEqual({
      auth: 'optional',
      rateLimit: 'record.read',
      public: true,
    });
    const operation = (
      buildOpenApiDocument()['paths'] as Record<string, Record<string, Record<string, unknown>>>
    )['/v1/offices/{id}/executive-actions']?.['get'];
    expect(operation?.['operationId']).toBe('listOfficeExecutiveActions');
    expect(JSON.stringify(operation?.['responses'])).toContain(
      '#/components/schemas/ExecutiveActionRowPage',
    );
  });

  it('order and paging', async () => {
    await on();
    const keys: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const query: string = cursor === null ? '?limit=1' : `?limit=1&cursor=${cursor}`;
      const body: ExecutiveActionRowPage = await page(f.chief.id, query);
      expect(body.items).toHaveLength(1);
      keys.push(...body.items.map((row) => row.key));
      cursor = body.nextCursor;
      pages += 1;
    } while (cursor !== null && pages < 10);
    expect(pages).toBe(4);
    expect(keys).toEqual((await page(f.chief.id)).items.map((row) => row.key));
  });

  it('pages with cursors: a cursor the server did not make is 400', async () => {
    await on();
    await expectEnvelope(await get(f.chief.id, '?cursor=%25%25'), 'invalid_cursor');
  });

  it('a row with person null: the holder on that date is not known', async () => {
    await on();
    const row = (await page(f.chief.id)).items.find(
      (item) => item.key === 'exec:US:executive_order:99001',
    );
    expect(row).toMatchObject({ person: null, holderBasis: null, holderConflict: false });
  });

  it('a conflict row is listed with no person and the conflict marked', async () => {
    await on();
    const row = (await page(f.chief.id)).items.find(
      (item) => item.key === 'exec:US:executive_order:99002',
    );
    expect(row).toMatchObject({ person: null, holderBasis: null, holderConflict: true });
  });

  it('a row whose measure is not loaded has measure null', async () => {
    await on();
    const row = (await page(f.chief.id)).items.find(
      (item) => item.key === 'exec:US:bill_pocket_veto:congress:119:hr:9102',
    );
    expect(row?.measure).toBeNull();
    expect(row?.person).toEqual({ id: f.person.id, name: 'Fixture Executive' });
  });

  it("a 287(g) row carries its support model and the sheriff's office", async () => {
    await on();
    const body = await page(f.sheriff.id);
    expect(body.items).toHaveLength(1);
    expect(body.items[0]).toMatchObject({
      kind: 'agreement_287g',
      agreementModel: 'jail_enforcement',
      office: { id: f.sheriff.id, title: 'Fixture Sheriff' },
      measure: null,
    });
  });

  it('a kind filter keeps one kind', async () => {
    await on();
    const orders = await page(f.chief.id, '?kind=executive_order');
    expect(orders.items.map((row) => row.key)).toEqual([
      'exec:US:executive_order:99002',
      'exec:US:executive_order:99001',
    ]);
    expect((await page(f.chief.id, '?kind=tie_breaking_vote')).items).toEqual([]);
  });

  it("an office whose scope has lists off is 404, and another scope's office still answers", async () => {
    await on({ NC: 'off' });
    await expectEnvelope(await get(f.governor.id), 'not_found');
    expect((await page(f.chief.id)).items).toHaveLength(4);
  });

  it('a retired office is 404', async () => {
    await on();
    await db.execute(sql`update offices set retired_at = now() where id = ${f.governor.id}::uuid`);
    await expectEnvelope(await get(f.governor.id), 'not_found');
  });

  it('an office with no executive action answers an empty page', async () => {
    await on();
    const nc = await insertJurisdiction(db, { state: 'NC' });
    const quiet = await insertOffice(db, { jurisdictionId: nc.id, officeTypeId: 'governor' });
    expect(await page(quiet.id)).toEqual({ items: [], nextCursor: null });
  });

  it('rejects invalid input', async () => {
    await on();
    expect(await invalidFields(await get('not-a-uuid'))).toContain('id');
    expect(await invalidFields(await get(f.chief.id, '?kind=proclamation'))).toContain('kind');
    expect(await invalidFields(await get(f.chief.id, '?limit=0'))).toContain('limit');
  });

  it('envelope on every error', async () => {
    await on();
    await expectEnvelope(await get('not-a-uuid'), 'invalid_request');
    await expectEnvelope(await get(UNKNOWN_ID), 'not_found');
  });

  it('allows logged-out reads', async () => {
    await on();
    expect((await get(f.chief.id)).status).toBe(200);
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
    const response = await get(f.chief.id, '', { auth });
    await expectEnvelope(response, 'rate_limited');
    expect(Number(response.headers.get('retry-after'))).toBeGreaterThan(0);
  });

  it('switch off is 404: records_on off answers as an unknown id', async () => {
    await turnRecordSwitches(db, testApp.deps.clock, { records: false });
    const off = await expectEnvelope(await get(f.chief.id), 'not_found');
    const unknown = await expectEnvelope(await get(UNKNOWN_ID), 'not_found');
    expect(off).toEqual(unknown);
  });

  it('no-store on a 200 and on a 404', async () => {
    await turnRecordSwitches(db, testApp.deps.clock, { records: false });
    await expectEnvelope(await get(f.chief.id), 'not_found');
    await on();
    await okBody(await get(f.chief.id));
  });

  it('no forbidden key', async () => {
    await on();
    await page(f.chief.id);
  });
});
