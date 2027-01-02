import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import type { UnitIndex } from '../../pay/units.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { PAY_REGISTER_ENTRIES } from './index.ts';
import {
  NJ_DCA_UFB_REGISTER,
  NJ_DCA_UFB_URL,
  SOURCE_IDS,
  njDcaUfbRegister,
  parseNjDcaUfbWorkbook,
} from './nj-dca-ufb.ts';

async function buildFixtureUfbWorkbook(): Promise<Uint8Array> {
  const wb = new ExcelJS.Workbook();
  const oldSheet = wb.addWorksheet('2025 Summary');
  oldSheet.addRow(['2025 Data Summary']);

  const sheet = wb.addWorksheet('2026 Summary');
  sheet.addRow([]);
  sheet.addRow(['2026 Data Summary']);
  sheet.addRow([]);
  sheet.addRow([]);
  sheet.addRow([
    'Muni-code',
    'Municipality',
    'County',
    'No UFB Available',
    'Gov. Body # of Full-Time Employees',
    'Gov. Body # of Part-Time Employees',
    'Gov. Body  Base Pay',
    'Gov. Body Pension (Estimate) ',
    'Gov. Body Health Benefits Net of Cost Share',
  ]);
  sheet.addRow(['0101', 'Absecon city', 'Atlantic', '', 0, 8, 77500, 1388.4, 0]);
  sheet.addRow(['0102', 'Sample Township', 'Burlington', '', 0, 5, 45000, 0, 12500]);
  sheet.addRow(['0103', 'Missing City', 'Camden', 'X', 0, 5, 50000, 0, 0]);
  sheet.addRow(['0104', 'Zero Headcount Borough', 'Essex', '', 0, 0, 30000, 0, 0]);
  const buf = await wb.xlsx.writeBuffer();
  return new Uint8Array(buf);
}

const EMPTY_UNITS: UnitIndex = {
  state: 'NJ',
  byPid6: new Map(),
  byName: new Map(),
  counties: new Map(),
};

describe('NJ DCA User-Friendly Budget governing body salary register', () => {
  it('selects the newest YYYY Summary sheet and parses governing body averages without PII', async () => {
    expect(SOURCE_IDS).toEqual(['nj-dca-ufb-salaries']);
    const bytes = await buildFixtureUfbWorkbook();
    const parsed = await parseNjDcaUfbWorkbook(bytes);
    expect(parsed).not.toBeNull();
    expect(parsed?.year).toBe(2026);
    expect(parsed?.sheetName).toBe('2026 Summary');
    expect(parsed?.rows).toEqual([
      {
        municipality: 'Absecon city',
        county: 'Atlantic',
        kind: 'city',
        headcount: 8,
        basePayCents: 7_750_000,
        pensionCents: 138_840,
        healthCents: null,
      },
      {
        municipality: 'Sample Township',
        county: 'Burlington',
        kind: 'township',
        headcount: 5,
        basePayCents: 4_500_000,
        pensionCents: null,
        healthCents: 1_250_000,
      },
    ]);
  });

  it('fetches, stores, and yields city and township governing body register records', async () => {
    const bucket = createMemoryBucket();
    const bytes = await buildFixtureUfbWorkbook();
    const fetcher = fakeFetcher(bucket, {
      [NJ_DCA_UFB_URL]: {
        body: Buffer.from(bytes),
        contentType: 'application/vnd.ms-excel.sheet.macroEnabled.12',
      },
    });
    const ctx = fixtureContext({ bucket, fetcher, now: new Date('2027-01-02T12:00:00.000Z') });

    const edition = await njDcaUfbRegister.fetch(ctx);
    expect(edition).toEqual({
      edition: '2026',
      downloaded_on: '2027-01-02',
      source_url: NJ_DCA_UFB_URL,
    });

    const records = [];
    for await (const rec of njDcaUfbRegister.rows(ctx, 'NJ', EMPTY_UNITS)) {
      records.push(rec);
    }
    expect(records).toHaveLength(2);
    expect(records[0]).toMatchObject({
      year: 2026,
      unit: { name: 'Absecon city', county: 'Atlantic', kind: 'city' },
      position: 'Municipal Governing Body Member',
      rate: { kind: 'salary', amount_cents: 968_750, period: 'year' },
      retirement_cents: 17_355,
      health_cents: null,
    });
    expect(records[1]).toMatchObject({
      year: 2026,
      unit: { name: 'Sample Township', county: 'Burlington', kind: 'township' },
      position: 'Township Governing Body Member',
      rate: { kind: 'salary', amount_cents: 900_000, period: 'year' },
      health_cents: 250_000,
      retirement_cents: null,
    });
  });

  it('is registered in PAY_REGISTER_ENTRIES', () => {
    const entry = PAY_REGISTER_ENTRIES.find((e) => e.register.id === NJ_DCA_UFB_REGISTER);
    expect(entry).toBeDefined();
    expect(entry?.sourceIds).toEqual(['nj-dca-ufb-salaries']);
  });
});
