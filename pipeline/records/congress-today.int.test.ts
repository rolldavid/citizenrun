import { beforeEach, describe, expect, it } from 'vitest';
import type { PipelineEnv } from '../env.ts';
import { createDataBucket } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { createRunContext } from '../lib/runner.ts';
import type { RunContext } from '../lib/runner.ts';
import { billStatusFileUrl } from '../sources/govinfo-bill.ts';
import { clerkUrl } from '../sources/house-clerk.ts';
import { voteMenuUrl } from '../sources/senate-list.ts';
import { senateXmlUrl } from '../sources/senate-lis.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { getTestBucket, resetStorage, testRunId } from '../testing/setup.ts';
import {
  clerkAs,
  outputMeta,
  outputRows,
  priorRollCall,
  seedPrior,
  sourceText,
  todayFetcher,
  voteMenuText,
} from './__fixtures__/congress-today/zz-today.ts';
import type { Answer, TodayFetcher } from './__fixtures__/congress-today/zz-today.ts';
import { stubMethod } from './congress.fixtures.ts';
import { congressToday } from './congress-today.ts';
import {
  ClerkCheckRowSchema,
  RecordsMeasureRowSchema,
  RecordsMemberVoteRowSchema,
  RecordsRollCallRowSchema,
} from './rows.ts';

const ENV: PipelineEnv = Object.freeze({
  DATA_BUCKET: 'unused',
  DATA_ENDPOINT: 'http://localhost:8333',
  DATA_REGION: 'us-east-1',
  DATA_ACCESS_KEY_ID: 'unused',
  DATA_SECRET_ACCESS_KEY: 'unused',
  S3_FORCE_PATH_STYLE: true,
  LOG_LEVEL: 'debug',
  PIPELINE_RUN_ID: null,
  FEC_API_KEY: null,
  PIPELINE_SCRATCH_URL: null,
  ANTHROPIC_API_KEY: null,
  AI_BUDGET_USD: null,
  AI_LABELS_BUDGET_USD: null,
  isCi: false,
});

const HR6500 = 'congress:119:hr:6500';
const BILL_URL = billStatusFileUrl(119, 'hr', 6500);
const ERROR_BODY = '<xml>Error sanitizing file "roll.xml". Please try again.</xml>';
/** Three runs over the store, each reading saved files. */
const CASE_MS = 60_000;

const PRIOR = [
  priorRollCall('house:119:2:284', HR6500),
  priorRollCall('house:119:2:285'),
  ...[275, 276, 277, 278, 280, 281].map((n) => priorRollCall(`senate:119:2:${String(n)}`)),
];

const xml = (body: string): Answer => ({ body, contentType: 'text/xml' });

async function store(): Promise<DataBucket> {
  const { config } = await getTestBucket('data');
  return createDataBucket(config, { dryRun: false, log: captureLogger().log });
}

function context(bucket: DataBucket, fetcher: TodayFetcher, now: string): RunContext {
  return createRunContext({
    env: { ...ENV, PIPELINE_RUN_ID: testRunId() },
    now: new Date(now),
    bucket,
    fetcher,
    log: captureLogger().log,
  });
}

function urls(fetcher: TodayFetcher, prefix: string): string[] {
  return fetcher.requests.map((req) => req.url).filter((url) => url.startsWith(prefix));
}

async function rollKeys(bucket: DataBucket): Promise<string[]> {
  return (await outputRows(bucket, 'roll_calls', RecordsRollCallRowSchema)).map(
    (row) => row.source_key,
  );
}

beforeEach(async () => {
  await resetStorage();
});

describe('congressToday over the store', () => {
  it(
    'merges two fixture days without duplicates and never drops a roll call',
    async () => {
      const clerk286 = await sourceText('congress', 'clerk', 'house_119_2_286.xml');
      const senate279 = await sourceText('congress', 'senate_119_2_279.xml');
      const menu = await voteMenuText();
      const bill = await sourceText('govinfo', 'BILLSTATUS-119hr6500.xml');
      const bucket = await store();
      await seedPrior(
        context(
          bucket,
          todayFetcher(bucket, () => undefined),
          '2026-11-30T20:00:00.000Z',
        ),
        PRIOR,
      );

      // Day one: House roll 286 is posted, 287 is not yet; the Senate list holds vote 279.
      const dayOne = new Map<string, Answer>([
        [clerkUrl(119, 2, 286), xml(clerk286)],
        [clerkUrl(119, 2, 287), xml(ERROR_BODY)],
        [voteMenuUrl(119, 2), xml(menu)],
        [senateXmlUrl(119, 2, 279), xml(senate279)],
        [BILL_URL, xml(bill)],
      ]);
      const first = todayFetcher(bucket, (url) => dayOne.get(url));
      const one = await congressToday(context(bucket, first, '2026-12-01T21:23:00.000Z'), {
        method: stubMethod(),
        dryRun: false,
      });
      expect(one).toEqual({
        house: 1,
        senate: 1,
        changed: true,
        exitCode: 0,
        alarm: false,
        alarmReasons: [],
      });
      const afterOne = await rollKeys(bucket);
      expect(urls(first, 'https://www.govinfo.gov/')).toEqual([BILL_URL]);

      // Day two: roll 287 is posted and 288 is not yet; nothing new in the Senate.
      const dayTwo = new Map<string, Answer>([
        [clerkUrl(119, 2, 286), xml(clerk286)],
        [clerkUrl(119, 2, 287), xml(clerkAs(clerk286, 287))],
        [clerkUrl(119, 2, 288), xml(ERROR_BODY)],
        [voteMenuUrl(119, 2), xml(menu)],
        [senateXmlUrl(119, 2, 279), xml(senate279)],
        [BILL_URL, xml(bill)],
      ]);
      const second = todayFetcher(bucket, (url) => dayTwo.get(url));
      const two = await congressToday(context(bucket, second, '2026-12-02T21:23:00.000Z'), {
        method: stubMethod(),
        dryRun: false,
      });
      expect(two).toEqual({
        house: 1,
        senate: 0,
        changed: true,
        exitCode: 0,
        alarm: false,
        alarmReasons: [],
      });
      expect(urls(second, 'https://clerk.house.gov/')).toEqual([
        clerkUrl(119, 2, 287),
        clerkUrl(119, 2, 288),
      ]);
      expect(urls(second, 'https://www.senate.gov/')).toEqual([voteMenuUrl(119, 2)]);
      expect(urls(second, 'https://www.govinfo.gov/')).toEqual([]);

      const afterTwo = await rollKeys(bucket);
      expect(new Set(afterTwo).size).toBe(afterTwo.length);
      for (const key of [...PRIOR.map((row) => row.source_key), ...afterOne]) {
        expect(afterTwo).toContain(key);
      }
      expect([...afterTwo].sort()).toEqual(
        [
          ...PRIOR.map((row) => row.source_key),
          'house:119:2:286',
          'house:119:2:287',
          'senate:119:2:279',
        ].sort(),
      );
      const votes = await outputRows(bucket, 'member_votes', RecordsMemberVoteRowSchema);
      expect(new Set(votes.map((vote) => vote.source_key)).size).toBe(votes.length);
      for (const key of afterTwo) {
        expect(votes.some((vote) => vote.roll_call_key === key)).toBe(true);
      }
      const measures = await outputRows(bucket, 'measures', RecordsMeasureRowSchema);
      expect(measures.filter((row) => row.source_key === HR6500)).toHaveLength(1);
      const checks = await outputRows(bucket, 'clerk_checks', ClerkCheckRowSchema);
      expect(checks.map((row) => row.roll_call_key)).toEqual([
        'house:119:2:286',
        'house:119:2:287',
      ]);

      // Day three: nothing new; the output is kept as it is.
      const metaBefore = await outputMeta(bucket);
      const third = todayFetcher(bucket, (url) => dayTwo.get(url) ?? undefined);
      const three = await congressToday(context(bucket, third, '2026-12-02T23:23:00.000Z'), {
        method: stubMethod(),
        dryRun: false,
      });
      expect(three).toEqual({
        house: 0,
        senate: 0,
        changed: false,
        exitCode: 0,
        alarm: false,
        alarmReasons: [],
      });
      expect(await outputMeta(bucket)).toEqual(metaBefore);
      expect(await rollKeys(bucket)).toEqual(afterTwo);
    },
    CASE_MS,
  );
});
