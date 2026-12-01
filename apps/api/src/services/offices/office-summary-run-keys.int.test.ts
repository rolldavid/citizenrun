import {
  insertDeclaration,
  insertDistrict,
  insertJurisdiction,
  insertOffice,
  insertUser,
} from '@citizenrun/db/testing';
import { OfficeDetailSchema } from '@citizenrun/shared';
import type { OfficeSummary } from '@citizenrun/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { signIn } from '../../testing/auth.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import type { TestAuth } from '../../testing/request.ts';
import { civicReadContextOf, loadOfficeSummaries } from '../civic/loaders.ts';

// L-office-summary step 4: `viewer.running` and `viewer.declarationId` from the viewer's open
// declaration, in the same statement as the rest of the summary.

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp();
});

async function place() {
  const { db } = testApp.deps;
  const jurisdiction = await insertJurisdiction(db, { kind: 'city', timezone: 'America/Chicago' });
  const district = await insertDistrict(db, { jurisdictionId: jurisdiction.id, level: 'local' });
  return { jurisdictionId: jurisdiction.id, districtId: district.id };
}

async function cityOffice() {
  return insertOffice(testApp.deps.db, await place());
}

async function summaryFor(officeId: string, viewerId: string | null): Promise<OfficeSummary> {
  const summary = (
    await loadOfficeSummaries(testApp.deps.db, {
      ids: [officeId],
      viewerId,
      now: testApp.deps.clock.now(),
      ctx: civicReadContextOf(testApp.deps),
    })
  ).get(officeId);
  if (summary === undefined) {
    throw new Error('No summary for the office.');
  }
  return summary;
}

async function pageViewer(officeSlug: string, auth: TestAuth | null) {
  const response = await testApp.request.get(`/v1/offices/${officeSlug}`, { auth });
  expect(response.status).toBe(200);
  return OfficeDetailSchema.parse(await response.json()).viewer;
}

async function signedIn() {
  const user = await insertUser(testApp.deps.db);
  return { user, auth: await signIn(testApp.deps.db, user, 'bearer') };
}

describe('office summary Run keys', () => {
  it('an open declaration sets running', async () => {
    const office = await cityOffice();
    const { user, auth } = await signedIn();
    const declaration = await insertDeclaration(testApp.deps.db, {
      userId: user.id,
      officeId: office.id,
    });
    expect((await summaryFor(office.id, user.id)).viewer).toMatchObject({
      running: true,
      declarationId: declaration.id,
    });
    expect(await pageViewer(office.slug, auth)).toMatchObject({
      running: true,
      declarationId: declaration.id,
    });
  });

  it('an ended declaration does not', async () => {
    const office = await cityOffice();
    const { user, auth } = await signedIn();
    await insertDeclaration(testApp.deps.db, {
      userId: user.id,
      officeId: office.id,
      endedAt: testApp.deps.clock.now(),
    });
    expect((await summaryFor(office.id, user.id)).viewer).toMatchObject({
      running: false,
      declarationId: null,
    });
    expect(await pageViewer(office.slug, auth)).toMatchObject({
      running: false,
      declarationId: null,
    });
  });

  it("another user's declaration does not", async () => {
    const office = await cityOffice();
    const { user, auth } = await signedIn();
    await insertDeclaration(testApp.deps.db, { officeId: office.id, public: true });
    // The viewer's open declaration on another office does not count here either.
    const other = await cityOffice();
    await insertDeclaration(testApp.deps.db, { userId: user.id, officeId: other.id });
    expect((await summaryFor(office.id, user.id)).viewer).toMatchObject({
      running: false,
      declarationId: null,
    });
    expect(await pageViewer(office.slug, auth)).toMatchObject({
      running: false,
      declarationId: null,
    });
  });

  it('logged out gives false and null', async () => {
    const office = await cityOffice();
    await insertDeclaration(testApp.deps.db, { officeId: office.id, public: true });
    expect((await summaryFor(office.id, null)).viewer).toEqual({
      following: false,
      bookmarked: false,
      running: false,
      declarationId: null,
    });
    expect(await pageViewer(office.slug, null)).toEqual({
      following: false,
      bookmarked: false,
      running: false,
      declarationId: null,
    });
  });

  it('one statement for fifty offices', async () => {
    const { db } = testApp.deps;
    const { user } = await signedIn();
    const where = await place();
    const ids: string[] = [];
    for (let index = 0; index < 50; index += 1) {
      const office = await insertOffice(db, where);
      if (index % 3 === 0) {
        await insertDeclaration(db, { userId: user.id, officeId: office.id });
      }
      ids.push(office.id);
    }
    const ctx = civicReadContextOf(testApp.deps);
    const now = testApp.deps.clock.now();
    testApp.resetStatementCount();
    const one = await loadOfficeSummaries(db, {
      ids: ids.slice(0, 1),
      viewerId: user.id,
      now,
      ctx,
    });
    const forOne = testApp.statementCount();
    testApp.resetStatementCount();
    const fifty = await loadOfficeSummaries(db, { ids, viewerId: user.id, now, ctx });
    expect(one.size).toBe(1);
    expect(fifty.size).toBe(50);
    expect([...fifty.values()].filter((summary) => summary.viewer.running)).toHaveLength(17);
    expect(testApp.statementCount()).toBe(forOne);
  });
});
