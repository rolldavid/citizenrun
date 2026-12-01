import { declarations, offices } from '@citizenrun/db';
import { insertUser, registerScanValue } from '@citizenrun/db/testing';
import {
  CalendarFeedLinkSchema,
  DeclarationDetailSchema,
  DeclarationViewPageSchema,
  ERROR_CODES,
  ErrorEnvelopeSchema,
  OfficeDetailSchema,
  OfficeSummaryPageSchema,
  PublicDeclarationViewPageSchema,
} from '@citizenrun/shared';
import type { DeclarationDetail, OfficeDetail } from '@citizenrun/shared';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { signIn } from '../testing/auth.ts';
import { createTestApp } from '../testing/app.ts';
import type { TestApp } from '../testing/app.ts';
import type { TestAuth, TestResponse } from '../testing/request.ts';
import { insertBallotShape } from '../services/run/__fixtures__/ballot-shapes.fixtures.ts';

// The Run flow across the run, offices and calendar areas: a tap, the public lists, the office
// page's Run keys, the bookmarks list and the private feed (TEST-run-plan `going public`, CTL-47).

const FEED_PREFIX = '/v1/calendar/';
const FEED_SUFFIX = '.ics';

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp();
});

type Runner = { userId: string; handle: string; auth: TestAuth };

async function runner(): Promise<Runner> {
  const row = await insertUser(testApp.deps.db);
  return {
    userId: row.id,
    handle: row.handle ?? '',
    auth: await signIn(testApp.deps.db, row, 'bearer'),
  };
}

/** A fixture office with an election and filing tracks, so the feed holds events for it. */
async function office(): Promise<{ id: string; slug: string }> {
  const shape = await insertBallotShape(
    testApp.deps.db,
    'NONPARTISAN_WITH_INCUMBENT',
    testApp.deps.clock,
  );
  const [row] = await testApp.deps.db
    .select({ id: offices.id, slug: offices.slug })
    .from(offices)
    .where(eq(offices.id, shape.officeId));
  if (row === undefined) {
    throw new Error('The shape wrote no office.');
  }
  return row;
}

async function detailOf(response: TestResponse): Promise<DeclarationDetail> {
  return DeclarationDetailSchema.parse(await response.json());
}

async function run(officeId: string, auth: TestAuth): Promise<DeclarationDetail> {
  const response = await testApp.request.post(`/v1/offices/${officeId}/run`, { auth });
  expect(response.status).toBe(201);
  return detailOf(response);
}

function patch(declarationId: string, auth: TestAuth, body: Record<string, unknown>) {
  return testApp.request.patch(`/v1/declarations/${declarationId}`, { auth, body });
}

async function setPublic(
  declarationId: string,
  auth: TestAuth,
  isPublic: boolean,
): Promise<DeclarationDetail> {
  const response = await patch(declarationId, auth, { isPublic });
  expect(response.status).toBe(200);
  return detailOf(response);
}

/** The office's public declared runners, logged out, with the raw body. */
async function publicList(officeId: string) {
  const response = await testApp.request.get(`/v1/offices/${officeId}/declarations`);
  expect(response.status).toBe(200);
  const text = await response.text();
  return { text, page: PublicDeclarationViewPageSchema.parse(JSON.parse(text)) };
}

/** The office page by its slug, logged out unless `auth` is given, with the raw body. */
async function officePage(
  slug: string,
  auth: TestAuth | null = null,
): Promise<{ text: string; detail: OfficeDetail }> {
  const response = await testApp.request.get(`/v1/offices/${slug}`, { auth });
  expect(response.status).toBe(200);
  const text = await response.text();
  return { text, detail: OfficeDetailSchema.parse(JSON.parse(text)) };
}

/** Turns the feed on and returns its path; the token in it is registered with the privacy scan. */
async function createFeed(auth: TestAuth): Promise<string> {
  const response = await testApp.request.post('/v1/me/calendar-token', { auth });
  expect(response.status).toBe(201);
  const { url } = CalendarFeedLinkSchema.parse(await response.json());
  const path = new URL(url).pathname;
  expect(path.startsWith(FEED_PREFIX)).toBe(true);
  registerScanValue(path.slice(FEED_PREFIX.length, -FEED_SUFFIX.length));
  return path;
}

/** The feed's unfolded body and its ETag; the feed is fetched logged out, as a calendar app does. */
async function feed(
  path: string,
  ifNoneMatch?: string,
): Promise<{ status: number; body: string; etag: string | null }> {
  const response = await testApp.request.get(path, {
    client: null,
    ...(ifNoneMatch === undefined ? {} : { headers: { 'If-None-Match': ifNoneMatch } }),
  });
  const body = (await response.text()).replace(/\r\n[ \t]/g, '');
  return { status: response.status, body, etag: response.headers.get('etag') };
}

function uidLines(body: string, declarationId: string): string[] {
  return body.split('\r\n').filter((line) => line.startsWith(`UID:${declarationId}-`));
}

describe('the Run flow', () => {
  it('going public', async () => {
    const a = await office();
    const user = await runner();
    const { declaration } = await run(a.id, user.auth);
    expect(declaration.isPublic).toBe(false);
    expect((await publicList(a.id)).page.items).toEqual([]);

    const published = await setPublic(declaration.id, user.auth, true);
    const announcedAt = published.declaration.announcedAt;
    expect(announcedAt).not.toBeNull();

    const listed = await publicList(a.id);
    expect(listed.page.items).toHaveLength(1);
    expect(listed.page.items[0]).toMatchObject({
      id: declaration.id,
      user: { id: user.userId, handle: user.handle },
      office: { id: a.id },
      declaredAt: announcedAt,
    });
    expect(listed.text).not.toContain('ballotLine');

    const page = await officePage(a.slug);
    expect(page.detail.declaredRunnersCount).toBe(1);
    expect(page.detail.declaredRunners.map((runnerView) => runnerView.id)).toEqual([
      declaration.id,
    ]);
    expect(page.detail.declaredRunners[0]?.user.handle).toBe(user.handle);
    expect(page.text).not.toContain('ballotLine');

    await setPublic(declaration.id, user.auth, false);
    expect((await publicList(a.id)).page.items).toEqual([]);
    const after = await officePage(a.slug);
    expect(after.detail.declaredRunners).toEqual([]);
    expect(after.detail.declaredRunnersCount).toBe(0);
  });

  it("the runner's own office summary", async () => {
    const a = await office();
    const user = await runner();
    const other = await runner();
    const { declaration } = await run(a.id, user.auth);

    const read = await testApp.request.get(`/v1/declarations/${declaration.id}`, {
      auth: user.auth,
    });
    expect(read.status).toBe(200);
    expect((await detailOf(read)).declaration.office.viewer).toMatchObject({
      running: true,
      declarationId: declaration.id,
    });

    expect((await officePage(a.slug, user.auth)).detail.viewer).toMatchObject({
      running: true,
      declarationId: declaration.id,
    });
    expect((await officePage(a.slug, other.auth)).detail.viewer).toMatchObject({
      running: false,
      declarationId: null,
    });
    const loggedOut = await officePage(a.slug);
    expect(loggedOut.detail.viewer).toMatchObject({ running: false, declarationId: null });
    expect(loggedOut.text).not.toContain(declaration.id);
  });

  it('a hidden declaration is not listed', async () => {
    const a = await office();
    const b = await office();
    const user = await runner();
    const listedOne = (await run(a.id, user.auth)).declaration;
    await setPublic(listedOne.id, user.auth, true);
    expect((await publicList(a.id)).page.items).toHaveLength(1);

    // The admin hide action arrives later; the column is set as it will set it.
    await testApp.deps.db
      .update(declarations)
      .set({ hiddenAt: testApp.deps.clock.now() })
      .where(eq(declarations.id, listedOne.id));
    expect((await publicList(a.id)).page.items).toEqual([]);
    const page = await officePage(a.slug);
    expect(page.detail.declaredRunners).toEqual([]);
    expect(page.detail.declaredRunnersCount).toBe(0);

    const privateOne = (await run(b.id, user.auth)).declaration;
    await testApp.deps.db
      .update(declarations)
      .set({ hiddenAt: testApp.deps.clock.now() })
      .where(eq(declarations.id, privateOne.id));
    const refused = await patch(privateOne.id, user.auth, { isPublic: true });
    expect(refused.status).toBe(ERROR_CODES.declaration_hidden.status);
    expect(ErrorEnvelopeSchema.parse(await refused.json()).error.code).toBe('declaration_hidden');
    const [stored] = await testApp.deps.db
      .select({ isPublic: declarations.isPublic, announcedAt: declarations.announcedAt })
      .from(declarations)
      .where(eq(declarations.id, privateOne.id));
    expect(stored).toEqual({ isPublic: false, announcedAt: null });
    expect((await publicList(b.id)).page.items).toEqual([]);
  });

  it('withdrawing ends everything', async () => {
    const a = await office();
    const user = await runner();
    const { declaration } = await run(a.id, user.auth);
    await setPublic(declaration.id, user.auth, true);
    const feedPath = await createFeed(user.auth);
    const before = await feed(feedPath);
    expect(before.status).toBe(200);
    expect(uidLines(before.body, declaration.id).length).toBeGreaterThan(0);

    const withdrawn = await testApp.request.delete(`/v1/declarations/${declaration.id}`, {
      auth: user.auth,
    });
    expect(withdrawn.status).toBe(204);

    const running = await testApp.request.get('/v1/me/declarations', { auth: user.auth });
    expect(running.status).toBe(200);
    expect(DeclarationViewPageSchema.parse(await running.json()).items).toEqual([]);
    expect((await publicList(a.id)).page.items).toEqual([]);
    const page = await officePage(a.slug);
    expect(page.detail.declaredRunners).toEqual([]);
    expect(page.detail.declaredRunnersCount).toBe(0);
    const after = await feed(feedPath);
    expect(after.status).toBe(200);
    expect(uidLines(after.body, declaration.id)).toEqual([]);

    const read = await testApp.request.get(`/v1/declarations/${declaration.id}`, {
      auth: user.auth,
    });
    expect(read.status).toBe(200);
    const kept = await detailOf(read);
    expect(kept.declaration.id).toBe(declaration.id);
    expect(kept.declaration.endedAt).not.toBeNull();
    const ended = await testApp.request.get('/v1/me/declarations', {
      auth: user.auth,
      query: { status: 'ended' },
    });
    expect(
      DeclarationViewPageSchema.parse(await ended.json()).items.map((item) => item.id),
    ).toEqual([declaration.id]);
  });

  it('the feed follows the declarations', async () => {
    const a = await office();
    const b = await office();
    const user = await runner();
    const first = (await run(a.id, user.auth)).declaration;
    const feedPath = await createFeed(user.auth);
    const before = await feed(feedPath);
    expect(before.status).toBe(200);
    expect(before.etag).not.toBeNull();
    expect(uidLines(before.body, first.id).length).toBeGreaterThan(0);
    const unchanged = await feed(feedPath, before.etag ?? '');
    expect(unchanged.status).toBe(304);

    const second = (await run(b.id, user.auth)).declaration;
    const after = await feed(feedPath, before.etag ?? '');
    expect(after.status).toBe(200);
    expect(after.etag).not.toBeNull();
    expect(after.etag).not.toBe(before.etag);
    expect(uidLines(after.body, second.id).length).toBeGreaterThan(0);
    expect(uidLines(after.body, first.id)).toEqual(uidLines(before.body, first.id));
  });

  it('bookmarks and Running together', async () => {
    const a = await office();
    const user = await runner();
    const saved = await testApp.request.post(`/v1/offices/${a.id}/bookmark`, {
      auth: user.auth,
    });
    expect(saved.status).toBe(200);
    const { declaration } = await run(a.id, user.auth);

    const response = await testApp.request.get('/v1/me/bookmarks', { auth: user.auth });
    expect(response.status).toBe(200);
    const page = OfficeSummaryPageSchema.parse(await response.json());
    expect(page.items).toHaveLength(1);
    expect(page.items[0]).toMatchObject({
      id: a.id,
      viewer: { bookmarked: true, running: true, declarationId: declaration.id },
    });
  });
});
