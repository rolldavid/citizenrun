import { BOfficeholderSchema, BPersonAliasSchema, BPersonSchema } from '@citizenrun/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import type { z } from 'zod';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { ConflictRowSchema } from '../lib/conflicts.ts';
import { readNdjsonGz } from '../lib/ndjson.ts';
import { readStageMeta, readStageRows, runStage } from '../lib/runner.ts';
import { filingsRunContext } from '../testing/filings.ts';
import { getTestBucket, resetStorage, testRunId } from '../testing/setup.ts';
import { DerivedFactSchema } from './derive/output.ts';
import {
  CITY_PROCESSED,
  CITY_RECORDS,
  COUNCIL_2,
  COUNCIL_3,
  COUNCIL_4,
  DEPS,
  DISTRICT_1,
  HOUSE_1,
  LIST_FETCHED,
  LIST_URL,
  NEXT_GENERAL,
  NOW,
  RESULTS_URL,
  SHERIFF,
  STATE,
  seedDeriveInputs,
} from './derive/zz-derive.fixtures.ts';
import { makeS10Derive } from './s10-derive.ts';

async function rows<T>(bucket: DataBucket, file: string, schema: z.ZodType<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const row of readStageRows(bucket, 's10-derive', STATE, file, schema)) out.push(row);
  return out;
}

beforeEach(async () => {
  await resetStorage();
});

describe('s10-derive on the storage harness', () => {
  it('writes the hand-computed derived rows, facts, conflicts and counts of the fixture state', async () => {
    const { bucket } = await getTestBucket('data');
    await seedDeriveInputs(bucket);
    const ctx = filingsRunContext({ bucket, now: NOW, runId: testRunId() });
    expect((await runStage(makeS10Derive(DEPS), ctx, [STATE], { dryRun: false })).exitCode).toBe(0);

    const personKey = `result:${DISTRICT_1}:pat rivera`;
    expect(await rows(bucket, 'people', BPersonSchema)).toEqual([
      expect.objectContaining({
        source_key: personKey,
        name: 'Pat Q. Rivera',
        origin: { created_by: 'bundle', key: personKey, datasets: ['zz-results'] },
      }),
    ]);
    expect((await rows(bucket, 'person_aliases', BPersonAliasSchema)).map((a) => a.alias)).toEqual([
      'Pat Q. Rivera',
      'Pat Rivera',
    ]);
    expect(await rows(bucket, 'officeholders', BOfficeholderSchema)).toEqual([
      expect.objectContaining({
        source_key: `${DISTRICT_1}|${personKey}|`,
        office_key: DISTRICT_1,
        field_meta: {
          person: {
            source_url: RESULTS_URL,
            quote: 'Pat Q. Rivera 1200',
            confidence: 'low',
            checked_at: '2024-12-01T00:00:00.000Z',
            derived: { rule: 'result_winner', inputs: [`${DISTRICT_1}|2024-11-05|general|`] },
          },
        },
      }),
    ]);

    const facts = await rows(bucket, 'facts', DerivedFactSchema);
    expect(facts.map((fact) => [fact.key, fact.field, fact.value, fact.meta])).toEqual([
      [
        `${COUNCIL_2}|legistar:zz-city:201|2025-01-01`,
        'not_running',
        true,
        {
          source_url: LIST_URL,
          quote: null,
          confidence: 'low',
          checked_at: LIST_FETCHED,
          derived: {
            rule: 'no_filing_after_close',
            inputs: [`${COUNCIL_2}|${NEXT_GENERAL}|general|`],
          },
        },
      ],
      [
        `${COUNCIL_2}|legistar:zz-city:201|2025-01-01`,
        'term_limited',
        true,
        {
          source_url: CITY_RECORDS,
          quote: null,
          confidence: 'low',
          checked_at: CITY_PROCESSED,
          rule_citation: 'Fixture City Charter 2-1',
          derived: { rule: 'term_count', inputs: [COUNCIL_2] },
        },
      ],
      [
        `${COUNCIL_3}|legistar:zz-city:202|2025-01-01`,
        'not_running',
        false,
        expect.objectContaining({
          derived: expect.objectContaining({ rule: 'no_filing_after_close' }),
        }),
      ],
      [
        `${HOUSE_1}|bioguide:Z000001|`,
        'term_limited',
        false,
        expect.objectContaining({
          confidence: 'medium',
          rule_citation: 'U.S. Constitution, Article I, Section 2',
        }),
      ],
      [
        COUNCIL_4,
        'vacant_seats_up_next',
        1,
        {
          source_url: CITY_RECORDS,
          quote: 'Vacant, Council Member District 4, 2027-02-01 to ',
          confidence: 'medium',
          checked_at: CITY_PROCESSED,
        },
      ],
    ]);
    expect(facts.every((fact) => fact.origin === 's10-derive')).toBe(true);

    const report = await bucket.getStream(bucketKeys.conflictsReport('s10-derive', STATE));
    if (report === null) throw new Error('the stage wrote no conflicts report');
    const conflicts = [];
    for await (const row of readNdjsonGz(report.body, ConflictRowSchema)) conflicts.push(row);
    expect(conflicts).toEqual([
      expect.objectContaining({
        table: 'officeholders',
        row_key: `${SHERIFF}|legistar:zz-county:101|2021-01-01`,
        field: 'person',
        chosen: expect.objectContaining({ value: 'legistar:zz-county:101' }),
        others: [expect.objectContaining({ value: '2024-11-05', quote: 'Dana Fox 900' })],
      }),
    ]);

    const meta = await readStageMeta(bucket, 's10-derive', STATE);
    expect(meta?.checks).toEqual([
      {
        name: 'derive',
        passed: true,
        detail:
          'derived_holders=1 term_unknown=1 holder_conflict=1 not_running_true=1 not_running_false=1 ' +
          'term_limited_true=1 term_limited_false=1 vacancies=1 vacancy_seat_unknown=0 ' +
          'input_absent:congress-legislators-terms=1 input_absent:openstates-people=1 ' +
          'input_absent:s02-coops=1 input_absent:s06-extract=1 input_absent:s09-people=1 ' +
          'seat_holder_elected=6 seat_holder_vacant=1 seat_vote_contested=2 ' +
          'seat_vote_one_candidate=1 seat_vote_result_not_known=4',
      },
    ]);
  });
});
