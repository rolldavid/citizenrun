import { describe, expect, it } from 'vitest';
import {
  KY_KREF_CONSERVATION,
  kyKrefOfficesUrl,
  kyKrefSoilExportUrl,
  normalizeKySoilCounty,
  parseKyKrefSoilCsv,
  resolveKyUnopposedSoilSupervisors,
  selectKySoilOfficeTexts,
} from './ky-kref-conservation.ts';

describe('ky-kref-conservation', () => {
  it('builds KREF ExportSearch and office-list URLs and filters soil conservation office texts', () => {
    expect(KY_KREF_CONSERVATION.key).toBe('ky-kref-conservation');
    expect(kyKrefSoilExportUrl('2026-11-03', 'SOIL CONSERVATION OFFICER (3)')).toContain(
      'OfficeSought=SOIL+CONSERVATION+OFFICER+%283%29',
    );
    expect(kyKrefOfficesUrl('2026-11-03')).toContain('electionType=GENERAL');
    expect(
      selectKySoilOfficeTexts([
        'MAYOR',
        'SOIL CONSERVATION OFFICER (3)',
        'SOIL CONSERVATION OFFICER (4)',
        'COUNTY JUDGE/EXECUTIVE',
      ]),
    ).toEqual(['SOIL CONSERVATION OFFICER (3)', 'SOIL CONSERVATION OFFICER (4)']);
  });

  it('normalizes Kentucky counties and excludes two-district Logan County', () => {
    expect(normalizeKySoilCounty('Adair County')).toBe('Adair');
    expect(normalizeKySoilCounty('Larue')).toBe('LaRue');
    expect(normalizeKySoilCounty('Logan County')).toBeNull();
    expect(normalizeKySoilCounty('Logan')).toBeNull();
  });

  it('parses KREF CSV dropping money/contact columns and seats only unopposed counties with no county sheet contest', () => {
    const csv = [
      'Candidate First Name,Candidate Last Name,Office Sought,Location,Election Date,Election Type,Total Receipts,Total Expenditures,Street Address,Email',
      'Jordan,Avery,SOIL CONSERVATION OFFICER (3),Adair County,11/03/2026,GENERAL,$500.00,$250.00,100 Main St,omit1@example.test',
      'Morgan,Ellis,SOIL CONSERVATION OFFICER (3),Adair County,11/03/2026,GENERAL,$0.00,$0.00,102 Main St,omit2@example.test',
      'Casey,Quinn,SOIL CONSERVATION OFFICER (3),Adair County,11/03/2026,GENERAL,$100.00,$50.00,104 Main St,omit3@example.test',
      // Contested county (> 3 candidates for 3 seats): Bourbon has 4 candidates -> must NOT seat from KREF.
      'Taylor,Brooks,SOIL CONSERVATION OFFICER (3),Bourbon County,11/03/2026,GENERAL,$0.00,$0.00,1 Oak,omit4@example.test',
      'Riley,Mercer,SOIL CONSERVATION OFFICER (3),Bourbon County,11/03/2026,GENERAL,$0.00,$0.00,2 Oak,omit5@example.test',
      'Robin,Harper,SOIL CONSERVATION OFFICER (3),Bourbon County,11/03/2026,GENERAL,$0.00,$0.00,3 Oak,omit6@example.test',
      'Drew,Parker,SOIL CONSERVATION OFFICER (3),Bourbon County,11/03/2026,GENERAL,$0.00,$0.00,4 Oak,omit7@example.test',
      // County with a printed soil contest on the county sheet: Boone has 2 candidates but is in contestedCounties -> skipped.
      'Alex,Rowan,SOIL CONSERVATION OFFICER (3),Boone County,11/03/2026,GENERAL,$0.00,$0.00,5 Oak,omit8@example.test',
      'Sam,Peyton,SOIL CONSERVATION OFFICER (3),Boone County,11/03/2026,GENERAL,$0.00,$0.00,6 Oak,omit9@example.test',
      // Logan County has two conservation districts -> excluded cleanly.
      'Jamie,Blake,SOIL CONSERVATION OFFICER (3),Logan County,11/03/2026,GENERAL,$0.00,$0.00,7 Oak,omit10@example.test',
    ].join('\n');

    const candidates = parseKyKrefSoilCsv(csv, '2026-11-03');
    expect(candidates.filter((c) => c.county === 'Logan')).toEqual([]);
    expect(candidates).toHaveLength(9);

    const resolved = resolveKyUnopposedSoilSupervisors({
      candidates,
      contestedCounties: new Set(['Boone County']),
      sourceUrl: kyKrefSoilExportUrl('2026-11-03', 'SOIL CONSERVATION OFFICER (3)'),
      readOn: '2026-12-30',
    });

    expect(resolved.contestedSkippedCounties).toEqual(['Boone']);
    expect(resolved.overCapacitySkippedCounties).toEqual(['Bourbon']);
    expect(resolved.rows).toHaveLength(3);
    expect(resolved.rows.map((r) => [r.unit.name, r.holder?.full, r.termStart, r.termEnd])).toEqual(
      [
        ['Adair County Conservation District', 'Jordan Avery', '2027-01-04', '2030'],
        ['Adair County Conservation District', 'Morgan Ellis', '2027-01-04', '2030'],
        ['Adair County Conservation District', 'Casey Quinn', '2027-01-04', '2030'],
      ],
    );
    for (const row of resolved.rows) {
      expect(row.quote).toContain('elected without a vote');
    }
    // Zero money or contact fields leaked.
    expect(JSON.stringify(resolved.rows)).not.toMatch(/\$500|Main St|example\.test/u);
  });
});
