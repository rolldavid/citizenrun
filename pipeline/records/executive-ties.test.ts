import { describe, expect, it } from 'vitest';
import { NO_FETCHER, runStage } from '../lib/runner.ts';
import { fixtureContext } from '../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import {
  EXECUTIVE_CHECKS_KEY,
  ExecutiveChecksSchema,
  createRecordsExecutiveStage,
} from './executive.ts';
import { latestExecutiveOutput } from './executive-io.ts';
import { PRESIDENT_OFFICE, fixtureHolderIndex } from './__fixtures__/executive/full/zz-full.ts';

describe('records-executive Senate tie-breaker caching', () => {
  it('skips previously checked Senate tie votes on subsequent runs and preserves held tie rows', async () => {
    const bucket = createMemoryBucket();
    const index = fixtureHolderIndex();
    const requested: string[][] = [];
    const baseReaders = {
      holders: () => Promise.resolve(index),
      billStatus: () => Promise.resolve({ bills: [], counts: {} }),
      orders: () => Promise.resolve({ status: 'ok' as const, orders: [] }),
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
              tieBreakers:
                withTieBreaker && keys.includes('senate:119:1:10')
                  ? [
                      {
                        congress: 119,
                        session: 1,
                        voteNumber: 10,
                        voteDate: '2025-02-01',
                        question: 'On the Nomination',
                        questionText: 'Confirmation of Nominee',
                        byWhom: 'Vice President of the United States',
                        vote: 'Yea' as const,
                      },
                    ]
                  : [],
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
    expect(requested).toEqual([['senate:119:1:10', 'senate:119:1:11']]);
    const stored1 = await bucket.getJson(EXECUTIVE_CHECKS_KEY, ExecutiveChecksSchema);
    expect(stored1?.checked_ties).toEqual(['senate:119:1:10', 'senate:119:1:11']);
    const us1 = await latestExecutiveOutput(first.ctx, 'US');
    const ties1 = us1?.rows.filter((row) => row.kind === 'tie_breaking_vote') ?? [];
    expect(ties1).toHaveLength(1);
    expect(ties1[0]?.office_key).not.toBe(PRESIDENT_OFFICE);

    // Second run adds one new tie: previously checked ties (both with and without tie-breakers)
    // are skipped, only the new tie is fetched, and the existing tie row stays in the output.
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
    expect(requested).toEqual([['senate:119:1:10', 'senate:119:1:11'], ['senate:119:1:12']]);
    const stored2 = await bucket.getJson(EXECUTIVE_CHECKS_KEY, ExecutiveChecksSchema);
    expect(stored2?.checked_ties).toEqual([
      'senate:119:1:10',
      'senate:119:1:11',
      'senate:119:1:12',
    ]);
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
});
