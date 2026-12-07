import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { BOfficeholderSchema, BPersonSchema } from '@citizenrun/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { DataBucket } from '../lib/bucket.ts';
import { bucketKeys } from '../lib/bucket.ts';
import { ConflictRowSchema } from '../lib/conflicts.ts';
import { FactSchema } from '../lib/facts.ts';
import { readNdjsonGz } from '../lib/ndjson.ts';
import { readStageRows, runStage } from '../lib/runner.ts';
import { getTestBucket, resetStorage, testRunId } from '../testing/setup.ts';
import { s09Context, scriptFetcher } from '../__fixtures__/s09/zz-s09.ts';
import { readClientState } from './local/state.ts';
import {
  COUNCIL,
  MAYOR,
  STATE,
  client,
  discovery,
  localAnswers,
  seedLocalInputs,
} from './local/zz-local.fixtures.ts';
import { LOCAL_REQUEST_BUDGET, localConflictsReportKey, makeS09Local } from './s09-local.ts';

const DAY_1 = '2026-11-26T03:17:00.000Z';
const DAY_2 = '2026-11-27T03:17:00.000Z';

async function rows<T>(bucket: DataBucket, file: string, schema: z.ZodType<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const row of readStageRows(bucket, 's09-local', STATE, file, schema)) {
    out.push(row);
  }
  return out;
}

/** The made-up records reply with one member's record ended the day after the first run. */
async function resignedReply(): Promise<string> {
  const text = await readFile(
    join(import.meta.dirname, '../sources/__fixtures__/legistar/zz-seattle-officerecords.json'),
    'utf8',
  );
  const records = z.array(z.looseObject({ OfficeRecordId: z.number() })).parse(JSON.parse(text));
  return JSON.stringify(
    records
      .filter((record) => record.OfficeRecordId === 1446)
      .map((record) => ({
        ...record,
        OfficeRecordEndDate: '2026-11-26T00:00:00',
        OfficeRecordLastModifiedUtc: '2026-11-26T20:00:00',
      })),
  );
}

const module = makeS09Local({
  loadDiscovery: () => Promise.resolve(discovery([client('seattle')])),
  budget: LOCAL_REQUEST_BUDGET,
});

beforeEach(async () => {
  await resetStorage();
});

describe('s09-local on the storage harness', () => {
  it('reads the client whole, then picks up a resignation from the changes of the next day', async () => {
    const { bucket } = await getTestBucket('data');

    const first = scriptFetcher(bucket, await localAnswers());
    const day1 = s09Context(bucket, first, { now: DAY_1, runId: testRunId() });
    await seedLocalInputs(day1);
    expect((await runStage(module, day1, [STATE], { dryRun: false })).exitCode).toBe(0);
    const before = await rows(bucket, 'officeholders', BOfficeholderSchema);
    expect(before.filter((row) => row.until === null)).toHaveLength(4);
    expect(before.find((row) => row.person_key === 'legistar:seattle:844')).toMatchObject({
      until: null,
      term_end: '2029-12-31',
    });

    const second = scriptFetcher(
      bucket,
      await localAnswers({ officeRecords: await resignedReply() }),
    );
    const day2 = s09Context(bucket, second, { now: DAY_2, runId: testRunId() });
    expect((await runStage(module, day2, [STATE], { dryRun: false })).exitCode).toBe(0);

    // Only the changes are asked for: records and events modified since the first run began.
    const urls = second.requests
      .map((request) => request.req.url)
      .filter((url) => url.startsWith('https://webapi.legistar.com/'));
    expect(urls).toHaveLength(2);
    expect(decodeURIComponent(urls[0] ?? '')).toContain(
      "Bodies/138/OfficeRecords?$filter=OfficeRecordLastModifiedUtc ge datetime'2026-11-26T03:17:00.000Z'",
    );
    expect(decodeURIComponent(urls[1] ?? '')).toContain(
      "EventLastModifiedUtc ge datetime'2026-11-26T03:17:00.000Z'",
    );

    const after = await rows(bucket, 'officeholders', BOfficeholderSchema);
    expect(after.find((row) => row.person_key === 'legistar:seattle:844')).toMatchObject({
      office_key: COUNCIL,
      since: '2026-01-01',
      until: '2026-11-26',
      term_end: null,
    });
    expect(after.filter((row) => row.until === null).map((row) => row.person_key)).toEqual([
      'legistar:seattle:764',
      'legistar:seattle:810',
      'legistar:seattle:889',
    ]);
    // The names come from the people file; no person is read again.
    expect(urls.some((url) => url.includes('/Persons/'))).toBe(false);
    expect((await rows(bucket, 'people', BPersonSchema)).map((person) => person.name)).toContain(
      'Fixture Member 4',
    );
    const facts = await rows(bucket, 'facts', FactSchema);
    expect(facts.map((fact) => fact.key)).toEqual([COUNCIL, MAYOR]);
    expect(facts[0]?.evidence.checked_at).toBe(DAY_2);

    const state = await readClientState(day2, 'seattle');
    expect(state).toMatchObject({
      processed_on: '2026-11-27',
      records_full_on: '2026-11-26',
      records_modified_since: DAY_2,
    });
    expect(state.records.find((record) => record.recordId === '1446')?.end).toBe('2026-11-26');

    // The mayor's sources disagree: the review list names both, the conflicts file is written.
    const review = await bucket.getJson(
      localConflictsReportKey('2026-11-27', STATE),
      z.array(z.looseObject({ wikidata_label: z.string(), legistar_name: z.string() })),
    );
    expect(review).toEqual([
      expect.objectContaining({
        wikidata_label: 'Katie Wilson',
        legistar_name: 'Fixture Member 3',
      }),
    ]);
    const found = await bucket.getStream(bucketKeys.conflictsReport('s09-local', STATE));
    expect(found).not.toBeNull();
    const conflictRows = [];
    for await (const row of readNdjsonGz(found?.body ?? never(), ConflictRowSchema)) {
      conflictRows.push(row);
    }
    // One row, naming the two people by source key only.
    expect(conflictRows).toEqual([
      expect.objectContaining({
        table: 'officeholders',
        field: 'person',
        chosen: expect.objectContaining({ value: 'legistar:seattle:889' }) as unknown,
        others: [
          expect.objectContaining({
            value: 'wikidata:Q135927619',
            source_url: 'https://www.wikidata.org/wiki/Q135927619',
          }),
        ],
      }),
    ]);
    expect(JSON.stringify(conflictRows)).not.toContain('Katie Wilson');
  });
});

function never(): never {
  throw new Error('the conflicts file is missing');
}
