import { describe, expect, it } from 'vitest';
import {
  UPPER_SAVANNAH_EDITION_DATE,
  UPPER_SAVANNAH_URL,
  isSupersededByCountyElection,
  isUpperSavannahLegislatorPage,
  parseUpperSavannahPages,
} from './sc-upper-savannah.ts';
import { rowCarriesContact } from './types.ts';

describe('sc-upper-savannah', () => {
  it('skips legislator pages containing home addresses, takes Mayor + Council Members..Departments only, emits Abbeville vacant mayor explicitly, and stamps edition date 2026-04-01', () => {
    const pages: readonly (readonly string[])[] = [
      // Legislator page — MUST be skipped completely so home addresses are never read.
      [
        'South Carolina Legislative Delegation',
        'State Senate District 10',
        'Senator Jordan Ellis',
        '123 Main St, Greenwood, SC 29646',
        '(555) 555-0100',
      ],
      // City of Abbeville with Vacant Mayor and Departments cutoff.
      [
        'City of Abbeville',
        'Mayor: Vacant',
        'Council Members',
        'Morgan Hale - District 1',
        'Taylor Finch - District 2',
        'Casey Nolan - Mayor Pro Tem',
        'Departments',
        'City Manager: Avery Quinn',
        'Police Chief: Robin Shaw',
      ],
      // Town of Donalds (4 council members + Mayor) with contact noise stripped.
      [
        'Town of Donalds',
        'Mayor: Riley Carson (555) 555-0111 mayor@example.invalid',
        'Council Members',
        'Devon Brooks',
        'Parker Wells',
        'Skyler Hayes',
        'Jamie Mercer',
        'Departments',
        'Town Clerk: Rowan Clark',
      ],
      // Saluda County (5 council members; April 2026 edition superseded by Nov 3, 2026 county votes).
      [
        'Saluda County',
        'County Council Members',
        'Chair - Cameron Reed',
        'District 1 - Kendall Ross',
        'District 2 - Peyton Ford',
        'District 3 - Reese Grant',
        'District 4 - Quinn Mason',
        'Departments',
        'County Administrator: Drew Lane',
      ],
    ];

    const [legislatorPage, abbevillePage] = pages;
    expect(isUpperSavannahLegislatorPage(legislatorPage ?? [])).toBe(true);
    expect(isUpperSavannahLegislatorPage(abbevillePage ?? [])).toBe(false);

    const rows = parseUpperSavannahPages(pages, { readOn: '2026-12-29' });

    // No legislator, no department staff (City Manager, Police Chief, Town Clerk, County Administrator).
    expect(rows.every((r) => !rowCarriesContact(r))).toBe(true);
    expect(rows.some((r) => r.holder?.full === 'Jordan Ellis')).toBe(false);
    expect(rows.some((r) => r.holder?.full === 'Avery Quinn')).toBe(false);
    expect(rows.some((r) => r.holder?.full === 'Rowan Clark')).toBe(false);
    expect(rows.some((r) => r.holder?.full === 'Drew Lane')).toBe(false);

    // Abbeville Mayor: Vacant -> explicit empty seat with edition date, no person.
    const abbevilleMayor = rows.find(
      (r) => r.unit.name === 'Abbeville' && r.officeTitle === 'Mayor',
    );
    expect(abbevilleMayor).toMatchObject({
      holder: null,
      vacant: true,
      asOf: UPPER_SAVANNAH_EDITION_DATE,
      sourceUrl: UPPER_SAVANNAH_URL,
    });

    // Donalds: 1 Mayor + 4 Council Members.
    const donaldsRows = rows.filter((r) => r.unit.name === 'Donalds');
    expect(donaldsRows).toHaveLength(5);
    expect(donaldsRows.find((r) => r.officeTitle === 'Mayor')?.holder?.full).toBe('Riley Carson');

    // Saluda County: 5 County Council rows, all with asOf 2026-04-01 (< 2026-11-03 county election).
    const saludaRows = rows.filter((r) => r.unit.name === 'Saluda County');
    expect(saludaRows).toHaveLength(5);
    expect(saludaRows.every((r) => isSupersededByCountyElection(r, '2026-11-03'))).toBe(true);
    // Municipal rows are not superseded by the county-only Nov 3, 2026 check.
    expect(donaldsRows.every((r) => !isSupersededByCountyElection(r, '2026-11-03'))).toBe(true);
  });
});
