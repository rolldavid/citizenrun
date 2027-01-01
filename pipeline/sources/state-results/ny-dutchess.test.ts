import { PDFDocument, StandardFonts } from '@cantoo/pdf-lib';
import type { BResult } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { seatClaim } from '../../stages/derive/holders.ts';
import {
  DUTCHESS_OFFICIAL_SUMMARY_PDFS,
  DUTCHESS_RESULTS_INDEX_URL,
  evaluateNyEvenYearGuard,
  extractDutchessCertifiedDate,
  nyDutchessResults,
  parseDutchessResultsLinks,
  parseDutchessSummaryPdf,
} from './ny-dutchess.ts';
import { ResultsFormatError } from './types.ts';

async function buildSummaryPdf(lines: readonly string[]): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([612, 792]);
  let y = 750;
  for (const line of lines) {
    page.drawText(line, { x: 40, y, size: 10, font });
    y -= 14;
  }
  return new Uint8Array(await doc.save());
}

function makeNyResult(overrides: Partial<BResult>): BResult {
  return {
    source_key: 'ny-test-key',
    office_key: 'ny-beekman-town-council',
    election_key: null,
    election_date: '2025-11-04',
    kind: 'general',
    party: null,
    certified: true,
    contested: true,
    total_votes: 1000,
    winner_votes: 620,
    margin_votes: 240,
    turnout_class: 'odd_year_general',
    yes_votes: null,
    no_votes: null,
    retained: null,
    candidates: [
      { name: 'Jordan Vale', party: 'democratic', votes: 620, winner: true },
      { name: 'Taylor Quinn', party: 'republican', votes: 380, winner: false },
    ],
    source_url:
      'https://elections.dutchessny.gov/wp-content/uploads/2025/11/GE25-Official-Summary-Results.pdf',
    checked_at: '2026-12-20T00:00:00.000Z',
    takes_office_on: null,
    takes_office_basis: null,
    ...overrides,
  };
}

describe('ny-dutchess-results', () => {
  it('registers as a county-scoped NY export source with backfillListedDates enabled', () => {
    expect(nyDutchessResults).toMatchObject({
      id: 'ny-dutchess-results',
      state: 'NY',
      status: 'export',
      resolver: 'inventory',
      countyScoped: true,
      backfillListedDates: true,
    });
    expect(Object.keys(DUTCHESS_OFFICIAL_SUMMARY_PDFS).sort()).toEqual([
      '2023-11-07',
      '2025-11-04',
      '2026-11-03',
    ]);
  });

  it('extracts certified dates from PDF banners and official filenames', () => {
    expect(
      extractDutchessCertifiedDate('Official Summary Results - Certified December 15, 2026'),
    ).toBe('2026-12-15');
    expect(
      extractDutchessCertifiedDate('Summary Results Report', {
        fileUrl:
          'https://elections.dutchessny.gov/wp-content/uploads/2026/12/Summary-Results-12-15.pdf',
        electionDate: '2026-11-03',
      }),
    ).toBe('2026-12-15');
    expect(
      extractDutchessCertifiedDate('Official Canvass 11/26/2025', {
        electionDate: '2025-11-04',
      }),
    ).toBe('2025-11-26');
  });

  it('merges verified 2023, 2025, and 2026 summary PDFs and ignores unofficial index links', () => {
    const html = `<html><body>
      <a href="/wp-content/uploads/2026/11/Unofficial-Results-2026.pdf">2026 Unofficial Election Night</a>
      <a href="/wp-content/uploads/2027/12/GE27-Official-Summary-Results.pdf">2027 General Official Summary</a>
    </body></html>`;
    const links = parseDutchessResultsLinks(html, DUTCHESS_RESULTS_INDEX_URL);
    expect(links.get('2023-11-07')).toContain('2023-GE-Results-w-Candidate-Totals.pdf');
    expect(links.get('2025-11-04')).toContain('GE25-Official-Summary-Results.pdf');
    expect(links.get('2026-11-03')).toContain('Summary-Results-12-15.pdf');
    expect(links.get('2027-11-02')).toContain('GE27-Official-Summary-Results.pdf');
  });

  it('parses certified Dutchess summary PDFs, sums fusion lines, and preserves ward labels', async () => {
    const pdf = await buildSummaryPdf([
      'DUTCHESS COUNTY BOARD OF ELECTIONS',
      'OFFICIAL RESULTS - GENERAL ELECTION NOVEMBER 3, 2026',
      'Certified December 15, 2026',
      '',
      'Town of Hyde Park Council Member Ward 1',
      'Vote For 1',
      'DEM Avery Mercer 640',
      'WFP Avery Mercer 110',
      'REP Morgan Hale 590',
      'Total Votes Cast 1,340',
      '',
      'Town of Rhinebeck Council Member (4 Year Term)',
      'Vote For 2',
      'DEM Casey Rowan 1,210',
      'WFP Casey Rowan 90',
      'DEM Jordan Vale 1,180',
      'REP Devon Pike 860',
      'CON Devon Pike 90',
      'Total Votes Cast 3,430',
    ]);

    const parsed = await parseDutchessSummaryPdf(pdf, {
      electionDate: '2026-11-03',
      fileUrl: DUTCHESS_OFFICIAL_SUMMARY_PDFS['2026-11-03']?.url ?? null,
    });
    expect(parsed.official).toBe(true);
    expect(parsed.certifiedOn).toBe('2026-12-15');
    expect(parsed.tallies).toHaveLength(2);

    const hydePark = parsed.tallies.find((t) => t.contestName.includes('Hyde Park'));
    expect(hydePark).toMatchObject({
      jurisdictionText: 'Dutchess County',
      districtText: 'Ward 1',
      magnitude: 1,
      candidates: [
        { name: 'Avery Mercer', partyText: 'DEM', votes: 750, writeIn: false },
        { name: 'Morgan Hale', partyText: 'REP', votes: 590, writeIn: false },
      ],
    });

    const rhinebeck = parsed.tallies.find((t) => t.contestName.includes('Rhinebeck'));
    expect(rhinebeck).toMatchObject({
      jurisdictionText: 'Dutchess County',
      magnitude: 2,
      candidates: [
        { name: 'Casey Rowan', partyText: 'DEM', votes: 1300, writeIn: false },
        { name: 'Devon Pike', votes: 950, writeIn: false },
        { name: 'Jordan Vale', partyText: 'DEM', votes: 1180, writeIn: false },
      ],
    });
  });

  it('strips combined county summary headers and ignores Election Districts Reported lines without arithmetic mismatch', async () => {
    const pdf = await buildSummaryPdf([
      'Dutchess County Summary Results Report',
      '2026 General Election Official Results',
      'November 03, 2026',
      'County Legislator for County Legislative District 1',
      'Vote for 1',
      'Election Districts Reported 4 of 4',
      'TOTAL %',
      'Avery Mercer (Democratic) 1,800 58.05%',
      'Avery Mercer (Working Families) 210 6.77%',
      'Morgan Hale (Republican) 1,091 35.18%',
      'Total Votes Cast 3,101',
      'Over Votes 2',
      'Under Votes 40',
      'Total Ballots Cast 3,143',
      '2026 General Election 2 Last Updated: 12/15/2026 10:02:29 AM',
      'Dutchess County Summary Results Report',
      '2026 General Election Official Results',
      'November 03, 2026',
      'WappingerMember of Town Council- Ward 2',
      'Vote for 1',
      'Election Districts Reported 6 of 6',
      'TOTAL %',
      'Casey Rowan (Democratic) 910 52.00%',
      'Devon Pike (Republican) 840 48.00%',
      'Total Votes Cast 1,750',
    ]);

    const parsed = await parseDutchessSummaryPdf(pdf, {
      electionDate: '2026-11-03',
      fileUrl: DUTCHESS_OFFICIAL_SUMMARY_PDFS['2026-11-03']?.url ?? null,
    });
    expect(parsed.official).toBe(true);
    expect(parsed.tallies.map((t) => t.contestName)).toEqual([
      'County Legislator for County Legislative District 1',
      'Wappinger Member of Town Council- Ward 2',
    ]);
    expect(parsed.tallies[0]).toMatchObject({
      districtText: 'District 1',
      candidates: [
        { name: 'Avery Mercer', partyText: 'DEM', votes: 2010, writeIn: false },
        { name: 'Morgan Hale', partyText: 'REP', votes: 1091, writeIn: false },
      ],
    });
    expect(parsed.tallies[1]).toMatchObject({
      districtText: 'Ward 2',
      candidates: [
        { name: 'Casey Rowan', partyText: 'DEM', votes: 910, writeIn: false },
        { name: 'Devon Pike', partyText: 'REP', votes: 840, writeIn: false },
      ],
    });
  });

  it('rejects unofficial Dutchess PDFs', async () => {
    const unofficial = await buildSummaryPdf([
      'DUTCHESS COUNTY BOARD OF ELECTIONS',
      'UNOFFICIAL ELECTION NIGHT RESULTS - NOVEMBER 3, 2026',
      'Town of Hyde Park Supervisor',
      'Vote For 1',
      'DEM Avery Mercer 640',
      'Total Votes Cast 640',
    ]);
    await expect(
      parseDutchessSummaryPdf(unofficial, { electionDate: '2026-11-03' }),
    ).rejects.toThrow(ResultsFormatError);
  });
});

describe('NY Even-Year Law and Dutchess two-year ward guards', () => {
  it('expires 2023 and 2025 ward seats of Hyde Park, Poughkeepsie town, and Wappinger while allowing 2026', () => {
    for (const slug of [
      'ny-hyde-park-town-council-ward-1',
      'ny-poughkeepsie-town-council-ward-3',
      'ny-wappinger-town-council-ward-2',
    ]) {
      expect(
        evaluateNyEvenYearGuard({
          electionDate: '2023-11-07',
          officeTitleOrSlug: slug,
          termYears: 2,
          today: '2026-12-20',
        }),
      ).toMatchObject({
        expired: true,
        effectiveTermEnd: '2025-12-31',
        reason: 'dutchess_two_year_ward_requires_2026',
      });

      expect(
        evaluateNyEvenYearGuard({
          electionDate: '2025-11-04',
          officeTitleOrSlug: slug,
          termYears: 2,
          today: '2026-12-20',
        }),
      ).toMatchObject({
        expired: true,
        effectiveTermEnd: '2026-12-31',
        reason: 'dutchess_two_year_ward_requires_2026',
      });

      expect(
        evaluateNyEvenYearGuard({
          electionDate: '2026-11-03',
          officeTitleOrSlug: slug,
          termYears: 2,
          today: '2027-01-15',
        }),
      ).toMatchObject({
        expired: false,
        reason: null,
      });
    }
  });

  it('never seats 2025 two-year town terms ending Dec 31, 2026 or expired 2023 two-year city seats', () => {
    // Under New York Even-Year Law (L. 2023, ch. 741), a 2-year town term won in 2025 ends 2026-12-31.
    const town2025TwoYear = evaluateNyEvenYearGuard({
      electionDate: '2025-11-04',
      officeTitleOrSlug: 'ny-amenia-town-supervisor',
      jurisdictionKind: 'township',
      termYears: 2,
      today: '2026-12-20',
    });
    expect(town2025TwoYear).toMatchObject({
      expired: true,
      effectiveTermEnd: '2026-12-31',
      reason: 'ny_even_year_law_2025_two_year_ended_2026',
    });

    // City seat won in 2023 with 2-year term ended 2025-12-31.
    const city2023TwoYear = evaluateNyEvenYearGuard({
      electionDate: '2023-11-07',
      officeTitleOrSlug: 'ny-beacon-city-council-ward-1',
      jurisdictionKind: 'city',
      termYears: 2,
      today: '2026-12-20',
    });
    expect(city2023TwoYear).toMatchObject({
      expired: true,
      effectiveTermEnd: '2025-12-31',
      reason: 'ny_2023_city_two_year_ended_2025',
    });

    // 4-year town council seat won in 2023 still runs through 2027-12-31.
    const town2023FourYear = evaluateNyEvenYearGuard({
      electionDate: '2023-11-07',
      officeTitleOrSlug: 'ny-rhinebeck-town-council',
      jurisdictionKind: 'township',
      termYears: 4,
      today: '2026-12-20',
    });
    expect(town2023FourYear.expired).toBe(false);

    // 4-year town council seat won in 2025 runs 3-year transition term through 2028-12-31.
    const town2025FourYear = evaluateNyEvenYearGuard({
      electionDate: '2025-11-04',
      officeTitleOrSlug: 'ny-rhinebeck-town-council',
      jurisdictionKind: 'township',
      termYears: 4,
      today: '2027-01-15',
    });
    expect(town2025FourYear).toMatchObject({
      expired: false,
      effectiveTermEnd: '2028-12-31',
    });
  });

  it('enforces NY Even-Year Law and Dutchess ward guards inside seatClaim', () => {
    const jan1Rule = { month: 1, day: 1, nth_weekday: null, year_offset: 1 } as const;

    // 2025 2-year town supervisor: never seated.
    const res2025Sup = makeNyResult({
      office_key: 'ny-amenia-town-supervisor',
      election_date: '2025-11-04',
    });
    expect(seatClaim(res2025Sup, [res2025Sup], jan1Rule, 2, '2026-12-20')).toEqual({
      state: 'expired',
    });

    // 2025 Hyde Park town ward seat: expired even before Jan 1, 2027; take ONLY from 2026.
    const res2025Ward = makeNyResult({
      office_key: 'ny-hyde-park-town-council-ward-2',
      election_date: '2025-11-04',
    });
    expect(seatClaim(res2025Ward, [res2025Ward], jan1Rule, 2, '2026-12-20')).toEqual({
      state: 'expired',
    });

    // 2026 Hyde Park town ward seat: seated on 2027-01-15.
    const res2026Ward = makeNyResult({
      office_key: 'ny-hyde-park-town-council-ward-2',
      election_date: '2026-11-03',
    });
    expect(seatClaim(res2026Ward, [res2026Ward], jan1Rule, 2, '2027-01-15')).toMatchObject({
      state: 'seated',
      from: '2027-01-01',
    });

    // 2023 4-year town council seat: still seated on 2027-01-15.
    const res2023Council = makeNyResult({
      office_key: 'ny-rhinebeck-town-council',
      election_date: '2023-11-07',
    });
    expect(seatClaim(res2023Council, [res2023Council], jan1Rule, 4, '2027-01-15')).toMatchObject({
      state: 'seated',
      from: '2024-01-01',
    });
  });
});
