import { describe, expect, it } from 'vitest';
import {
  OK_SEB_ROSTER_PDF_URL,
  okSebCountyOfficerTitle,
  parseOkSebCountyOfficersText,
} from './ok-seb-county-officers.ts';
import {
  OK_SEB_ARCHIVE_URL,
  findOkSebRosterPdfUrl,
  parseOkSebJudgesText,
} from './ok-seb-judges.ts';
import { cleanRows } from './types.ts';

describe('Oklahoma State Election Board rosters', () => {
  it('maps county officer titles cleanly for commissioners, clerks, sheriffs, treasurers, and assessors', () => {
    expect(okSebCountyOfficerTitle('Adair County', 'County Commissioner', 'District 1')).toBe(
      'Adair County Commissioner, District 1',
    );
    expect(okSebCountyOfficerTitle('Adair County', 'County Clerk', null)).toBe(
      'Adair County Clerk',
    );
    expect(okSebCountyOfficerTitle('Adair County', 'Court Clerk', null)).toBe(
      'Adair County Court Clerk',
    );
    expect(okSebCountyOfficerTitle('Adair County', 'Sheriff', null)).toBe('Adair County Sheriff');
    expect(okSebCountyOfficerTitle('Adair County', 'County Treasurer', null)).toBe(
      'Adair County Treasurer',
    );
    expect(okSebCountyOfficerTitle('Adair County', 'County Assessor', null)).toBe(
      'Adair County Assessor',
    );
    expect(okSebCountyOfficerTitle('Adair County', 'Election Board Secretary', null)).toBeNull();
  });

  it('parses sitting county commissioners, clerks, sheriffs, treasurers, and assessors while skipping vacant rows', () => {
    const text = `
      Adair County
      County Seat: Stilwell
      Clerk - Morgan Avery, R, Stilwell
      Court Clerk - Jordan Ellis, D, Stilwell
      Sheriff - Devon Quinn, R, Stilwell
      Commissioners:
      District 1 - Taylor Brooks, R, Stilwell
      District 2 - VACANT
      District 3 - Casey Vance, R, Stilwell
      LeFlore County
      County Seat: Poteau
      Clerk - Riley Mercer, R, Poteau
      Lincoln County
      County Seat: Chandler
      Clerk - Avery Brooks, R, Chandler
    `;
    const parsed = parseOkSebCountyOfficersText(text, {
      sourceUrl: OK_SEB_ROSTER_PDF_URL,
      readOn: '2026-12-23',
    });
    expect(parsed).not.toBeNull();
    const cleaned = cleanRows(parsed?.rows ?? []);
    expect(cleaned.droppedContact).toBe(0);
    expect(cleaned.rows).toHaveLength(7);
    expect(cleaned.rows.map((r) => [r.unit.name, r.officeTitle, r.seat, r.holder?.full])).toEqual([
      ['Adair County', 'County Clerk', null, 'Morgan Avery'],
      ['Adair County', 'County Commissioner', 'District 1', 'Taylor Brooks'],
      ['Adair County', 'County Commissioner', 'District 3', 'Casey Vance'],
      ['Adair County', 'Court Clerk', null, 'Jordan Ellis'],
      ['Adair County', 'Sheriff', null, 'Devon Quinn'],
      ['Le Flore County', 'County Clerk', null, 'Riley Mercer'],
      ['Lincoln County', 'County Clerk', null, 'Avery Brooks'],
    ]);
    const lincoln = cleaned.rows.find((r) => r.unit.name === 'Lincoln County');
    expect(lincoln?.unitSite).toBe('https://www.lincolncountyok.gov/');
    const adair = cleaned.rows.find((r) => r.unit.name === 'Adair County');
    expect(adair?.unitSite).toBeNull();
  });

  it('discovers the latest officer roster PDF URL from the archive page', () => {
    const html = `
      <a href="/content/dam/ok/en/elections/rosters/officer-roster-2022.pdf">2022 Roster</a>
      <a href="/content/dam/ok/en/elections/rosters/officer-roster-2024.pdf">2024 Roster</a>
    `;
    expect(findOkSebRosterPdfUrl(html, OK_SEB_ARCHIVE_URL)).toBe(
      'https://oklahoma.gov/content/dam/ok/en/elections/rosters/officer-roster-2024.pdf',
    );
  });

  it('parses appellate, district, and associate district judges with single-county overrides', () => {
    const text = `
      JUSTICES OF THE SUPREME COURT
      District 1 - Morgan Avery, Oklahoma City
      JUDGES OF THE COURT OF CRIMINAL APPEALS
      District 2 - Jordan Ellis, Tulsa
      JUDGES OF THE COURT OF CIVIL APPEALS
      District 3, Office 1
      Taylor Brooks, Norman
      DISTRICT JUDGES
      District 1, Office 1 - Beaver, Cimarron, Harper, Texas
      Casey Vance, Guymon
      District 7, Office 5 - Oklahoma
      Riley Mercer, Oklahoma City
      District 10, Office 1 - Osage
      Devon Quinn, Pawhuska
      ASSOCIATE DISTRICT JUDGES
      Adair County - Avery Holloway, Stilwell
      LeFlore County - Skyler Parker, Poteau
    `;
    const parsed = parseOkSebJudgesText(text, {
      sourceUrl: OK_SEB_ROSTER_PDF_URL,
      readOn: '2026-12-23',
    });
    expect(parsed).not.toBeNull();
    const cleaned = cleanRows(parsed?.rows ?? []);
    expect(cleaned.droppedContact).toBe(0);
    expect(cleaned.rows).toHaveLength(8);
    const byName = new Map(cleaned.rows.map((r) => [r.holder?.full, r]));
    expect(byName.get('Morgan Avery')?.officeTitle).toBe(
      'Justice of the Supreme Court, District 1',
    );
    expect(byName.get('Jordan Ellis')?.officeTitle).toBe(
      'Judge of the Court of Criminal Appeals, District 2',
    );
    expect(byName.get('Riley Mercer')?.unit.name).toBe('Oklahoma County');
    expect(byName.get('Devon Quinn')?.unit.name).toBe('Osage County');
    expect(byName.get('Skyler Parker')?.unit.name).toBe('Le Flore County');
    expect(byName.get('Skyler Parker')?.officeTitle).toBe(
      'Le Flore County Associate District Judge',
    );
  });
});
