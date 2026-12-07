import { BOfficeholderSchema } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { readStageMeta, readStageRows, runStage } from '../lib/runner.ts';
import { filingsRunContext } from '../testing/filings.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { DerivedFactSchema } from './derive/output.ts';
import {
  COUNCIL_2,
  COUNCIL_3,
  DEPS,
  DISTRICT_1,
  NOW,
  STATE,
  seedDeriveInputs,
} from './derive/zz-derive.fixtures.ts';
import { makeS10Derive } from './s10-derive.ts';

const module = makeS10Derive(DEPS);

async function rows<T>(bucket: DataBucket, file: string, schema: z.ZodType<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const row of readStageRows(bucket, 's10-derive', STATE, file, schema)) out.push(row);
  return out;
}

async function counts(bucket: DataBucket): Promise<Record<string, number>> {
  const meta = await readStageMeta(bucket, 's10-derive', STATE);
  const detail = meta?.checks.find((check) => check.name === 'derive')?.detail ?? '';
  return Object.fromEntries(
    detail.split(' ').map((pair) => {
      const [name, value] = pair.split('=');
      return [name ?? '', Number(value)];
    }),
  );
}

describe('s10-derive', () => {
  it('lists the states with a stage 2 or stage 4 output, never US', async () => {
    const bucket = createMemoryBucket();
    await seedDeriveInputs(bucket);
    expect(await module.states(filingsRunContext({ bucket, now: NOW }))).toEqual([STATE]);
  });

  it('derives holders, not running, term-limited and vacancies of the fixture state', async () => {
    const bucket = createMemoryBucket();
    await seedDeriveInputs(bucket);
    const ctx = filingsRunContext({ bucket, now: NOW });
    expect((await runStage(module, ctx, [STATE], { dryRun: false })).exitCode).toBe(0);
    expect(
      (await rows(bucket, 'officeholders', BOfficeholderSchema)).map((row) => row.source_key),
    ).toEqual([`${DISTRICT_1}|result:${DISTRICT_1}:pat rivera|`]);
    const facts = await rows(bucket, 'facts', DerivedFactSchema);
    expect(facts.map((fact) => [fact.key, fact.field, fact.value])).toEqual([
      [`${COUNCIL_2}|legistar:zz-city:201|2025-01-01`, 'not_running', true],
      [`${COUNCIL_2}|legistar:zz-city:201|2025-01-01`, 'term_limited', true],
      [`${COUNCIL_3}|legistar:zz-city:202|2025-01-01`, 'not_running', false],
      ['zz-us-house-district-1|bioguide:Z000001|', 'term_limited', false],
      ['zz-a-city-council-district-4', 'vacant_seats_up_next', 1],
    ]);
    expect(await counts(bucket)).toMatchObject({
      derived_holders: 1,
      term_unknown: 1,
      holder_conflict: 1,
      not_running_true: 1,
      not_running_false: 1,
      term_limited_true: 1,
      term_limited_false: 1,
      vacancies: 1,
      vacancy_seat_unknown: 0,
      'input_absent:s02-coops': 1,
      'input_absent:s09-people': 1,
    });
    expect(await bucket.head(bucketKeys.conflictsReport('s10-derive', STATE))).not.toBeNull();
  });

  it('a dry run writes no output and no conflicts', async () => {
    const bucket = createMemoryBucket();
    await seedDeriveInputs(bucket);
    const ctx = filingsRunContext({ bucket, now: NOW });
    expect((await runStage(module, ctx, [STATE], { dryRun: true })).exitCode).toBe(0);
    expect(await readStageMeta(bucket, 's10-derive', STATE)).toBeNull();
    expect(await bucket.head(bucketKeys.conflictsReport('s10-derive', STATE))).toBeNull();
  });

  it('an absent input leaves its step null and is counted', async () => {
    const bucket = createMemoryBucket();
    await seedDeriveInputs(bucket);
    await bucket.delete([bucketKeys.stageMeta('s08-filings', STATE)]);
    const ctx = filingsRunContext({ bucket, now: NOW });
    expect((await runStage(module, ctx, [STATE], { dryRun: false })).exitCode).toBe(0);
    const facts = await rows(bucket, 'facts', DerivedFactSchema);
    expect(facts.filter((fact) => fact.field === 'not_running')).toEqual([]);
    expect(await counts(bucket)).toMatchObject({
      'input_absent:s08-filings': 1,
      not_running_true: 0,
      term_limited_true: 1,
    });
  });

  it('a stage 8 incumbency fact keeps the derived value out', async () => {
    const bucket = createMemoryBucket();
    const key = `${COUNCIL_2}|legistar:zz-city:201|2025-01-01`;
    await seedDeriveInputs(bucket, {
      stage8Facts: [
        {
          table: 'officeholders',
          key,
          field: 'not_running',
          value: true,
          evidence: {
            kind: 'dataset',
            value: true,
            source_url: 'https://example.test/zz/candidates',
            quote: `${COUNCIL_2}; no candidate flagged incumbent`,
            rule_citation: null,
            checked_at: '2027-03-15T09:29:00.000Z',
          },
          origin: 's08-filings',
        },
      ],
    });
    const ctx = filingsRunContext({ bucket, now: NOW });
    expect((await runStage(module, ctx, [STATE], { dryRun: false })).exitCode).toBe(0);
    const facts = await rows(bucket, 'facts', DerivedFactSchema);
    expect(facts.filter((fact) => fact.key === key).map((fact) => fact.field)).toEqual([
      'term_limited',
    ]);
  });
});
