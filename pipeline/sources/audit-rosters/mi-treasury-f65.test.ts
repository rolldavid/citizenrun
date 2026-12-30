import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  MI_TREASURY_F65_KEY,
  MI_TREASURY_F65_URL,
  SOURCE_IDS,
  classifyMiF65Title,
  classifyMiUnitKind,
  parseMiTreasuryF65Csv,
  parseMiTreasuryF65Html,
  parseMiTreasuryF65Json,
  readMiTreasuryF65,
} from './mi-treasury-f65.ts';

function mockStreamCtx(body: string, url = MI_TREASURY_F65_URL): RunContext {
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

describe('Michigan Treasury F-65 / Local Audit & Finance reader', () => {
  it('declares its source id and separates elected MI township/municipal officers from managers and F-65 preparers', () => {
    expect(SOURCE_IDS).toEqual(['mi-treasury-f65']);
    expect(classifyMiUnitKind('Pine Charter Township', 'Township')).toBe('township');
    expect(classifyMiUnitKind('Village of Lakeview', 'Village')).toBe('village');
    expect(classifyMiUnitKind('City of Cedarville', 'City')).toBe('city');

    expect(classifyMiF65Title('Supervisor', 'township')?.officeTitle).toBe('Supervisor');
    expect(classifyMiF65Title('Clerk', 'township')?.officeTitle).toBe('Township Clerk');
    expect(classifyMiF65Title('Treasurer', 'township')?.officeTitle).toBe('Township Treasurer');
    expect(classifyMiF65Title('Trustee', 'township')?.officeTitle).toBe('Township Trustee');
    expect(classifyMiF65Title('City Manager', 'city')).toBeNull();
    expect(classifyMiF65Title('Finance Director', 'city')).toBeNull();
    expect(classifyMiF65Title('F-65 Preparer', 'township')).toBeNull();
  });

  it('parses F-65 CSV rosters, strips private contact fields, and keeps official unit sites and budgets', () => {
    const csv = [
      'LocalUnit,UnitType,County,MuniCode,OfficialName,Title,FiscalYear,TotalRevenue,TotalExpenditure,Website,Email,Phone,Address',
      'Pine Charter Township,Township,Kent,411140,Avery Sample,Supervisor,2026,$1850000,$1720000,https://pinetwp.mi.gov,sup@example.invalid,616-555-0101,100 Pine Rd',
      'Pine Charter Township,Township,Kent,411140,Jordan Example,Clerk,2026,$1850000,$1720000,https://pinetwp.mi.gov,clerk@example.invalid,616-555-0102,100 Pine Rd',
      'Pine Charter Township,Township,Kent,411140,Casey Manager,Township Manager,2026,$1850000,$1720000,https://pinetwp.mi.gov,mgr@example.invalid,616-555-0103,100 Pine Rd',
      'Village of Lakeview,Village,Montcalm,593030,Morgan Fixture,Village President,2026,$640000,$610000,https://lakeview.mi.gov,pres@example.invalid,989-555-0104,PO Box 100 Sample',
      'Village of Lakeview,Village,Montcalm,593030,Riley CPA,CPA,2026,$640000,$610000,https://lakeview.mi.gov,,,',
    ].join('\n');

    const parsed = parseMiTreasuryF65Csv(csv, { readOn: '2026-12-30' });
    expect(parsed.rows).toHaveLength(3);
    expect(parsed.excludedStaffCount).toBe(2);
    expect(parsed.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full])).toEqual([
      ['Pine Charter Township', 'Supervisor', 'Avery Sample'],
      ['Pine Charter Township', 'Township Clerk', 'Jordan Example'],
      ['Village of Lakeview', 'Village President', 'Morgan Fixture'],
    ]);
    expect(parsed.budgets).toHaveLength(2);
    expect(JSON.stringify(parsed)).not.toContain('example.invalid');
    expect(JSON.stringify(parsed)).not.toContain('555-0101');
    expect(JSON.stringify(parsed)).not.toContain('PO Box 100 Sample');
  });

  it('parses Munetrix/Dashboard JSON and HTML tables via readMiTreasuryF65', async () => {
    const json = JSON.stringify({
      municipalities: [
        {
          municipality: 'City of Cedarville',
          unit_type: 'City',
          county: 'Ingham',
          fiscal_year: 2026,
          general_fund_expenditure: 3400000,
          officials: [
            { name: 'Taylor Demo', title: 'Mayor', phone: '517-555-0155' },
            { name: 'Quinn Staff', title: 'Finance Director' },
          ],
        },
      ],
    });
    expect(parseMiTreasuryF65Json(json, { readOn: '2026-12-30' }).rows).toHaveLength(1);

    const html = `
      <table>
        <tr><th>Local Unit</th><th>Type</th><th>County</th><th>Official</th><th>Title</th><th>Email</th></tr>
        <tr><td>Oak Township</td><td>Township</td><td>Barry</td><td>Dana Synthetic</td><td>Treasurer</td><td>oak@example.invalid</td></tr>
      </table>`;
    expect(parseMiTreasuryF65Html(html, { readOn: '2026-12-30' }).rows).toHaveLength(1);

    const read = await readMiTreasuryF65(mockStreamCtx(json));
    expect(read.kind).toBe('ok');
    if (read.kind === 'ok') {
      expect(read.directory).toBe(MI_TREASURY_F65_KEY);
      expect(read.rows).toHaveLength(1);
    }
  });
});
