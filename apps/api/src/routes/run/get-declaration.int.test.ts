import { declarations, filingTracks, offices } from '@citizenrun/db';
import {
  insertDeclaration,
  insertElection,
  insertForm,
  insertOffice,
  insertRateCounter,
  insertUser,
  saveExchange,
} from '@citizenrun/db/testing';
import { addDays } from '@citizenrun/rules';
import {
  DeclarationDetailSchema,
  ERROR_CODES,
  ErrorEnvelopeSchema,
  GENERIC_RUN_PLAN_STEPS,
} from '@citizenrun/shared';
import type { BallotLine, DeclarationDetail, ErrorCode } from '@citizenrun/shared';
import { and, eq } from 'drizzle-orm';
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

// E-RUN-03: TEST-api-RUN for GET /v1/declarations/:id.
const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const DAY_MS = 24 * 60 * MINUTE_MS;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const UNKNOWN_ID = '00000000-0000-7000-8000-00000000ffff';
// run_read: 300 a minute per user.
const RUN_READS_PER_MINUTE = 300;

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

function get(id: string, auth: TestAuth | null = null): Promise<TestResponse> {
  return testApp.request.get(`/v1/declarations/${id}`, { auth });
}

async function expectEnvelope(response: TestResponse, code: ErrorCode, text?: string) {
  expect(response.status).toBe(ERROR_CODES[code].status);
  expect(response.headers.get('x-request-id')).toMatch(UUID_PATTERN);
  expect(response.headers.get('cache-control')).toBe('no-store');
  const body = ErrorEnvelopeSchema.strict().parse(JSON.parse(text ?? (await response.text())));
  expect(body.error.code).toBe(code);
  expect(body.error.message).toBe(ERROR_CODES[code].message);
  return body;
}

/** The owner's detail, saved as review evidence under `evidence` when given. */
async function detail(id: string, auth: TestAuth, evidence?: string): Promise<DeclarationDetail> {
  const response = await get(id, auth);
  const text = await response.text();
  if (evidence !== undefined) {
    await saveExchange(evidence, { method: 'GET', path: `/v1/declarations/${id}` }, response, text);
  }
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('no-store');
  return DeclarationDetailSchema.parse(JSON.parse(text));
}

/** A shape with a declaration of a new user on its office. */
async function declared(shape: BallotShape, ballotLine: BallotLine | null = null) {
  const ids = await insertBallotShape(testApp.deps.db, shape, testApp.deps.clock);
  const viewer = await user();
  const row = await insertDeclaration(testApp.deps.db, {
    userId: viewer.userId,
    officeId: ids.officeId,
    ballotLine,
  });
  return { ids, viewer, row };
}

async function stateOf(officeId: string): Promise<string> {
  const [row] = await testApp.deps.db
    .select({ state: offices.state })
    .from(offices)
    .where(eq(offices.id, officeId));
  return String(row?.state);
}

describe('GET /v1/declarations/:id', () => {
  it('ok', async () => {
    const { viewer, row } = await declared('NONPARTISAN_WITH_INCUMBENT');
    const body = await detail(row.id, viewer.auth);
    expect(body.declaration.id).toBe(row.id);
    expect(body.plan.declarationId).toBe(row.id);
  });

  it('rejects invalid input', async () => {
    const { auth } = await user();
    const body = await expectEnvelope(await get('not-a-uuid', auth), 'invalid_request');
    expect(body.error.fields).toHaveProperty('id');
  });

  it('envelope on every error', async () => {
    await expectEnvelope(await get(UNKNOWN_ID), 'unauthenticated');
    const { auth } = await user();
    await expectEnvelope(await get('not-a-uuid', auth), 'invalid_request');
    await expectEnvelope(await get(UNKNOWN_ID, auth), 'not_found');
  });

  it('requires a session', async () => {
    const { row } = await declared('NONPARTISAN_WITH_INCUMBENT');
    await expectEnvelope(await get(row.id), 'unauthenticated');
    const other = await insertUser(testApp.deps.db);
    const expired = await signIn(testApp.deps.db, other, 'bearer', {
      authenticatedAt: new Date(now().getTime() - 100 * DAY_MS),
      expiresAt: new Date(now().getTime() - MINUTE_MS),
    });
    await expectEnvelope(await get(row.id, expired), 'unauthenticated');
  });

  it('rate-limited', async () => {
    const { viewer, row } = await declared('NONPARTISAN_WITH_INCUMBENT');
    const windowStart = new Date(Math.floor(now().getTime() / MINUTE_MS) * MINUTE_MS);
    await insertRateCounter(testApp.deps.db, {
      key: `u:${viewer.userId}:runread:1m`,
      windowStart,
      count: RUN_READS_PER_MINUTE,
    });
    const response = await get(row.id, viewer.auth);
    await expectEnvelope(response, 'rate_limited');
    const left = Math.ceil((windowStart.getTime() + MINUTE_MS - now().getTime()) / SECOND_MS);
    expect(response.headers.get('retry-after')).toBe(String(left));
  });

  it('hides what the viewer may not see', async () => {
    const owner = await user();
    const publicRow = await insertDeclaration(testApp.deps.db, {
      userId: owner.userId,
      public: true,
    });
    const privateRow = await insertDeclaration(testApp.deps.db, { userId: owner.userId });
    const viewer = await user();
    const bodies: string[] = [];
    const cases: [string, string | null][] = [
      [publicRow.id, 'declaration-of-another-user'],
      [privateRow.id, null],
      [UNKNOWN_ID, 'declaration-unknown-id'],
    ];
    for (const [id, evidence] of cases) {
      const response = await get(id, viewer.auth);
      const text = await response.text();
      if (evidence !== null) {
        await saveExchange(
          evidence,
          { method: 'GET', path: `/v1/declarations/${id}` },
          response,
          text,
        );
      }
      await expectEnvelope(response, 'not_found', text);
      bodies.push(text);
    }
    expect(new Set(bodies).size).toBe(1);
  });

  it('an ended declaration comes back with its plan', async () => {
    const { ids, viewer, row } = await declared('NONPARTISAN_WITH_INCUMBENT');
    await testApp.deps.db
      .update(declarations)
      .set({ endedAt: now() })
      .where(eq(declarations.id, row.id));
    const body = await detail(row.id, viewer.auth);
    expect(body.declaration.endedAt).toBe(now().toISOString());
    expect(body.plan.election?.id).toBe(electionIdOf(ids, 'general'));
    expect(body.plan.steps.length).toBeGreaterThan(0);
  });

  it('the plan follows the selected track', async () => {
    const { ids, viewer, row } = await declared('PARTY_PRIMARIES', 'party:democratic');
    const primary = electionIdOf(ids, 'dem1');
    // The petition was due yesterday in the office's zone.
    const yesterday = addDays(ids.today, -1);
    await testApp.deps.db
      .update(filingTracks)
      .set({ petitionDue: yesterday })
      .where(eq(filingTracks.electionId, primary));
    const { plan, declaration } = await detail(
      row.id,
      viewer.auth,
      'declaration-detail-party-primary',
    );
    expect(declaration.electionId).toBe(primary);
    expect(plan.election?.id).toBe(primary);
    expect(plan.track?.track).toBe('party_primary');
    expect(plan.steps.map((step) => step.id)).toEqual(
      GENERIC_RUN_PLAN_STEPS.map((step) => step.id),
    );
    expect(plan.steps.map((step) => step.order)).toEqual(plan.steps.map((_, index) => index + 1));
    const byId = new Map(plan.steps.map((step) => [step.id, step]));
    const closes = addDays(ids.today, 74);
    expect(byId.get('collect_signatures')?.deadline?.date).toBe(yesterday);
    expect(byId.get('collect_signatures')?.passed).toBe(true);
    expect(byId.get('file_paperwork')?.deadline).toEqual({
      date: closes,
      time: '12:00',
      timezone: 'America/Chicago',
    });
    expect(byId.get('file_paperwork')?.passed).toBe(false);
    expect(byId.get('file_paperwork')?.deadlineSource?.field).toBe('closes_on');
    expect(byId.get('check_eligibility')?.deadline).toBeNull();
    expect(plan.noticeKey).toBe('common:confirmBeforeFiling');

    // The general election's independent track has no closing hour.
    const other = await user();
    const independent = await insertDeclaration(testApp.deps.db, {
      userId: other.userId,
      officeId: ids.officeId,
      ballotLine: 'independent',
    });
    const general = await detail(independent.id, other.auth);
    expect(general.plan.track?.track).toBe('independent');
    const paperwork = general.plan.steps.find((step) => step.id === 'file_paperwork');
    expect(paperwork?.deadline?.date).toBe(addDays(ids.today, 200));
    expect(paperwork?.deadline?.time).toBeNull();
  });

  it('no next election known', async () => {
    const { viewer, row } = await declared('NO_ELECTION');
    const { plan, declaration } = await detail(
      row.id,
      viewer.auth,
      'declaration-detail-no-election',
    );
    expect(plan.election).toBeNull();
    expect(plan.track).toBeNull();
    expect(plan.phase).toBe('no_election');
    expect(declaration.electionId).toBeNull();
  });

  it('deadline passed', async () => {
    const { ids, viewer, row } = await declared('FILING_CLOSED');
    const { plan } = await detail(row.id, viewer.auth, 'declaration-detail-filing-closed');
    expect(plan.election?.id).toBe(electionIdOf(ids, 'general'));
    expect(plan.phase).toBe('closed');
    const paperwork = plan.steps.find((step) => step.id === 'file_paperwork');
    expect(paperwork?.passed).toBe(true);
  });

  it('generic steps for a state with no template', async () => {
    const office = await insertOffice(testApp.deps.db);
    const viewer = await user();
    const row = await insertDeclaration(testApp.deps.db, {
      userId: viewer.userId,
      officeId: office.id,
    });
    const { plan } = await detail(row.id, viewer.auth);
    // No partisan line, no signatures and no fee are known: those steps are left out.
    expect(plan.steps.map((step) => step.id)).toEqual([
      'check_eligibility',
      'prepare_declaration',
      'file_paperwork',
      'confirm_on_ballot',
    ]);
    expect(plan.steps.every((step) => step.note === null)).toBe(true);
    expect(plan.costToRun.notarizationCents).toBeNull();
    expect(plan.costToRun.requiredAdsCents).toBeNull();
    expect(plan.costToRun.campaignFundsChildcare).toBeNull();
  });

  it('sheets to print', async () => {
    const { ids, viewer, row } = await declared('PARTY_PRIMARIES', 'party:democratic');
    await insertForm(testApp.deps.db, {
      state: await stateOf(ids.officeId),
      kind: 'petition',
      status: 'fillable',
      fieldMap: {
        fields: [
          {
            pdf_name: 'Signer 1',
            type: 'text',
            source: 'name',
            option_value: null,
            max_length: null,
            note: null,
          },
        ],
        never_fill: [],
        flatten: true,
        rows_per_sheet: 10,
      },
    });
    const { plan } = await detail(row.id, viewer.auth, 'declaration-detail-sheets-to-print');
    expect(plan.signatures.required.value).toBe(500);
    expect(plan.signatures.rowsPerSheet).toBe(10);
    expect(plan.signatures.sheetsToPrint).toBe(63);
  });

  it('a partisan declaration with no line', async () => {
    const { viewer, row } = await declared('PARTY_PRIMARIES');
    const { plan } = await detail(row.id, viewer.auth);
    expect(plan.steps.map((step) => step.id)).toContain('choose_ballot_line');
    expect(plan.track).toBeNull();
    expect(plan.ballotLine).toBeNull();
  });

  it('a past stored election is moved', async () => {
    const ids = await insertBallotShape(
      testApp.deps.db,
      'NONPARTISAN_WITH_INCUMBENT',
      testApp.deps.clock,
    );
    const past = await insertElection(testApp.deps.db, {
      officeId: ids.officeId,
      electionDate: addDays(ids.today, -10),
    });
    const viewer = await user();
    const row = await insertDeclaration(testApp.deps.db, {
      userId: viewer.userId,
      officeId: ids.officeId,
      electionId: past.id,
    });
    const { declaration } = await detail(row.id, viewer.auth);
    const general = electionIdOf(ids, 'general');
    expect(declaration.electionId).toBe(general);
    const [stored] = await testApp.deps.db
      .select({ electionId: declarations.electionId })
      .from(declarations)
      .where(and(eq(declarations.id, row.id), eq(declarations.userId, viewer.userId)));
    expect(stored?.electionId).toBe(general);
  });
});
