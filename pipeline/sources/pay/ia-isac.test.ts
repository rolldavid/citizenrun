import ExcelJS from 'exceljs';
import { describe, expect, it, vi } from 'vitest';
import { dataDir } from '../../lib/paths.ts';
import { NO_FETCHER, runStage, readStageMeta, type StageModule } from '../../lib/runner.ts';
import { IA_ISAC_URL, IA_ISAC_REGISTER } from '../../pay/county-period.ts';
import { cachedPayInForce, payForRules } from '../../pay/appropriations.ts';
import { PAY_FILES, PayRegisterRowSchema } from '../../pay/schema.ts';
import { buildUnitIndex } from '../../pay/units.ts';
import { officePay } from '../../stages/expand/pay.ts';
import { makeS03Pay } from '../../stages/s03-pay.ts';
import { loadStageRows } from '../../stages/shared/stage-io.ts';
import { fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import type { ParsedListingRow } from '../census-gus.ts';
import { writeDatasetRows } from '../dataset.ts';
import { iowaRegister, readIowaRates, verifiedIowaRecords } from './ia-isac.ts';

const id = IA_ISAC_REGISTER;
const counties = Array.from(
  { length: 99 },
  (_, i) =>
    ['Marshall', 'Woodbury', "O'Brien"][i] ??
    'Fixture ' + String.fromCharCode(65 + Math.floor(i / 26), 65 + (i % 26)),
);
const listing: ParsedListingRow[] = counties.map((name, i) => ({
  tab: 'General Purpose',
  pid6: String(100001 + i),
  unit_name: name + ' County',
  unit_type: '1 - COUNTY',
  title: null,
  city: null,
  state: 'IA',
  zip: null,
  web_address: null,
  political_code_description: null,
  population: null,
  population_source_year: null,
  fips_state: '19',
  fips_county: String(2 * i + 1).padStart(3, '0'),
  fips_place: null,
  county_area_name: null,
  active: true,
  function_name: null,
  school_enrollment: null,
  enrollment_year: null,
  school_level_description: null,
  parent_pid6: null,
  parent_unit_name: null,
}));

function report() {
  const title = [
    'ISAC Salary Survey Report',
    '',
    '',
    '',
    '',
    'Elected Officials Report: All Elected Officials    County: All Counties    Fiscal Year: 2027',
  ];
  const header = ['County', 'Population Rank'];
  for (const name of [
    'Supervisor',
    'County Attorney',
    'County Auditor',
    'County Recorder',
    'County Sheriff',
    'County Treasurer',
  ])
    for (const suffix of [
      '',
      ' Rank',
      ' % Change',
      ' Full-Time Count',
      ' Part-Time Count',
      ' Seasonal Count',
    ])
      header.push(name + suffix);
  header.push(
    '# of Supervisors',
    'BOS Chair Stipend',
    'Attorney Stipend',
    'Auditor Stipend',
    'Recorder Stipend',
    'Sheriff Stipend',
    'Treasurer Stipend',
    'Other',
    'Rank',
    'Index',
  );
  const values = counties.map((name, i) => {
    const row = [name, '1'];
    for (const amount of [
      '$44,000.00',
      '$90,100.00',
      '$70,222.02',
      i < 2 ? '$0.00' : '$71,000.00',
      '$99,230.21',
      '$76,003.00',
    ])
      row.push(amount, '1', '2%', row.length === 2 ? '3' : '1', '0', '0');
    row.push('3', '$2,000.00', '$1,000.00', '$4,000.00', '0', '0', '0', '0', '0', '0');
    if (i === 2) {
      row[11] = '0';
      row[12] = '1';
    }
    return row;
  });
  return [title, header, ...values, ['Total'], ['Average'], ['Median']];
}

describe('ISAC county-reported rates for FY2027', () => {
  it('checks every county and excludes board groups, stipends, mixed offices and part-time salaries', () => {
    const rates = readIowaRates(report());
    const records = verifiedIowaRecords(rates, buildUnitIndex(listing, 'IA'));
    expect(records).toHaveLength(99 * 5 - 4 - 1);
    expect(rates[0]?.rates.map((r) => r.position)).toEqual([
      'County Attorney',
      'County Sheriff',
      'County Treasurer',
    ]);
    expect(rates[2]?.rates.map((r) => r.position)).not.toContain('County Attorney');
    expect(
      records.every(
        (r) => r.paid_cents === null && r.source_url === IA_ISAC_URL && r.rate?.period === 'year',
      ),
    ).toBe(true);
    expect(() => verifiedIowaRecords(rates, buildUnitIndex(listing.slice(1), 'IA'))).toThrow();
    expect(() =>
      verifiedIowaRecords(
        rates,
        buildUnitIndex(
          listing.concat(listing.slice(0, 1).map((unit) => ({ ...unit, pid6: '299999' }))),
          'IA',
        ),
      ),
    ).toThrow();
    expect(() => verifiedIowaRecords(rates, buildUnitIndex(listing, 'IL'))).toThrow();
  });

  it('rejects count, period, header, duplicate county and rate errors instead of a partial release', () => {
    const bad = (i: number, j: number, value: string) => {
      const rows = report(),
        r = rows[i];
      if (!r) throw new Error('Missing fixture row');
      r[j] = value;
      return () => readIowaRates(rows);
    };
    expect(
      bad(
        0,
        5,
        'Elected Officials Report: All Elected Officials County: All Counties Fiscal Year: 2026',
      ),
    ).toThrow();
    expect(bad(1, 20, 'County Recorder Rank')).toThrow();
    expect(bad(4, 0, 'MARSHALL COUNTY')).toThrow();
    expect(bad(4, 26, '$0.00')).toThrow();
    expect(bad(4, 29, '2')).toThrow();
    expect(bad(101, 0, 'Another county')).toThrow();
    expect(() => readIowaRates(report().slice(0, -1))).toThrow();
  });

  it('refreshes only with IA --fetch, carries the verified date on failure, and expires current pay', async () => {
    const book = new ExcelJS.Workbook();
    book.addWorksheet('Report').addRows(report());
    const bytes = new Uint8Array(await book.xlsx.writeBuffer());
    const download = vi.fn(() =>
      Promise.resolve({ bytes, finalUrl: IA_ISAC_URL + 'Report/DownloadReport' }),
    );
    const close = vi.fn(() => Promise.resolve());
    const register = iowaRegister(() =>
      Promise.resolve({
        exportAfterForm: download,
        close,
        requestLog: () => [],
        readDocument: () => Promise.reject(new Error('unused')),
      }),
    );
    const bucket = createMemoryBucket();
    const context = (date: string) =>
      fixtureContext({ bucket, now: new Date(date), fetcher: NO_FETCHER, runId: 'ia-' + date });
    const base: StageModule = {
      id: 's01-base',
      milestone: 2,
      blockingChecks: [],
      states: () => Promise.resolve(['IA']),
      run: () =>
        Promise.resolve({
          files: [],
          checks: [],
          datasets: {
            'census-gus': {
              edition: '2026',
              downloaded_on: '2026-11-01',
              source_url: 'https://example.test/listing.zip',
            },
          },
        }),
    };
    const start = context('2026-12-20');
    await runStage(base, start, ['IA'], { dryRun: false });
    await writeDatasetRows(
      start,
      { dataset: 'census-gus', edition: '2026', file: 'parsed.ndjson.gz' },
      listing,
    );
    const module = makeS03Pay({
      registers: [{ register, sourceIds: [id] }],
      statutesDir: dataDir() + '/no-statutes',
      dataDir: dataDir(),
      sources: () =>
        Promise.resolve([{ id, forbidden: false, adapter: undefined, link_only: undefined }]),
    });
    async function run(date: string, fetch = true, state = 'IA') {
      const ctx = context(date);
      if (fetch) await module.fetchRegisters(ctx);
      expect((await runStage(module, ctx, [state], { dryRun: false })).exitCode).toBe(0);
      return (
        (await loadStageRows(ctx, 's03-pay', state, PAY_FILES.register, PayRegisterRowSchema)) ?? []
      );
    }
    await run('2026-12-18', true, 'MA');
    await run('2026-12-19', false);
    expect(download).not.toHaveBeenCalled();
    const rows = await run('2026-12-20');
    expect(download).toHaveBeenCalledOnce();
    expect(close).toHaveBeenCalledOnce();
    expect(rows).toHaveLength(490);
    expect((await readStageMeta(bucket, 's03-pay', 'IA'))?.datasets[id]?.edition).toBe('FY2027');
    const rate = rows.find((r) => r.office_type_id === 'sheriff');
    if (!rate) throw new Error('Missing sheriff');
    expect(rate.quote).toContain('FY2027');
    expect(rate.quote).toContain('County Sheriff: $99,230.21 per year');
    expect(await run('2027-01-05')).toEqual(rows);
    expect(download).toHaveBeenCalledOnce();
    download.mockResolvedValueOnce({ bytes, finalUrl: 'https://example.test/unrelated' });
    expect(await run('2027-02-04')).toEqual(rows);
    expect(module.countsOf('IA')?.['register_failed:' + id]).toBe(1);
    expect(close).toHaveBeenCalledTimes(2);
    expect(await run('2027-07-01')).toEqual(rows);
    expect(download).toHaveBeenCalledTimes(2);
    const salary = (day: string) =>
      officePay({
        office: {
          source_key: 'fixture',
          jurisdiction_kind: 'county',
          jurisdiction_key: rate.jurisdiction_key,
          unit_name: 'Fixture County',
          special_district_function: null,
          population: null,
          office_type_id: 'sheriff',
          title: 'Fixture County Sheriff',
          placeholder: false,
        },
        inputs: { register: rows, statute: [] },
        template: [],
        county: null,
        now: new Date(day),
      });
    const proof = salary('2026-12-20').meta['pay_annual_cents'];
    expect(payForRules(9_923_021, proof?.source_url)).toBeNull();
    for (const [day, active] of [
      ['2026-06-30', false],
      ['2026-07-01', true],
      ['2027-06-30', true],
      ['2027-07-01', false],
    ] as const) {
      expect(salary(day).columns.pay_annual_cents).toBe(active ? 9_923_021 : null);
      expect(cachedPayInForce(proof, day, 9_923_021)).toBe(active);
      expect(salary(day).years).toMatchObject([
        { year: 2026, period: 'year', amount_cents: 9_923_021, basis: 'register' },
      ]);
    }
  });
});
