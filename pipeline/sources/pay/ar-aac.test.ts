import { describe, expect, it, vi } from 'vitest';
import { dataDir } from '../../lib/paths.ts';
import { NO_FETCHER, runStage, type StageModule } from '../../lib/runner.ts';
import { cachedPayInForce, payForRules } from '../../pay/appropriations.ts';
import { AR_REGISTER, AR_URL } from '../../pay/arkansas-county.ts';
import { PAY_FILES, PayRegisterRowSchema } from '../../pay/schema.ts';
import { buildUnitIndex } from '../../pay/units.ts';
import { officePay } from '../../stages/expand/pay.ts';
import { makeS03Pay } from '../../stages/s03-pay.ts';
import { loadStageRows } from '../../stages/shared/stage-io.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import type { ParsedListingRow } from '../census-gus.ts';
import { writeDatasetRows } from '../dataset.ts';
import { arCounties } from '../state-local-rosters/ar.ts';
import { arkansasRecords, arkansasRegister, SOURCE_IDS } from './ar-aac.ts';

const listing: ParsedListingRow[] = arCounties.map((c, i) => ({
  tab: 'General Purpose',
  pid6: String(990001 + i),
  state: 'AR',
  unit_name: c.county,
  unit_type: '1 - COUNTY',
  title: null,
  city: null,
  zip: null,
  web_address: null,
  political_code_description: null,
  population: null,
  population_source_year: null,
  fips_state: '05',
  fips_county: c.fips.slice(2),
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
const units = buildUnitIndex(listing, 'AR');

function report() {
  const pages = Array.from({ length: 146 }, (_, i) => {
    const county = arCounties[i]?.name.toUpperCase() ?? '';
    const heading =
      county === 'WHITE'
        ? 'WHITE –Class - 6'
        : county === 'JACKSON'
          ? 'JACKSON Class 2'
          : county + ' – Class 1';
    const content = county
      ? [
          heading,
          'County Judge ½ 40,000',
          'County Judge ½ 40,000',
          'County Clerk / Circuit Clerk 80,000',
          'Quorum Court',
          'Justice of Peace per diem 9@ 450',
          'Sheriff’s Department',
          'Sheriff 80,000',
          'Deputy Sheriff 3@ 42,500',
          'Tax Assessor 65,000',
          'Assessor 5% 3,250',
          'Coroner Vacant 12,500',
          'Treasurer Automation Fund',
          'Treasurer 73,500',
          'Deputy Treasurer 46,000',
          'Appropriation Overtime 50,000',
        ]
      : ['Other Department'];
    return ['2026 Arkansas County Employees Salary Survey', String(i + 1), ...content].join('\n');
  });
  return [
    'Association of Arkansas Counties\nCOUNTY GOVERNMENT\nSALARY SURVEY\n2026',
    ...pages,
  ].join('\f');
}
describe('Arkansas county survey', () => {
  it('requests only the reviewed bulk dataset, with no fallback on refusal or changed bytes', async () => {
    for (const answer of [
      { kind: 'disallowed', reason: 'blocked_host' },
      { kind: 'disallowed', reason: 'local_only' },
      { kind: 'error', status: 403, reason: 'network' },
      { body: '%PDF-revised', contentType: 'application/pdf' },
      { body: 'not a report', contentType: 'text/html' },
    ] as const) {
      const bucket = createMemoryBucket();
      const fetcher = fakeFetcher(bucket, { [AR_URL]: answer });
      const ctx = fixtureContext({ bucket, fetcher, now: new Date('2026-12-21T00:00:00Z') });
      const reader = arkansasRegister();
      await expect(reader.fetch(ctx)).rejects.toThrow(
        'Arkansas salary report could not be verified',
      );
      expect(fetcher.requests).toEqual([
        { url: AR_URL, class: 'dataset', state: 'AR', maxBytes: 2_000_000 },
      ]);
      expect(() => reader.rows(ctx, 'AR', units)).toThrow(
        'Arkansas salary report could not be verified',
      );
    }
  });

  it('verifies each county and FIPS, rejecting partial reports, dual offices and apportioned compensation', () => {
    const text = report();
    const rows = arkansasRecords(text, units);
    expect(rows).toHaveLength(225);
    expect(rows.filter((r) => r.rate?.period === 'year')).toHaveLength(150);
    expect([...new Set(rows.map((r) => r.position))]).toEqual([
      'Sheriff',
      'Treasurer',
      'Justice of Peace per diem (9 members)',
    ]);
    expect(rows[0]).toMatchObject({
      rate: { amount_cents: 8_000_000, kind: 'salary', period: 'year' },
      source_url: AR_URL,
      paid_cents: null,
      year: 2026,
    });
    for (const change of [
      'Sheriff 40,000\nSheriff 40,000',
      'Sheriff 80,000\nSheriff Stipend 1,000',
      'Sheriff 80,000\nTax Collector / Sheriff ½ 25,000',
      'Sheriff 80,000\nSheriff Vacant',
      'Sheriff (vacant) 80,000',
      'Sheriff 80,000 per diem',
    ]) {
      expect(
        arkansasRecords(text.replace('Sheriff 80,000', change), units).filter(
          (r) => r.rate?.period === 'year',
        ),
      ).toHaveLength(149);
    }
    for (const bad of [
      text.replace('2026', '2027'),
      text.replace('WHITE –Class - 6', 'STONE –Class - 6'),
      text.replace('JACKSON Class 2', ''),
      text.split('\f').slice(0, -1).join('\f'),
    ])
      expect(() => arkansasRecords(bad, units)).toThrow();
    expect(() => arkansasRecords(text, buildUnitIndex(listing.slice(1), 'AR'))).toThrow();
    expect(() =>
      arkansasRecords(
        text,
        buildUnitIndex(
          listing.map((r, i) => (i === 0 ? { ...r, fips_county: '099' } : r)),
          'AR',
        ),
      ),
    ).toThrow();
  });
  it('accepts only an explicit daily quorum court rate with one complete headcount', () => {
    const text = report();
    const sample = 'Justice of Peace per diem 9@ 450';
    const read = (line: string) =>
      arkansasRecords(text.replace(sample, line), units).filter((r) => r.rate?.period === 'day');
    for (const line of [
      sample + ' annually',
      sample + ' plus expenses',
      sample + ' - vacant',
      sample + '\nCommittee Meetings per diem@ 225',
      sample + '\nJP-Budget Chair 500',
      sample + '\nSpecial Meetings 250',
      sample + '\n' + sample,
      'Justice of Peace monthly 9@ 450',
      'Justice of Peace 9@ 450',
      'Justice of Peace per diem 3@ 450',
      'Justice of Peace per diem 9@ 2,862',
      'Justice of Peace per diem 9@ 18,991',
      'Justice of Peace per diem 9@ 0',
      'Quorum Court Clerk 12,000\n' + sample,
    ])
      expect(read(line), line).toHaveLength(74);
    const alternate = read('Justice of Peace 13@ per diem 1,010');
    expect(alternate).toHaveLength(75);
    expect(alternate[0]).toMatchObject({
      position: 'Justice of Peace per diem (13 members)',
      rate: { kind: 'stipend', period: 'day', amount_cents: 101000 },
      paid_cents: null,
    });
  });

  it('loads only the correct state, keeps proof on failure, and carries 2026 pay forward into 2027', async () => {
    const read = vi.fn(() => Promise.resolve(report()));
    const register = arkansasRegister(read);
    expect(SOURCE_IDS).toEqual([register.id]);
    const bucket = createMemoryBucket();
    const context = (date: string) =>
      fixtureContext({ bucket, now: new Date(date), fetcher: NO_FETCHER, runId: 'ar-' + date });
    const base: StageModule = {
      id: 's01-base',
      milestone: 2,
      blockingChecks: [],
      states: () => Promise.resolve(['AR']),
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
    await runStage(base, start, ['AR'], { dryRun: false });
    await writeDatasetRows(
      start,
      { dataset: 'census-gus', edition: '2026', file: 'parsed.ndjson.gz' },
      listing,
    );
    const stage = makeS03Pay({
      registers: [{ register, sourceIds: SOURCE_IDS }],
      statutesDir: dataDir() + '/no-statutes',
      dataDir: dataDir(),
      sources: () =>
        Promise.resolve([
          { id: AR_REGISTER, forbidden: false, adapter: undefined, link_only: undefined },
        ]),
    });
    async function run(date: string, state = 'AR', fetch = true) {
      const ctx = context(date);
      if (fetch) await stage.fetchRegisters(ctx);
      expect((await runStage(stage, ctx, [state], { dryRun: false })).exitCode).toBe(0);
      return (
        (await loadStageRows(ctx, 's03-pay', state, PAY_FILES.register, PayRegisterRowSchema)) ?? []
      );
    }
    await run('2026-10-03', 'AZ');
    await run('2026-10-04', 'AR', false);
    expect(read).not.toHaveBeenCalled();
    const rows = await run('2026-10-05');
    expect(rows).toHaveLength(225);
    expect(rows.filter((r) => r.pay?.period === 'year')).toHaveLength(150);
    expect(rows.filter((r) => r.pay?.period === 'day')).toHaveLength(75);
    expect(await run('2026-10-06')).toEqual(rows);
    expect(read).toHaveBeenCalledTimes(1);
    read.mockResolvedValueOnce('incomplete');
    expect(await run('2026-12-20')).toEqual(rows);
    expect(stage.countsOf('AR')?.['register_failed:' + AR_REGISTER]).toBe(1);
    expect(await run('2027-01-01')).toEqual(rows);
    expect(read).toHaveBeenCalledTimes(2);
    const office = {
      source_key: 'fixture',
      body_size: 9,
      template_key: 'sheriff',
      jurisdiction_key: 'census:990001',
      jurisdiction_kind: 'county',
      unit_name: 'Arkansas County',
      special_district_function: null,
      population: null,
      office_type_id: 'sheriff',
      title: 'Arkansas County Sheriff',
      placeholder: false,
    };
    const join = (date: string, change: Partial<typeof office> = {}) =>
      officePay({
        office: { ...office, ...change },
        inputs: { register: rows, statute: [] },
        template: [],
        county: null,
        now: new Date(date),
      });
    const jp = {
      office_type_id: 'county-commission',
      template_key: 'justices-of-the-peace-9',
      title: 'Arkansas County Justice of the Peace, District 9',
    };
    for (let seat = 1; seat <= 9; seat++) {
      const perDay = join('2026-12-31', {
        ...jp,
        title: 'Arkansas County Justice of the Peace, District ' + String(seat),
      });
      expect(perDay.columns).toMatchObject({
        pay_kind: 'stipend',
        pay_period: 'day',
        pay_amount_cents: 45000,
        pay_annual_cents: null,
      });
      expect(perDay.meta['pay_annual_cents']).toBeUndefined();
      expect(perDay.meta['pay_period']?.source_url).toBe(AR_URL);
      expect(perDay.meta['pay_period']?.quote).toContain(
        'Arkansas County, Quorum Court, Justice of Peace per diem (9 members): $450 per calendar day',
      );
      expect(cachedPayInForce(perDay.meta['pay_period'], '2025-12-31', null)).toBe(false);
      expect(cachedPayInForce(perDay.meta['pay_period'], '2027-01-01', null)).toBe(true);
    }
    const carriedJp = join('2027-01-01', jp);
    expect(carriedJp.columns).toMatchObject({
      pay_kind: 'stipend',
      pay_period: 'day',
      pay_amount_cents: 45000,
      pay_annual_cents: null,
    });
    expect(carriedJp.meta['pay_period']?.quote).toContain('2026 County Government Salary Survey');
    expect(carriedJp.years).toMatchObject([
      { year: 2026, period: 'day', amount_cents: 45000, basis: 'register' },
    ]);
    for (const change of [
      { body_size: 11 },
      { template_key: 'justices-of-the-peace-11' },
      { template_key: 'justices-of-the-peace-hempstead' },
      { placeholder: true },
      { title: 'Arkansas County Justice of the Peace, District 10' },
      { title: 'Arkansas County Justice of the Peace, District 09' },
      { title: 'Arkansas County Justice of the Peace, District 9 Chair' },
      { title: 'Ashley County Justice of the Peace, District 1' },
      { office_type_id: 'county-row-other' },
      { jurisdiction_kind: 'city' },
    ]) {
      const withheld = join('2026-12-31', { ...jp, ...change });
      expect(withheld.columns.pay_amount_cents).toBeNull();
      expect(withheld.years).toEqual([]);
    }
    const current = join('2026-12-31');
    expect(current.columns.pay_annual_cents).toBe(8_000_000);
    const proof = current.meta['pay_annual_cents'];
    expect(proof?.quote).toContain(
      '2026 County Government Salary Survey, Arkansas County, Sheriff',
    );
    expect(payForRules(8_000_000, proof?.source_url)).toBeNull();
    expect(cachedPayInForce(proof, '2025-12-31', 8_000_000)).toBe(false);
    expect(cachedPayInForce(proof, '2027-01-01', 8_000_000)).toBe(true);
    const carriedAnnual = join('2027-01-01');
    expect(carriedAnnual.columns.pay_annual_cents).toBe(8_000_000);
    expect(carriedAnnual.meta['pay_annual_cents']?.quote).toContain(
      '2026 County Government Salary Survey, Arkansas County, Sheriff',
    );
    expect(carriedAnnual.years).toMatchObject([
      { year: 2026, period: 'year', amount_cents: 8_000_000, basis: 'register' },
    ]);
    expect(join('2025-12-31').columns.pay_annual_cents).toBeNull();
    for (const change of [
      { template_key: 'other' },
      { placeholder: true },
      { title: 'Arkansas County Sheriff and Collector' },
      { office_type_id: 'county-row-other' },
      { jurisdiction_kind: 'city' },
    ]) {
      const no = join('2026-12-31', change);
      expect(no.columns.pay_annual_cents).toBeNull();
      expect(no.years).toEqual([]);
    }
  });
});
