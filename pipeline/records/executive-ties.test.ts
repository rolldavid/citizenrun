import { describe, expect, it } from 'vitest';
import { bucketKeys } from '../lib/bucket.ts';
import { NO_FETCHER, runStage } from '../lib/runner.ts';
import { emptyOrdersSkipped } from '../sources/federal-register.ts';
import type { SenateTieBreaker, SenateTieBreakersRead } from '../sources/senate-lis.ts';
import { fixtureContext } from '../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import {
  EXECUTIVE_CHECKS_KEY,
  ExecutiveChecksSchema,
  SENATE_TIE_CHECKS_PER_RUN,
  createRecordsExecutiveStage,
} from './executive.ts';
import { EXECUTIVE_STAGE, latestExecutiveOutput } from './executive-io.ts';
import { PRESIDENT_OFFICE, fixtureHolderIndex } from './__fixtures__/executive/full/zz-full.ts';

function vpTie(voteNumber: number): SenateTieBreaker {
  return {
    congress: 119,
    session: 1,
    voteNumber,
    voteDate: '2025-02-01',
    question: 'On the Nomination',
    questionText: `Confirmation of Nominee ${String(voteNumber)}`,
    byWhom: 'Vice President of the United States',
    vote: 'Yea',
  };
}

function noVpTie(voteNumber: number): SenateTieBreaker {
  return {
    congress: 119,
    session: 1,
    voteNumber,
    voteDate: '2025-02-01',
    question: 'On the Motion',
    questionText: `Motion ${String(voteNumber)}`,
    byWhom: null,
    vote: null,
  };
}

describe('records-executive Senate tie-breaker caching', () => {
  it('skips previously checked Senate tie votes on subsequent runs and preserves held tie rows', async () => {
    const bucket = createMemoryBucket();
    const index = fixtureHolderIndex();
    const requested: string[][] = [];
    const baseReaders = {
      holders: () => Promise.resolve(index),
      billStatus: () => Promise.resolve({ bills: [], counts: {} }),
      orders: () =>
        Promise.resolve({
          status: 'ok' as const,
          orders: [],
          skipped: emptyOrdersSkipped(),
          pages: 0,
        }),
    };

    const runOnce = async (
      now: Date,
      runId: string,
      tallies: readonly { readonly key: string; readonly yeas: number; readonly nays: number }[],
      withTieBreaker: boolean,
    ) => {
      const ctx = fixtureContext({
        runId,
        now,
        bucket,
        fetcher: NO_FETCHER,
      });
      const stage = createRecordsExecutiveStage({
        scopes: ['US'],
        daily: false,
        checksOnly: false,
        readers: {
          ...baseReaders,
          senateTallies: () => Promise.resolve([...tallies]),
          tieBreakers: (_ctx, keys) => {
            requested.push([...keys]);
            return Promise.resolve({
              status: 'ok' as const,
              tieBreakers: withTieBreaker && keys.includes('senate:119:1:10') ? [vpTie(10)] : [],
              unavailable: 0,
            });
          },
        },
      });
      const res = await runStage(stage, ctx, ['US'], { dryRun: false });
      await stage.commitChecks(ctx);
      return { res, ctx };
    };

    const first = await runOnce(
      new Date('2026-12-27T10:00:00.000Z'),
      'run-ties-1',
      [
        { key: 'senate:119:1:10', yeas: 50, nays: 50 },
        { key: 'senate:119:1:11', yeas: 50, nays: 50 },
      ],
      true,
    );
    expect(first.res.exitCode).toBe(0);
    expect(requested).toEqual([['senate:119:1:11', 'senate:119:1:10']]);
    const stored1 = await bucket.getJson(EXECUTIVE_CHECKS_KEY, ExecutiveChecksSchema);
    // Only ties without a Vice President vote enter checked_ties.
    expect(stored1?.checked_ties).toEqual(['senate:119:1:11']);
    const us1 = await latestExecutiveOutput(first.ctx, 'US');
    const ties1 = us1?.rows.filter((row) => row.kind === 'tie_breaking_vote') ?? [];
    expect(ties1).toHaveLength(1);
    expect(ties1[0]?.office_key).not.toBe(PRESIDENT_OFFICE);

    // Second run adds one new tie: previously checked ties (both VP-broken from stored output and
    // non-VP from checked_ties) are skipped, only the new tie is fetched, and the existing row stays.
    const second = await runOnce(
      new Date('2026-12-28T10:00:00.000Z'),
      'run-ties-2',
      [
        { key: 'senate:119:1:10', yeas: 50, nays: 50 },
        { key: 'senate:119:1:11', yeas: 50, nays: 50 },
        { key: 'senate:119:1:12', yeas: 50, nays: 50 },
      ],
      false,
    );
    expect(second.res.exitCode).toBe(0);
    expect(requested).toEqual([['senate:119:1:11', 'senate:119:1:10'], ['senate:119:1:12']]);
    const stored2 = await bucket.getJson(EXECUTIVE_CHECKS_KEY, ExecutiveChecksSchema);
    expect(stored2?.checked_ties).toEqual(['senate:119:1:11', 'senate:119:1:12']);
    const us2 = await latestExecutiveOutput(second.ctx, 'US');
    expect(us2?.rows.filter((row) => row.kind === 'tie_breaking_vote')).toHaveLength(1);

    // Third run with no new ties makes zero tie-breaker requests.
    const third = await runOnce(
      new Date('2026-12-29T10:00:00.000Z'),
      'run-ties-3',
      [
        { key: 'senate:119:1:10', yeas: 50, nays: 50 },
        { key: 'senate:119:1:11', yeas: 50, nays: 50 },
        { key: 'senate:119:1:12', yeas: 50, nays: 50 },
      ],
      false,
    );
    expect(third.res.exitCode).toBe(0);
    expect(requested).toHaveLength(2);
    const us3 = await latestExecutiveOutput(third.ctx, 'US');
    expect(us3?.rows.filter((row) => row.kind === 'tie_breaking_vote')).toHaveLength(1);
  });

  it('caps tie-breaker lookups at 20 newest per run and stores partial answers read before a refusal', async () => {
    expect(SENATE_TIE_CHECKS_PER_RUN).toBe(20);
    const bucket = createMemoryBucket();
    const index = fixtureHolderIndex();
    const tallies = Array.from({ length: 65 }, (_, i) => ({
      key: `senate:119:1:${String(i + 1)}`,
      yeas: 50,
      nays: 50,
    }));
    const vpNumbers = new Set([62, 50, 25, 3]);
    const requested: string[][] = [];
    let totalAnswered = 0;

    const runNight = async (day: string, runId: string, refuseAfterTotal: number) => {
      const ctx = fixtureContext({
        runId,
        now: new Date(`${day}T10:00:00.000Z`),
        bucket,
        fetcher: NO_FETCHER,
      });
      const stage = createRecordsExecutiveStage({
        scopes: ['US'],
        daily: false,
        checksOnly: false,
        readers: {
          holders: () => Promise.resolve(index),
          billStatus: () => Promise.resolve({ bills: [], counts: {} }),
          orders: () =>
            Promise.resolve({
              status: 'ok' as const,
              orders: [],
              skipped: emptyOrdersSkipped(),
              pages: 0,
            }),
          senateTallies: () => Promise.resolve(tallies),
          tieBreakers: (_ctx, keys): Promise<SenateTieBreakersRead> => {
            requested.push([...keys]);
            const answers: SenateTieBreaker[] = [];
            for (const key of keys) {
              if (totalAnswered >= refuseAfterTotal) {
                return Promise.resolve({ status: 'refused', tieBreakers: answers, unavailable: 0 });
              }
              const voteNumber = Number(key.split(':')[3]);
              answers.push(vpNumbers.has(voteNumber) ? vpTie(voteNumber) : noVpTie(voteNumber));
              totalAnswered += 1;
            }
            return Promise.resolve({ status: 'ok', tieBreakers: answers, unavailable: 0 });
          },
        },
      });
      const res = await runStage(stage, ctx, ['US'], { dryRun: false });
      await stage.commitChecks(ctx);
      return { res, ctx };
    };

    // Night 1: asks for the 20 newest ties (65..46) and stores all 20 (including VP votes 62 and 50).
    const n1 = await runNight('2026-12-27', 'night-1', 25);
    expect(n1.res.exitCode).toBe(0);
    expect(requested[0]).toHaveLength(20);
    expect(requested[0]?.[0]).toBe('senate:119:1:65');
    expect(requested[0]?.[19]).toBe('senate:119:1:46');
    const us1 = await latestExecutiveOutput(n1.ctx, 'US');
    expect(us1?.rows.filter((row) => row.kind === 'tie_breaking_vote')).toHaveLength(2);

    // Night 2: asks for next 20 newest (45..26), gets 5 answers (45..41) then refused at #26 -> stores those 5.
    const n2 = await runNight('2026-12-28', 'night-2', 25);
    expect(n2.res.exitCode).toBe(0);
    expect(requested[1]?.[0]).toBe('senate:119:1:45');
    expect(requested[1]?.[19]).toBe('senate:119:1:26');
    const storedAfterRefusal = await bucket.getJson(EXECUTIVE_CHECKS_KEY, ExecutiveChecksSchema);
    expect(storedAfterRefusal?.checked_ties).toContain('senate:119:1:41');
    expect(storedAfterRefusal?.checked_ties).not.toContain('senate:119:1:40');

    // Night 3: resumes at 40 (newest remaining, never restarting from 1 or 65), fetches 40..21.
    const n3 = await runNight('2026-12-29', 'night-3', 100);
    expect(n3.res.exitCode).toBe(0);
    expect(requested[2]).toHaveLength(20);
    expect(requested[2]?.[0]).toBe('senate:119:1:40');
    expect(requested[2]?.[19]).toBe('senate:119:1:21');

    // Night 4: finishes the remaining 20 (20..1).
    const n4 = await runNight('2026-12-30', 'night-4', 100);
    expect(n4.res.exitCode).toBe(0);
    expect(requested[3]).toHaveLength(20);
    expect(requested[3]?.[0]).toBe('senate:119:1:20');
    expect(requested[3]?.[19]).toBe('senate:119:1:1');

    // All 4 Vice President tie-breaking votes are stored, and none of them are in checked_ties.
    const us4 = await latestExecutiveOutput(n4.ctx, 'US');
    expect(us4?.rows.filter((row) => row.kind === 'tie_breaking_vote')).toHaveLength(4);
    const finalChecks = await bucket.getJson(EXECUTIVE_CHECKS_KEY, ExecutiveChecksSchema);
    expect(finalChecks?.checked_ties).toHaveLength(61);
    for (const num of vpNumbers) {
      expect(finalChecks?.checked_ties).not.toContain(`senate:119:1:${String(num)}`);
    }
  });

  it('recovers a Vice President tie-breaking vote when stored output is absent because only non-VP ties are cached', async () => {
    const bucket = createMemoryBucket();
    const index = fixtureHolderIndex();
    const requested: string[][] = [];
    const tallies = [
      { key: 'senate:119:1:10', yeas: 50, nays: 50 },
      { key: 'senate:119:1:11', yeas: 50, nays: 50 },
    ];

    const runOnce = async (day: string, runId: string) => {
      const ctx = fixtureContext({
        runId,
        now: new Date(`${day}T10:00:00.000Z`),
        bucket,
        fetcher: NO_FETCHER,
      });
      const stage = createRecordsExecutiveStage({
        scopes: ['US'],
        daily: false,
        checksOnly: false,
        readers: {
          holders: () => Promise.resolve(index),
          billStatus: () => Promise.resolve({ bills: [], counts: {} }),
          orders: () =>
            Promise.resolve({
              status: 'ok' as const,
              orders: [],
              skipped: emptyOrdersSkipped(),
              pages: 0,
            }),
          senateTallies: () => Promise.resolve(tallies),
          tieBreakers: (_ctx, keys) => {
            requested.push([...keys]);
            return Promise.resolve({
              status: 'ok' as const,
              tieBreakers: keys.map((key) => (key === 'senate:119:1:10' ? vpTie(10) : noVpTie(11))),
              unavailable: 0,
            });
          },
        },
      });
      const res = await runStage(stage, ctx, ['US'], { dryRun: false });
      await stage.commitChecks(ctx);
      return { res, ctx };
    };

    // First run writes the VP tie row for 10 and caches only non-VP tie 11.
    const r1 = await runOnce('2026-12-27', 'recover-1');
    expect(r1.res.exitCode).toBe(0);
    expect(requested).toEqual([['senate:119:1:11', 'senate:119:1:10']]);
    const checks1 = await bucket.getJson(EXECUTIVE_CHECKS_KEY, ExecutiveChecksSchema);
    expect(checks1?.checked_ties).toEqual(['senate:119:1:11']);

    // Simulate losing the stored US executive output while keeping executive-checks.json intact.
    await bucket.delete([bucketKeys.stageMeta(EXECUTIVE_STAGE, 'US')]);

    // Next run re-fetches ONLY the VP-broken tie (10), still skips non-VP tie (11), and restores the row.
    const r2 = await runOnce('2026-12-28', 'recover-2');
    expect(r2.res.exitCode).toBe(0);
    expect(requested).toEqual([['senate:119:1:11', 'senate:119:1:10'], ['senate:119:1:10']]);
    const us2 = await latestExecutiveOutput(r2.ctx, 'US');
    expect(us2?.rows.filter((row) => row.kind === 'tie_breaking_vote')).toHaveLength(1);
    const checks2 = await bucket.getJson(EXECUTIVE_CHECKS_KEY, ExecutiveChecksSchema);
    expect(checks2?.checked_ties).toEqual(['senate:119:1:11']);
  });
});
