// The copy step of `records-build` (PIPE-records-executive step 3): the scope's newest executive
// output copied beside the scope's files, and its bill and matter measures carried.
import { describe, expect, it } from 'vitest';
import type { DataBucket } from '../lib/bucket.ts';
import { runStage } from '../lib/runner.ts';
import type { StageModule } from '../lib/runner.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import {
  PRESIDENT_2,
  PRESIDENT_OFFICE,
  fixtureHolderIndex,
} from './__fixtures__/executive/full/zz-full.ts';
import { runRecordsBuild } from './build.ts';
import { executiveMeasureKeys, executiveMeasures, readScopeExecutive } from './build-executive.ts';
import { buildContext, fixtureInputs, writeFixtureHome } from './build-testing.ts';
import { readScopeOutput } from './bundle-rows.ts';
import { buildExecutiveOutput } from './executive-holders.ts';
import { EXECUTIVE_STAGE, writeExecutiveOutput } from './executive-io.ts';
import type { ExecutiveDraft, ExecutiveOutput } from './executive-types.ts';

// H.R. 4003 is in the US ingest; its only roll call is more than 30 days old on this day, so no
// vote carries it into the scope's measures.
const LATER = '2025-04-05T10:00:00.000Z';
const HR_4003 = 'congress:119:hr:4003';
const NOT_INGESTED = 'congress:119:hr:4999';

function draft(over: Partial<ExecutiveDraft>): ExecutiveDraft {
  return {
    scope: 'US',
    kind: 'bill_signed',
    ref: HR_4003,
    officeKey: PRESIDENT_OFFICE,
    namedActor: null,
    measureKey: HR_4003,
    identifier: 'H.R. 4003',
    title: 'A fixture bill',
    date: '2025-03-10',
    actionText: 'Signed by President.',
    number: null,
    agreementModel: null,
    sourceUrl: 'https://www.congress.gov/bill/119th-congress/house-bill/4003',
    documentUrl: null,
    ...over,
  };
}

function usOutput(): ExecutiveOutput {
  return buildExecutiveOutput(fixtureHolderIndex(), {
    scope: 'US',
    checkedAt: '2025-04-05T07:00:00.000Z',
    drafts: [
      draft({}),
      draft({ ref: NOT_INGESTED, measureKey: NOT_INGESTED, identifier: 'H.R. 4999' }),
      draft({
        kind: 'executive_order',
        ref: '14999',
        measureKey: null,
        identifier: null,
        number: '14999',
        actionText: 'Executive order signed.',
        sourceUrl: 'https://www.federalregister.gov/d/2025-99999',
      }),
    ],
  });
}

/** Writes `output` as the scope's executive part, through the runner. */
async function writeExecutive(bucket: DataBucket, output: ExecutiveOutput): Promise<void> {
  const module: StageModule = {
    id: EXECUTIVE_STAGE,
    milestone: 15,
    blockingChecks: [],
    states: () => Promise.resolve(['US']),
    async run(_ctx, scope, opts) {
      const files = await writeExecutiveOutput(
        opts.out,
        scope,
        output.rows,
        output.queues,
        output.report,
      );
      return { files, checks: [], datasets: {} };
    },
  };
  const { exitCode } = await runStage(module, buildContext(bucket, { now: LATER }), ['US'], {
    dryRun: false,
  });
  expect(exitCode).toBe(0);
}

describe('the measures an executive part lists', () => {
  it('lists the bill and matter keys once, in byte order', () => {
    expect(
      executiveMeasureKeys([
        { measure_key: 'openstates:ocd-bill/b' },
        { measure_key: null },
        { measure_key: 'legistar:fixtureville:12011' },
        { measure_key: 'openstates:ocd-bill/b' },
      ]),
    ).toEqual(['legistar:fixtureville:12011', 'openstates:ocd-bill/b']);
  });

  it('carries each key the ingest has and names the others', () => {
    const output = usOutput();
    const executive = {
      rows: output.rows,
      holderConflicts: { scope: 'US', entries: [] },
      agenciesUnmatched: { scope: 'US', entries: [] },
      report: output.report,
    };
    const carried = executiveMeasures(executive, (key) => (key === HR_4003 ? { key } : null));
    expect(carried).toEqual({ measures: [{ key: HR_4003 }], missing: [NOT_INGESTED] });
    expect(executiveMeasures(null, () => ({}))).toEqual({ measures: [], missing: [] });
  });
});

describe('records-build copies the executive part', { timeout: 30_000 }, () => {
  it('no executive output: the scope output has none, and the build still writes', async () => {
    const bucket = createMemoryBucket();
    const inputs = await fixtureInputs();
    await writeFixtureHome(bucket, inputs);
    expect(await readScopeExecutive(buildContext(bucket), 'US')).toBeNull();
    await runRecordsBuild(buildContext(bucket, { now: LATER }), 'US', { inputs });
    const output = await readScopeOutput(buildContext(bucket, { now: LATER }), 'US');
    expect(output?.executive).toBeNull();
    expect(output?.rows.measures.map((row) => row.source_key)).not.toContain(HR_4003);
  });

  it('copies the rows, queues and report, and carries each listed measure the ingest has', async () => {
    const bucket = createMemoryBucket();
    const inputs = await fixtureInputs();
    await writeFixtureHome(bucket, inputs);
    const executive = usOutput();
    await writeExecutive(bucket, executive);
    await runRecordsBuild(buildContext(bucket, { now: LATER }), 'US', { inputs });
    const output = await readScopeOutput(buildContext(bucket, { now: LATER }), 'US');
    expect(output?.executive?.rows).toEqual(executive.rows);
    expect(output?.executive?.report).toEqual(executive.report);
    expect(output?.executive?.holderConflicts).toEqual({
      scope: 'US',
      entries: executive.queues.holderConflicts,
    });
    expect(output?.executive?.agenciesUnmatched).toEqual({
      scope: 'US',
      entries: executive.queues.agenciesUnmatched,
    });
    expect(output?.executive?.rows.find((row) => row.kind === 'bill_signed')?.person_key).toBe(
      PRESIDENT_2,
    );
    const measures = output?.rows.measures.map((row) => row.source_key) ?? [];
    expect(measures).toContain(HR_4003);
    expect(measures).not.toContain(NOT_INGESTED);
    expect(Object.keys(output?.fileSha ?? {})).toEqual(
      expect.arrayContaining([
        'executive_actions',
        'executive-holder-conflicts.json',
        'executive-agencies-unmatched.json',
        'report-executive.json',
      ]),
    );
  });
});
