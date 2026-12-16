import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { extractPdfText } from '../../crawlers/text-pdf.ts';
import { bucketKeys } from '../../lib/bucket.ts';
import type { RegisterRecord } from '../../pay/register.ts';
import { buildUnitIndex } from '../../pay/units.ts';
import { readSavedSample } from '../../testing/saved-sample.ts';
import { EditionRecordSchema } from '../dataset.ts';
import { scriptedRun } from '../dataset.fixtures.ts';
import {
  FL_EDR_DATASET,
  FlEdrLayoutError,
  flEdrFile,
  flEdrRecords,
  flEdrRegister,
  flEdrUrl,
  parseFlEdrReport,
} from './fl-edr.ts';
import type { FlEdrReport } from './fl-edr.ts';

const FIXTURE = join(import.meta.dirname, '__fixtures__', 'fl-edr', 'finsal26-table3.pdf');
const URL_2026 = 'https://edr.state.fl.us/Content/local-government/reports/finsal26.pdf';

let pdfBytes: Uint8Array;
let pdfText: string;
let report: FlEdrReport;

beforeAll(async () => {
  pdfBytes = (await readSavedSample(FIXTURE)).bytes;
  pdfText = (await extractPdfText(pdfBytes)).text;
  report = parseFlEdrReport(pdfText);
});

const dollars = (values: readonly number[]) => values.map((value) => value * 100);

/** The county a record names; a record of a Census id names none. */
function countyOf(record: RegisterRecord): string | null {
  return 'county' in record.unit ? record.unit.county : null;
}

async function collect(iterable: AsyncIterable<RegisterRecord>): Promise<RegisterRecord[]> {
  const out: RegisterRecord[] = [];
  for await (const record of iterable) out.push(record);
  return out;
}

describe('parseFlEdrReport', () => {
  it('the fixture table parses to every county with its marks and salaries', () => {
    expect(report.fiscalYear).toBe(2026);
    expect(report.rows).toHaveLength(67);
    expect(report.rows.filter((row) => row.charter)).toHaveLength(20);
    // The report's note 4: "Florida has 39 elected school superintendents".
    expect(report.rows.filter((row) => row.electedSuperintendent)).toHaveLength(39);
    const byCounty = new Map(report.rows.map((row) => [row.county, row]));
    expect(byCounty.get('Alachua')).toEqual({
      county: 'Alachua',
      charter: true,
      electedSuperintendent: false,
      cents: dollars([180_175, 180_175, 180_175, 208_570, 248_892, 102_094, 208_570, 49_653]),
    });
    expect(byCounty.get('Clay')).toMatchObject({ charter: true, electedSuperintendent: true });
    expect(byCounty.get('Collier')).toMatchObject({ charter: false, electedSuperintendent: false });
    expect(byCounty.get('Miami-Dade')?.cents[4]).toBe(31_708_900);
    expect(byCounty.get('St. Johns')?.cents[0]).toBe(18_463_400);
    expect(byCounty.get('Washington')).toEqual({
      county: 'Washington',
      charter: false,
      electedSuperintendent: true,
      cents: dollars([132_700, 132_700, 132_700, 161_095, 201_417, 41_262, 161_095, 35_122]),
    });
    for (const name of ['DeSoto', 'Indian River', 'Palm Beach', 'St. Lucie', 'Santa Rosa']) {
      expect(byCounty.has(name), name).toBe(true);
    }
  });

  it('text without the table header, the fiscal year or any row is refused', () => {
    expect(() => parseFlEdrReport(pdfText.replaceAll('Superintendent Members', 'Members'))).toThrow(
      FlEdrLayoutError,
    );
    expect(() =>
      parseFlEdrReport(pdfText.replaceAll('Fiscal Year 2026-27', 'Fiscal Year')),
    ).toThrow(FlEdrLayoutError);
    expect(() =>
      parseFlEdrReport(pdfText.replaceAll('Fiscal Year 2026-27', 'Fiscal Year 2026-29')),
    ).toThrow(FlEdrLayoutError);
    const headerOnly = pdfText
      .split('\n')
      .filter((line) => !line.includes('$'))
      .join('\n');
    expect(() => parseFlEdrReport(headerOnly)).toThrow(FlEdrLayoutError);
    const doubled = `${pdfText}\nBaker e 133,712$ 133,712$ 133,712$ 162,107$ 202,429$ 42,226$ 162,107$ 35,390$`;
    expect(() => parseFlEdrReport(doubled)).toThrow(FlEdrLayoutError);
  });
});

describe('flEdrRecords', () => {
  it('a county officer row joins the county; an elected superintendent its school district', () => {
    const records = flEdrRecords(report, URL_2026);
    const baker = records.filter((record) => countyOf(record) === 'Baker');
    const rate = (amount: number) => ({
      kind: 'salary',
      amount_cents: amount * 100,
      period: 'year',
    });
    const county = { name: 'Baker', county: 'Baker', kind: 'county' };
    const base = {
      year: 2026,
      paid_cents: null,
      health_cents: null,
      retirement_cents: null,
      source_url: URL_2026,
    };
    expect(baker).toEqual([
      { ...base, unit: county, position: 'Clerk of Circuit Court', rate: rate(133_712) },
      { ...base, unit: county, position: 'Property Appraiser', rate: rate(133_712) },
      { ...base, unit: county, position: 'Supervisor of Elections', rate: rate(133_712) },
      { ...base, unit: county, position: 'Tax Collector', rate: rate(162_107) },
      { ...base, unit: county, position: 'Sheriff', rate: rate(202_429) },
      { ...base, unit: county, position: 'County Commissioners', rate: rate(42_226) },
      {
        ...base,
        unit: { name: 'Baker County School District', county: 'Baker', kind: 'school_district' },
        position: 'School Superintendent',
        rate: rate(162_107),
      },
    ]);
  });

  it('leaves out charter county officers, appointed superintendents and school board members', () => {
    const records = flEdrRecords(report, URL_2026);
    // 47 counties without a charter, six officers each, and 39 elected superintendents.
    expect(records).toHaveLength(47 * 6 + 39);
    expect(records.some((record) => record.position === 'School Board Members')).toBe(false);
    // Alachua: a charter county whose superintendent is appointed.
    expect(records.filter((record) => countyOf(record) === 'Alachua')).toEqual([]);
    // Clay: a charter county with an elected superintendent.
    expect(
      records.filter((record) => countyOf(record) === 'Clay').map((record) => record.position),
    ).toEqual(['School Superintendent']);
    // Collier: no charter, an appointed superintendent.
    expect(
      records.filter((record) => countyOf(record) === 'Collier').map((record) => record.position),
    ).toEqual([
      'Clerk of Circuit Court',
      'Property Appraiser',
      'Supervisor of Elections',
      'Tax Collector',
      'Sheriff',
      'County Commissioners',
    ]);
    // A record carries only the register record's fields.
    for (const record of records) {
      expect(Object.keys(record).sort()).toEqual([
        'health_cents',
        'paid_cents',
        'position',
        'rate',
        'retirement_cents',
        'source_url',
        'unit',
        'year',
      ]);
    }
  });
});

describe('flEdrRegister', () => {
  const PDF_KEY = bucketKeys.dataset(FL_EDR_DATASET, '2026', 'finsal26.pdf');

  async function stored(edition = '2026', run = scriptedRun(() => undefined)) {
    await run.bucket.putBytes(
      bucketKeys.dataset(FL_EDR_DATASET, edition, flEdrFile(Number(edition))),
      pdfBytes,
      'application/pdf',
    );
    await run.bucket.putJson(
      bucketKeys.dataset(FL_EDR_DATASET, edition, '_edition.json'),
      {
        dataset: FL_EDR_DATASET,
        edition,
        downloaded_on: '2026-12-06',
        source_url: flEdrUrl(Number(edition)),
        seeded: false,
        files: [
          {
            name: flEdrFile(Number(edition)),
            url: flEdrUrl(Number(edition)),
            sha256: 'a'.repeat(64),
            bytes: pdfBytes.byteLength,
            etag: null,
            last_modified: null,
          },
        ],
      },
      EditionRecordSchema,
    );
    return run;
  }

  it('reads the newest stored edition’s records for Florida only', async () => {
    const { ctx, bucket } = await stored();
    expect(bucket.keys()).toContain(PDF_KEY);
    const units = buildUnitIndex([], 'FL');
    const records = await collect(flEdrRegister.rows(ctx, 'FL', units));
    expect(records).toHaveLength(47 * 6 + 39);
    expect(new Set(records.map((record) => record.source_url))).toEqual(new Set([URL_2026]));
    expect(await collect(flEdrRegister.rows(ctx, 'GA', buildUnitIndex([], 'GA')))).toEqual([]);
  });

  it('reads every stored edition from fiscal year 2017-18 and none before it', async () => {
    const run = await stored('2026');
    // A report stored under fiscal year 2016-17 would refuse its edition if it were read.
    await stored('2016', run);
    const records = await collect(flEdrRegister.rows(run.ctx, 'FL', buildUnitIndex([], 'FL')));
    expect(records).toHaveLength(47 * 6 + 39);
    expect(new Set(records.map((record) => record.year))).toEqual(new Set([2026]));
    // The same report stored under 2025 is read, and refused for its fiscal year.
    await stored('2025', run);
    await expect(
      collect(flEdrRegister.rows(run.ctx, 'FL', buildUnitIndex([], 'FL'))),
    ).rejects.toThrow(FlEdrLayoutError);
  });

  it('gives nothing before any edition is stored', async () => {
    const { ctx } = scriptedRun(() => undefined);
    expect(await collect(flEdrRegister.rows(ctx, 'FL', buildUnitIndex([], 'FL')))).toEqual([]);
  });

  it('refuses a report of another fiscal year than its edition', async () => {
    const { ctx } = await stored('2025');
    await expect(collect(flEdrRegister.rows(ctx, 'FL', buildUnitIndex([], 'FL')))).rejects.toThrow(
      FlEdrLayoutError,
    );
  });

  it('fetches every report from fiscal year 2017-18 to this year’s, giving the newest stored', async () => {
    const answer = {
      kind: 'body' as const,
      contentType: 'application/pdf',
      body: new Uint8Array([37, 80, 68, 70]),
    };
    const now = scriptedRun(
      (url) => (url === URL_2026 ? answer : undefined),
      new Date('2026-12-06T12:00:00Z'),
    );
    await expect(flEdrRegister.fetch(now.ctx)).resolves.toMatchObject({
      edition: '2026',
      source_url: URL_2026,
    });
    const through = (last: number) =>
      Array.from({ length: last - 2017 + 1 }, (_, i) => flEdrUrl(2017 + i));
    expect(now.fetcher.requests.map((request) => request.url)).toEqual(through(2026));
    expect(now.fetcher.requests.every((request) => request.req.class === 'dataset')).toBe(true);

    const spring = scriptedRun(
      (url) => (url === URL_2026 ? answer : undefined),
      new Date('2027-03-01T12:00:00Z'),
    );
    await expect(flEdrRegister.fetch(spring.ctx)).resolves.toMatchObject({ edition: '2026' });
    expect(spring.fetcher.requests.map((request) => request.url)).toEqual(through(2027));

    const none = scriptedRun(() => undefined, new Date('2027-03-01T12:00:00Z'));
    await expect(flEdrRegister.fetch(none.ctx)).resolves.toBeNull();
  });

  it('an HTML page where the report should be is not stored', async () => {
    const page = { kind: 'body' as const, contentType: 'text/html', body: '<html>moved</html>' };
    const run = scriptedRun(() => page, new Date('2026-12-06T12:00:00Z'));
    await expect(flEdrRegister.fetch(run.ctx)).resolves.toBeNull();
    expect(run.bucket.keys().filter((key) => key.endsWith('.pdf'))).toEqual([]);
  });
});
