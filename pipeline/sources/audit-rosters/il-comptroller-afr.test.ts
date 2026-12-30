import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  IL_COMPTROLLER_AFR_KEY,
  IL_COMPTROLLER_WAREHOUSE_URL,
  SOURCE_IDS,
  classifyIlAfrTitle,
  classifyIlUnitKind,
  parseIlComptrollerAfrCsv,
  parseIlComptrollerAfrHtml,
  parseIlComptrollerAfrJson,
  readIlComptrollerAfr,
} from './il-comptroller-afr.ts';

function mockStreamCtx(body: string, url = IL_COMPTROLLER_WAREHOUSE_URL): RunContext {
  const bytes = Buffer.from(body, 'utf8');
  return {
    today: '2026-12-30',
    now: new Date('2026-12-30T12:00:00Z'),
    fetcher: {
      stream: async (
        req: { readonly transientStream?: boolean },
        consume: (body: AsyncIterable<Uint8Array>) => Promise<unknown>,
      ) => {
        expect(req.transientStream).toBe(true);
        await consume(Readable.from([bytes]));
        return { kind: 'streamed', status: 200, finalUrl: url, aborted: false };
      },
    },
  } as unknown as RunContext;
}

describe('Illinois Comptroller Local Government Warehouse AFR reader', () => {
  it('declares its source id and classifies Illinois local unit kinds and elected vs staff titles', () => {
    expect(SOURCE_IDS).toEqual(['il-comptroller-afr']);
    expect(classifyIlUnitKind('Prairie Grove Fire Protection District')).toBe('special_district');
    expect(classifyIlUnitKind('Salt Creek Drainage District')).toBe('special_district');
    expect(classifyIlUnitKind('Oakridge Park District')).toBe('special_district');
    expect(classifyIlUnitKind('Maple Township', 'Township')).toBe('township');
    expect(classifyIlUnitKind('Village of Brookside', 'Village')).toBe('village');

    expect(classifyIlAfrTitle('Township Supervisor', 'township')?.officeTitle).toBe('Supervisor');
    expect(classifyIlAfrTitle('Fire District Trustee', 'special_district')?.officeTitle).toBe(
      'Trustee',
    );
    expect(classifyIlAfrTitle('CPA Report Preparer', 'township')).toBeNull();
    expect(classifyIlAfrTitle('Village Attorney', 'village')).toBeNull();
    expect(classifyIlAfrTitle('Bookkeeper', 'special_district')).toBeNull();
    expect(classifyIlAfrTitle('Fire Chief', 'special_district')).toBeNull();
  });

  it('parses Warehouse CSV rosters, strips contact PII, excludes hired CPAs/preparers, and extracts budgets', () => {
    const csv = [
      'UnitName,UnitType,County,Code,OfficerName,OfficerTitle,FiscalYear,TotalRevenue,TotalExpenditure,Compensation,Website,Email,Phone,Address',
      'Maple Township,Township,Sangamon,084/015/01,Avery Sample,Township Supervisor,2026,$410000,$385000,$42000,https://mapletwp.il.gov,clerk@example.invalid,217-555-0101,100 Main St',
      'Maple Township,Township,Sangamon,084/015/01,Jordan Example,Township Trustee,2026,$410000,$385000,$42000,https://mapletwp.il.gov,trustee@example.invalid,217-555-0102,200 Oak Ave',
      'Maple Township,Township,Sangamon,084/015/01,Casey Preparer,CPA Report Preparer,2026,$410000,$385000,$42000,https://mapletwp.il.gov,cpa@example.invalid,217-555-0103,300 Elm Rd',
      'Maple Township,Township,Sangamon,084/015/01,Midwest Audit Firm LLC,Trustee,2026,$410000,$385000,$42000,https://mapletwp.il.gov,,,',
      'Prairie Fire Protection District,Fire Protection District,McLean,057/102/08,Morgan Fixture,Board President,2026,$220000,$198000,$15000,https://prairiefire.il.gov,chief@example.invalid,309-555-0111,PO Box 100 Sample',
      'Prairie Fire Protection District,Fire Protection District,McLean,057/102/08,Riley Counsel,District Attorney,2026,$220000,$198000,$15000,https://prairiefire.il.gov,,,',
      'Salt Creek Drainage District,Drainage District,Champaign,010/204/05,Vacant,Commissioner,2026,$85000,$74000,$6000,,,,',
    ].join('\n');

    const parsed = parseIlComptrollerAfrCsv(csv, { readOn: '2026-12-30' });
    expect(parsed.rows).toHaveLength(4);
    expect(parsed.excludedStaffCount).toBe(2);
    expect(
      parsed.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full ?? 'VACANT']),
    ).toEqual([
      ['Maple Township', 'Supervisor', 'Avery Sample'],
      ['Maple Township', 'Township Trustee', 'Jordan Example'],
      ['Prairie Fire Protection District', 'Trustee', 'Morgan Fixture'],
      ['Salt Creek Drainage District', 'Commissioner', 'VACANT'],
    ]);
    expect(parsed.rows[3]?.vacant).toBe(true);
    expect(parsed.budgets).toHaveLength(3);
    expect(parsed.budgets[0]).toMatchObject({
      unitName: 'Maple Township',
      fiscalYear: 2026,
      totalRevenue: 410000,
      totalExpenditure: 385000,
      compensationTotal: 42000,
      unitSite: 'https://mapletwp.il.gov',
    });
    const serialized = JSON.stringify(parsed);
    expect(serialized).not.toContain('example.invalid');
    expect(serialized).not.toContain('555-0101');
    expect(serialized).not.toContain('100 Main St');
    expect(serialized).not.toContain('PO Box 100 Sample');
    expect(JSON.stringify(parsed.rows)).not.toContain('Midwest Audit Firm');
  });

  it('parses Warehouse JSON and HTML rosters cleanly via readIlComptrollerAfr', async () => {
    const json = JSON.stringify({
      units: [
        {
          unit_name: 'Cedar Park District',
          unit_type: 'Park District',
          county: 'DuPage',
          fiscal_year: 2026,
          total_expenditure: 920000,
          website: 'https://cedarparks.il.gov',
          email: 'office@example.invalid',
          officers: [
            { name: 'Taylor Demo', title: 'Commissioner', phone: '630-555-0144' },
            { name: 'Quinn Staff', title: 'Executive Director' },
          ],
        },
      ],
    });

    const jsonParsed = parseIlComptrollerAfrJson(json, { readOn: '2026-12-30' });
    expect(jsonParsed.rows).toHaveLength(1);
    expect(jsonParsed.rows[0]?.holder?.full).toBe('Taylor Demo');
    expect(jsonParsed.excludedStaffCount).toBe(1);

    const html = `
      <table>
        <thead><tr><th>Unit</th><th>Type</th><th>County</th><th>Officer</th><th>Title</th><th>Email</th></tr></thead>
        <tbody>
          <tr><td>Pine Cemetery District</td><td>Cemetery District</td><td>Knox</td><td>Dana Testperson</td><td>Trustee</td><td>pine@example.invalid</td></tr>
          <tr><td>Pine Cemetery District</td><td>Cemetery District</td><td>Knox</td><td>Alex Helper</td><td>Accountant</td><td>acct@example.invalid</td></tr>
        </tbody>
      </table>`;
    const htmlParsed = parseIlComptrollerAfrHtml(html, { readOn: '2026-12-30' });
    expect(htmlParsed.rows).toHaveLength(1);
    expect(htmlParsed.rows[0]?.unit.kind).toBe('special_district');
    expect(JSON.stringify(htmlParsed)).not.toContain('example.invalid');

    const read = await readIlComptrollerAfr(mockStreamCtx(json));
    expect(read.kind).toBe('ok');
    if (read.kind === 'ok') {
      expect(read.directory).toBe(IL_COMPTROLLER_AFR_KEY);
      expect(read.rows).toHaveLength(1);
    }
  });
});
