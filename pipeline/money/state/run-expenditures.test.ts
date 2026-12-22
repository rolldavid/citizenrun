// The state run when an adapter's expenditure read fails (PIPE-money-state step 4b): the receipts
// are still written, the state writes no spending line, and a non-blocking check says why. On the
// fake adapter and the in-memory bucket.
import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  BMoneyReceiptSchema,
  BMoneySpendingLineSchema,
  BMoneySpendingPayeeSchema,
} from '@citizenrun/shared/kinds';
import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import { NO_FETCHER, createRunContext, readStageRows } from '../../lib/runner.ts';
import { captureLogger } from '../../testing/capture-log.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import type { MemoryBucket } from '../../testing/memory-bucket.ts';
import { BUILD_ENV } from '../build-testing.ts';
import {
  fakeAdapterData,
  fakeEntries,
  fakeRepo,
  makeFakeEntry,
} from './__fixtures__/fake/zz-fake-adapter.ts';
import { writeFakeNicknames, writeFakeStageInputs } from './__fixtures__/fake/zz-fake-stage.ts';
import { runMoneyState } from './run.ts';
import type { StateAdapterEntry } from './types.ts';

const STAGE = 's07-money-state';

/** A renamed column in the state's expenditure dataset, as the adapter would meet it. */
class FixtureColumnMissing extends Error {
  override readonly name = 'FixtureColumnMissing';
}

function context(bucket: MemoryBucket) {
  const { log, lines } = captureLogger();
  const ctx = createRunContext({
    env: { ...BUILD_ENV, PIPELINE_RUN_ID: 'fixture-state-expenditures' },
    now: new Date('2026-06-01T12:00:00.000Z'),
    bucket,
    fetcher: NO_FETCHER,
    log,
  });
  return { ctx, lines };
}

async function rows<T>(bucket: MemoryBucket, file: string, schema: z.ZodType<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const row of readStageRows(bucket, STAGE, 'ZZ', file, schema)) out.push(row);
  return out;
}

/** ZZ's fake adapter whose expenditure read, or expenditure totals read, throws. */
function failingZz(which: 'expenditures' | 'expenditureTotals'): StateAdapterEntry[] {
  const base = makeFakeEntry('ZZ', fakeAdapterData('ZZ'));
  const entry: StateAdapterEntry = {
    ...base,
    create(classifier) {
      const adapter = base.create(classifier);
      adapter[which] = async function* () {
        await Promise.resolve();
        yield* [];
        throw new FixtureColumnMissing('the fixture dataset lacks a column');
      };
      return adapter;
    },
  };
  return [entry, ...fakeEntries().filter((e) => e.state !== 'ZZ')];
}

describe('the state run: a failed expenditure read', () => {
  it.each(['expenditures', 'expenditureTotals'] as const)(
    'a failed %s read keeps the receipts, writes no spending line and fails a non-blocking check',
    async (which) => {
      const bucket = createMemoryBucket();
      const { ctx, lines } = context(bucket);
      await writeFakeStageInputs(ctx, 'ZZ');
      await writeFakeNicknames(ctx);
      const outcome = await runMoneyState(ctx, 'ZZ', {
        repoRoot: fakeRepo(),
        adapters: failingZz(which),
      });
      expect(outcome.outcome).toBe('written');
      expect(await rows(bucket, 'money_receipts', BMoneyReceiptSchema)).not.toEqual([]);
      expect(await rows(bucket, 'money_spending_lines', BMoneySpendingLineSchema)).toEqual([]);
      expect(await rows(bucket, 'money_spending_payees', BMoneySpendingPayeeSchema)).toEqual([]);
      expect(outcome.result?.checks).toContainEqual({
        name: 'expenditure_error',
        passed: false,
        detail: 'FixtureColumnMissing; no spending line written; datasets wa-pdc-contributions',
      });
      expect(
        outcome.result?.checks.find((check) => check.name === 'adapter_error'),
      ).toBeUndefined();
      expect(
        lines
          .map((line) => line.parsed)
          .filter((line) => line['event'] === 'money_state.expenditures_failed'),
      ).toEqual([expect.objectContaining({ state: 'ZZ', errorClass: 'FixtureColumnMissing' })]);
    },
  );

  it('loads data/funding/spending-purposes.yaml by default and maps uncoded state spending lines', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'state-run-purposes-'));
    try {
      cpSync(fakeRepo(), dir, { recursive: true });
      writeFileSync(
        join(dir, 'data', 'funding', 'spending-purposes.yaml'),
        '- text: FIXTURE STAFF WAGES\n  purpose: administrative\n  decided_on: 2026-12-21\n',
        'utf8',
      );
      const bucket = createMemoryBucket();
      const { ctx } = context(bucket);
      await writeFakeStageInputs(ctx, 'ZZ');
      await writeFakeNicknames(ctx);
      const outcome = await runMoneyState(ctx, 'ZZ', {
        repoRoot: dir,
        adapters: fakeEntries(),
      });
      expect(outcome.outcome).toBe('written');
      const spendingLines = await rows(bucket, 'money_spending_lines', BMoneySpendingLineSchema);
      const mapped = spendingLines.find(
        (line) => line.state_filer_id === 'ZZ-F-100' && line.purpose === 'administrative',
      );
      expect(mapped).toMatchObject({ basis: 'purpose_map', amount_cents: 25_000 });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
