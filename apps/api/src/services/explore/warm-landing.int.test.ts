import { getTestDb, insertOffice } from '@citizenrun/db/testing';
import { LandingHighlightsSchema } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WARM_UP_APPLICATION } from '../../lib/warm-read.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { exploreFirstSource } from '../../web/public-pages/explore-first.ts';
import { landingOfficeIds } from './landing.ts';
import { startLandingWarmUp, waitAtMost } from './warm-landing.ts';

// Explore's first page, read once by each API process at its start.

let app: TestApp;
let officeId: string;

beforeEach(async () => {
  app = await createTestApp();
  const closes = new Date(app.deps.clock.now().getTime() + 30 * 86_400_000);
  const office = await insertOffice(app.deps.db, {
    officeTypeId: 'city-council',
    payAnnualCents: 1_200_000,
    payKind: 'salary',
    nextFilingDeadline: closes.toISOString().slice(0, 10),
  });
  officeId = office.id;
});

afterEach(() => {
  vi.restoreAllMocks();
});

function logged(): unknown[] {
  return app.logs
    .filter((line) => line.parsed['event'] === 'explore.landing_warm_up')
    .map((line) => ({
      outcome: line.parsed['outcome'],
      timed: typeof line.parsed['durationMs'] === 'number',
    }));
}

async function connections(): Promise<number> {
  const rows = await getTestDb().execute<{ n: number }>(
    sql`select count(*)::int as n from pg_stat_activity
        where datname = current_database() and application_name = ${WARM_UP_APPLICATION}`,
    'objects',
  );
  return rows[0]?.n ?? 0;
}

async function landingIds(): Promise<string[]> {
  const response = await app.request.get('/v1/landing', { auth: null });
  const text = await response.text();
  expect(response.status, text).toBe(200);
  return LandingHighlightsSchema.parse(JSON.parse(text)).offices.map((office) => office.id);
}

/** Runs `during` while no other connection can read the offices. */
async function withOfficesLocked(during: () => Promise<void>): Promise<void> {
  await getTestDb().transaction(async (tx) => {
    await tx.execute(sql`lock table offices in access exclusive mode`);
    await during();
  });
}

describe('startLandingWarmUp', () => {
  it("fills what Explore's first page is written from, over a connection of its own", async () => {
    const execute = vi.spyOn(app.deps.db, 'execute');
    await startLandingWarmUp(app.deps).done;
    expect(execute).not.toHaveBeenCalled();
    expect(logged()).toEqual([{ outcome: 'done', timed: true }]);
    await expect.poll(() => connections()).toBe(0);
    // The database is busy from here on: the page is there already.
    execute.mockRejectedValue(Object.assign(new Error('no answer'), { code: '57014' }));
    const { page } = await exploreFirstSource(app.deps, app.deps.env).get(app.deps.clock.now());
    expect(page?.items.length).toBeGreaterThan(0);
    // No page shows the offices of GET /v1/landing: they were not read.
    expect(await landingOfficeIds(app.deps, app.deps.clock.now())).toMatchObject({ known: false });
  });

  it('GET /v1/landing reads its offices when it is asked, and keeps them', async () => {
    await startLandingWarmUp(app.deps).done;
    expect(await landingIds()).toEqual([officeId]);
    vi.spyOn(app.deps.db, 'execute').mockRejectedValue(
      Object.assign(new Error('no answer'), { code: '57014' }),
    );
    expect(await landingIds()).toEqual([officeId]);
  });

  it('a read past its limit keeps nothing, and the next visit reads for itself', async () => {
    await withOfficesLocked(async () => {
      await startLandingWarmUp(app.deps, 1_000).done;
    });
    expect(logged()).toEqual([{ outcome: 'failed', timed: true }]);
    await expect.poll(() => connections()).toBe(0);
    expect(await landingIds()).toEqual([officeId]);
  });

  it('the start waits for it no longer than asked, and a stop ends it', async () => {
    await withOfficesLocked(async () => {
      const warmUp = startLandingWarmUp(app.deps);
      await expect.poll(() => connections()).toBe(1);
      const from = performance.now();
      await waitAtMost(warmUp.done, 200);
      await warmUp.stop();
      expect(performance.now() - from).toBeLessThan(10_000);
      await expect.poll(() => connections()).toBe(0);
    });
    expect(logged()).toEqual([{ outcome: 'stopped', timed: true }]);
  });

  it('a database that cannot be reached does not reach the caller', async () => {
    const url = new URL(app.deps.env.DATABASE_URL);
    url.port = '1';
    const env = { ...app.deps.env, DATABASE_URL: url.href };
    await expect(startLandingWarmUp({ ...app.deps, env }).done).resolves.toBeUndefined();
    expect(logged()).toEqual([{ outcome: 'failed', timed: true }]);
  });
});
