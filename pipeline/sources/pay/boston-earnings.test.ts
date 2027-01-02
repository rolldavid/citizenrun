import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { bucketKeys } from '../../lib/bucket.ts';
import type { DataBucket } from '../../lib/bucket.ts';
import type { FetchRequest, FetchResult, Fetcher } from '../../lib/fetch/types.ts';
import { fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { captureLogger } from '../../testing/capture-log.ts';
import {
  BOSTON_EARNINGS_DATASET,
  BOSTON_EARNINGS_PACKAGE_URL,
  BOSTON_PID6,
  BOSTON_TITLE_MAP,
  BostonEarningsHeaderError,
  bostonEarningsRegister,
  classifyBostonElectedTitle,
  fetchBostonEarningsEdition,
  isDisallowedDatastoreUrl,
  parseBostonEarningsCsv,
  selectNewestBostonCsvResource,
  toBostonRegisterRecords,
} from './boston-earnings.ts';

const SYNTHETIC_CSV = [
  'NAME,DEPARTMENT_NAME,TITLE,REGULAR,RETRO,OTHER,OVERTIME,INJURED,DETAIL,QUINN_EDUCATION,TOTAL GROSS,POSTAL',
  '"Example, Ada",Mayor\'s Office,Mayor,"207,000.04",,,,,,,"207,000.04",02108',
  '"Example, Ben",Boston City Council,City Councilor,"119,769.12",,,,,,,"119,769.12",02116',
  '"Example, Cora",Boston City Council,City Councilor,"119,769.12",,,,,,,"119,769.12",02124',
  '"Example, Dan",Mayor\'s Office,Chief of Staff,"185,000.00",,,,,,,"185,000.00",02108',
  '"Example, Eva",Boston City Council,City Councilor Aide,"65,000.00",,,,,,,"65,000.00",02130',
  '"Example, Fay",Police Department,Police Officer,"110,000.00",0,0,"25,000.00",0,0,0,"135,000.00",02122',
].join('\n');

const SYNTHETIC_PACKAGE_SHOW = {
  success: true,
  result: {
    resources: [
      {
        name: 'Datastore Export',
        format: 'CSV',
        url: 'https://data.boston.gov/datastore/dump/29b3544f-752a-4cb1-a6af-a1de153d20a0.csv',
        last_modified: '2026-04-01T00:00:00',
      },
      {
        name: 'Employee Earnings Report 2024',
        format: 'CSV',
        url: 'https://data.boston.gov/dataset/418983dc-7cae-42bb-88e4-d56f5adcf869/resource/579a4be3-9ca7-4183-bc95-7d67ee715b6d/download/employee_earnings_report_2024.csv',
        last_modified: '2025-03-01T00:00:00',
      },
      {
        name: 'Employee Earnings Report 2025',
        format: 'CSV',
        url: 'https://data.boston.gov/dataset/418983dc-7cae-42bb-88e4-d56f5adcf869/resource/29b3544f-752a-4cb1-a6af-a1de153d20a0/download/employee-earnings-report-2025.csv',
        last_modified: '2026-03-01T00:00:00',
      },
      {
        name: 'Employee Earnings Report 2023',
        format: 'XLSX',
        url: 'https://data.boston.gov/dataset/418983dc-7cae-42bb-88e4-d56f5adcf869/resource/6b3c5333-1dcb-4b3d-9cd7-6a03fb526da7/download/employee-earnings-report-2023.xlsx',
        last_modified: '2024-03-01T00:00:00',
      },
    ],
  },
};

function makeScriptedFetcher(
  bucket: DataBucket,
  responses: ReadonlyMap<string, { body: string; contentType: string }>,
): Fetcher & { requests: FetchRequest[] } {
  const requests: FetchRequest[] = [];
  const fail = (): never => {
    throw new Error('only fetch is used');
  };
  return {
    requests,
    download: fail,
    stream: fail,
    async fetch(req): Promise<FetchResult> {
      requests.push(req);
      const hit = responses.get(req.url);
      if (hit === undefined) {
        return { kind: 'error', status: 404, reason: 'http' };
      }
      const bytes = new TextEncoder().encode(hit.body);
      const sha256 = createHash('sha256').update(bytes).digest('hex');
      const cacheKey = bucketKeys.rawCache(sha256, 'txt');
      await bucket.putBytes(cacheKey, bytes, hit.contentType);
      return {
        kind: 'ok',
        finalUrl: req.url,
        status: 200,
        contentType: hit.contentType,
        etag: '"boston-fixture"',
        lastModified: null,
        sha256,
        bytes: bytes.byteLength,
        cacheKey,
      };
    },
  };
}

describe('Boston CKAN direct-CSV employee earnings reader', () => {
  it('selects the newest direct CSV download URL and refuses /datastore/* URLs', () => {
    const selected = selectNewestBostonCsvResource(SYNTHETIC_PACKAGE_SHOW);
    expect(selected).not.toBeNull();
    expect(selected?.url).toBe(
      'https://data.boston.gov/dataset/418983dc-7cae-42bb-88e4-d56f5adcf869/resource/29b3544f-752a-4cb1-a6af-a1de153d20a0/download/employee-earnings-report-2025.csv',
    );
    expect(selected?.year).toBe(2025);
    expect(isDisallowedDatastoreUrl(selected?.url ?? '')).toBe(false);
    expect(isDisallowedDatastoreUrl('https://data.boston.gov/datastore/dump/abc123.csv')).toBe(
      true,
    );

    // A package containing only /datastore/* URLs returns null.
    expect(
      selectNewestBostonCsvResource({
        result: {
          resources: [
            {
              name: 'Only Datastore',
              format: 'CSV',
              url: 'https://data.boston.gov/datastore/dump/abc.csv',
            },
          ],
        },
      }),
    ).toBeNull();
  });

  it('classifies strictly Mayor and City Councilor titles and rejects staff/deputies', () => {
    expect(classifyBostonElectedTitle('Mayor')).toBe('Mayor');
    expect(classifyBostonElectedTitle('City Councilor')).toBe('City Councilor');
    expect(classifyBostonElectedTitle('City Councillor')).toBe('City Councilor');
    expect(classifyBostonElectedTitle('Deputy Mayor')).toBeNull();
    expect(classifyBostonElectedTitle('City Councilor Aide')).toBeNull();
    expect(classifyBostonElectedTitle('Chief of Staff')).toBeNull();
  });

  it('extracts only TITLE, REGULAR, and TOTAL GROSS with zero NAME or POSTAL PII', () => {
    const parsed = parseBostonEarningsCsv(SYNTHETIC_CSV, {
      year: 2025,
      sourceUrl:
        'https://data.boston.gov/dataset/example/download/employee-earnings-report-2025.csv',
    });
    expect(parsed.records).toHaveLength(3);
    expect(parsed.skippedUnmatchedTitle).toBe(3);
    expect(parsed.skippedInvalidAmount).toBe(0);
    expect(parsed.records).toEqual([
      {
        state: 'MA',
        year: 2025,
        title: 'Mayor',
        regularCents: 20_700_004,
        totalGrossCents: 20_700_004,
        sourceUrl:
          'https://data.boston.gov/dataset/example/download/employee-earnings-report-2025.csv',
      },
      {
        state: 'MA',
        year: 2025,
        title: 'City Councilor',
        regularCents: 11_976_912,
        totalGrossCents: 11_976_912,
        sourceUrl:
          'https://data.boston.gov/dataset/example/download/employee-earnings-report-2025.csv',
      },
      {
        state: 'MA',
        year: 2025,
        title: 'City Councilor',
        regularCents: 11_976_912,
        totalGrossCents: 11_976_912,
        sourceUrl:
          'https://data.boston.gov/dataset/example/download/employee-earnings-report-2025.csv',
      },
    ]);

    const serialized = JSON.stringify(parsed.records);
    expect(serialized).not.toContain('Example, Ada');
    expect(serialized).not.toContain('02108');
    expect(serialized).not.toContain('02116');

    const registerRecords = toBostonRegisterRecords(parsed.records);
    expect(registerRecords.map((r) => [r.unit, r.position, r.paid_cents])).toEqual([
      [{ pid6: BOSTON_PID6 }, 'Mayor', 20_700_004],
      [{ pid6: BOSTON_PID6 }, 'City Councilor', 11_976_912],
      [{ pid6: BOSTON_PID6 }, 'City Councilor', 11_976_912],
    ]);
  });

  it('throws BostonEarningsHeaderError when required columns are absent', () => {
    expect(() =>
      parseBostonEarningsCsv('NAME,DEPARTMENT\n"Example, Ada",Mayor', { year: 2025 }),
    ).toThrow(BostonEarningsHeaderError);
  });

  it('fetches via package_show + direct CSV download, stores strictly zero-PII CSV, and yields MA records', async () => {
    const csvUrl =
      'https://data.boston.gov/dataset/418983dc-7cae-42bb-88e4-d56f5adcf869/resource/29b3544f-752a-4cb1-a6af-a1de153d20a0/download/employee-earnings-report-2025.csv';
    const bucket = createMemoryBucket();
    const fetcher = makeScriptedFetcher(
      bucket,
      new Map([
        [
          BOSTON_EARNINGS_PACKAGE_URL,
          { body: JSON.stringify(SYNTHETIC_PACKAGE_SHOW), contentType: 'application/json' },
        ],
        [csvUrl, { body: SYNTHETIC_CSV, contentType: 'text/csv; charset=utf-8' }],
      ]),
    );
    const ctx = fixtureContext({ bucket, fetcher, now: new Date('2027-01-02T12:00:00.000Z') });

    const edition = await fetchBostonEarningsEdition(ctx);
    expect(edition).toEqual({
      edition: '2025',
      downloaded_on: '2027-01-02',
      source_url: csvUrl,
    });
    expect(fetcher.requests.map((r) => r.url)).toEqual([BOSTON_EARNINGS_PACKAGE_URL, csvUrl]);
    expect(fetcher.requests.every((r) => !r.url.includes('/datastore/'))).toBe(true);

    // Stored sanitized CSV must contain zero employee names and zero postal codes.
    const stored = await bucket.getBytes(
      bucketKeys.dataset(BOSTON_EARNINGS_DATASET, '2025', 'boston-elected-earnings.csv'),
    );
    expect(stored).not.toBeNull();
    const storedText = new TextDecoder('utf-8').decode(stored ?? new Uint8Array());
    expect(storedText).toContain('TITLE,REGULAR,TOTAL GROSS');
    expect(storedText).toContain('"Mayor",207000.04,207000.04');
    expect(storedText).not.toContain('Example, Ada');
    expect(storedText).not.toContain('02108');
    expect(storedText).not.toContain('POSTAL');

    const rows = [];
    for await (const row of bostonEarningsRegister.rows(ctx, 'MA', {
      state: 'MA',
      byPid6: new Map(),
      byName: new Map(),
    })) {
      rows.push(row);
    }
    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatchObject({
      year: 2025,
      unit: { pid6: '128108' },
      position: 'Mayor',
      paid_cents: 20_700_004,
      rate: null,
    });
    expect(await bostonEarningsRegister.titleMap?.()).toEqual(BOSTON_TITLE_MAP);
  });

  it('logs a structured zero-row alarm when no elected rows are present', async () => {
    const csvUrl =
      'https://data.boston.gov/dataset/418983dc-7cae-42bb-88e4-d56f5adcf869/resource/29b3544f-752a-4cb1-a6af-a1de153d20a0/download/employee-earnings-report-2025.csv';
    const bucket = createMemoryBucket();
    const { log, lines } = captureLogger();
    const fetcher = makeScriptedFetcher(
      bucket,
      new Map([
        [
          BOSTON_EARNINGS_PACKAGE_URL,
          { body: JSON.stringify(SYNTHETIC_PACKAGE_SHOW), contentType: 'application/json' },
        ],
        [
          csvUrl,
          {
            body: 'NAME,TITLE,REGULAR,TOTAL GROSS,POSTAL\n"Example, Dan",Chief of Staff,150000,150000,02108',
            contentType: 'text/csv',
          },
        ],
      ]),
    );
    const ctx = fixtureContext({ bucket, fetcher, log, now: new Date('2027-01-02T12:00:00.000Z') });
    expect(await fetchBostonEarningsEdition(ctx)).toBeNull();
    expect(lines.some((line) => line.parsed.event === 'pay_register.zero_rows')).toBe(true);
  });
});
