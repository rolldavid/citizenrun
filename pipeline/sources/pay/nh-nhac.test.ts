import { describe, expect, it, vi } from 'vitest';
import { dataDir } from '../../lib/paths.ts';
import { NO_FETCHER, runStage, type StageModule } from '../../lib/runner.ts';
import { cachedPayInForce, payForRules } from '../../pay/appropriations.ts';
import { nhSurveys, NH_CURRENT, NH_NEXT, nhOffice } from '../../pay/new-hampshire-county.ts';
import { PAY_FILES, PayRegisterRowSchema } from '../../pay/schema.ts';
import { buildUnitIndex } from '../../pay/units.ts';
import { officePay } from '../../stages/expand/pay.ts';
import { makeS03Pay } from '../../stages/s03-pay.ts';
import { loadStageRows } from '../../stages/shared/stage-io.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import type { ParsedListingRow } from '../census-gus.ts';
import { writeDatasetRows } from '../dataset.ts';
import { nhPage, nhRecords, nhRegister } from './nh-nhac.ts';

const names = [
  'Belknap',
  'Carroll',
  'Cheshire',
  'Coos',
  'Grafton',
  'Hillsborough',
  'Merrimack',
  'Rockingham',
  'Strafford',
  'Sullivan',
];

const listing: ParsedListingRow[] = names.map((c, i) => ({
  tab: 'General Purpose',
  pid6: String(990001 + i),
  state: 'NH',
  unit_name: 'COUNTY OF ' + c.toUpperCase(),
  unit_type: '1 - COUNTY',
  title: null,
  city: null,
  zip: null,
  web_address: null,
  political_code_description: null,
  population: null,
  population_source_year: null,
  fips_state: '33',
  fips_county: String(i * 2 + 1).padStart(3, '0'),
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
const units = buildUnitIndex(listing, 'NH');

function fixture(next = false) {
  const title = next ? '2027-2028 Elected Officials Salary' : '2026 COUNTY SALARY SURVEY';
  const years = Array<string>(5)
    .fill(next ? '2027 2028' : '2025 2026')
    .join(' ');
  const make = (amount: string) => Array<string>(5).fill(amount).join(' ');
  const blocks = [0, 5].flatMap((offset) => [
    (next && offset ? '' : 'POSITION ') +
      names
        .slice(offset, offset + 5)
        .map((n) => n.toUpperCase() + ' COUNTY')
        .join(' '),
    years,
    (next ? 'Commissioner(Chair) ' : 'Commissioner (Chair) ') + make('$5,000 $5,200'),
    'Commissioners Vice/Clerk ' + make('$5,000 $5,200'),
    'Treasurer ' + make('$1,000 $1,002'),
    'Register of Deeds ' + make(next ? '$ 62117.73 $ 62, 179.00' : '$60,000 $61,000'),
    'County Attorney ' + make('$101,000 $102,000'),
    'Sheriff ' + make('$78,000 $80,000'),
  ]);
  return [title, ...blocks].join('\n');
}
describe('NHAC annual elected county salaries', () => {
  it('uses printed coordinates when both county headers occur last in reverse order', () => {
    const text = fixture(true);
    const items = text
      .split('\n')
      .flatMap((line, i) => line.split(' ').map((str, x) => ({ str, x, y: 500 - i * 10 })));
    expect(nhPage(items.reverse())).toBe(text);
    const [a, b, c] = nhSurveys.map(
      (issue) =>
        nhRecords(fixture(issue.year !== 2026), units, issue).find(
          (r) => r.position === 'Register of Deeds',
        )?.rate?.amount_cents,
    );
    expect([a, b, c]).toEqual([6100000, 6211773, 6217900]);
  });
  it('refuses partial, reordered or ambiguous columns, nonrates and county conflicts', () => {
    const text = fixture();
    const parse = (s: string) => nhRecords(s, units, nhSurveys[0]);
    for (const bad of [
      text.replace('BELKNAP COUNTY CARROLL COUNTY', 'CARROLL COUNTY BELKNAP COUNTY'),
      text.replace('2025 2026', '2026 2025'),
      text.replace('Sheriff ', 'Sheriff / Clerk '),
      text.replace('$5,000', ''),
      text.replace('$5,000', '$0'),
      text.replace('$5,200', '$5,20'),
      text.replace('$5,200', '$5,200 allowance'),
      text + '\nadditional fees',
    ])
      expect(() => parse(bad)).toThrow();
    for (const bad of [
      listing.slice(1),
      listing.map((r, i) => (i === 1 ? { ...r, fips_county: '043' } : r)),
      [...listing, ...listing.slice(0, 1).map((row) => ({ ...row, pid6: '900002' }))],
    ])
      expect(() => nhRecords(text, buildUnitIndex(bad, 'NH'), nhSurveys[0])).toThrow();
    expect(parse(text)).toHaveLength(41);
    const split = text.replaceAll(
      'Commissioners Vice/Clerk $5,000 $5,200',
      'Commissioners Vice/Clerk $5,000 $5,100',
    );
    expect(parse(split)).toHaveLength(40);
  });
  it('requires approved PDF bytes and scope with no retries on refusal', async () => {
    for (const response of [
      { kind: 'disallowed', reason: 'blocked_host' },
      { kind: 'error', status: 403, reason: 'network' },
      { body: 'revised', contentType: 'application/pdf' },
    ] as const) {
      const bucket = createMemoryBucket();
      const fetcher = fakeFetcher(bucket, { [NH_CURRENT]: response });
      const ctx = fixtureContext({ bucket, fetcher, now: new Date('2026-12-21') });
      for (const issue of nhSurveys) await expect(nhRegister(issue).fetch(ctx)).rejects.toThrow();
      expect(fetcher.requests).toEqual([
        { url: NH_CURRENT, class: 'dataset', state: 'NH', maxBytes: 500000 },
      ]);
    }
  });
  it('retains old evidence without carrying a year or term across the transition', async () => {
    const read = vi.fn((_ctx: unknown, issue: { year: number }) =>
      Promise.resolve(fixture(issue.year !== 2026)),
    );
    const bucket = createMemoryBucket();
    const context = (date: string) =>
      fixtureContext({ bucket, now: new Date(date), fetcher: NO_FETCHER, runId: 'nh-' + date });
    const base: StageModule = {
      id: 's01-base',
      milestone: 2,
      blockingChecks: [],
      states: () => Promise.resolve(['NH']),
      run: () =>
        Promise.resolve({
          files: [],
          checks: [],
          datasets: {
            'census-gus': {
              edition: '2026',
              downloaded_on: '2026-10-01',
              source_url: 'https://example.test/list.zip',
            },
          },
        }),
    };
    const start = context('2026-10-01');
    await runStage(base, start, ['NH'], { dryRun: false });
    await writeDatasetRows(
      start,
      { dataset: 'census-gus', edition: '2026', file: 'parsed.ndjson.gz' },
      listing,
    );
    const stage = makeS03Pay({
      registers: nhSurveys.map((issue) => ({
        register: nhRegister(issue, read),
        sourceIds: [issue.id],
      })),
      statutesDir: dataDir() + '/no-statutes',
      dataDir: dataDir(),
      sources: () =>
        Promise.resolve([
          ...nhSurveys.map((issue) => ({
            id: issue.id,
            forbidden: false,
            adapter: undefined,
            link_only: undefined,
          })),
        ]),
    });
    async function run(date: string, state = 'NH', fetch = true) {
      const ctx = context(date);
      if (fetch) await stage.fetchRegisters(ctx);
      expect((await runStage(stage, ctx, [state], { dryRun: false })).exitCode).toBe(0);
      return (
        (await loadStageRows(ctx, 's03-pay', state, PAY_FILES.register, PayRegisterRowSchema)) ?? []
      );
    }
    await run('2026-11-01', 'ME');
    await run('2026-11-02', 'NH', false);
    expect(read).not.toHaveBeenCalled();
    const rows = await run('2026-11-03');
    expect(rows).toHaveLength(41);
    expect(await run('2026-11-04')).toEqual(rows);
    expect(read).toHaveBeenCalledTimes(1);
    read.mockResolvedValueOnce('broken');
    expect(await run('2026-12-19')).toEqual(rows);
    expect(stage.countsOf('NH')?.['register_failed:' + nhSurveys[0].id]).toBe(1);
    expect(await run('2027-01-05')).toHaveLength(41);
    expect(read).toHaveBeenCalledTimes(3);
    expect(await run('2027-01-06')).toHaveLength(82);
    const all = await run('2028-01-01');
    expect(all).toHaveLength(123);
    expect(await run('2029-01-01')).toEqual(all);
    const office = {
      source_key: 'example',
      state: 'NH',
      census_active: true,
      template_key: 'register-of-deeds',
      jurisdiction_key: 'census:990001',
      jurisdiction_kind: 'county',
      unit_name: 'Belknap County',
      special_district_function: null,
      population: null,
      office_type_id: 'county-row-other',
      title: 'Belknap County Register of Deeds',
      placeholder: false,
      body_size: 1,
    };
    const join = (date: string, change: Partial<typeof office> = {}) =>
      officePay({
        office: { ...office, ...change },
        inputs: { register: all, statute: [] },
        template: [],
        county: null,
        now: new Date(date),
      });
    for (const [date, cents] of [
      ['2026-12-31', 6100000],
      ['2027-01-01', 6100000],
      ['2027-01-05', 6100000],
      ['2027-01-06', 6211773],
      ['2027-12-31', 6211773],
      ['2028-01-01', 6217900],
      ['2029-01-01', null],
    ] as const)
      expect(join(date).columns.pay_annual_cents, date).toBe(cents);
    const current = join('2027-01-06').meta['pay_annual_cents'];
    expect(current?.source_url).toBe(NH_NEXT);
    expect(current?.quote).toContain(
      '2027 salary, Belknap County, Register of Deeds: reported annual salary $62,117.73',
    );
    expect(cachedPayInForce(current, '2027-01-05', 6211773)).toBe(false);
    expect(cachedPayInForce(current, '2027-01-06', 6211773)).toBe(true);
    expect(cachedPayInForce(current, '2028-01-01', 6211773)).toBe(false);
    expect(payForRules(6211773, NH_NEXT)).toBeNull();
    expect(join('2029-01-01').years.map((r) => r.year)).toEqual([2026, 2027, 2028]);
    for (const bad of [
      { state: 'ME' },
      { placeholder: true },
      { census_active: false },
      { title: 'Belknap County Register of Probate' },
      { template_key: 'register-of-probate' },
      { unit_name: 'Carroll County', title: 'Carroll County Register of Deeds' },
    ])
      expect(join('2026-12-31', bad).years).toHaveLength(0);
    const board = {
      body_size: 3,
      template_key: 'hillsborough-commissioners',
      office_type_id: 'county-commission',
      jurisdiction_key: 'census:990006',
      unit_name: 'Hillsborough County',
      title: 'Hillsborough County Commissioner, District 2',
    };
    expect(join('2026-12-31', board).columns.pay_annual_cents).toBe(520000);
    for (const change of [
      { body_size: 5 },
      { title: 'Hillsborough County Commissioner, District 4' },
      { template_key: 'county-commission' },
    ])
      expect(join('2026-12-31', { ...board, ...change }).years).toHaveLength(0);
    const example = rows.find(
      (r) => r.jurisdiction_key === office.jurisdiction_key && r.position === 'Register of Deeds',
    );
    expect(example && nhOffice({ ...example, year: 2027 }, office)).toBe(false);
  });
});
