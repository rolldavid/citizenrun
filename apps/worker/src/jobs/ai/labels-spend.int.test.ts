import { captureLogs, putTestObject, resetStorage } from '@citizenrun/db/testing';
import { FakeClock } from '@citizenrun/shared/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { QUEUE_OPTIONS } from '../../queue-options.ts';
import { peekQueue, runJob } from '../../testing/job.ts';
import type { JobDefinition } from '../types.ts';
import { checkLabelsSpend, labelsTotalKey } from './labels-spend.ts';
import type { LabelsSpendOutcome } from './labels-spend.ts';

// OPS-alert-labels-spend: step 3 of J-ai.ledger-sync. Its job arrives with milestone 5's
// ledger-sync handler, so the step runs here inside a fixture definition on the cost queue.

const NOW = '2027-03-20T10:20:00.000Z';
const CAP = 5_000_000; // a $5 cap in micro-USD

let outcomes: LabelsSpendOutcome[] = [];

const stepThree: JobDefinition<'cost.check'> = {
  name: 'cost.check',
  queue: QUEUE_OPTIONS['cost.check'].queue,
  work: QUEUE_OPTIONS['cost.check'].work,
  async handle(_payload, ctx) {
    outcomes.push(await checkLabelsSpend(ctx));
  },
};

async function putTotal(body: unknown, month = '2027-03'): Promise<void> {
  await putTestObject(
    'data',
    `ai-ledger/${month}/labels-total.json`,
    new TextEncoder().encode(typeof body === 'string' ? body : JSON.stringify(body)),
    'application/json',
  );
}

function total(settled: number, month = '2027-03'): Record<string, unknown> {
  return {
    month,
    settled_micro_usd: settled,
    reserved_micro_usd: 0,
    cap_micro_usd: CAP,
    updated_at: '2027-03-20T09:00:00.000Z',
  };
}

async function run(at: string = NOW): Promise<void> {
  const result = await runJob(stepThree, {}, { clock: new FakeClock(at) });
  expect(result.outcome, String(result.error)).toBe('completed');
}

async function costAlerts(): Promise<{ data: unknown; singletonKey: string | null }[]> {
  return (await peekQueue('ops.alert')).map((job) => ({
    data: job.data,
    singletonKey: job.singletonKey,
  }));
}

beforeEach(async () => {
  await resetStorage();
  outcomes = [];
});

describe('the labels spend alert', () => {
  it('reads the current UTC month', () => {
    expect(labelsTotalKey(new Date('2027-03-31T23:59:59.000Z'))).toBe(
      'ai-ledger/2027-03/labels-total.json',
    );
    expect(labelsTotalKey(new Date('2027-04-01T00:00:00.000Z'))).toBe(
      'ai-ledger/2027-04/labels-total.json',
    );
  });

  it('at 80% of the labels cap one cost alert with line labels', async () => {
    await putTotal(total(4_000_000));
    await run();
    expect(outcomes).toEqual(['alerted']);
    expect(await costAlerts()).toEqual([
      {
        data: {
          kind: 'cost_projection',
          values: { line: 'labels', value: 4_000_000, projected: 4_000_000, threshold: CAP },
        },
        singletonKey: 'cost:labels',
      },
    ]);
  });

  it('at 79% none', async () => {
    await putTotal(total(3_999_999));
    await run();
    expect(outcomes).toEqual(['under']);
    expect(await costAlerts()).toEqual([]);
  });

  it('a second run in 30 days sends none', async () => {
    await putTotal(total(4_500_000));
    await run();
    await run('2027-03-20T11:20:00.000Z');
    expect(outcomes).toEqual(['alerted', 'alerted']);
    expect(await costAlerts()).toHaveLength(1);
  });

  it('a missing file does nothing', async () => {
    // Last month's file is not this month's.
    await putTotal(total(CAP), '2027-02');
    await run();
    expect(outcomes).toEqual(['missing']);
    expect(await costAlerts()).toEqual([]);
    expect(captureLogs().lines.some((line) => line.parsed.event === 'index_file.invalid')).toBe(
      false,
    );
  });

  it('an unparsable file logs and does nothing', async () => {
    for (const body of ['not json', JSON.stringify({ ...total(CAP), cap_micro_usd: -1 })]) {
      captureLogs().clear();
      outcomes = [];
      await putTotal(body);
      await run();
      expect(outcomes).toEqual(['invalid']);
      expect(
        captureLogs()
          .lines.filter((line) => line.parsed.event === 'index_file.invalid')
          .map((line) => line.parsed.objectKey),
      ).toEqual(['ai-ledger/2027-03/labels-total.json']);
    }
    expect(await costAlerts()).toEqual([]);
  });
});
