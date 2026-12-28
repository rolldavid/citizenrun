import { declarations } from '@citizenrun/db';
import {
  insertDeclaration,
  insertOffice,
  insertUser,
  registerScanValue,
  saveExchange,
} from '@citizenrun/db/testing';
import { DeclarationDetailSchema, ERROR_CODES } from '@citizenrun/shared';
import type { BallotLine, DeclarationDetail } from '@citizenrun/shared';
import { marker } from '@citizenrun/shared/testing';
import { eq, sql } from 'drizzle-orm';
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

// TEST-run-plan. The case
// `going public` needs the office page's declared runners and is in the run flow suite.
const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp();
});

function now(): Date {
  return testApp.deps.clock.now();
}

async function user(ageMs: number = 30 * DAY_MS) {
  const createdAt = new Date(now().getTime() - ageMs);
  const row = await insertUser(testApp.deps.db, { createdAt, onboardedAt: createdAt });
  return { userId: row.id, auth: await signIn(testApp.deps.db, row, 'bearer') };
}

function run(officeId: string, auth: TestAuth, ballotLine?: BallotLine | null) {
  return testApp.request.post(`/v1/offices/${officeId}/run`, {
    auth,
    ...(ballotLine === undefined ? {} : { body: { ballotLine } }),
  });
}

function patch(id: string, auth: TestAuth, body: unknown): Promise<TestResponse> {
  return testApp.request.patch(`/v1/declarations/${id}`, { auth, body });
}

async function detailOf(response: TestResponse, status = 200): Promise<DeclarationDetail> {
  expect(response.status).toBe(status);
  return DeclarationDetailSchema.parse(await response.json());
}

async function shape(name: BallotShape) {
  return insertBallotShape(testApp.deps.db, name, testApp.deps.clock);
}

describe('TEST-run-plan', () => {
  it('Run creates a private declaration and a plan', async () => {
    const ids = await shape('NONPARTISAN_WITH_INCUMBENT');
    const { userId, auth } = await user();
    const { declaration, plan } = await detailOf(await run(ids.officeId, auth), 201);
    expect(declaration.isPublic).toBe(false);
    expect(declaration.announcedAt).toBeNull();
    expect(declaration.publicListed).toBe(false);
    expect(plan.declarationId).toBe(declaration.id);
    expect(plan.election?.id).toBe(electionIdOf(ids, 'general'));
    expect(plan.steps.length).toBeGreaterThan(0);
    const [row] = await testApp.deps.db
      .select()
      .from(declarations)
      .where(eq(declarations.userId, userId));
    expect(row?.isPublic).toBe(false);
    expect(row?.planState).toEqual({});
  });

  it('one open declaration per office', async () => {
    const office = await insertOffice(testApp.deps.db);
    const { userId, auth } = await user();
    const first = await detailOf(await run(office.id, auth), 201);
    const again = await detailOf(await run(office.id, auth), 200);
    expect(again.declaration.id).toBe(first.declaration.id);
    const withdrawn = await testApp.request.delete(`/v1/declarations/${first.declaration.id}`, {
      auth,
    });
    expect(withdrawn.status).toBe(204);
    const later = await detailOf(await run(office.id, auth), 201);
    expect(later.declaration.id).not.toBe(first.declaration.id);
    const rows = await testApp.deps.db
      .select()
      .from(declarations)
      .where(eq(declarations.userId, userId));
    expect(rows).toHaveLength(2);
    // The ended row is kept (PC-53).
    expect(rows.find((row) => row.id === first.declaration.id)?.endedAt).not.toBeNull();
  });

  it('the ballot line chooses the tracks', async () => {
    const partisan = await shape('PARTY_PRIMARIES');
    const { auth } = await user();
    const { declaration, plan: start } = await detailOf(await run(partisan.officeId, auth), 201);
    expect(start.track).toBeNull();
    const expected: [BallotLine, string, string][] = [
      ['party:democratic', electionIdOf(partisan, 'dem1'), 'party_primary'],
      ['party:republican', electionIdOf(partisan, 'rep'), 'party_primary'],
      ['independent', electionIdOf(partisan, 'general'), 'independent'],
      ['write_in', electionIdOf(partisan, 'general'), 'write_in'],
    ];
    expect(start.ballotLineOptions.map((option) => option.line)).toEqual(
      expected.map(([line]) => line),
    );
    for (const [line, electionId, track] of expected) {
      const { plan } = await detailOf(await patch(declaration.id, auth, { ballotLine: line }));
      expect(plan.ballotLine, line).toBe(line);
      expect(plan.election?.id, line).toBe(electionId);
      expect(plan.track?.track, line).toBe(track);
      if (line.startsWith('party:')) {
        expect(plan.election?.party, line).toBe(line.slice('party:'.length));
      }
    }

    const nonpartisan = await shape('NONPARTISAN_WITH_INCUMBENT');
    const created = await detailOf(await run(nonpartisan.officeId, auth), 201);
    await detailOf(await patch(created.declaration.id, auth, { ballotLine: null }));
    const path = `/v1/declarations/${created.declaration.id}`;
    const response = await testApp.request.get(path, { auth });
    const text = await response.text();
    await saveExchange(
      'declaration-detail-incumbent-track',
      { method: 'GET', path },
      response,
      text,
    );
    expect(response.status).toBe(200);
    const { plan } = DeclarationDetailSchema.parse(JSON.parse(text));
    expect(plan.track?.track).toBe('nonpartisan');
    expect(plan.incumbentTrack?.track).toBe('incumbent');
    expect(plan.election?.id).toBe(electionIdOf(nonpartisan, 'general'));
    expect(plan.incumbentTrack?.id).not.toBe(plan.track?.id);
  });

  it('every deadline carries its proof', async () => {
    const ids = await shape('PARTY_PRIMARIES');
    const { auth } = await user();
    const { plan } = await detailOf(await run(ids.officeId, auth, 'party:republican'), 201);
    // The Republican track has a closing date and no petition date.
    const dated = plan.steps.filter((step) => step.deadline !== null);
    expect(dated.length).toBeGreaterThan(0);
    for (const step of dated) {
      expect(step.deadlineSource?.meta?.confidence, step.id).toBeDefined();
      expect(step.deadlineSource?.meta?.sourceUrl, step.id).toMatch(/^https:\/\//);
    }
    const undated = plan.steps.filter(
      (step) => step.deadlineSource !== null && step.deadline === null,
    );
    for (const step of undated) {
      expect(step.deadlineSource?.meta, step.id).toBeNull();
    }
    expect(plan.noticeKey).toBe('common:confirmBeforeFiling');

    // A track with no dates at all: every anchored step reads "not known yet".
    const blank = await insertOffice(testApp.deps.db);
    const { plan: unknown } = await detailOf(await run(blank.id, auth), 201);
    const anchored = unknown.steps.filter((step) => step.deadlineSource !== null);
    expect(anchored.length).toBeGreaterThan(0);
    for (const step of anchored) {
      expect(step.deadline, step.id).toBeNull();
      expect(step.deadlineSource?.meta, step.id).toBeNull();
    }
    expect(unknown.noticeKey).toBe('common:confirmBeforeFiling');
  });

  it('public limits', async () => {
    const young = await user(2 * HOUR_MS);
    const office = await insertOffice(testApp.deps.db);
    const created = await detailOf(await run(office.id, young.auth), 201);
    const refused = await patch(created.declaration.id, young.auth, { isPublic: true });
    expect(refused.status).toBe(ERROR_CODES.account_too_new.status);
    expect(await refused.json()).toMatchObject({ error: { code: 'account_too_new' } });

    const settled = await user(25 * HOUR_MS);
    const ids: string[] = [];
    for (let index = 0; index < 4; index += 1) {
      // Written directly: a fourth open run dates from before the limit of three.
      ids.push((await insertDeclaration(testApp.deps.db, { userId: settled.userId })).id);
    }
    for (const id of ids.slice(0, 3)) {
      expect(
        (await detailOf(await patch(id, settled.auth, { isPublic: true }))).declaration.isPublic,
      ).toBe(true);
    }
    const fourth = await patch(String(ids[3]), settled.auth, { isPublic: true });
    expect(fourth.status).toBe(ERROR_CODES.public_limit.status);
    expect(await fourth.json()).toMatchObject({ error: { code: 'public_limit' } });
  });

  it('progress, not form details', async () => {
    const office = await insertOffice(testApp.deps.db);
    const { auth } = await user();
    const { declaration } = await detailOf(await run(office.id, auth), 201);
    const value = marker();
    const refused = await patch(declaration.id, auth, {
      legalName: `${value} Name`,
      homeAddress: `1 ${value} Street`,
    });
    expect(refused.status).toBe(400);
    const accepted = await patch(declaration.id, auth, { legalName: value, filed: true });
    expect((await detailOf(accepted)).declaration.filed).toBe(true);
    const rows = await testApp.deps.db.execute<{ text: string }>(
      sql`select d::text as text from declarations d where d.id = ${declaration.id}`,
      'objects',
    );
    expect(rows[0]?.text).not.toContain(value);
    const [row] = await testApp.deps.db
      .select({ planState: declarations.planState })
      .from(declarations)
      .where(eq(declarations.id, declaration.id));
    expect(row?.planState).toEqual({ filed: true });
  });

  it('the ballot line stays private', async () => {
    const office = await insertOffice(testApp.deps.db);
    const owner = await user();
    const party = marker().toLowerCase();
    registerScanValue(party);
    await insertDeclaration(testApp.deps.db, {
      userId: owner.userId,
      officeId: office.id,
      ballotLine: `party:${party}`,
      public: true,
    });
    const other = await user();
    for (const auth of [null, other.auth]) {
      const response = await testApp.request.get(`/v1/offices/${office.id}`, { auth });
      expect(response.status).toBe(200);
      const text = await response.text();
      expect(text).not.toContain(party);
      expect(text).not.toContain('ballotLine');
    }
    for (const line of testApp.logs) {
      expect(line.raw).not.toContain(party);
    }
  });

  it('states without an election', async () => {
    const { auth } = await user();
    const none = await shape('NO_ELECTION');
    const { plan: noElection } = await detailOf(await run(none.officeId, auth), 201);
    expect(noElection.election).toBeNull();
    expect(noElection.phase).toBe('no_election');
    const closed = await shape('FILING_CLOSED');
    const { plan: passed } = await detailOf(await run(closed.officeId, auth), 201);
    expect(passed.election?.id).toBe(electionIdOf(closed, 'general'));
    expect(passed.phase).toBe('closed');
  });

  it('training referrals hide when empty', async () => {
    const office = await insertOffice(testApp.deps.db);
    const { auth } = await user();
    const { plan } = await detailOf(await run(office.id, auth), 201);
    expect(plan.trainingLinks).toEqual([]);
  });
});
