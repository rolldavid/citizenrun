import { BFinanceReportDeadlineSchema } from '@citizenrun/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import type { z } from 'zod';
import type { DataBucket } from '../lib/bucket.ts';
import type { FetchRequest, FetchResult, Fetcher } from '../lib/fetch/types.ts';
import { NO_FETCHER, readStageMeta, readStageRows, runStage } from '../lib/runner.ts';
import type { RunContext, StageId, StageModule } from '../lib/runner.ts';
import { fixtureContext } from '../templates/__fixtures__/zz-fake-fetcher.ts';
import { getTestBucket, resetStorage, testRunId } from '../testing/setup.ts';
import {
  FINANCE_REPORTS_STAGE,
  FinancePageRowSchema,
  S05_FINANCE_FILES,
  s05FinanceReports,
} from './s05-finance-reports.ts';

beforeEach(async () => {
  await resetStorage();
});

const NOW = new Date('2026-12-01T12:00:00.000Z');

function context(bucket: DataBucket, fetcher: Fetcher = NO_FETCHER): RunContext {
  return fixtureContext({ bucket, fetcher, now: NOW, runId: testRunId() });
}

/** Writes rows as a complete output of `stage` for `state`, through the runner. */
async function writeStageOutput(
  ctx: RunContext,
  stage: StageId,
  state: string,
  files: Readonly<Record<string, readonly Readonly<Record<string, unknown>>[]>>,
): Promise<void> {
  const module: StageModule = {
    id: stage,
    milestone: 2,
    blockingChecks: [],
    states: () => Promise.resolve([state]),
    async run(_ctx, _state, opts) {
      const written = [];
      for (const [name, rows] of Object.entries(files)) {
        written.push(await opts.out.writeRows(name, rows));
      }
      return { files: written, checks: [], datasets: {} };
    },
  };
  expect((await runStage(module, ctx, [state], { dryRun: false })).exitCode).toBe(0);
}

/** A county commission and a U.S. House seat of `state` with their 2026 elections (fixture rows). */
async function seed(ctx: RunContext, state: string, primary: string): Promise<void> {
  const st = state.toLowerCase();
  await writeStageOutput(ctx, 's04-expand', state, {
    elections: [
      { office_key: `${st}-fixture-county-commission`, election_date: primary, kind: 'primary' },
      {
        office_key: `${st}-fixture-county-commission`,
        election_date: '2026-11-03',
        kind: 'general',
      },
      { office_key: `${st}-fixture-us-house-1`, election_date: primary, kind: 'primary' },
      { office_key: `${st}-fixture-us-house-1`, election_date: '2026-11-03', kind: 'general' },
    ],
    office_refs: [
      { slug: `${st}-fixture-county-commission`, office_type_id: 'county-commission' },
      { slug: `${st}-fixture-us-house-1`, office_type_id: 'us-house' },
    ],
  });
}

async function rows<T>(
  bucket: DataBucket,
  state: string,
  name: string,
  schema: z.ZodType<T>,
): Promise<T[]> {
  const out: T[] = [];
  for await (const row of readStageRows(bucket, FINANCE_REPORTS_STAGE, state, name, schema)) {
    out.push(row);
  }
  return out;
}

/** A fetcher that answers every page with one body, or "not modified" when asked conditionally. */
function pageFetcher(sha256: string, asked: FetchRequest[]): Fetcher {
  return {
    fetch(req: FetchRequest): Promise<FetchResult> {
      asked.push(req);
      if (req.conditional !== undefined) {
        return Promise.resolve({ kind: 'not_modified', finalUrl: req.url });
      }
      return Promise.resolve({
        kind: 'ok',
        finalUrl: req.url,
        status: 200,
        contentType: 'text/html',
        etag: '"fixture"',
        lastModified: null,
        sha256,
        bytes: 10,
        cacheKey: `cache/raw/${sha256}.html`,
      });
    },
    download: () => Promise.reject(new Error('not used')),
    stream: () => Promise.reject(new Error('not used')),
  };
}

describe('s05-finance-reports', () => {
  it("writes two states' report deadlines, each row valid and of its state", async () => {
    const { bucket } = await getTestBucket('data');
    const ctx = context(bucket);
    await seed(ctx, 'NC', '2026-03-03');
    await seed(ctx, 'WA', '2026-08-04');
    expect(await s05FinanceReports.states(ctx)).toEqual(['NC', 'WA']);
    const run = await runStage(s05FinanceReports, ctx, ['NC', 'WA'], { dryRun: false });
    expect(run.exitCode).toBe(0);
    for (const state of ['NC', 'WA']) {
      const meta = await readStageMeta(bucket, FINANCE_REPORTS_STAGE, state);
      expect(meta?.files.map((file) => file.name).sort()).toEqual(
        [S05_FINANCE_FILES.coverage, S05_FINANCE_FILES.pages, S05_FINANCE_FILES.reports].sort(),
      );
      expect(meta?.checks.find((c) => c.name === `finance_reports_valid:${state}`)?.passed).toBe(
        true,
      );
      const written = await rows(
        bucket,
        state,
        S05_FINANCE_FILES.reports,
        BFinanceReportDeadlineSchema,
      );
      expect(written.every((row) => row.state === state)).toBe(true);
      // The state's county reports, and the FEC's for the House seat.
      expect(written.some((row) => row.level === 'county')).toBe(true);
      const federal = written.filter((row) => row.level === 'federal');
      expect(federal.find((row) => row.rule_id === 'fec_pre_general')?.due_on).toBe('2026-10-22');
      // The FEC's 2026 calendar is the second source of its reports.
      expect(federal.find((row) => row.rule_id === 'fec_pre_general')?.calendar_agrees).toBe(true);
      expect(new Set(written.map((row) => row.source_key)).size).toBe(written.length);
      // With no fetcher, no page is checked and none is written.
      expect(await rows(bucket, state, S05_FINANCE_FILES.pages, FinancePageRowSchema)).toEqual([]);
    }
  });

  it('a page whose body differs from the fixture is counted, and "not modified" keeps it', async () => {
    const { bucket } = await getTestBucket('data');
    const asked: FetchRequest[] = [];
    const first = context(bucket, pageFetcher('f'.repeat(64), asked));
    await seed(first, 'NC', '2026-03-03');
    expect((await runStage(s05FinanceReports, first, ['NC'], { dryRun: false })).exitCode).toBe(0);
    const pages = await rows(bucket, 'NC', S05_FINANCE_FILES.pages, FinancePageRowSchema);
    expect(pages.length).toBeGreaterThan(0);
    expect(pages.every((page) => page.changed === true && page.etag === '"fixture"')).toBe(true);
    // Each page once, the statute and calendar pages of NC and the FEC's.
    expect(new Set(asked.map((req) => req.url)).size).toBe(asked.length);
    expect(asked.some((req) => new URL(req.url).hostname === 'www.fec.gov')).toBe(true);
    const meta = await readStageMeta(bucket, FINANCE_REPORTS_STAGE, 'NC');
    expect(meta?.checks.find((c) => c.name === 'finance_pages_unchanged:NC')?.passed).toBe(false);

    // The next run asks conditionally and keeps the finding.
    const again: FetchRequest[] = [];
    const second = fixtureContext({
      bucket,
      fetcher: pageFetcher('f'.repeat(64), again),
      now: new Date('2026-12-02T12:00:00.000Z'),
      runId: testRunId(),
    });
    expect((await runStage(s05FinanceReports, second, ['NC'], { dryRun: false })).exitCode).toBe(0);
    expect(again.every((req) => req.conditional?.etag === '"fixture"')).toBe(true);
    const kept = await rows(bucket, 'NC', S05_FINANCE_FILES.pages, FinancePageRowSchema);
    expect(kept.map((page) => page.url)).toEqual(pages.map((page) => page.url));
    expect(kept.every((page) => page.changed === true)).toBe(true);
    expect(kept.every((page) => page.checked_at === '2026-12-02T12:00:00.000Z')).toBe(true);
  });

  it('a state with no stage 4 output fails and writes nothing', async () => {
    const { bucket } = await getTestBucket('data');
    const ctx = context(bucket);
    const run = await runStage(s05FinanceReports, ctx, ['NC'], { dryRun: false });
    expect(run.exitCode).toBe(1);
    expect(await readStageMeta(bucket, FINANCE_REPORTS_STAGE, 'NC')).toBeNull();
  });
});
