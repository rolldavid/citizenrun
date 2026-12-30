import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  MN_OSA_LOCAL_ROSTER_KEY,
  MN_OSA_LOCAL_ROSTER_URL,
  SOURCE_IDS,
  classifyMnOsaTitle,
  classifyMnUnitKind,
  parseMnOsaLocalRosterCsv,
  parseMnOsaLocalRosterHtml,
  parseMnOsaLocalRosterJson,
  readMnOsaLocalRoster,
} from './mn-osa-local-roster.ts';

function mockStreamCtx(body: string, url = MN_OSA_LOCAL_ROSTER_URL): RunContext {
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

describe('Minnesota Office of the State Auditor Local Government Roster reader', () => {
  it('declares its source id and classifies MN townships, cities, special districts, and elected vs staff titles', () => {
    expect(SOURCE_IDS).toEqual(['mn-osa-local-roster']);
    expect(classifyMnUnitKind('Birchwood Township', 'Town')).toBe('township');
    expect(classifyMnUnitKind('Cedar Creek Watershed District', 'Special District')).toBe(
      'special_district',
    );
    expect(classifyMnUnitKind('City of Northfield', 'City')).toBe('city');

    expect(classifyMnOsaTitle('Town Supervisor', 'township')?.officeTitle).toBe('Town Supervisor');
    expect(classifyMnOsaTitle('Town Clerk-Treasurer', 'township')?.officeTitle).toBe(
      'Town Clerk-Treasurer',
    );
    expect(classifyMnOsaTitle('City Administrator', 'city')).toBeNull();
    expect(classifyMnOsaTitle('Audit Contact', 'township')).toBeNull();
    expect(classifyMnOsaTitle('Town Clerk', 'township', 'Appointed')).toBeNull();
  });

  it('parses MN OSA CSV rosters, strips contact PII, and extracts fiscal summaries', () => {
    const csv = [
      'EntityName,EntityType,County,OsaId,OfficialName,Title,Selection,FiscalYear,TotalRevenue,TotalExpenditure,Website,Email,Phone,Address',
      'Birchwood Township,Town,Stearns,73001,Avery Sample,Town Supervisor Chair,Elected,2026,$210000,$195000,https://birchwoodtwp.mn.gov,chair@example.invalid,320-555-0101,55 Town Hall Rd',
      'Birchwood Township,Town,Stearns,73001,Jordan Example,Town Clerk,Elected,2026,$210000,$195000,https://birchwoodtwp.mn.gov,clerk@example.invalid,320-555-0102,55 Town Hall Rd',
      'Birchwood Township,Town,Stearns,73001,Casey Preparer,Report Preparer,Staff,2026,$210000,$195000,https://birchwoodtwp.mn.gov,prep@example.invalid,320-555-0103,88 Audit Ln',
      'Cedar Creek Watershed District,Special District,Anoka,02901,Morgan Fixture,Board Member,Elected,2026,$520000,$490000,https://cedarcreekwd.mn.gov,info@example.invalid,763-555-0104,PO Box 100 Sample',
    ].join('\n');

    const parsed = parseMnOsaLocalRosterCsv(csv, { readOn: '2026-12-30' });
    expect(parsed.rows).toHaveLength(3);
    expect(parsed.excludedStaffCount).toBe(1);
    expect(parsed.rows[0]?.role).toBe('Chair');
    expect(parsed.budgets).toHaveLength(2);
    expect(JSON.stringify(parsed)).not.toContain('example.invalid');
    expect(JSON.stringify(parsed)).not.toContain('555-0101');
    expect(JSON.stringify(parsed)).not.toContain('PO Box 100 Sample');
  });

  it('parses MN OSA JSON and HTML tables via readMnOsaLocalRoster', async () => {
    const json = JSON.stringify({
      entities: [
        {
          entity_name: 'City of Northfield',
          entity_type: 'City',
          county: 'Rice',
          fiscal_year: 2026,
          officials: [
            { name: 'Taylor Demo', title: 'Mayor', email: 'mayor@example.invalid' },
            { name: 'Quinn Admin', title: 'City Administrator' },
          ],
        },
      ],
    });
    expect(parseMnOsaLocalRosterJson(json, { readOn: '2026-12-30' }).rows).toHaveLength(1);

    const html = `
      <table>
        <tr><th>Entity</th><th>Type</th><th>County</th><th>Official</th><th>Title</th><th>Phone</th></tr>
        <tr><td>Meadow Township</td><td>Township</td><td>Polk</td><td>Dana Mockton</td><td>Town Treasurer</td><td>218-555-0188</td></tr>
      </table>`;
    const htmlParsed = parseMnOsaLocalRosterHtml(html, { readOn: '2026-12-30' });
    expect(htmlParsed.rows).toHaveLength(1);
    expect(JSON.stringify(htmlParsed)).not.toContain('555-0188');

    const read = await readMnOsaLocalRoster(mockStreamCtx(json));
    expect(read.kind).toBe('ok');
    if (read.kind === 'ok') {
      expect(read.directory).toBe(MN_OSA_LOCAL_ROSTER_KEY);
      expect(read.rows).toHaveLength(1);
    }
  });
});
