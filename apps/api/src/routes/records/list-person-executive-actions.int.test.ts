import type { Db } from '@citizenrun/db';
import {
  insertJurisdiction,
  insertMeasure,
  insertOffice,
  insertOfficeholder,
  insertPerson,
  insertRateCounter,
  insertRecordOverride,
  insertUser,
} from '@citizenrun/db/testing';
import {
  ExecutiveActionRowPageSchema,
  PersonRecordSchema,
  RecordReportCreatedSchema,
  newId,
} from '@citizenrun/shared';
import type { PersonRecord } from '@citizenrun/shared';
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
import {
  insertRecordFixture,
  turnRecordSwitches,
} from '../../services/records/testing/record-fixture.ts';
import { signIn } from '../../testing/auth.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import type { TestAuth, TestRequestOptions, TestResponse } from '../../testing/request.ts';
import { listPersonExecutiveActionsRoute } from './list-person-executive-actions.ts';

// E-REC-12: TEST-api-REC for GET /v1/people/:id/executive-actions. Made-up rows named "Fixture":
// one person who acted as an NC governor and then as the chief executive, and two acts of the chief
// executive's office whose holder is not the person's (one unknown, one in conflict).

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
  measure: { key: string; slug: string };
};

type ActionInput = {
  key: string;
  kind: string;
  scope: string;
  officeId: string;
  date: string;
  personId?: string | null;
  basis?: 'term_dates' | 'term_dates_and_source';
  conflict?: boolean;
  measureKey?: string | null;
  measureId?: string | null;
  documentUrl?: string | null;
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
          ${personId}::uuid, ${personId === null ? null : (a.basis ?? 'term_dates')},
          ${a.conflict ?? false}, ${a.measureKey ?? null}, ${a.measureId ?? null}::uuid,
          ${`Fixture ${a.kind}`}, ${`Fixture act ${a.key}`}, ${a.date}::date, 'Fixture words',
          null, null, ${SOURCE}, ${a.documentUrl ?? null}, ${CHECKED_AT}::timestamptz)`,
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
  const person = await insertPerson(db, { name: 'Fixture Executive' });
  const measure = await insertMeasure(db, { sourceKey: 'congress:119:hr:9001' });
  await insertAction({
    key: 'exec:US:executive_order:99003',
    kind: 'executive_order',
    scope: 'US',
    officeId: chief.id,
    date: '2025-03-03',
    personId: person.id,
    basis: 'term_dates_and_source',
    documentUrl: 'https://fixture.example.gov/orders/99003.pdf',
  });
  await insertAction({
    key: 'exec:US:bill_signed:congress:119:hr:9001',
    kind: 'bill_signed',
    scope: 'US',
    officeId: chief.id,
    date: '2025-03-03',
    personId: person.id,
    measureKey: measure.sourceKey,
    measureId: measure.id,
  });
  await insertAction({
    key: 'exec:US:bill_vetoed:congress:119:hr:9002',
    kind: 'bill_vetoed',
    scope: 'US',
    officeId: chief.id,
    date: '2025-02-01',
    personId: person.id,
    measureKey: 'congress:119:hr:9002',
  });
  await insertAction({
    key: 'exec:NC:bill_vetoed:openstates:ocd-bill/fixture-1',
    kind: 'bill_vetoed',
    scope: 'NC',
    officeId: governor.id,
    date: '2023-05-01',
    personId: person.id,
    measureKey: 'openstates:ocd-bill/fixture-1',
  });
  // The office's acts whose holder is not this person: unknown, and named otherwise by the source.
  await insertAction({
    key: 'exec:US:executive_order:99001',
    kind: 'executive_order',
    scope: 'US',
    officeId: chief.id,
    date: '2025-01-10',
  });
  await insertAction({
    key: 'exec:US:executive_order:99002',
    kind: 'executive_order',
    scope: 'US',
    officeId: chief.id,
    date: '2025-01-25',
    conflict: true,
  });
  return {
    person: { id: person.id },
    chief: { id: chief.id },
    governor: { id: governor.id },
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
  personId: string,
  query = '',
  options: TestRequestOptions = {},
): Promise<TestResponse> {
  return testApp.request.get(`/v1/people/${personId}/executive-actions${query}`, options);
}

async function page(query = '', personId: string = f.person.id): Promise<ExecutiveActionRowPage> {
  return ExecutiveActionRowPageSchema.parse(await okBody(await get(personId, query)));
}

describe('GET /v1/people/:id/executive-actions', () => {
  it('ok', async () => {
    await on();
    const body = await page();
    expect(body.items).toHaveLength(4);
    expect(body.nextCursor).toBeNull();
    expect(body.items[0]).toEqual({
      key: 'exec:US:bill_signed:congress:119:hr:9001',
      kind: 'bill_signed',
      scope: 'US',
      office: { id: f.chief.id, title: 'Fixture Chief Executive' },
      person: { id: f.person.id, name: 'Fixture Executive' },
      holderBasis: 'term_dates',
      holderConflict: false,
      date: '2025-03-03',
      actionText: 'Fixture words',
      identifier: 'Fixture bill_signed',
      title: 'Fixture act exec:US:bill_signed:congress:119:hr:9001',
      number: null,
      agreementModel: null,
      measure: f.measure,
      links: [{ kind: 'source', url: SOURCE, host: 'fixture.example.gov' }],
      checkedAt: CHECKED_AT,
      line: {
        template: 'record.exec_signed',
        values: {
          identifier: 'Fixture bill_signed',
          title: 'Fixture act exec:US:bill_signed:congress:119:hr:9001',
        },
      },
      underReview: false,
      reportTarget: {
        targetType: 'executive_action',
        targetKey: 'exec:US:bill_signed:congress:119:hr:9001',
      },
    });
  });

  it("the route's schema and rate limit", () => {
    expect(listPersonExecutiveActionsRoute.operationId).toBe('listPersonExecutiveActions');
    expect(listPersonExecutiveActionsRoute.path).toBe('/people/{id}/executive-actions');
    expect(listPersonExecutiveActionsRoute['x-route']).toEqual({
      auth: 'optional',
      rateLimit: 'record.read',
      public: true,
    });
    const operation = (
      buildOpenApiDocument()['paths'] as Record<string, Record<string, Record<string, unknown>>>
    )['/v1/people/{id}/executive-actions']?.['get'];
    expect(operation?.['operationId']).toBe('listPersonExecutiveActions');
    expect(JSON.stringify(operation?.['responses'])).toContain(
      '#/components/schemas/ExecutiveActionRowPage',
    );
  });

  it('order and paging: date descending, then key; every office the person acted in', async () => {
    await on();
    const first = await page('?limit=2');
    expect(first.items.map((row) => row.key)).toEqual([
      'exec:US:bill_signed:congress:119:hr:9001',
      'exec:US:executive_order:99003',
    ]);
    expect(first.nextCursor).not.toBeNull();
    const second = await page(`?limit=2&cursor=${first.nextCursor ?? ''}`);
    expect(second.items.map((row) => [row.key, row.office.title])).toEqual([
      ['exec:US:bill_vetoed:congress:119:hr:9002', 'Fixture Chief Executive'],
      ['exec:NC:bill_vetoed:openstates:ocd-bill/fixture-1', 'Fixture Governor'],
    ]);
    expect(second.nextCursor).toBeNull();
  });

  it('pages with cursors: a cursor the server did not make is 400', async () => {
    await on();
    await expectEnvelope(await get(f.person.id, '?cursor=not!base64'), 'invalid_cursor');
    const forged = Buffer.from(JSON.stringify({ d: 'yesterday', k: 'x' })).toString('base64url');
    await expectEnvelope(await get(f.person.id, `?cursor=${forged}`), 'invalid_cursor');
  });

  it("a row with person null is the office's, never the person's", async () => {
    await on();
    const keys = (await page()).items.map((row) => row.key);
    expect(keys).not.toContain('exec:US:executive_order:99001');
    expect((await page()).items.every((row) => row.person?.id === f.person.id)).toBe(true);
  });

  it("a conflict row, whose source names another holder, is not on the person's list", async () => {
    await on();
    const body = await page();
    expect(body.items.map((row) => row.key)).not.toContain('exec:US:executive_order:99002');
    expect(body.items.every((row) => !row.holderConflict)).toBe(true);
  });

  it('a row whose measure is not loaded has measure null', async () => {
    await on();
    const vetoed = (await page()).items.find(
      (row) => row.key === 'exec:US:bill_vetoed:congress:119:hr:9002',
    );
    expect(vetoed?.measure).toBeNull();
  });

  it('the source and document links carry their hosts; the source holder basis is sent', async () => {
    await on();
    const order = (await page()).items.find((row) => row.key === 'exec:US:executive_order:99003');
    expect(order?.holderBasis).toBe('term_dates_and_source');
    expect(order?.links).toEqual([
      { kind: 'source', url: SOURCE, host: 'fixture.example.gov' },
      {
        kind: 'document',
        url: 'https://fixture.example.gov/orders/99003.pdf',
        host: 'fixture.example.gov',
      },
    ]);
  });

  it('a kind filter keeps one kind', async () => {
    await on();
    const vetoes = await page('?kind=bill_vetoed');
    expect(vetoes.items.map((row) => row.key)).toEqual([
      'exec:US:bill_vetoed:congress:119:hr:9002',
      'exec:NC:bill_vetoed:openstates:ocd-bill/fixture-1',
    ]);
    expect((await page('?kind=agreement_287g')).items).toEqual([]);
  });

  it("a scope with lists off is left out of a person's rows", async () => {
    await on({ NC: 'off' });
    const body = await page();
    expect(body.items.map((row) => row.scope)).toEqual(['US', 'US', 'US']);
  });

  it('every scope off leaves an empty page, not a 404', async () => {
    await on({ US: 'off', NC: 'off' });
    expect(await page()).toEqual({ items: [], nextCursor: null });
  });

  it('a merged person resolves to the survivor', async () => {
    await on();
    const merged = await insertPerson(db, {
      name: 'Fixture Executive Old',
      mergedInto: f.person.id,
    });
    expect((await page('', merged.id)).items).toHaveLength(4);
  });

  it('a roster-only person is 404', async () => {
    await on();
    const roster = await insertPerson(db, { name: 'Fixture Director', rosterOnly: true });
    await expectEnvelope(await get(roster.id), 'not_found');
  });

  it('rejects invalid input', async () => {
    await on();
    expect(await invalidFields(await get('not-a-uuid'))).toContain('id');
    expect(await invalidFields(await get(f.person.id, '?kind=pardon'))).toContain('kind');
    expect(await invalidFields(await get(f.person.id, '?limit=51'))).toContain('limit');
  });

  it('envelope on every error', async () => {
    await on();
    await expectEnvelope(await get('not-a-uuid'), 'invalid_request');
    await expectEnvelope(await get(UNKNOWN_ID), 'not_found');
  });

  it('allows logged-out reads', async () => {
    await on();
    expect((await get(f.person.id)).status).toBe(200);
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
    const response = await get(f.person.id, '', { auth });
    await expectEnvelope(response, 'rate_limited');
    expect(Number(response.headers.get('retry-after'))).toBeGreaterThan(0);
  });

  it('switch off is 404: records_on off answers as an unknown id', async () => {
    await turnRecordSwitches(db, testApp.deps.clock, { records: false });
    const off = await expectEnvelope(await get(f.person.id), 'not_found');
    const unknown = await expectEnvelope(await get(UNKNOWN_ID), 'not_found');
    expect(off).toEqual(unknown);
  });

  it('no-store on a 200 and on a 404', async () => {
    await turnRecordSwitches(db, testApp.deps.clock, { records: false });
    await expectEnvelope(await get(f.person.id), 'not_found');
    await on();
    await okBody(await get(f.person.id));
  });

  it('no forbidden key', async () => {
    await on();
    await page();
  });
});

describe("the Record section's executive block (E-REC-01)", () => {
  async function recordOf(personId: string): Promise<PersonRecord> {
    return PersonRecordSchema.parse(
      await okBody(await testApp.request.get(`/v1/people/${personId}/record`)),
    );
  }

  it('executive summary and latest actions for a governor, none for a legislator', async () => {
    // The fixture person holds the governor's seat now: a fixed office with no recorded votes.
    await insertOfficeholder(db, { personId: f.person.id, officeId: f.governor.id });
    const legislator = await insertRecordFixture(db);
    await on({ US: 'on', NC: 'on' });
    const record = await recordOf(f.person.id);
    // Counted by code over the person's acts of the scopes shown: never another holder's act.
    expect(record.executive?.total).toBe(4);
    expect(record.executive?.summary).toEqual([
      { template: 'record.exec_summary', values: { signed: 1, vetoed: 1, year: 2025 } },
      { template: 'record.exec_summary', values: { signed: 0, vetoed: 1, year: 2023 } },
    ]);
    expect(record.executive?.latest.map((a) => a.key)).toEqual([
      'exec:US:bill_signed:congress:119:hr:9001',
      'exec:US:executive_order:99003',
      'exec:US:bill_vetoed:congress:119:hr:9002',
    ]);
    expect(record.executive?.href).toMatch(/^\/c\/[a-z0-9-]+\/record\/actions$/);
    // A legislator's record has no executive block.
    expect((await recordOf(legislator.member.id)).executive).toBeNull();
  });

  /** An active override withdrawing the fixture person's act `key`. */
  async function withdrawAct(key: string): Promise<void> {
    const [row] = await db.execute<{ id: string }>(
      sql`select id from executive_actions where source_key = ${key}`,
      'objects',
    );
    if (row === undefined) throw new Error('no fixture act');
    await insertRecordOverride(db, {
      targetType: 'executive_action',
      targetKey: key,
      targetId: row.id,
      personId: f.person.id,
      action: 'withdraw',
      value: { target_type: 'executive_action', action: 'withdraw' },
    });
  }

  it('a withdrawn act is neither counted nor among the latest, and the next act takes its place', async () => {
    await insertOfficeholder(db, { personId: f.person.id, officeId: f.governor.id });
    await withdrawAct('exec:US:bill_signed:congress:119:hr:9001');
    await on({ US: 'on', NC: 'on' });
    const record = await recordOf(f.person.id);
    expect(record.executive?.total).toBe(3);
    expect(record.executive?.summary).toEqual([
      { template: 'record.exec_summary', values: { signed: 0, vetoed: 1, year: 2025 } },
      { template: 'record.exec_summary', values: { signed: 0, vetoed: 1, year: 2023 } },
    ]);
    expect(record.executive?.latest.map((a) => a.key)).toEqual([
      'exec:US:executive_order:99003',
      'exec:US:bill_vetoed:congress:119:hr:9002',
      'exec:NC:bill_vetoed:openstates:ocd-bill/fixture-1',
    ]);
    // A page of the list is read without it too, so the page is full.
    expect((await page('?limit=2')).items.map((a) => a.key)).toEqual([
      'exec:US:executive_order:99003',
      'exec:US:bill_vetoed:congress:119:hr:9002',
    ]);
  });

  it('a person whose only act shown is withdrawn has no executive block', async () => {
    await insertOfficeholder(db, { personId: f.person.id, officeId: f.governor.id });
    await withdrawAct('exec:NC:bill_vetoed:openstates:ocd-bill/fixture-1');
    await on({ US: 'off', NC: 'on' });
    expect((await recordOf(f.person.id)).executive).toBeNull();
  });

  it('a scope whose lists rule is off counts none of its acts', async () => {
    await insertOfficeholder(db, { personId: f.person.id, officeId: f.governor.id });
    await on({ US: 'off', NC: 'on' });
    const record = await recordOf(f.person.id);
    expect(record.executive?.total).toBe(1);
    expect(record.executive?.latest.map((a) => a.scope)).toEqual(['NC']);
  });

  it('a 287(g) agreement only when the list names the agency', async () => {
    const county = await insertJurisdiction(db, { state: 'NC' });
    const sheriff = await insertOffice(db, {
      jurisdictionId: county.id,
      officeTypeId: 'sheriff',
      title: 'Fixture Sheriff',
    });
    const agency = "Fixture County Sheriff's Office";
    await db.execute(
      sql`insert into executive_actions (
            id, source_key, kind, scope, office_id, person_id, holder_basis, holder_conflict,
            measure_key, measure_id, identifier, title, action_date, action_text, number,
            agreement_model, source_url, document_url, checked_at)
          values (
            ${newId()}::uuid, 'exec:NC:agreement_287g:fixture-county', 'agreement_287g', 'NC',
            ${sheriff.id}::uuid, ${f.person.id}::uuid, 'term_dates', false, null, null, null,
            ${agency}, '2025-04-01'::date, 'Fixture words', null, 'task_force', ${SOURCE}, null,
            ${CHECKED_AT}::timestamptz)`,
    );
    await on({ US: 'on', NC: 'on' });
    const items = (await page()).items;
    const agreement = items.find((a) => a.kind === 'agreement_287g');
    expect(agreement?.line).toEqual({
      template: 'record.exec_287g_task_force',
      values: { agency, signed: '2025-04-01' },
    });
    // An order whose number is not stored reads the source's own words, never a made-up number.
    const order = items.find((a) => a.key === 'exec:US:executive_order:99003');
    expect(order?.line).toEqual({
      template: 'record.exec_action',
      values: { action: 'Fixture words', date: '2025-03-03' },
    });
    const vetoed = items.find((a) => a.kind === 'bill_vetoed');
    expect(vetoed?.line.template).toBe('record.exec_vetoed');
  });
});

describe('a dispute on an executive act (E-REC-05)', () => {
  const DAY_MS = 24 * 60 * MINUTE_MS;
  const ORDER = 'exec:US:executive_order:99003';

  /** A finished user a month old, signed in by bearer. */
  async function reporter(): Promise<TestAuth> {
    const createdAt = new Date(testApp.deps.clock.now().getTime() - 30 * DAY_MS);
    const row = await insertUser(db, { createdAt, onboardedAt: createdAt });
    return signIn(db, row, 'bearer');
  }

  async function dispute(sourceUrl: string, reason = 'wrong_person'): Promise<TestResponse> {
    return testApp.request.post('/v1/record-reports', {
      auth: await reporter(),
      body: { targetType: 'executive_action', targetKey: ORDER, reason, sourceUrl },
    });
  }

  async function idOf(key: string): Promise<string> {
    const [row] = await db.execute<{ id: string }>(
      sql`select id from executive_actions where source_key = ${key}`,
      'objects',
    );
    if (row === undefined) throw new Error('no fixture act');
    return row.id;
  }

  it('each act is sent with its own report target, not under review', async () => {
    await on();
    for (const item of (await page()).items) {
      expect(item.reportTarget).toEqual({ targetType: 'executive_action', targetKey: item.key });
      expect(item.underReview).toBe(false);
    }
  });

  it("a report from the act's own pages holds the act at once", async () => {
    await on();
    const response = await dispute('https://fixture.example.gov/orders/99003.pdf');
    const text = await response.text();
    expect(response.status, text).toBe(201);
    expect(RecordReportCreatedSchema.parse(JSON.parse(text)).held).toBe(true);
    const holds = await db.execute<{ target_id: string; person_id: string; status: string }>(
      sql`select target_id, person_id, status from record_holds
          where target_type = 'executive_action' and target_key = ${ORDER}`,
      'objects',
    );
    expect(holds).toEqual([
      { target_id: await idOf(ORDER), person_id: f.person.id, status: 'active' },
    ]);
    // The list and the Record section's latest acts send it as the under-review line.
    const items = (await page()).items;
    expect(items.find((a) => a.key === ORDER)).toMatchObject({
      underReview: true,
      line: { template: 'record.under_review', values: {} },
    });
    expect(items.filter((a) => a.key !== ORDER).every((a) => !a.underReview)).toBe(true);
  });

  it("a link off the act's own hosts is 422 source_not_official", async () => {
    await on();
    await expectEnvelope(
      await dispute('https://news.example.org/fixture-story'),
      'source_not_official',
    );
  });

  it('a withdraw override leaves the act out', async () => {
    await insertRecordOverride(db, {
      targetType: 'executive_action',
      targetKey: ORDER,
      targetId: await idOf(ORDER),
      personId: f.person.id,
      action: 'withdraw',
      value: { target_type: 'executive_action', action: 'withdraw' },
    });
    await on();
    expect((await page()).items.map((a) => a.key)).not.toContain(ORDER);
  });
});
