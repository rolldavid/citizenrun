// TEST-record-disputes, the pipeline half, on the storage harness: the loop over the fixture
// exports, its checks file, the labels queue it adds to, the corrections applied and the
// resolutions written, and a second run that makes no request.
import { rmSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { DataBucket } from '../lib/bucket.ts';
import { readLabelQueue } from '../records/label-queue.ts';
import { getTestBucket, resetStorage } from '../testing/setup.ts';
import { applyRecordCorrections } from './records-apply.ts';
import {
  FAMILIES,
  LABEL_COSTS,
  LABEL_COVERAGE,
  QUOTE,
  QUOTE_KEY,
  QUOTE_URL,
  ROLL_CALLS,
  VOTE_HOUSE,
  VOTE_ZZ,
  checkContext,
  correctionFiles,
  exportsDir,
  labels,
  publishedVotes,
  recordsContext,
  uid,
} from './records.fixtures.ts';
import {
  RecordDisputeChecksSchema,
  recordDisputeChecksKey,
  recordResolutions,
  runRecordsDisputeLoop,
} from './records.ts';
import type { RecordsDisputeOutcome } from './records.ts';

let exports = '';
beforeAll(() => {
  exports = exportsDir();
});
afterAll(() => {
  rmSync(exports, { recursive: true, force: true });
});

beforeEach(async () => {
  await resetStorage();
});

async function loop(bucket: DataBucket): Promise<{
  outcome: RecordsDisputeOutcome;
  requests: string[];
  lines: string[];
}> {
  const { ctx, fetcher, lines } = recordsContext(bucket);
  const outcome = await runRecordsDisputeLoop(ctx, checkContext(), exports);
  return { outcome, requests: fetcher.requests, lines: lines() };
}

function resolve(outcome: RecordsDisputeOutcome) {
  const files = correctionFiles();
  const applied = applyRecordCorrections(
    {
      labels: labels(),
      memberVotes: publishedVotes(),
      quotes: [QUOTE],
      rollCalls: ROLL_CALLS,
      families: FAMILIES,
    },
    outcome.overrides,
    files,
    outcome.voteFixes,
    outcome.goneQuotes,
  );
  return { applied, ...recordResolutions(outcome, applied, files) };
}

const EXPECTED_CHECKS: readonly (readonly [number, string])[] = [
  [101, 'source_differs'],
  [102, 'host_not_allowed'],
  [103, 'source_differs'],
  [104, 'not_supported'],
  [105, 'supported'],
  [106, 'host_not_allowed'],
  [107, 'not_supported'],
  [108, 'not_supported'],
  [109, 'supported'],
  [110, 'source_differs'],
  [111, 'supported'],
  [112, 'unreachable'],
  [113, 'supported'],
  [114, 'not_supported'],
];

describe('runRecordsDisputeLoop', () => {
  it('checks each open report on a record target, keeps the checks and logs counts only', async () => {
    const { bucket } = await getTestBucket('data');
    const { outcome, requests, lines } = await loop(bucket);
    expect(outcome.reports.map((r) => r.report_id)).toEqual(EXPECTED_CHECKS.map(([n]) => uid(n)));
    expect(EXPECTED_CHECKS.map(([n]) => [n, outcome.checks.get(uid(n))?.sourceCheck])).toEqual(
      EXPECTED_CHECKS,
    );
    expect(outcome.counts).toMatchObject({
      skipped_lines: 1,
      other_targets: 1,
      checked: 14,
      'member_vote:source_differs': 2,
      'measure_label:host_not_allowed': 1,
      overrides: 3,
      vote_fixes: 1,
      gone_quotes: 1,
    });
    // A fix comes only from the Clerk file; the journal page's reading is never one.
    expect(outcome.voteFixes).toEqual([
      { memberVoteKey: VOTE_HOUSE, option: 'no', reportId: uid(101) },
    ]);
    expect([...outcome.goneQuotes]).toEqual([QUOTE_KEY]);
    expect(outcome.overrides.map((o) => o.override_id)).toEqual([uid(201), uid(202), uid(203)]);
    expect(
      requests.some((url) => url.includes('voteview.com') || url.includes('example.com/')),
    ).toBe(false);
    const stored = await bucket.getJson(recordDisputeChecksKey(), RecordDisputeChecksSchema);
    expect(Object.keys(stored ?? {}).sort()).toEqual(EXPECTED_CHECKS.map(([n]) => uid(n)));
    expect(recordDisputeChecksKey()).toBe('pipeline-state/records/dispute-checks.json');
    const logged = lines.join('\n');
    for (const secret of [uid(101), VOTE_HOUSE, QUOTE_URL, 'clerk.house.gov', 'Fixture, Nay']) {
      expect(logged).not.toContain(secret);
    }
    expect(logged).toContain('records.dispute_loop');
  });

  it('queues the cited page of each quote report as an own_words entry', async () => {
    const { bucket } = await getTestBucket('data');
    await loop(bucket);
    const queue = await readLabelQueue(bucket);
    expect(queue.map((e) => [e.kind, e.page_url, e.body])).toEqual(
      expect.arrayContaining([
        ['own_words', QUOTE_URL, null],
        ['own_words', 'https://fixture-member-1.example.test/news/statement', null],
      ]),
    );
    expect(queue).toHaveLength(2);
  });

  it('applies the corrections and resolves each report and override', async () => {
    const { bucket } = await getTestBucket('data');
    const { outcome } = await loop(bucket);
    const { applied, reportResolutions, overrideResolutions } = resolve(outcome);
    const result = (n: number) => reportResolutions.find((r) => r.report_id === uid(n));
    expect(result(101)).toMatchObject({
      source_check: 'source_differs',
      official_value: { option: 'no' },
      result: 'fixed',
    });
    expect(result(103)).toMatchObject({
      source_check: 'source_differs',
      official_value: { option: 'no' },
      result: 'not_supported',
    });
    expect(reportResolutions.filter((r) => r.result === 'fixed').map((r) => r.report_id)).toEqual([
      uid(101),
    ]);
    expect(reportResolutions).toHaveLength(14);
    expect(overrideResolutions.map((r) => [r.override_id, r.source])).toEqual([
      [uid(201), 'bucket'],
      [uid(202), 'repository'],
      [uid(203), 'repository'],
    ]);
    const vote = (key: string) => applied.memberVotes.find((v) => v.source_key === key)?.option;
    expect(vote(VOTE_HOUSE)).toBe('no');
    expect(vote(VOTE_ZZ)).toBe('present'); // the admin's override, held only in the bucket
    expect(applied.quotes).toEqual([]);
    // The label override is carried by label-overrides.yaml, which withdraws one label only.
    const status = (key: string) => applied.labels.find((l) => l.source_key === key)?.status;
    expect(status(LABEL_COVERAGE)).toBe('withdrawn');
    expect(status(LABEL_COSTS)).toBe('tagged');
    expect([...applied.touchedBodies].sort()).toEqual(['us-house', 'zz-house']);
  });

  it('a check is made once: a second run with the same exports makes no request and writes the same resolutions', async () => {
    const { bucket } = await getTestBucket('data');
    const first = await loop(bucket);
    expect(first.requests.length).toBeGreaterThan(0);
    const second = await loop(bucket);
    expect(second.requests).toEqual([]);
    expect(second.outcome.counts).toMatchObject({ carried: 14 });
    expect(second.outcome.counts.checked).toBeUndefined();
    expect(second.outcome.voteFixes).toEqual(first.outcome.voteFixes);
    expect(resolve(second.outcome).reportResolutions).toEqual(
      resolve(first.outcome).reportResolutions,
    );
    expect(await readLabelQueue(bucket)).toHaveLength(2);
  });
});
