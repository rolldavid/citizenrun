import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { bucketKeys } from '../../lib/bucket.ts';
import type { DataBucket } from '../../lib/bucket.ts';
import { makeFetcher, removeStateDirs } from '../../lib/fetch/test-fakes.ts';
import { fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { getTestBucket, resetStorage } from '../../testing/setup.ts';
import { readSavedSample } from '../../testing/saved-sample.ts';
import { dumpUrl } from './range.ts';
import { buildDump, rangeHandler } from './testing-dump.ts';
import type { FixtureTable } from './testing-dump.ts';
import { DumpTableMissing, copyColumns, parseToc, tableDataEntries } from './toc.ts';
import {
  DumpUnavailable,
  SPIKE_DUMP_TABLES,
  WA_JURISDICTION_ID,
  extractWashington,
} from './washington.ts';
import type { SpikeDumpTable } from './washington.ts';

const MONTH = '2026-11';
const NOW = new Date('2026-11-30T12:00:00.000Z');
const ZZ_JURISDICTION = 'ocd-jurisdiction/country:us/state:zz/government';
const PREFIX = `datasets/openstates-dump/${MONTH}/`;

/** The column lists of the 2026-11 dump's COPY statements, from the saved table of contents. */
async function realColumns(): Promise<Record<SpikeDumpTable, readonly string[]>> {
  const { bytes } = await readSavedSample(
    join(
      import.meta.dirname,
      '..',
      '__fixtures__',
      'openstates-dump',
      '2026-11-public.pgdump.bytes-0-65535.bin',
    ),
  );
  const entries = tableDataEntries(parseToc(bytes));
  return Object.fromEntries(
    SPIKE_DUMP_TABLES.map((table) => [table, copyColumns(entries.get(table)?.copyStmt ?? '')]),
  ) as Record<SpikeDumpTable, readonly string[]>;
}

const bill = (n: number) => `ocd-bill/00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const vote = (n: number) => `ocd-vote/00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

/** Fixture rows by table, as column-value maps; a column not given is null. */
const ROWS: Record<SpikeDumpTable, Record<string, string>[]> = {
  opencivicdata_jurisdiction: [
    { id: WA_JURISDICTION_ID, name: 'Fixture Washington' },
    { id: ZZ_JURISDICTION, name: 'Fixture ZZ' },
  ],
  opencivicdata_legislativesession: [
    {
      id: 'fixture-wa-2023',
      identifier: '2023-2024',
      name: 'Fixture 2023',
      start_date: '2023-01-09',
      end_date: '2024-03-07',
      jurisdiction_id: WA_JURISDICTION_ID,
    },
    {
      id: 'fixture-wa-2019',
      identifier: '2019-2020',
      name: 'Fixture 2019',
      start_date: '2019-01-14',
      end_date: '2020-03-12',
      jurisdiction_id: WA_JURISDICTION_ID,
    },
    {
      id: 'fixture-zz-2025',
      identifier: '2025',
      name: 'Fixture ZZ 2025',
      start_date: '2025-01-06',
      end_date: '',
      jurisdiction_id: ZZ_JURISDICTION,
    },
  ],
  opencivicdata_organization: [
    {
      id: 'fixture-org-wa-lower',
      name: 'Fixture House',
      classification: 'lower',
      jurisdiction_id: WA_JURISDICTION_ID,
    },
    {
      id: 'fixture-org-wa-upper',
      name: 'Fixture Senate',
      classification: 'upper',
      jurisdiction_id: WA_JURISDICTION_ID,
    },
    {
      id: 'fixture-org-wa-legislature',
      name: 'Fixture Legislature',
      classification: 'legislature',
      jurisdiction_id: WA_JURISDICTION_ID,
    },
    {
      id: 'fixture-org-zz-lower',
      name: 'Fixture ZZ House',
      classification: 'lower',
      jurisdiction_id: ZZ_JURISDICTION,
    },
  ],
  opencivicdata_bill: [
    {
      id: bill(1),
      identifier: 'HB 1',
      title: 'Fixture bill one',
      classification: '{bill}',
      subject: '{"Fixture subject"}',
      legislative_session_id: 'fixture-wa-2023',
      from_organization_id: 'fixture-org-wa-lower',
      first_action_date: '2023-01-10',
      latest_action_date: '2023-04-18',
    },
    {
      id: bill(2),
      identifier: 'SB 2',
      title: 'Fixture bill two',
      classification: '{bill}',
      subject: '{}',
      legislative_session_id: 'fixture-wa-2023',
      from_organization_id: 'fixture-org-wa-upper',
      first_action_date: '2023-01-11',
      latest_action_date: '2023-03-01',
    },
    {
      id: bill(3),
      identifier: 'HB 3',
      title: 'Fixture old bill',
      classification: '{bill}',
      subject: '{}',
      legislative_session_id: 'fixture-wa-2019',
      from_organization_id: 'fixture-org-wa-lower',
      first_action_date: '2019-01-15',
      latest_action_date: '2019-02-01',
    },
    {
      id: bill(4),
      identifier: 'HB 4',
      title: 'Fixture ZZ bill',
      classification: '{bill}',
      subject: '{}',
      legislative_session_id: 'fixture-zz-2025',
      from_organization_id: 'fixture-org-zz-lower',
      first_action_date: '2025-01-07',
      latest_action_date: '2025-02-01',
    },
  ],
  opencivicdata_billabstract: [
    { id: 'fixture-abstract-1', abstract: 'Fixture abstract one', bill_id: bill(1), note: '' },
    { id: 'fixture-abstract-4', abstract: 'Fixture ZZ abstract', bill_id: bill(4), note: '' },
  ],
  opencivicdata_billversion: [
    {
      id: 'fixture-version-1',
      note: 'Engrossed',
      date: '2023-04-10',
      bill_id: bill(1),
      extras: '{}',
      classification: '{}',
    },
    {
      id: 'fixture-version-3',
      note: 'Original',
      date: '2019-01-15',
      bill_id: bill(3),
      extras: '{}',
      classification: '{}',
    },
  ],
  opencivicdata_voteevent: [
    {
      id: vote(1),
      motion_text: 'Final Passage',
      motion_classification: '{passage}',
      start_date: '2023-04-18',
      result: 'pass',
      organization_id: 'fixture-org-wa-lower',
      legislative_session_id: 'fixture-wa-2023',
      bill_id: bill(1),
    },
    {
      id: vote(2),
      motion_text: 'Fixture joint vote',
      motion_classification: '{}',
      start_date: '2023-04-19',
      result: 'pass',
      organization_id: 'fixture-org-wa-legislature',
      legislative_session_id: 'fixture-wa-2023',
      bill_id: bill(1),
    },
    {
      id: vote(3),
      motion_text: 'Final Passage',
      motion_classification: '{passage}',
      start_date: '2019-02-01',
      result: 'pass',
      organization_id: 'fixture-org-wa-lower',
      legislative_session_id: 'fixture-wa-2019',
      bill_id: bill(3),
    },
    {
      id: vote(4),
      motion_text: 'Final Passage',
      motion_classification: '{passage}',
      start_date: '2025-02-01',
      result: 'pass',
      organization_id: 'fixture-org-zz-lower',
      legislative_session_id: 'fixture-zz-2025',
      bill_id: bill(4),
    },
  ],
  opencivicdata_votecount: [
    { id: 'fixture-count-1y', option: 'yes', value: '79', vote_event_id: vote(1) },
    { id: 'fixture-count-1n', option: 'no', value: '18', vote_event_id: vote(1) },
    { id: 'fixture-count-2y', option: 'yes', value: '120', vote_event_id: vote(2) },
    { id: 'fixture-count-4y', option: 'yes', value: '50', vote_event_id: vote(4) },
  ],
  opencivicdata_searchablebill: [
    {
      id: 'fixture-text-1',
      bill_id: bill(1),
      raw_text: 'Fixture text\tof bill one',
      search_vector: "'fixtur':1",
    },
    {
      id: 'fixture-text-2',
      bill_id: bill(2),
      raw_text: 'Fixture text of bill two',
      search_vector: "'two':1",
    },
    {
      id: 'fixture-text-4',
      bill_id: bill(4),
      raw_text: 'Fixture ZZ text',
      search_vector: "'zz':1",
    },
  ],
};

async function fixtureDump(skip: SpikeDumpTable | null = null): Promise<Uint8Array> {
  const columns = await realColumns();
  const tables: FixtureTable[] = SPIKE_DUMP_TABLES.filter((table) => table !== skip).map(
    (table) => ({
      name: table,
      columns: columns[table],
      rows: ROWS[table].map((row) => columns[table].map((column) => row[column] ?? null)),
    }),
  );
  return buildDump(tables, { chunkSize: 40 });
}

async function setup(dump: Uint8Array) {
  const { bucket } = await getTestBucket('data');
  const made = await makeFetcher({ bucket, handler: rangeHandler({ [dumpUrl(MONTH)]: dump }) });
  return {
    bucket,
    transport: made.transport,
    ctx: fixtureContext({ bucket, fetcher: made.fetcher, now: NOW }),
  };
}

async function keys(bucket: DataBucket, prefix: string): Promise<string[]> {
  const out: string[] = [];
  for await (const object of bucket.list(prefix)) out.push(object.key);
  return out.sort();
}

async function storedRows(
  bucket: DataBucket,
  table: SpikeDumpTable,
): Promise<Record<string, unknown>[]> {
  const bytes = await bucket.getBytes(
    bucketKeys.dataset('openstates-dump', MONTH, `${table}.wa.ndjson.gz`),
  );
  return gunzipSync(bytes ?? new Uint8Array())
    .toString('utf8')
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}

beforeEach(async () => {
  await resetStorage();
});

afterEach(async () => {
  await removeStateDirs();
});

describe("Washington's rows of the dump", () => {
  it("only Washington's rows are kept", async () => {
    const { ctx } = await setup(await fixtureDump());
    const extract = await extractWashington(ctx, { month: MONTH, textFor: null });
    const ids = (table: SpikeDumpTable) => extract.tables[table].map((row) => row['id']);
    expect(ids('opencivicdata_jurisdiction')).toEqual([WA_JURISDICTION_ID]);
    expect(ids('opencivicdata_legislativesession')).toEqual(['fixture-wa-2023']);
    expect(ids('opencivicdata_organization')).toEqual([
      'fixture-org-wa-lower',
      'fixture-org-wa-upper',
    ]);
    expect(ids('opencivicdata_bill')).toEqual([bill(1), bill(2)]);
    expect(ids('opencivicdata_billabstract')).toEqual(['fixture-abstract-1']);
    expect(ids('opencivicdata_billversion')).toEqual(['fixture-version-1']);
    expect(ids('opencivicdata_voteevent')).toEqual([vote(1)]);
    expect(ids('opencivicdata_votecount')).toEqual(['fixture-count-1n', 'fixture-count-1y']);
    expect(ids('opencivicdata_searchablebill')).toEqual([]);
    // Only the kept columns, decoded.
    expect(extract.tables.opencivicdata_bill[0]).toEqual({
      id: bill(1),
      identifier: 'HB 1',
      title: 'Fixture bill one',
      classification: '{bill}',
      subject: '{"Fixture subject"}',
      legislative_session_id: 'fixture-wa-2023',
      from_organization_id: 'fixture-org-wa-lower',
      first_action_date: '2023-01-10',
      latest_action_date: '2023-04-18',
    });
    expect(JSON.stringify(extract.tables)).not.toContain('ZZ');
    expect(extract.tocSha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it('searchablebill is read only for textFor', async () => {
    const dump = await fixtureDump();
    const toc = parseToc(dump);
    const textStart = tableDataEntries(toc).get('opencivicdata_searchablebill')?.dataOffset;
    const first = await setup(dump);
    await extractWashington(first.ctx, { month: MONTH, textFor: new Set() });
    const ranges = first.transport.pages().map((req) => req.headers['Range'] ?? '');
    expect(ranges.some((range) => range.startsWith(`bytes=${String(textStart)}-`))).toBe(false);

    await resetStorage();
    const second = await setup(dump);
    const extract = await extractWashington(second.ctx, {
      month: MONTH,
      textFor: new Set([bill(1)]),
    });
    expect(extract.tables.opencivicdata_searchablebill).toEqual([
      { id: 'fixture-text-1', bill_id: bill(1), raw_text: 'Fixture text\tof bill one' },
    ]);
    const secondRanges = second.transport.pages().map((req) => req.headers['Range'] ?? '');
    expect(secondRanges.some((range) => range.startsWith(`bytes=${String(textStart)}-`))).toBe(
      true,
    );
  });

  it('nothing but the decoded tables is written', async () => {
    const { ctx, bucket } = await setup(await fixtureDump());
    await extractWashington(ctx, { month: MONTH, textFor: new Set([bill(2)]) });
    expect(await keys(bucket, PREFIX)).toEqual(
      [
        ...SPIKE_DUMP_TABLES.map((table) => `${PREFIX}${table}.wa.ndjson.gz`),
        `${PREFIX}_extract.json`,
      ].sort(),
    );
    expect(await keys(bucket, 'datasets/')).toEqual(await keys(bucket, PREFIX));
    expect((await keys(bucket, '')).filter((key) => !key.startsWith(PREFIX))).toEqual([
      'cache/robots/data.openstates.org.json',
    ]);
    expect((await storedRows(bucket, 'opencivicdata_voteevent')).map((row) => row['id'])).toEqual([
      vote(1),
    ]);
    const record = JSON.parse(
      Buffer.from((await bucket.getBytes(`${PREFIX}_extract.json`)) ?? new Uint8Array()).toString(
        'utf8',
      ),
    ) as { month: string; text_for: number; tables: Record<string, { rows: number }> };
    expect(record.month).toBe(MONTH);
    expect(record.text_for).toBe(1);
    expect(record.tables['opencivicdata_votecount']?.rows).toBe(2);
  });

  it('a second call reads the stored tables', async () => {
    const { ctx, transport } = await setup(await fixtureDump());
    const first = await extractWashington(ctx, { month: MONTH, textFor: new Set([bill(1)]) });
    const requests = transport.requests.length;
    const again = await extractWashington(ctx, { month: MONTH, textFor: new Set([bill(1)]) });
    expect(transport.requests.length).toBe(requests);
    expect(again.tables).toEqual(first.tables);
    expect(again.rangeSha256).toEqual(first.rangeSha256);
    // A new bill's text reads the text table again and keeps both rows.
    const more = await extractWashington(ctx, { month: MONTH, textFor: new Set([bill(2)]) });
    expect(transport.requests.length).toBeGreaterThan(requests);
    expect(more.tables.opencivicdata_searchablebill.map((row) => row['bill_id'])).toEqual([
      bill(1),
      bill(2),
    ]);
    expect(more.tables.opencivicdata_bill).toEqual(first.tables.opencivicdata_bill);
  });

  it('a missing table fails with dump_table_missing', async () => {
    const { ctx, bucket } = await setup(await fixtureDump('opencivicdata_votecount'));
    await expect(extractWashington(ctx, { month: MONTH, textFor: null })).rejects.toThrow(
      DumpTableMissing,
    );
    await expect(extractWashington(ctx, { month: MONTH, textFor: null })).rejects.toMatchObject({
      code: 'dump_table_missing',
      table: 'opencivicdata_votecount',
    });
    expect(await keys(bucket, 'datasets/')).toEqual([]);
  });

  it('a month that is not published is DumpUnavailable', async () => {
    const { ctx } = await setup(await fixtureDump());
    await expect(extractWashington(ctx, { month: '2026-12', textFor: null })).rejects.toThrow(
      DumpUnavailable,
    );
  });
});
