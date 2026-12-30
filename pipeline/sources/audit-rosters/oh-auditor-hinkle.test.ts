import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  OH_AUDITOR_HINKLE_KEY,
  OH_AUDITOR_HINKLE_URL,
  SOURCE_IDS,
  classifyOhHinkleTitle,
  classifyOhUnitKind,
  parseOhAuditorHinkleCsv,
  parseOhAuditorHinkleHtml,
  parseOhAuditorHinkleJson,
  readOhAuditorHinkle,
} from './oh-auditor-hinkle.ts';

function mockStreamCtx(body: string, url = OH_AUDITOR_HINKLE_URL): RunContext {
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

describe('Ohio Auditor of State Hinkle System / Local Government Directory reader', () => {
  it('declares its source id and separates elected township/village fiscal officers from appointed school treasurers and IPAs', () => {
    expect(SOURCE_IDS).toEqual(['oh-auditor-hinkle']);
    expect(classifyOhUnitKind('Liberty Township', 'Township')).toBe('township');
    expect(classifyOhUnitKind('Village of Willowbrook', 'Village')).toBe('village');
    expect(classifyOhUnitKind('Valley Local School District', 'School District')).toBe(
      'school_district',
    );
    expect(classifyOhUnitKind('Tri-County Joint Fire District', 'Fire District')).toBe(
      'special_district',
    );

    expect(classifyOhHinkleTitle('Township Fiscal Officer', 'township')?.officeTitle).toBe(
      'Fiscal Officer',
    );
    expect(classifyOhHinkleTitle('Village Fiscal Officer', 'village')?.officeTitle).toBe(
      'Fiscal Officer',
    );
    expect(classifyOhHinkleTitle('Township Trustee', 'township')?.officeTitle).toBe(
      'Township Trustee',
    );
    // School district treasurers are appointed in Ohio (ORC § 3313.22).
    expect(classifyOhHinkleTitle('Treasurer', 'school_district')).toBeNull();
    expect(classifyOhHinkleTitle('Fiscal Officer', 'school_district')).toBeNull();
    expect(classifyOhHinkleTitle('Independent Public Accountant', 'township')).toBeNull();
    expect(classifyOhHinkleTitle('Hinkle Preparer', 'village')).toBeNull();
  });

  it('parses Hinkle CSV exports, strips PII columns, and retains fiscal totals', () => {
    const csv = [
      'EntityName,EntityType,County,EntityId,OfficialName,Title,FiscalYear,TotalRevenue,TotalExpenditure,Website,Email,Phone,Address',
      'Liberty Township,Township,Delaware,21-001,Avery Sample,Township Trustee,2026,$1250000,$1120000,https://libertytwp.oh.gov,trustee@example.invalid,614-555-0101,400 Road St',
      'Liberty Township,Township,Delaware,21-001,Jordan Example,Township Fiscal Officer,2026,$1250000,$1120000,https://libertytwp.oh.gov,fo@example.invalid,614-555-0102,400 Road St',
      'Liberty Township,Township,Delaware,21-001,Casey Accountant,Independent Public Accountant,2026,$1250000,$1120000,https://libertytwp.oh.gov,ipa@example.invalid,614-555-0103,99 Audit Way',
      'Valley Local School District,School District,Scioto,73-004,Morgan Fixture,Board President,2026,$8500000,$8100000,https://valleylsd.oh.gov,board@example.invalid,740-555-0104,12 School Ln',
      'Valley Local School District,School District,Scioto,73-004,Riley Staff,Treasurer,2026,$8500000,$8100000,https://valleylsd.oh.gov,treas@example.invalid,740-555-0105,12 School Ln',
    ].join('\n');

    const parsed = parseOhAuditorHinkleCsv(csv, { readOn: '2026-12-30' });
    expect(parsed.rows).toHaveLength(3);
    expect(parsed.excludedStaffCount).toBe(2);
    expect(parsed.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full])).toEqual([
      ['Liberty Township', 'Township Trustee', 'Avery Sample'],
      ['Liberty Township', 'Fiscal Officer', 'Jordan Example'],
      ['Valley Local School District', 'Board Member', 'Morgan Fixture'],
    ]);
    expect(parsed.budgets).toHaveLength(2);
    expect(JSON.stringify(parsed)).not.toContain('example.invalid');
    expect(JSON.stringify(parsed)).not.toContain('555-0101');
    expect(JSON.stringify(parsed)).not.toContain('400 Road St');
  });

  it('parses Hinkle JSON and HTML directories via readOhAuditorHinkle', async () => {
    const json = JSON.stringify({
      entities: [
        {
          entity_name: 'Village of Brookside',
          entity_type: 'Village',
          county: 'Belmont',
          fiscal_year: 2026,
          officials: [
            { name: 'Taylor Demo', title: 'Mayor', email: 'mayor@example.invalid' },
            { name: 'Quinn Helper', title: 'Village Administrator' },
          ],
        },
      ],
    });
    expect(parseOhAuditorHinkleJson(json, { readOn: '2026-12-30' }).rows).toHaveLength(1);

    const html = `
      <table>
        <tr><th>Entity</th><th>Type</th><th>County</th><th>Official</th><th>Title</th><th>Phone</th></tr>
        <tr><td>Cedar Fire District</td><td>Fire District</td><td>Licking</td><td>Dana Mockton</td><td>Trustee</td><td>740-555-0199</td></tr>
      </table>`;
    const htmlParsed = parseOhAuditorHinkleHtml(html, { readOn: '2026-12-30' });
    expect(htmlParsed.rows).toHaveLength(1);
    expect(JSON.stringify(htmlParsed)).not.toContain('555-0199');

    const read = await readOhAuditorHinkle(mockStreamCtx(json));
    expect(read.kind).toBe('ok');
    if (read.kind === 'ok') {
      expect(read.directory).toBe(OH_AUDITOR_HINKLE_KEY);
      expect(read.rows).toHaveLength(1);
    }
  });
});
