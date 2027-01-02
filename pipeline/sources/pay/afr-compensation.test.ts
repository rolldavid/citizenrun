import { Readable } from 'node:stream';
import { looksPersonal } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { isReadSource, loadSources } from '../../lib/data-files.ts';
import type { FetchRequest, Fetcher, StreamResult } from '../../lib/fetch/types.ts';
import { groupRegister } from '../../pay/group.ts';
import { buildUnitIndex, matchUnit } from '../../pay/units.ts';
import { officePay } from '../../stages/expand/pay.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  AFR_PAY_REGISTER_ENTRIES,
  AFR_PAY_STATE_CONFIGS,
  afrPayToRegisterRecords,
  ilAfrPayRegister,
  parseAfrCompensationCsv,
  parseAfrCompensationDocument,
  parseAfrCompensationHtml,
  parseAfrCompensationJson,
} from './afr-compensation.ts';
import { PAY_REGISTER_ENTRIES } from './index.ts';

const NOW = new Date('2026-12-31T12:00:00.000Z');

describe('state AFR elected-official compensation promotion into s03-pay', () => {
  it('registers all 5 state AFR pay registers (IL, MI, MN, NY, OH) in PAY_REGISTER_ENTRIES as readable sources with valid title maps', async () => {
    const sources = await loadSources();
    const expectedIds = ['afr-pay-il', 'afr-pay-mi', 'afr-pay-mn', 'afr-pay-ny', 'afr-pay-oh'];
    expect(AFR_PAY_REGISTER_ENTRIES.map((e) => e.register.id)).toEqual(expectedIds);

    for (const id of expectedIds) {
      const entry = PAY_REGISTER_ENTRIES.find((item) => item.register.id === id);
      expect(entry, id).toBeDefined();
      if (entry === undefined) continue;
      const readable = entry.sourceIds.some((sourceId) => {
        const row = sources.find((s) => s.id === sourceId);
        return row !== undefined && isReadSource(row);
      });
      expect(readable, `${id} backed by readable data/sources.yaml entry`).toBe(true);
      const map = await entry.register.titleMap?.();
      expect((map ?? []).length, `${id} title map`).toBeGreaterThanOrEqual(20);
    }
  });

  it('parses per-office elected pay from CSV across IL/OH/MN while rejecting CPAs, staff, aggregate payroll columns, hourly rates, proposed drafts, and stripping all PII', () => {
    const ilCsv = [
      'Unit Name,Unit Type,County,Fiscal Year,Officer Name,Officer Email,Officer Phone,Officer Title,Officer Salary,Total Payroll,Health Insurance,Retirement Contribution,Budget Status',
      'Oakwood Township,Township,Vermilion County,2026,Jordan Sample,jordan@example.gov,555-0100,Township Supervisor,$18500,$950000,$4200,$1800,Adopted',
      'Oakwood Township,Township,Vermilion County,2026,Casey Placeholder,casey@example.gov,555-0101,Township Trustee,$3600,$950000,$0,$0,Adopted',
      'Oakwood Township,Township,Vermilion County,2026,Taylor Firm,cpa@firm.com,555-0102,Report Preparer CPA,$75000,$950000,$0,$0,Adopted',
      'Oakwood Township,Township,Vermilion County,2026,Morgan Staff,staff@example.gov,555-0103,Village Manager,$120000,$950000,$0,$0,Adopted',
      'Oakwood Township,Township,Vermilion County,2026,Riley Draft,draft@example.gov,555-0104,Township Clerk,$9000,$950000,$0,$0,Proposed draft budget',
      'Oakwood Township,Township,Vermilion County,2026,Avery Hourly,hr@example.gov,555-0105,Highway Commissioner,$28.50 per hour,$950000,$0,$0,Adopted',
      'Oakwood Township,Township,Vermilion County,2026,Blake Huge,huge@example.gov,555-0106,Assessor,$1250000,$950000,$0,$0,Adopted',
    ].join('\n');

    const parsed = parseAfrCompensationCsv('IL', ilCsv, {
      sourceUrl: 'https://warehouse.illinoiscomptroller.gov/exports/fy2026.csv',
    });

    expect(parsed.records).toHaveLength(2);
    expect(parsed.skippedStaff).toBe(2);
    expect(parsed.skippedProposed).toBe(1);
    expect(parsed.skippedNonAnnualPeriod).toBe(1);
    expect(parsed.skippedAggregateOrImplausible).toBe(1);

    const [sup, trustee] = parsed.records;
    expect(sup).toMatchObject({
      state: 'IL',
      year: 2026,
      unitName: 'Oakwood Township',
      unitKind: 'township',
      county: 'Vermilion',
      position: 'Supervisor',
      rate: { kind: 'salary', amount_cents: 1_850_000, period: 'year' },
      healthCents: 420_000,
      retirementCents: 180_000,
      sourceUrl: 'https://warehouse.illinoiscomptroller.gov/exports/fy2026.csv',
    });
    expect(trustee).toMatchObject({
      position: 'Township Trustee',
      rate: { kind: 'salary', amount_cents: 360_000, period: 'year' },
      healthCents: 0,
      retirementCents: 0,
    });

    // Strict zero-PII check (D-084, D-116): no person names, emails, or phones anywhere in output.
    const serialized = JSON.stringify(parsed.records);
    expect(serialized).not.toContain('Jordan');
    expect(serialized).not.toContain('Casey');
    expect(serialized).not.toContain('example.gov');
    expect(serialized).not.toContain('555-0100');
    for (const rec of parsed.records) {
      expect(looksPersonal(rec.position)).toBe(false);
    }

    // Aggregate-only payroll CSV with no per-office pay column yields zero records.
    const aggregateOnlyCsv = [
      'Unit Name,Unit Type,County,Fiscal Year,Officer Title,Total Payroll',
      'Oakwood Township,Township,Vermilion County,2026,Township Supervisor,$950000',
    ].join('\n');
    expect(parseAfrCompensationCsv('IL', aggregateOnlyCsv).records).toEqual([]);
  });

  it('parses nested JSON and HTML AFR tables for MI, MN, NY, and OH', () => {
    const nyJson = JSON.stringify({
      units: [
        {
          unit_name: 'Town of Dryden',
          unit_type: 'Town',
          county: 'Tompkins County',
          fiscal_year: 2026,
          officers: [
            {
              full_name: 'Pat Placeholder',
              title: 'Town Supervisor',
              annual_salary: 62500,
            },
            {
              full_name: 'Alex Placeholder',
              title: 'Town Council Member',
              stipend: 9400,
            },
            {
              full_name: 'Sam Preparer',
              title: 'AUD Contact',
              annual_salary: 80000,
            },
          ],
        },
      ],
    });

    const nyParsed = parseAfrCompensationJson('NY', nyJson, {
      sourceUrl: 'https://www.osc.ny.gov/local-government/data/fy2026.json',
    });
    expect(nyParsed.records).toHaveLength(2);
    expect(nyParsed.records[0]).toMatchObject({
      state: 'NY',
      unitKind: 'township',
      county: 'Tompkins',
      position: 'Town Supervisor',
      rate: { kind: 'salary', amount_cents: 6_250_000, period: 'year' },
    });
    expect(nyParsed.records[1]).toMatchObject({
      position: 'Town Council Member',
      rate: { kind: 'stipend', amount_cents: 940_000, period: 'year' },
    });
    expect(JSON.stringify(nyParsed.records)).not.toContain('Placeholder');

    const ohHtml = `<!doctype html><html><body>
      <h2>FY 2026 Local Government Report</h2>
      <table>
        <thead><tr><th>Entity</th><th>Type</th><th>County</th><th>Officer Title</th><th>Compensation</th></tr></thead>
        <tbody>
          <tr><td>Liberty Township</td><td>Township</td><td>Delaware</td><td>Township Trustee</td><td>$125 per meeting</td></tr>
          <tr><td>Liberty Township</td><td>Township</td><td>Delaware</td><td>Township Fiscal Officer</td><td>$24,500</td></tr>
          <tr><td>Liberty Township</td><td>Township</td><td>Delaware</td><td>Independent Public Accountant</td><td>$55,000</td></tr>
        </tbody>
      </table>
    </body></html>`;
    const ohParsed = parseAfrCompensationHtml('OH', ohHtml, {
      sourceUrl: 'https://www.ohioauditor.gov/financialreporting/fy2026.html',
    });
    expect(ohParsed.records).toHaveLength(2);
    expect(ohParsed.records[0]).toMatchObject({
      state: 'OH',
      unitKind: 'township',
      position: 'Township Trustee',
      rate: { kind: 'per_meeting', amount_cents: 12_500, period: 'meeting' },
    });

    const miCsv = [
      'Unit Name,Unit Type,County,Year,Officer Title,Annual Salary',
      'City of Saline,City,Washtenaw,2026,Mayor,$8,500',
      'City of Saline,City,Washtenaw,2026,Council Member,$4,200',
    ].join('\n');
    const miParsed = parseAfrCompensationDocument('MI', miCsv);
    expect(miParsed.records).toHaveLength(2);
    expect(miParsed.records[0]?.unitKind).toBe('city');

    const mnCsv = [
      'Unit Name,Unit Type,County,Year,Officer Title,Compensation,Pay Period',
      'Afton Town,Town,Washington,2026,Town Supervisor,$3,200,annual',
    ].join('\n');
    const mnParsed = parseAfrCompensationDocument('MN', mnCsv);
    expect(mnParsed.records).toHaveLength(1);
    expect(mnParsed.records[0]?.unitKind).toBe('township');
  });

  it('fetches, stores zero-PII records, groups via s03-pay, and joins through s04-expand with valid FieldMetaRow proof', async () => {
    const csv = [
      'Unit Name,Unit Type,County,Fiscal Year,Officer Name,Officer Title,Officer Salary,Health Insurance,Retirement Contribution',
      'Oakwood Township,Township,Vermilion,2026,Jordan Sample,Township Supervisor,$21,000,$3,600,$1,500',
    ].join('\n');

    const bucket = createMemoryBucket();
    const baseFetcher = fakeFetcher(bucket, {
      [AFR_PAY_STATE_CONFIGS.IL.defaultUrl]: { body: csv, contentType: 'text/csv' },
    });
    const fetcher: Fetcher = {
      ...baseFetcher,
      fetch: (req) => baseFetcher.fetch(req),
      async stream(req: FetchRequest, consumer): Promise<StreamResult> {
        const buf = Buffer.from(csv, 'utf8');
        const outcome = await consumer(Readable.from([buf]), {
          status: 200,
          contentType: 'text/csv',
          etag: null,
          lastModified: null,
          contentRange: null,
          contentLength: buf.length,
        });
        return {
          kind: 'streamed',
          status: 200,
          finalUrl: req.url,
          bytes: buf.length,
          aborted: outcome === 'abort',
        };
      },
    };
    const ctx = fixtureContext({ fetcher, bucket, now: NOW });

    const edition = await ilAfrPayRegister.fetch(ctx);
    expect(edition).not.toBeNull();
    expect(edition?.downloaded_on).toBe('2026-12-31');

    const records = [];
    for await (const rec of ilAfrPayRegister.rows(ctx, 'IL', buildUnitIndex([], 'IL'))) {
      records.push(rec);
    }
    expect(records).toHaveLength(1);
    expect(JSON.stringify(records)).not.toContain('Jordan');

    const units = buildUnitIndex(
      [
        {
          tab: 'General Purpose',
          pid6: '140000',
          unit_name: 'Vermilion County',
          unit_type: '1 - COUNTY',
          title: null,
          city: null,
          state: 'IL',
          zip: null,
          web_address: null,
          political_code_description: null,
          population: 74000,
          population_source_year: 2020,
          fips_state: '17',
          fips_county: '183',
          fips_place: null,
          county_area_name: 'Vermilion',
          active: true,
          function_name: null,
          school_enrollment: null,
          enrollment_year: null,
          school_level_description: null,
          parent_pid6: null,
          parent_unit_name: null,
        },
        {
          tab: 'General Purpose',
          pid6: '140001',
          unit_name: 'Oakwood township',
          unit_type: '3 - TOWNSHIP',
          title: null,
          city: null,
          state: 'IL',
          zip: null,
          web_address: null,
          political_code_description: null,
          population: 2400,
          population_source_year: 2020,
          fips_state: '17',
          fips_county: '183',
          fips_place: null,
          county_area_name: 'Vermilion',
          active: true,
          function_name: null,
          school_enrollment: null,
          enrollment_year: null,
          school_level_description: null,
          parent_pid6: null,
          parent_unit_name: null,
        },
      ],
      'IL',
    );
    const firstRecord = records[0];
    expect(firstRecord).toBeDefined();
    if (firstRecord === undefined) throw new Error('expected first AFR pay record');
    const matchedUnit = matchUnit(
      units,
      firstRecord.unit as Exclude<
        (typeof firstRecord)['unit'],
        { pid6: string } | { state: string }
      >,
    );
    expect(typeof matchedUnit).toBe('object');
    const titleMap = (await ilAfrPayRegister.titleMap?.()) ?? [];
    const grouped = groupRegister(
      afrPayToRegisterRecords([
        {
          state: 'IL',
          year: 2026,
          unitName: 'Oakwood Township',
          unitKind: 'township',
          county: 'Vermilion',
          position: 'Supervisor',
          rate: { kind: 'salary', amount_cents: 2_100_000, period: 'year' },
          paidCents: null,
          annualObserved: true,
          healthCents: 360_000,
          retirementCents: 150_000,
          sourceUrl: AFR_PAY_STATE_CONFIGS.IL.defaultUrl,
        },
      ]).map((r) => ({
        year: r.year,
        jurisdiction_key: (matchedUnit as { key: string }).key,
        position: r.position,
        ...(r.annual_observed === true ? { annual_observed: true } : {}),
        rate: r.rate,
        paid_cents: r.paid_cents,
        health_cents: r.health_cents,
        retirement_cents: r.retirement_cents,
        source_url: r.source_url,
      })),
      titleMap,
      new Map(),
      { register: 'afr-pay-il', checkedAt: NOW.toISOString() },
    );

    expect(grouped.rows).toHaveLength(1);
    const joined = officePay({
      office: {
        state: 'IL',
        source_key: 'il-oakwood-twp-sup',
        jurisdiction_key: 'census:140001',
        jurisdiction_kind: 'township',
        special_district_function: null,
        unit_name: 'Oakwood township',
        population: 2400,
        office_type_id: 'township-board',
        title: 'Oakwood Township Supervisor',
        placeholder: false,
      },
      template: [],
      county: null,
      inputs: { register: grouped.rows, statute: [], authorityRules: [] },
      now: NOW,
    });

    expect(joined.columns.pay_kind).toBe('salary');
    expect(joined.columns.pay_annual_cents).toBe(2_100_000);
    expect(joined.columns.benefits).toEqual(['health', 'retirement']);
    expect(joined.meta['pay_annual_cents']?.source_url).toBe(AFR_PAY_STATE_CONFIGS.IL.defaultUrl);
    expect(joined.meta['pay_annual_cents']?.quote).toContain('$21,000');
  });
});
