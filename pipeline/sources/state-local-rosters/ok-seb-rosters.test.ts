import { describe, expect, it } from 'vitest';
import { isTermActiveOn } from '../../stages/local/term-dates.ts';
import {
  OK_SEB_2024_ROSTER_2029_TERM_END,
  OK_SEB_2024_ROSTER_JAN_TERM_END,
  OK_SEB_2024_ROSTER_JULY_TERM_END,
  OK_SEB_ROSTER_PDF_URL,
  okSeb2024RosterTermEnd,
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

  it('sets 2027-01-03 term end on 2024 roster Commissioners 1 & 3 and Assessors while Clerks, Sheriffs, and District 2 run to 2029', () => {
    const text = `
      Adair County
      County Seat: Stilwell
      Clerk - Morgan Avery, R, Stilwell
      Court Clerk - Jordan Ellis, D, Stilwell
      Sheriff - Devon Quinn, R, Stilwell
      Treasurer - Avery Sloan, R, Stilwell
      Assessor - Quinn Mercer, R, Stilwell
      Commissioners:
      District 1 - Taylor Brooks, R, Stilwell
      District 2 - Rowan Blake, R, Stilwell
      District 3 - Casey Vance, R, Stilwell
    `;
    const parsed = parseOkSebCountyOfficersText(text, {
      sourceUrl: OK_SEB_ROSTER_PDF_URL,
      readOn: '2026-12-26',
    });
    expect(parsed).not.toBeNull();
    const byKey = new Map(
      (parsed?.rows ?? []).map((r) => [`${r.officeTitle ?? ''}|${r.seat ?? ''}`, r.termEnd]),
    );
    expect(byKey.get('County Commissioner|District 1')).toBe(OK_SEB_2024_ROSTER_JAN_TERM_END);
    expect(byKey.get('County Commissioner|District 3')).toBe(OK_SEB_2024_ROSTER_JAN_TERM_END);
    expect(byKey.get('County Assessor|')).toBe(OK_SEB_2024_ROSTER_JAN_TERM_END);
    expect(byKey.get('County Treasurer|')).toBe(OK_SEB_2024_ROSTER_JULY_TERM_END);
    expect(byKey.get('County Clerk|')).toBe(OK_SEB_2024_ROSTER_2029_TERM_END);
    expect(byKey.get('Court Clerk|')).toBe(OK_SEB_2024_ROSTER_2029_TERM_END);
    expect(byKey.get('Sheriff|')).toBe(OK_SEB_2024_ROSTER_2029_TERM_END);
    expect(byKey.get('County Commissioner|District 2')).toBe(OK_SEB_2024_ROSTER_2029_TERM_END);

    // On Jan 3, 2027 all 2024 roster rows are still active; by Jan 5, 2027 Commissioners 1 & 3
    // and Assessors are expired while Clerks, Sheriffs, and District 2 remain active through 2029.
    expect(
      isTermActiveOn({ termEnd: byKey.get('County Commissioner|District 1') }, '2027-01-03'),
    ).toBe(true);
    expect(
      isTermActiveOn({ termEnd: byKey.get('County Commissioner|District 1') }, '2027-01-05'),
    ).toBe(false);
    expect(
      isTermActiveOn({ termEnd: byKey.get('County Commissioner|District 3') }, '2027-01-05'),
    ).toBe(false);
    expect(isTermActiveOn({ termEnd: byKey.get('County Assessor|') }, '2027-01-05')).toBe(false);
    expect(isTermActiveOn({ termEnd: byKey.get('County Clerk|') }, '2027-01-05')).toBe(true);
    expect(isTermActiveOn({ termEnd: byKey.get('Court Clerk|') }, '2027-01-05')).toBe(true);
    expect(isTermActiveOn({ termEnd: byKey.get('Sheriff|') }, '2027-01-05')).toBe(true);
    expect(
      isTermActiveOn({ termEnd: byKey.get('County Commissioner|District 2') }, '2027-01-05'),
    ).toBe(true);
    expect(isTermActiveOn({ termEnd: byKey.get('Sheriff|') }, '2029-01-01')).toBe(true);
    expect(isTermActiveOn({ termEnd: byKey.get('Sheriff|') }, '2029-01-02')).toBe(false);

    // A future roster edition URL does not inherit 2024-edition term end dates.
    expect(
      okSeb2024RosterTermEnd(
        'County Commissioner',
        'District 1',
        'https://oklahoma.gov/content/dam/ok/en/elections/rosters/officer-roster-2026.pdf',
      ),
    ).toBeNull();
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
