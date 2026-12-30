import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  NY_OSC_LOCAL_DATA_URL,
  NY_OSC_LOCAL_OFFICIALS_KEY,
  SOURCE_IDS,
  classifyNyOscTitle,
  classifyNyUnitKind,
  parseNyOscLocalOfficialsCsv,
  parseNyOscLocalOfficialsHtml,
  parseNyOscLocalOfficialsJson,
  readNyOscLocalOfficials,
} from './ny-osc-local-officials.ts';

function mockStreamCtx(body: string, url = NY_OSC_LOCAL_DATA_URL): RunContext {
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

describe('New York State Comptroller (OSC) Local Government Data reader', () => {
  it('declares its source id and excludes appointed fiscal contacts/CFOs while keeping elected NY officers', () => {
    expect(SOURCE_IDS).toEqual(['ny-osc-local-officials']);
    expect(classifyNyUnitKind('Town of Meadowbrook', 'Town')).toBe('town');
    expect(classifyNyUnitKind('Village of Pinecrest', 'Village')).toBe('village');
    expect(classifyNyUnitKind('Ridgeview Fire District', 'Fire District')).toBe('special_district');

    expect(classifyNyOscTitle('Town Supervisor', 'town')?.officeTitle).toBe('Town Supervisor');
    expect(classifyNyOscTitle('Town Councilperson', 'town')?.officeTitle).toBe(
      'Town Council Member',
    );
    expect(classifyNyOscTitle('Fire Commissioner', 'special_district')?.officeTitle).toBe(
      'Fire Commissioner',
    );
    expect(classifyNyOscTitle('Chief Fiscal Officer', 'town')).toBeNull();
    expect(classifyNyOscTitle('Village Treasurer', 'village')).toBeNull();
    expect(classifyNyOscTitle('Fiscal Contact', 'special_district')).toBeNull();
    expect(classifyNyOscTitle('Bookkeeper', 'town')).toBeNull();
  });

  it('parses NY OSC Open Book CSV rosters, excludes appointed CFO contacts, and strips PII', () => {
    const csv = [
      'EntityName,ClassDescription,County,MuniCode,OfficialName,Title,FiscalYear,TotalRevenue,TotalExpenditure,Website,Email,Phone,Address',
      'Town of Meadowbrook,Town,Ulster,510345,Avery Sample,Town Supervisor,2026,$2400000,$2280000,https://meadowbrook.ny.gov,sup@example.invalid,845-555-0101,10 Main St',
      'Town of Meadowbrook,Town,Ulster,510345,Jordan Example,Town Council Member,2026,$2400000,$2280000,https://meadowbrook.ny.gov,board@example.invalid,845-555-0102,10 Main St',
      'Town of Meadowbrook,Town,Ulster,510345,Casey Bookkeeper,Chief Fiscal Officer,2026,$2400000,$2280000,https://meadowbrook.ny.gov,cfo@example.invalid,845-555-0103,10 Main St',
      'Ridgeview Fire District,Fire District,Dutchess,130912,Morgan Fixture,Fire Commissioner Chair,2026,$480000,$460000,https://ridgeviewfire.ny.gov,fire@example.invalid,845-555-0104,PO Box 100 Sample',
      'Ridgeview Fire District,Fire District,Dutchess,130912,Riley Staff,Fire District Secretary,2026,$480000,$460000,https://ridgeviewfire.ny.gov,,,',
    ].join('\n');

    const parsed = parseNyOscLocalOfficialsCsv(csv, { readOn: '2026-12-30' });
    expect(parsed.rows).toHaveLength(3);
    expect(parsed.excludedStaffCount).toBe(2);
    expect(parsed.rows.map((r) => [r.unit.name, r.officeTitle, r.role, r.holder?.full])).toEqual([
      ['Town of Meadowbrook', 'Town Supervisor', 'Supervisor', 'Avery Sample'],
      ['Town of Meadowbrook', 'Town Council Member', null, 'Jordan Example'],
      ['Ridgeview Fire District', 'Fire Commissioner', 'Chair', 'Morgan Fixture'],
    ]);
    expect(parsed.budgets).toHaveLength(2);
    expect(JSON.stringify(parsed)).not.toContain('example.invalid');
    expect(JSON.stringify(parsed)).not.toContain('555-0101');
    expect(JSON.stringify(parsed)).not.toContain('PO Box 100 Sample');
  });

  it('parses NY OSC JSON and HTML tables via readNyOscLocalOfficials', async () => {
    const json = JSON.stringify({
      municipalities: [
        {
          entity_name: 'Village of Pinecrest',
          class_description: 'Village',
          county: 'Saratoga',
          fiscal_year: 2026,
          officials: [
            { name: 'Taylor Demo', title: 'Mayor', email: 'mayor@example.invalid' },
            { name: 'Quinn Staff', title: 'Village Treasurer' },
          ],
        },
      ],
    });
    expect(parseNyOscLocalOfficialsJson(json, { readOn: '2026-12-30' }).rows).toHaveLength(1);

    const html = `
      <table>
        <tr><th>Entity</th><th>Class</th><th>County</th><th>Official</th><th>Title</th><th>Phone</th></tr>
        <tr><td>Town of Cedar</td><td>Town</td><td>Cayuga</td><td>Dana Mockton</td><td>Town Clerk</td><td>315-555-0166</td></tr>
      </table>`;
    const htmlParsed = parseNyOscLocalOfficialsHtml(html, { readOn: '2026-12-30' });
    expect(htmlParsed.rows).toHaveLength(1);
    expect(JSON.stringify(htmlParsed)).not.toContain('555-0166');

    const read = await readNyOscLocalOfficials(mockStreamCtx(json));
    expect(read.kind).toBe('ok');
    if (read.kind === 'ok') {
      expect(read.directory).toBe(NY_OSC_LOCAL_OFFICIALS_KEY);
      expect(read.rows).toHaveLength(1);
    }
  });
});
