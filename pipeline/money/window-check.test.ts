import { BElectionSchema, BOfficeSchema } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { NO_FETCHER, createRunContext, runStage } from '../lib/runner.ts';
import type { RunContext, StageId, StageModule } from '../lib/runner.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { RAW_ENV } from './raw-testing.ts';
import { moneyWindowCommand, moneyWindowOf, runMoneyWindow } from './window-check.ts';

const TODAY = '2026-09-04';

function context(): { ctx: RunContext; lines: ReturnType<typeof captureLogger>['lines'] } {
  const { log, lines } = captureLogger();
  const bucket = createMemoryBucket({ log });
  const ctx = createRunContext({
    env: RAW_ENV,
    now: new Date(`${TODAY}T11:37:00.000Z`),
    bucket,
    fetcher: NO_FETCHER,
    log,
  });
  return { ctx, lines };
}

function office(key: string, type: string, district: string) {
  return BOfficeSchema.parse({
    source_key: key,
    slug: key,
    jurisdiction_key: 'state:ZZ',
    district_key: district,
    office_type_id: type,
    title: 'Fixture office',
    placeholder: false,
    seats: 1,
    body_size: null,
    seats_up_next: null,
    vacant_seats_up_next: null,
    term_years: null,
    term_limit_terms: null,
    partisan: null,
    party_selection: null,
    electorate: null,
    pay_annual_cents: null,
    pay_kind: null,
    pay_amount_cents: null,
    pay_period: null,
    pay_change_note: null,
    benefits: null,
    hours_per_week: null,
    full_time: null,
    meeting_times: null,
    fits_day_job: null,
    filing_fee_cents: null,
    signatures_required: null,
    where_to_file: null,
    eligibility: null,
    field_meta: {},
  });
}

function election(key: string, officeKey: string, date: string) {
  return BElectionSchema.parse({
    source_key: key,
    office_key: officeKey,
    election_date: date,
    kind: 'general',
    party: null,
    turnout_class: 'midterm_general',
    deadline_conflict: null,
    field_meta: {},
  });
}

function fixtureStage(id: StageId, files: Record<string, Record<string, unknown>[]>): StageModule {
  return {
    id,
    milestone: 14,
    blockingChecks: [],
    states: () => Promise.resolve(['ZZ']),
    async run(_ctx, _state, opts) {
      const written = [];
      for (const [name, rows] of Object.entries(files)) {
        written.push(await opts.out.writeRows(name, rows));
      }
      return { files: written, checks: [], datasets: {} };
    },
  };
}

/** The earlier stages' outputs: a House seat, a Senate seat and a state senate seat, each with one election. */
async function writeElections(
  ctx: RunContext,
  dates: { house: string; senate: string; state: string },
): Promise<void> {
  const known = fixtureStage('s02-known', {
    offices: [
      office('zz-house-1', 'us-house', 'tiger:cd:9901'),
      office('zz-senate-2', 'us-senate', 'tiger:state:99'),
      office('zz-state-senate-1', 'state-senate', 'tiger:sldu:99001'),
    ],
  });
  const expand = fixtureStage('s04-expand', {
    elections: [
      election('zz-e-house', 'zz-house-1', dates.house),
      election('zz-e-senate', 'zz-senate-2', dates.senate),
      election('zz-e-state', 'zz-state-senate-1', dates.state),
    ],
  });
  for (const module of [known, expand]) {
    const result = await runStage(module, ctx, ['ZZ'], { dryRun: false });
    expect(result.exitCode).toBe(0);
  }
}

describe('moneyWindowOf', () => {
  it('an election 60 days ahead is near and 61 is not', () => {
    expect(moneyWindowOf([{ officeType: 'us-house', date: '2026-11-03' }], TODAY, 60)).toEqual({
      near: true,
      nextElection: '2026-11-03',
    });
    expect(moneyWindowOf([{ officeType: 'us-senate', date: '2026-11-04' }], TODAY, 60)).toEqual({
      near: false,
      nextElection: null,
    });
  });

  it('an election today is near and one yesterday is not', () => {
    expect(moneyWindowOf([{ officeType: 'us-senate', date: TODAY }], TODAY, 60).near).toBe(true);
    expect(moneyWindowOf([{ officeType: 'us-house', date: '2026-09-03' }], TODAY, 60).near).toBe(
      false,
    );
  });

  it('names the earliest election inside the window', () => {
    expect(
      moneyWindowOf(
        [
          { officeType: 'us-house', date: '2026-10-20' },
          { officeType: 'us-senate', date: '2026-09-30' },
        ],
        TODAY,
        60,
      ).nextElection,
    ).toBe('2026-09-30');
  });
});

describe('runMoneyWindow', () => {
  it('reads the elections of the earlier stages: a state-office election is ignored', async () => {
    const { ctx } = context();
    // Only the state senate's election lies inside the window.
    await writeElections(ctx, { house: '2026-11-04', senate: '2028-11-07', state: '2026-09-10' });
    expect(await runMoneyWindow(ctx, 60)).toEqual({ near: false, nextElection: null });
  });

  it('a House election 60 days ahead in the stage outputs is near', async () => {
    const { ctx } = context();
    await writeElections(ctx, { house: '2026-11-03', senate: '2028-11-07', state: '2026-09-10' });
    expect(await runMoneyWindow(ctx, 60)).toEqual({ near: true, nextElection: '2026-11-03' });
  });

  it('with no stage outputs nothing is near', async () => {
    const { ctx } = context();
    expect(await runMoneyWindow(ctx, 60)).toEqual({ near: false, nextElection: null });
  });
});

describe('moneyWindowCommand', () => {
  it("the CLI's stdout holds exactly one near= line and the bucket is untouched", async () => {
    const { log, lines } = captureLogger();
    const bucket = createMemoryBucket({ log });
    const ctx = createRunContext({
      env: RAW_ENV,
      now: new Date(`${TODAY}T11:37:00.000Z`),
      bucket,
      fetcher: NO_FETCHER,
      log,
    });
    await writeElections(ctx, { house: '2026-11-03', senate: '2028-11-07', state: '2026-09-10' });
    const before = bucket.keys();
    const written: string[] = [];
    expect(await moneyWindowCommand(ctx, 60, (line) => written.push(line))).toBe(0);
    expect(written).toEqual(['near=true\n']);
    // Standard output also carries the logger's JSON lines; exactly one line is a near= line.
    const stdout = [...lines.map((line) => line.raw), ...written.map((line) => line.trimEnd())];
    expect(stdout.filter((line) => /^near=(true|false)$/.test(line))).toEqual(['near=true']);
    expect(bucket.keys()).toEqual(before);
  });

  it('writes near=false when nothing is near', async () => {
    const { ctx } = context();
    const written: string[] = [];
    expect(
      await moneyWindowCommand(
        ctx,
        60,
        (line) => written.push(line),
        () => Promise.resolve([]),
      ),
    ).toBe(0);
    expect(written).toEqual(['near=false\n']);
  });
});
