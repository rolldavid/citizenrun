import { filingTracks, offices } from '@citizenrun/db';
import {
  insertDeclaration,
  insertForm,
  insertRateCounter,
  insertUser,
} from '@citizenrun/db/testing';
import { ERROR_CODES, ErrorEnvelopeSchema, FormViewPageSchema } from '@citizenrun/shared';
import type { ErrorCode, FormView } from '@citizenrun/shared';
import { eachZone } from '@citizenrun/shared/testing';
import { and, eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { signIn } from '../../testing/auth.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import type { TestAuth, TestResponse } from '../../testing/request.ts';
import {
  electionIdOf,
  insertBallotShape,
} from '../../services/run/__fixtures__/ballot-shapes.fixtures.ts';
import type { BallotShape } from '../../services/run/__fixtures__/ballot-shapes.fixtures.ts';

// E-FORM-01: TEST-api-FORM for GET /v1/declarations/:id/forms.
const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const WINDOW_MS = 12 * HOUR_MS;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const UNKNOWN_ID = '00000000-0000-7000-8000-00000000ffff';
// run_read: 300 a minute per user.
const RUN_READS_PER_MINUTE = 300;

// A fixture field map in the stored snake_case of forms.field_map.
function storedFieldMap(rowsPerSheet: number | null) {
  return {
    fields: [
      {
        pdf_name: 'Candidate Name',
        type: 'text',
        source: 'name',
        option_value: null,
        max_length: 40,
        note: 'Fixture note.',
      },
      {
        pdf_name: 'Party Box',
        type: 'checkbox',
        source: 'party',
        option_value: 'Yes',
        max_length: null,
        note: null,
      },
    ],
    never_fill: ['Signature'],
    flatten: true,
    rows_per_sheet: rowsPerSheet,
  };
}

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp();
  const now = testApp.deps.clock.now();
  testApp.deps.clock.set(
    new Date(Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS + 5 * SECOND_MS),
  );
});

function now(): Date {
  return testApp.deps.clock.now();
}

async function user() {
  const row = await insertUser(testApp.deps.db);
  return { userId: row.id, auth: await signIn(testApp.deps.db, row, 'bearer') };
}

function list(id: string, auth: TestAuth | null = null): Promise<TestResponse> {
  return testApp.request.get(`/v1/declarations/${id}/forms`, { auth });
}

async function formsOf(id: string, auth: TestAuth): Promise<FormView[]> {
  const response = await list(id, auth);
  expect(response.status).toBe(200);
  const page = FormViewPageSchema.parse(await response.json());
  expect(page.nextCursor).toBeNull();
  return page.items;
}

async function expectEnvelope(response: TestResponse, code: ErrorCode) {
  expect(response.status).toBe(ERROR_CODES[code].status);
  expect(response.headers.get('x-request-id')).toMatch(UUID_PATTERN);
  expect(response.headers.get('cache-control')).toBe('no-store');
  const body = ErrorEnvelopeSchema.strict().parse(await response.json());
  expect(body.error.code).toBe(code);
  expect(body.error.message).toBe(ERROR_CODES[code].message);
  return body;
}

/** A shape, its office's state, type and county, and a declaration of a new user on it. */
async function declared(shape: BallotShape = 'NONPARTISAN_WITH_INCUMBENT') {
  const ids = await insertBallotShape(testApp.deps.db, shape, testApp.deps.clock);
  const [office] = await testApp.deps.db
    .select({ state: offices.state, officeTypeId: offices.officeTypeId })
    .from(offices)
    .where(eq(offices.id, ids.officeId));
  if (office === undefined) {
    throw new Error('The shape has no office.');
  }
  const viewer = await user();
  const row = await insertDeclaration(testApp.deps.db, {
    userId: viewer.userId,
    officeId: ids.officeId,
  });
  return { ids, office: { ...office, jurisdictionId: ids.jurisdictionId }, viewer, row };
}

describe('GET /v1/declarations/:id/forms', () => {
  it('ok', async () => {
    const { office, viewer, row } = await declared();
    const form = await insertForm(testApp.deps.db, { state: office.state });
    const items = await formsOf(row.id, viewer.auth);
    expect(items.map((item) => item.id)).toEqual([form.id]);
  });

  it('rejects invalid input', async () => {
    const { auth } = await user();
    const body = await expectEnvelope(await list('not-a-uuid', auth), 'invalid_request');
    expect(body.error.fields).toHaveProperty('id');
  });

  it('envelope on every error', async () => {
    await expectEnvelope(await list(UNKNOWN_ID), 'unauthenticated');
    const { auth } = await user();
    await expectEnvelope(await list('not-a-uuid', auth), 'invalid_request');
    await expectEnvelope(await list(UNKNOWN_ID, auth), 'not_found');
  });

  it('requires a session', async () => {
    const { row } = await declared();
    await expectEnvelope(await list(row.id), 'unauthenticated');
    const other = await insertUser(testApp.deps.db);
    const expired = await signIn(testApp.deps.db, other, 'bearer', {
      authenticatedAt: new Date(now().getTime() - 100 * DAY_MS),
      expiresAt: new Date(now().getTime() - MINUTE_MS),
    });
    await expectEnvelope(await list(row.id, expired), 'unauthenticated');
  });

  it('rate-limited', async () => {
    const { viewer, row } = await declared();
    const windowStart = new Date(Math.floor(now().getTime() / MINUTE_MS) * MINUTE_MS);
    await insertRateCounter(testApp.deps.db, {
      key: `u:${viewer.userId}:runread:1m`,
      windowStart,
      count: RUN_READS_PER_MINUTE,
    });
    const response = await list(row.id, viewer.auth);
    await expectEnvelope(response, 'rate_limited');
    const left = Math.ceil((windowStart.getTime() + MINUTE_MS - now().getTime()) / SECOND_MS);
    expect(response.headers.get('retry-after')).toBe(String(left));
  });

  it('hides what the viewer may not see', async () => {
    const { office, row } = await declared();
    await insertForm(testApp.deps.db, { state: office.state });
    const other = await user();
    const foreign = await list(row.id, other.auth);
    await expectEnvelope(foreign, 'not_found');
    const unknown = await list(UNKNOWN_ID, other.auth);
    await expectEnvelope(unknown, 'not_found');
  });

  it('the forms that apply', async () => {
    const { office, viewer, row } = await declared('PARTY_PRIMARIES');
    const { db } = testApp.deps;
    const [otherType] = await db.execute<{ id: string }>(
      sql`select id from office_types where id <> ${office.officeTypeId} order by id limit 1`,
      'objects',
    );
    const statewide = await insertForm(db, { state: office.state, title: 'A statewide' });
    const county = await insertForm(db, {
      state: office.state,
      jurisdictionId: office.jurisdictionId,
      title: 'B county',
    });
    const typed = await insertForm(db, {
      state: office.state,
      officeTypeId: office.officeTypeId,
      title: 'C office type',
    });
    await insertForm(db, { state: office.state, officeTypeId: String(otherType?.id) });
    const independent = await insertForm(db, {
      state: office.state,
      ballotLine: 'independent',
      title: 'D independent',
    });

    const before = (await formsOf(row.id, viewer.auth)).map((item) => item.id);
    expect(before.sort()).toEqual([statewide.id, county.id, typed.id].sort());

    const patched = await testApp.request.patch(`/v1/declarations/${row.id}`, {
      auth: viewer.auth,
      body: { ballotLine: 'independent' },
    });
    expect(patched.status).toBe(200);
    const after = await formsOf(row.id, viewer.auth);
    expect(after.map((item) => item.id).sort()).toEqual(
      [statewide.id, county.id, typed.id, independent.id].sort(),
    );
    expect(after.find((item) => item.id === independent.id)?.ballotLine).toBe('independent');
    expect(after.find((item) => item.id === county.id)?.jurisdictionId).toBe(office.jurisdictionId);
    expect(after.find((item) => item.id === typed.id)?.officeTypeId).toBe(office.officeTypeId);
  });

  it('order', async () => {
    const { office, viewer, row } = await declared();
    const { db } = testApp.deps;
    const petition = await insertForm(db, { state: office.state, kind: 'petition', title: 'A' });
    const other = await insertForm(db, { state: office.state, kind: 'other', title: 'A' });
    const statewide = await insertForm(db, { state: office.state, title: 'A' });
    const county = await insertForm(db, {
      state: office.state,
      jurisdictionId: office.jurisdictionId,
      title: 'Z',
    });
    const items = await formsOf(row.id, viewer.auth);
    expect(items.map((item) => item.id)).toEqual([county.id, statewide.id, petition.id, other.id]);
  });

  it('link-only and fillable forms', async () => {
    const { office, viewer, row } = await declared();
    const { db } = testApp.deps;
    const linkOnly = await insertForm(db, {
      state: office.state,
      sourceUrl: 'https://example.test/official-form.pdf',
    });
    const fillable = await insertForm(db, {
      state: office.state,
      status: 'fillable',
      checkByHand: true,
      fieldMap: storedFieldMap(25),
    });
    const items = await formsOf(row.id, viewer.auth);
    const link = items.find((item) => item.id === linkOnly.id);
    expect(link?.status).toBe('link_only');
    expect(link?.fieldMap).toBeNull();
    expect(link?.sourceUrl).toBe('https://example.test/official-form.pdf');
    const fill = items.find((item) => item.id === fillable.id);
    expect(fill?.status).toBe('fillable');
    expect(fill?.checkByHand).toBe(true);
    expect(fill?.sha256).toBe(fillable.sha256);
    expect(fill?.fieldMap).toEqual({
      fields: [
        {
          pdfName: 'Candidate Name',
          type: 'text',
          source: 'name',
          optionValue: null,
          maxLength: 40,
          note: 'Fixture note.',
        },
        {
          pdfName: 'Party Box',
          type: 'checkbox',
          source: 'party',
          optionValue: 'Yes',
          maxLength: null,
          note: null,
        },
      ],
      neverFill: ['Signature'],
      flatten: true,
      rowsPerSheet: 25,
    });
  });

  it('the file URL is stable for twelve hours', async () => {
    const { office, viewer, row } = await declared();
    const form = await insertForm(testApp.deps.db, { state: office.state });
    const windowStart = Math.floor(now().getTime() / WINDOW_MS) * WINDOW_MS;
    testApp.deps.clock.set(new Date(windowStart + HOUR_MS));
    const [first] = await formsOf(row.id, viewer.auth);
    testApp.deps.clock.advance(HOUR_MS);
    const [second] = await formsOf(row.id, viewer.auth);
    expect(first?.file.url).toBeDefined();
    expect(second?.file.url).toBe(first?.file.url);
    expect(first?.file.key).toBe(`civic/forms/${form.sha256}.pdf`);
    testApp.deps.clock.advance(WINDOW_MS);
    const [third] = await formsOf(row.id, viewer.auth);
    expect(third?.file.url).not.toBe(first?.file.url);
    expect(third?.file.key).toBe(first?.file.key);
  });

  it('sheets for a petition', async () => {
    const { ids, office, viewer, row } = await declared('NONPARTISAN_WITH_INCUMBENT');
    // The selected nonpartisan track needs 100 signatures.
    await testApp.deps.db
      .update(filingTracks)
      .set({ signatures: 100 })
      .where(
        and(
          eq(filingTracks.electionId, electionIdOf(ids, 'general')),
          eq(filingTracks.track, 'nonpartisan'),
        ),
      );
    const { db } = testApp.deps;
    const petition = await insertForm(db, {
      state: office.state,
      kind: 'petition',
      status: 'fillable',
      fieldMap: storedFieldMap(20),
    });
    const declaration = await insertForm(db, {
      state: office.state,
      status: 'fillable',
      fieldMap: storedFieldMap(20),
    });
    const items = await formsOf(row.id, viewer.auth);
    expect(items.find((item) => item.id === petition.id)?.sheetsToPrint).toBe(7);
    expect(items.find((item) => item.id === declaration.id)?.sheetsToPrint).toBeNull();
    // The office's own count is never used for a form (FormView.sheetsToPrint).
    await db
      .update(filingTracks)
      .set({ signatures: null })
      .where(eq(filingTracks.electionId, electionIdOf(ids, 'general')));
    await db.update(offices).set({ signaturesRequired: 100 }).where(eq(offices.id, ids.officeId));
    const fallback = await formsOf(row.id, viewer.auth);
    expect(fallback.find((item) => item.id === petition.id)?.sheetsToPrint).toBeNull();
  });

  it('prepared on the UTC date', async () => {
    const { office, viewer, row } = await declared();
    await insertForm(testApp.deps.db, {
      state: office.state,
      checkedAt: new Date('2027-03-05T23:30:00Z'),
    });
    await eachZone(async () => {
      const [form] = await formsOf(row.id, viewer.auth);
      expect(form?.checkedAt).toBe('2027-03-05T23:30:00.000Z');
      expect(form?.preparedOn).toBe('2027-03-05');
    });
  });

  it('the API fetches nothing', async () => {
    const { office, viewer, row } = await declared();
    await insertForm(testApp.deps.db, { state: office.state });
    await insertForm(testApp.deps.db, {
      state: office.state,
      status: 'fillable',
      fieldMap: storedFieldMap(null),
    });
    expect(await formsOf(row.id, viewer.auth)).toHaveLength(2);
    expect(testApp.fakes.outbound.calls).toHaveLength(0);
  });

  it('a form of another state does not apply', async () => {
    const { office, viewer, row } = await declared();
    await insertForm(testApp.deps.db, { state: office.state === 'ZY' ? 'ZX' : 'ZY' });
    expect(await formsOf(row.id, viewer.auth)).toEqual([]);
  });
});
