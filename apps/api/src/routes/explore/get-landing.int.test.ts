import { appFlags, posts, usageCounters, users } from '@citizenrun/db';
import type { NewOfficeRow } from '@citizenrun/db';
import {
  insertBlock,
  insertCandidacy,
  insertElection,
  insertOffice,
  insertPost,
  insertPostTag,
  insertReport,
  insertUser,
  withFeedOpen,
} from '@citizenrun/db/testing';
import { LandingHighlightsSchema } from '@citizenrun/shared';
import type { LandingHighlights } from '@citizenrun/shared';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LAST_GOOD_KEEP_MS } from '../../lib/last-good.ts';
import {
  LANDING_FIRST_RETRY_MS,
  LANDING_IDS_RETRY_MS,
  LANDING_OFFICES_KEEP_MS,
  LANDING_STRIP_KEEP_MS,
  landingOfficeIds,
} from '../../services/explore/landing.ts';
import { degradedReadsOf } from '../../services/usage/degraded-reads.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { signIn } from '../../testing/auth.ts';
import type { TestAuth } from '../../testing/request.ts';

// What the app does with the feed open; feed-closed.int.test.ts holds what it does without.
withFeedOpen();

// E-EXP-07 GET /v1/landing, on factory rows of the fixture state ZZ.

const NOW = new Date('2027-03-05T12:00:00.000Z');
const DAY_MS = 86_400_000;
// The switches as a new database has them.
const OPEN = { dms: true, rooms: false, activity: false };
// The account-age rule reads the database's own clock.
const AUTHOR_SINCE = new Date('2026-01-01T00:00:00.000Z');

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp();
  testApp.deps.clock.set(NOW);
});

afterEach(() => {
  vi.restoreAllMocks();
});

/** Every read of the app fails from here on, as a statement cut off at its time limit does. */
function databaseBusy(code = '57014'): void {
  const failure = Object.assign(new Error('the database gave no answer'), { code });
  vi.spyOn(testApp.deps.db, 'execute').mockRejectedValue(failure);
}

function inDays(days: number): string {
  return new Date(NOW.getTime() + days * DAY_MS).toISOString().slice(0, 10);
}

/** A paid council seat whose filing closes in 30 days, with the given columns changed. */
async function seat(overrides: Partial<NewOfficeRow> = {}): Promise<string> {
  const office = await insertOffice(testApp.deps.db, {
    officeTypeId: 'city-council',
    payAnnualCents: 1_200_000,
    payKind: 'salary',
    nextFilingDeadline: inDays(30),
    ...overrides,
  });
  return office.id;
}

async function landing(auth: TestAuth | null = null): Promise<LandingHighlights> {
  const response = await testApp.request.get('/v1/landing', { auth });
  const text = await response.text();
  expect(response.status, text).toBe(200);
  expect(response.headers.get('cache-control')).toBe('no-store');
  return LandingHighlightsSchema.parse(JSON.parse(text));
}

async function postOn(officeId: string): Promise<{ id: string; authorId: string }> {
  const author = await insertUser(testApp.deps.db, {
    createdAt: AUTHOR_SINCE,
  });
  const post = await insertPost(testApp.deps.db, {
    authorId: author.id,
    createdAt: new Date(NOW.getTime() - DAY_MS),
  });
  await insertPostTag(testApp.deps.db, {
    postId: post.id,
    targetType: 'office',
    targetId: officeId,
  });
  return { id: post.id, authorId: author.id };
}

describe('GET /v1/landing', () => {
  it('with nothing to show both lists are empty', async () => {
    expect(await landing()).toEqual({ offices: [], strip: [], open: OPEN });
  });

  it('says what is open today', async () => {
    const turn = async (key: string, enabled: boolean): Promise<void> => {
      await testApp.deps.db.update(appFlags).set({ enabled }).where(eq(appFlags.key, key));
    };
    await turn('room_joins_open', true);
    await turn('activity_reader_on', true);
    await turn('dms_open', false);
    expect((await landing()).open).toEqual({ dms: false, rooms: true, activity: true });
  });

  it('shows only paid seats a voter can hold whose filing closes soon', async () => {
    const shown = await seat();
    await seat({ payAnnualCents: null, payKind: null });
    await seat({ payAnnualCents: 0, payKind: 'none' });
    await seat({ nextFilingDeadline: inDays(3) });
    await seat({ nextFilingDeadline: inDays(200) });
    await seat({ nextFilingDeadline: null });
    await seat({ officeTypeId: 'district-attorney' });
    await seat({ placeholder: true });
    await seat({ retiredAt: NOW });
    await seat({
      eligibility: [{ kind: 'other', value: 'Must be a licensed attorney.' }],
    });
    const { offices } = await landing();
    expect(offices.map((office) => office.id)).toEqual([shown]);
  });

  it('shows public posts first, then candidates, the same to everyone', async () => {
    const officeId = await seat();
    const post = await postOn(officeId);
    const election = await insertElection(testApp.deps.db, {
      officeId,
      electionDate: inDays(90),
    });
    const candidacy = await insertCandidacy(testApp.deps.db, {
      electionId: election.id,
      status: 'filed',
    });
    const reader = await insertUser(testApp.deps.db);
    const auth = await signIn(testApp.deps.db, reader, 'bearer', {
      expiresAt: new Date(NOW.getTime() + 30 * DAY_MS),
    });
    const visitor = await landing();
    expect(
      visitor.strip.map((item) => (item.kind === 'post' ? item.post.id : item.candidacy.id)),
    ).toEqual([post.id, candidacy.id]);
    // Nothing depends on who asks, a block included.
    await insertBlock(testApp.deps.db, { blockerId: reader.id, blockedId: post.authorId });
    expect(await landing(auth)).toEqual(visitor);
  });

  it('a post that is held is gone from the next answer, though its id is still kept', async () => {
    const post = await postOn(await seat());
    expect((await landing()).strip).toHaveLength(1);
    await testApp.deps.db.update(posts).set({ status: 'held' }).where(eq(posts.id, post.id));
    expect((await landing()).strip).toEqual([]);
  });

  it('a candidacy with an open report, and a suspended author, are gone from the next answer', async () => {
    const officeId = await seat();
    const post = await postOn(officeId);
    const election = await insertElection(testApp.deps.db, {
      officeId,
      electionDate: inDays(90),
    });
    const candidacy = await insertCandidacy(testApp.deps.db, {
      electionId: election.id,
      status: 'filed',
    });
    expect((await landing()).strip).toHaveLength(2);
    await insertReport(testApp.deps.db, { targetType: 'candidacy', targetId: candidacy.id });
    await testApp.deps.db
      .update(users)
      .set({ status: 'suspended', suspendedAt: NOW, suspendedReason: 'other' })
      .where(eq(users.id, post.authorId));
    expect((await landing()).strip).toEqual([]);
  });

  it('keeps the ids for a while and then reads them again', async () => {
    const first = await seat();
    expect((await landing()).offices.map((office) => office.id)).toEqual([first]);
    await seat({ nextFilingDeadline: inDays(20) });
    testApp.deps.clock.set(new Date(NOW.getTime() + LANDING_STRIP_KEEP_MS));
    expect((await landing()).offices).toHaveLength(1);
    testApp.deps.clock.set(new Date(NOW.getTime() + LANDING_OFFICES_KEEP_MS));
    expect((await landing()).offices).toHaveLength(2);
  });

  it('while the database is busy the last offices are shown and no post is', async () => {
    const officeId = await seat();
    await postOn(officeId);
    const shown = await landing();
    expect(shown.strip).toHaveLength(1);
    databaseBusy();
    testApp.fakes.clock.advance(LAST_GOOD_KEEP_MS);
    expect(await landing()).toEqual({ offices: shown.offices, strip: [], open: OPEN });
    vi.restoreAllMocks();
    expect((await landing()).strip).toHaveLength(1);
  });

  it('a landing page shown from its last answer is counted for the alert', async () => {
    const { deps } = testApp;
    await postOn(await seat());
    await landing();
    databaseBusy();
    await landing();
    await degradedReadsOf(deps).settled();
    vi.restoreAllMocks();
    // The busy database took neither count: each goes with the next minute's.
    testApp.fakes.clock.advance(60_000);
    degradedReadsOf(deps).note('last_good', deps.clock.now());
    degradedReadsOf(deps).note('landing_failed', deps.clock.now());
    await degradedReadsOf(deps).settled();
    const rows = await deps.db.select().from(usageCounters).orderBy(usageCounters.name);
    expect(rows.map(({ name, count }) => [name, count])).toEqual([
      ['explore.landing_failed.day', 2],
      ['read.last_good.day', 2],
    ]);
  });

  it('the first read fails, the second works a few seconds later', async () => {
    const officeId = await seat();
    const post = await postOn(officeId);
    databaseBusy();
    expect(await landing()).toEqual({
      offices: [],
      strip: [],
      open: { dms: false, rooms: false, activity: false },
    });
    vi.restoreAllMocks();
    // Not on every visit: the database that gave no answer has a few seconds.
    testApp.fakes.clock.advance(LANDING_FIRST_RETRY_MS - 1);
    expect(await landing()).toEqual({ offices: [], strip: [], open: OPEN });
    testApp.fakes.clock.advance(1);
    const second = await landing();
    expect(second.offices.map((office) => office.id)).toEqual([officeId]);
    expect(second.strip.map((item) => item.kind === 'post' && item.post.id)).toEqual([post.id]);
  });

  it('an empty list of a failed first read is not given again as the last answer', async () => {
    const officeId = await seat();
    databaseBusy();
    expect((await landing()).offices).toEqual([]);
    vi.restoreAllMocks();
    testApp.fakes.clock.advance(LANDING_FIRST_RETRY_MS);
    // The ids are read, the offices themselves are not: there is no answer to give again.
    await landingOfficeIds(testApp.deps, testApp.deps.clock.now());
    databaseBusy();
    expect((await testApp.request.get('/v1/landing', { auth: null })).status).toBe(503);
    vi.restoreAllMocks();
    expect((await landing()).offices.map((office) => office.id)).toEqual([officeId]);
  });

  it('once something was read, a failed read waits a minute', async () => {
    const first = await seat();
    await landing();
    await seat({ nextFilingDeadline: inDays(20) });
    testApp.fakes.clock.advance(LANDING_OFFICES_KEEP_MS);
    databaseBusy();
    await landing();
    vi.restoreAllMocks();
    testApp.fakes.clock.advance(LANDING_IDS_RETRY_MS - 1);
    expect((await landing()).offices.map((office) => office.id)).toEqual([first]);
    testApp.fakes.clock.advance(1);
    expect((await landing()).offices).toHaveLength(2);
  });

  it('shows at most two offices of a state among the soonest, and one later one when none is near', async () => {
    const later = await seat({ nextFilingDeadline: inDays(200) });
    await seat({ nextFilingDeadline: inDays(150), officeTypeId: 'trial-judge' });
    await seat({ nextFilingDeadline: inDays(3) });
    expect((await landing()).offices.map((office) => office.id)).toEqual([later]);
    const [third, first, second] = [
      await seat({ nextFilingDeadline: inDays(40) }),
      await seat({ nextFilingDeadline: inDays(20) }),
      await seat({ nextFilingDeadline: inDays(30) }),
    ];
    testApp.fakes.clock.advance(LANDING_OFFICES_KEEP_MS);
    const shown = (await landing()).offices.map((office) => office.id);
    expect(shown).toEqual([first, second]);
    expect(shown).not.toContain(third);
  });

  it('while the database is busy an answer older than an hour is not shown', async () => {
    await seat();
    await landing();
    databaseBusy();
    testApp.fakes.clock.advance(LAST_GOOD_KEEP_MS + 1);
    expect((await testApp.request.get('/v1/landing', { auth: null })).status).toBe(503);
  });

  it('a failure that is not a busy database is not hidden', async () => {
    await seat();
    await landing();
    databaseBusy('42703');
    expect((await testApp.request.get('/v1/landing', { auth: null })).status).toBe(500);
  });
});
