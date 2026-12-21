import { describe, expect, it } from 'vitest';
import { bucketKeys } from '../lib/bucket.ts';
import { loadFundingFiles } from '../lib/data-files-funding.ts';
import { repoRoot } from '../lib/paths.ts';
import { encodeNdjsonGz } from '../lib/ndjson.ts';
import { readStageMeta, readStageRows } from '../lib/runner.ts';
import type { StageOutput } from '../lib/runner.ts';
import { FIXTURE_CAMPAIGN, form3Filing } from '../sources/fec-raw/__fixtures__/zz-form3-sb17.ts';
import type { OppexpFilingRow } from '../sources/fec/oppexp.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { writeStageOutput } from './bundle-testing.ts';
import { federalCycles } from './links.ts';
import { MAPPING, rawContext } from './raw-testing.ts';
import {
  OwnSpendingRawFilingSchema,
  carryOwnSpendingFiles,
  ownSpendingRawFile,
  readOwnSpendingFiling,
  runOwnSpendingRaw,
  wantedReports,
} from './raw-own-spending.ts';
import type { BFinanceFilerLink, FilingLogEntry } from './types.ts';

const READ_AT = '2026-12-04T12:00:00.000Z';

function logEntry(p: Partial<FilingLogEntry> & { fileNumber: number }): FilingLogEntry {
  return {
    committeeId: FIXTURE_CAMPAIGN,
    form: 'F3N',
    reportType: 'Q3',
    coverageFrom: '2026-07-01',
    coverageThrough: '2026-09-30',
    filedOn: '2026-10-15',
    seenAt: READ_AT,
    ...p,
  };
}

const LINK: BFinanceFilerLink = {
  source_key: `p:1|${FIXTURE_CAMPAIGN}|2026`,
  person_key: 'p:1',
  scope: 'federal',
  cycle: 2026,
  filer_kind: 'fec_committee',
  fec_candidate_id: 'H6ZZ99901',
  fec_committee_id: FIXTURE_CAMPAIGN,
  state_filer_id: null,
  committee_name: 'Fixture for Congress',
  fec_committee_type: 'H',
  fec_designation: 'P',
  link_kind: 'campaign',
  campaign_group: 'house',
  method: 'admin',
  reviewed_on: '2026-12-01',
  checked_at: READ_AT,
};

describe('the own spending of a posted Form 3 report', () => {
  it('groups the SB17 lines by purpose, organisations by name, individuals by count only', () => {
    const map = new Map([['FIXTURE YARD SIGNS', 'materials' as const]]);
    const read = readOwnSpendingFiling(
      form3Filing(MAPPING, 1_999_999),
      MAPPING,
      map,
      { committeeId: FIXTURE_CAMPAIGN, fileNumber: 2_000_200, cycle: null },
      READ_AT,
    );
    if ('error' in read) throw new Error(read.error);
    expect(OwnSpendingRawFilingSchema.parse(read)).toEqual(read);
    expect(read).toMatchObject({
      committeeId: FIXTURE_CAMPAIGN,
      cycle: 2026,
      fileNumber: 2_000_200,
      form: 'F3N',
      amends: 1_999_999,
      coverageFrom: '2026-07-01',
      coverageThrough: '2026-09-30',
    });
    expect(read.groups).toEqual([
      {
        purpose: 'administrative',
        basis: 'filed_code',
        amountCents: 507_500,
        count: 6,
        through: '2026-08-15',
        organisations: [],
        individualCents: 507_500,
        individualRows: 6,
        individualsSeen: 5,
      },
      {
        purpose: 'advertising',
        basis: 'filed_code',
        amountCents: 140_000,
        count: 3,
        through: '2026-09-02',
        organisations: [
          {
            name: 'Fixture Media LLC',
            entity: 'ORG',
            amountCents: 140_000,
            count: 3,
            latestDate: '2026-09-02',
          },
        ],
        individualCents: 0,
        individualRows: 0,
        individualsSeen: 0,
      },
      {
        purpose: 'materials',
        basis: 'purpose_map',
        amountCents: 45_050,
        count: 1,
        through: '2026-08-15',
        organisations: [
          {
            name: 'Fixture Printing Co',
            entity: 'ORG',
            amountCents: 45_050,
            count: 1,
            latestDate: '2026-08-15',
          },
        ],
        individualCents: 0,
        individualRows: 0,
        individualsSeen: 0,
      },
    ]);
  });

  it('no payee, purpose or memo text of an individual or a memo line is in the output', () => {
    const read = readOwnSpendingFiling(
      form3Filing(MAPPING),
      MAPPING,
      new Map(),
      { committeeId: FIXTURE_CAMPAIGN, fileNumber: 2_000_200, cycle: 2026 },
      READ_AT,
    );
    const text = JSON.stringify(read);
    for (const marker of [
      'Person',
      'Staffer',
      'Testville',
      '123 Fixture St',
      'Fixture Card Services',
      'MEMO',
      'PAYROLL',
      'STIPEND',
      'DIGITAL',
      'yard',
      '00001',
    ]) {
      expect(text, marker).not.toContain(marker);
    }
  });

  it('wants the logged Form 3 reports of covered committees that the bulk file does not hold', () => {
    const log = [
      logEntry({ fileNumber: 2_000_100 }),
      logEntry({ fileNumber: 2_000_200 }),
      logEntry({ fileNumber: 2_000_201, form: 'F3XN' }),
      logEntry({ fileNumber: 2_000_202, committeeId: 'C99999904' }),
      logEntry({ fileNumber: 2_000_203, coverageThrough: '2024-12-31' }),
      logEntry({ fileNumber: 2_000_204, form: 'F3A' }),
    ];
    const wanted = wantedReports(
      log,
      new Map([[FIXTURE_CAMPAIGN, new Set([2026])]]),
      new Set([2_000_100]),
    );
    expect(wanted.map((item) => [item.entry.fileNumber, item.cycle])).toEqual([
      [2_000_200, 2026],
      [2_000_204, 2026],
    ]);
  });
});

describe('money-raw --own-spending', () => {
  it('reads each new report once, keeps the other raw files, and deletes the raw file', async () => {
    const bucket = createMemoryBucket();
    await writeStageOutput(bucket, 's07-money-links', { links: [LINK] });
    const inBulk: OppexpFilingRow = {
      cycle: 2026,
      committeeId: FIXTURE_CAMPAIGN,
      fileNumber: 2_000_100,
      reportYear: 2026,
      reportType: 'Q2',
      amendment: 'N',
      form: 'F3',
      firstDate: '2026-04-02',
      lastDate: '2026-06-28',
      rows: 4,
      memoRows: 0,
    };
    await writeStageOutput(bucket, 's07-money-bulk', { fec_oppexp_2026: [inBulk] });
    await writeStageOutput(bucket, 's07-money-raw', { rows_2026: [], checks_2026: [] });
    await bucket.putBytes(
      bucketKeys.fundingStateKey('filings.ndjson.gz'),
      encodeNdjsonGz([
        logEntry({ fileNumber: 2_000_100 }),
        logEntry({ fileNumber: 2_000_200 }),
        logEntry({ fileNumber: 2_000_201, form: 'F3XN' }),
      ]),
      'application/gzip',
    );
    const posted = new Map([[2_000_200, form3Filing(MAPPING)]]);
    const first = await rawContext(bucket, posted);
    const result = await runOwnSpendingRaw(first.ctx);
    expect(result.checks.find((check) => check.name === 'own_spending_raw')?.passed).toBe(true);
    const meta = await readStageMeta(bucket, 's07-money-raw', 'US');
    expect(meta?.files.map((file) => file.name).sort()).toEqual(
      [
        'checks_2026',
        'rows_2026',
        ...federalCycles(loadFundingFiles(repoRoot())).map(ownSpendingRawFile),
      ].sort(),
    );
    const rows = [];
    for await (const row of readStageRows(
      bucket,
      's07-money-raw',
      'US',
      ownSpendingRawFile(2026),
      OwnSpendingRawFilingSchema,
    )) {
      rows.push(row);
    }
    expect(rows.map((row) => row.fileNumber)).toEqual([2_000_200]);
    expect(first.requests().filter((url) => url.includes('/dcdev/posted/'))).toEqual([
      'https://docquery.fec.gov/dcdev/posted/2000200.fec',
    ]);
    expect(await bucket.getBytes(bucketKeys.rawFecFiling(FIXTURE_CAMPAIGN, 2_000_200))).toBeNull();

    // The next day the report is kept from the output and not fetched again.
    const second = await rawContext(bucket, posted);
    await runOwnSpendingRaw(second.ctx);
    expect(second.requests().filter((url) => url.includes('/dcdev/posted/'))).toEqual([]);
  });

  it('a weekly raw run carries the own-spending files over', async () => {
    const bucket = createMemoryBucket();
    await writeStageOutput(bucket, 's07-money-raw', {
      rows_2026: [],
      [ownSpendingRawFile(2026)]: [{ fixture: 1 }],
    });
    const { ctx } = await rawContext(bucket, new Map());
    const written: string[] = [];
    const out: StageOutput = {
      async writeRows(name, rows) {
        const list: unknown[] = [];
        for await (const row of rows) list.push(row);
        const n = list.length;
        written.push(`${name}:${String(n)}`);
        return { name, rows: n, sha256: '0'.repeat(64) };
      },
    };
    await carryOwnSpendingFiles(ctx, out);
    expect(written).toEqual([`${ownSpendingRawFile(2026)}:1`]);
  });
});
