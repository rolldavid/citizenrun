import { describe, expect, it } from 'vitest';
import { expectNoPersonalData } from '../../../testing/filings.ts';
import {
  MO_APRIL_2027_DATE,
  checkMoFilingListFreshness,
  parseMoCountyFilingList,
} from './parse.ts';

describe('Missouri county April candidate filing list parser', () => {
  it('extracts district candidates with filing dates while dropping home addresses and phone numbers', () => {
    const syntheticPdfText = `
      OAKRIDGE COUNTY ELECTION AUTHORITY
      April 6, 2027 General Municipal Election Candidate Filings
      Updated: 12/22/2026 8:40 AM

      Oakridge County Health Center Board of Trustees
      Candidate Name | Address | Date Filed
      Alex Fixture | 123 Pine Street, Oakridge, MO 63050 | 12/15/2026 8:05 AM
      Jordan Example | 908 Cedar Road, (636) 555-0142 | 12/17/2026 11:20 AM

      Riverbend Community College Board of Trustees
      Taylor Sample | P.O. Box 44, riverbend@example.test | 12/18/2026 2:15 PM

      Cedar Valley Ambulance District Board of Directors
      Morgan Placeholder | 200 Maple Avenue | 12/22/2026 8:35 AM
    `;

    const result = parseMoCountyFilingList({
      text: syntheticPdfText,
      sourceUrl: 'https://oakridge.example.gov/April-6-2027-Candidate-Filings.pdf',
      countyName: 'Oakridge County',
      targetElectionDate: MO_APRIL_2027_DATE,
    });

    expect(result.status).toBe('ok');
    expect(result.printedElectionDate).toBe('2027-04-06');
    expect(result.editionTimestamp).toBe('2026-12-22 08:40');
    expect(result.contestsCount).toBe(3);
    expect(result.strippedPiiCount).toBeGreaterThanOrEqual(4);
    expect(result.parseResult.rows).toHaveLength(4);
    expect(
      result.parseResult.rows.map((r) => [r.row.office_text, r.row.name, r.row.filed_on]),
    ).toEqual([
      ['Oakridge County Health Center Board of Trustees', 'Alex Fixture', '2026-12-15'],
      ['Oakridge County Health Center Board of Trustees', 'Jordan Example', '2026-12-17'],
      ['Riverbend Community College Board of Trustees', 'Taylor Sample', '2026-12-18'],
      ['Cedar Valley Ambulance District Board of Directors', 'Morgan Placeholder', '2026-12-22'],
    ]);

    expectNoPersonalData(result.parseResult.rows.map((r) => r.row));
  });

  it('withholds every row when a county page still prints an older election date', () => {
    const staleHtml = `
      <h1>Riverview County Clerk - Candidate Filings</h1>
      <p>April 7, 2026 General Municipal Election</p>
      <h2>Riverview Special Road District 1</h2>
      <ul>
        <li>Casey Fixture - 12/16/2025</li>
      </ul>
    `;
    const result = parseMoCountyFilingList({
      text: staleHtml,
      sourceUrl: 'https://riverview.example.gov/candidate-filings/',
      countyName: 'Riverview County',
      targetElectionDate: MO_APRIL_2027_DATE,
    });

    expect(result.status).toBe('stale_election');
    expect(result.printedElectionDate).toBe('2026-04-07');
    expect(result.parseResult.rows).toEqual([]);
  });

  it('raises the list_stands_still alarm when a live filing list stops updating during the open window', () => {
    const stalled = checkMoFilingListFreshness({
      editionTimestamp: '2026-12-22 08:40',
      today: '2026-12-30',
      filingOpensOn: '2026-12-15',
      filingClosesOn: '2027-01-05',
    });
    expect(stalled.alarm).toBe('list_stands_still');
    expect(stalled.stalledWorkdays).toBeGreaterThanOrEqual(3);

    const fresh = checkMoFilingListFreshness({
      editionTimestamp: '2026-12-29 16:00',
      today: '2026-12-30',
      filingOpensOn: '2026-12-15',
      filingClosesOn: '2027-01-05',
    });
    expect(fresh.alarm).toBeNull();
  });
});
