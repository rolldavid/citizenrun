import type { AllowedFilingRow } from '@citizenrun/shared';
import { PDFDocument, StandardFonts } from '@cantoo/pdf-lib';
import { describe, expect, it } from 'vitest';
import type { ParseContext } from '../../filings/types.ts';
import { resolveOffice } from './contest-maps/ny.ts';
import {
  GREENE_RESULTS_INDEX_URL,
  nyGreeneResults,
  parseGreeneResults,
  parseGreeneResultsLinks,
} from './ny-greene.ts';
import { ResultsFormatError } from './types.ts';

async function buildSyntheticPdf(pages: readonly (readonly string[])[]): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (const lines of pages) {
    const page = doc.addPage([612, 792]);
    let y = 760;
    for (const line of lines) {
      page.drawText(line, { x: 36, y, size: 8.5, font });
      y -= 13;
    }
  }
  return new Uint8Array(await doc.save());
}

const SAMPLE_INDEX_HTML = `<!doctype html>
<html>
  <body>
    <main>
      <h3>2026</h3>
      <p><a href="https://greenecountyny.gov/wp-content/uploads/2026/04/Official-Ve26.pdf">March 18, 2026</a></p>
      <p><a href="https://greenecountyny.gov/wp-content/uploads/2026/06/Unofficial-PE26.pdf">June 23, 2026</a></p>
      <h3>2025</h3>
      <p><a href="http://greenecountyny.gov/wp-content/uploads/2025/12/Official-GE25.pdf">November 4, 2025</a></p>
      <p><a href="https://greenecountyny.gov/wp-content/uploads/2025/04/Official-Ve25.pdf">March 18, 2025</a></p>
      <h3>2023</h3>
      <p><a href="https://greenecountyny.gov/wp-content/uploads/2023/12/GE23-4.pdf">November 7, 2023</a></p>
      <p><a href="https://greenecountyny.gov/wp-content/uploads/2023/07/PE23.pdf">June 27, 2023</a></p>
      <h3>2021</h3>
      <p><a href="https://greenecountyny.gov/wp-content/uploads/2021/12/GE21.pdf">November 2, 2021</a></p>
      <p><a href="https://example.invalid/wp-content/uploads/2025/12/Official-GE25.pdf">November 4, 2025</a></p>
    </main>
  </body>
</html>`;

describe('ny-greene-results', () => {
  it('exposes expected county-scoped source metadata', () => {
    expect(nyGreeneResults.id).toBe('ny-greene-results');
    expect(nyGreeneResults.state).toBe('NY');
    expect(nyGreeneResults.countyScoped).toBe(true);
    expect(nyGreeneResults.backfillListedDates).toBe(true);
    expect(nyGreeneResults.certifiedLabel).toBe('Official Results');
  });

  it('extracts official 2023+ general and 2026+ village PDFs, upgrading http to https and skipping primaries/older/foreign links', () => {
    const links = parseGreeneResultsLinks(SAMPLE_INDEX_HTML, GREENE_RESULTS_INDEX_URL);
    expect([...links.entries()]).toEqual([
      ['2026-03-18', 'https://greenecountyny.gov/wp-content/uploads/2026/04/Official-Ve26.pdf'],
      ['2025-11-04', 'https://greenecountyny.gov/wp-content/uploads/2025/12/Official-GE25.pdf'],
      ['2023-11-07', 'https://greenecountyny.gov/wp-content/uploads/2023/12/GE23-4.pdf'],
    ]);
  });

  it('parses 2023 Contest Overview format with EDs reported and fused party breakdown lines', async () => {
    const pdf = await buildSyntheticPdf([
      [
        'Official Results',
        'Greene County',
        'General Election 2023',
        'November 7, 2023',
        'Contest Overview Report',
        'Supervisor - Town of Ashland (Vote for 1)',
        'Town of Ashland: EDs reported: 1 of 1 100.00%',
        'Alice Mercer (REP, CON) 240 60.00%',
        'REP 200 50.00%',
        'CON 40 10.00%',
        'David Ortiz (DEM) 155 38.75%',
        'DEM 155 38.75%',
        'Write-in 5 1.25%',
        'Total 400 100.00%',
        'Council Member - Town of Ashland (Vote for 2)',
        'Town of Ashland: EDs reported: 1 of 1 100.00%',
        'Hannah Brooks (REP) 220 35.48%',
        'Samuel Reid (REP, CON) 210 33.87%',
        'REP 180 29.03%',
        'CON 30 4.84%',
        'Clara Vance (DEM) 185 29.84%',
        'Write-in 5 0.81%',
        'Total 620 100.00%',
        'State Proposal 1 (Vote for 1)',
        'Town of Ashland: EDs reported: 1 of 1 100.00%',
        'Yes 260 65.00%',
        'No 140 35.00%',
        'Total 400 100.00%',
      ],
    ]);

    const parsed = await parseGreeneResults(pdf, '2023-11-07');
    expect(parsed.official).toBe(true);
    expect(parsed.tallies).toEqual([
      {
        contestName: 'Council Member - Town of Ashland',
        jurisdictionText: 'Greene County',
        districtText: null,
        partyText: null,
        electionLabel: '2023 General Election',
        magnitude: 2,
        candidates: [
          { name: 'Clara Vance', partyText: 'DEM', votes: 185, writeIn: false },
          { name: 'Hannah Brooks', partyText: 'REP', votes: 220, writeIn: false },
          { name: 'Samuel Reid', partyText: 'REP', votes: 210, writeIn: false },
        ],
        writeInTotal: 5,
      },
      {
        contestName: 'Supervisor - Town of Ashland',
        jurisdictionText: 'Greene County',
        districtText: null,
        partyText: null,
        electionLabel: '2023 General Election',
        magnitude: 1,
        candidates: [
          { name: 'Alice Mercer', partyText: 'REP', votes: 240, writeIn: false },
          { name: 'David Ortiz', partyText: 'DEM', votes: 155, writeIn: false },
        ],
        writeInTotal: 5,
      },
    ]);
  });

  it('normalizes split Official ligature ("O fficial Results") and parses 2025 general and 2026 village Contest Overviews', async () => {
    const ge25 = await buildSyntheticPdf([
      [
        'O fficial Results',
        'Greene County',
        'General Election 2025',
        'November 4, 2025',
        'Contest Overview Report',
        'Town Clerk/ Collector - Town of Catskill (Vote for 1)',
        'Town of Catskill: Precincts reported: 11 of 11 100.00%',
        'Nora Bennett (REP, CON) 1,850 61.67%',
        'REP 1,500 50.00%',
        'CON 350 11.67%',
        'Owen Park (DEM) 1,140 38.00%',
        'Write-in 10 0.33%',
        'Total 3,000 100.00%',
        'Superintendent of Highways - Town of Catskill (Vote for 1)',
        'Town of Catskill: Precincts reported: 11 of 11 100.00%',
        'Victor Hayes (REP) 2,100 99.53%',
        'Write-in 10 0.47%',
        'Total 2,110 100.00%',
        'Supervisor - Town of Jewett (Vote for 1)',
        'Town of Jewett: Precincts reported: 1 of 1 100.00%',
        'Gregory Mercer (REP) 194 72.66%',
        'Write-in Clara Vance 70 26.22%',
        'Write-in misc. 3',
        'Total',
        '267',
        '100.00%',
      ],
    ]);

    const parsedGe25 = await parseGreeneResults(ge25, '2025-11-04');
    expect(parsedGe25.official).toBe(true);
    expect(parsedGe25.tallies).toHaveLength(3);
    expect(parsedGe25.tallies.find((t) => t.contestName.startsWith('Town Clerk'))).toMatchObject({
      contestName: 'Town Clerk/ Collector - Town of Catskill',
      electionLabel: '2025 General Election',
      magnitude: 1,
      writeInTotal: 10,
    });
    expect(parsedGe25.tallies.find((t) => t.contestName === 'Supervisor - Town of Jewett')).toEqual(
      {
        contestName: 'Supervisor - Town of Jewett',
        jurisdictionText: 'Greene County',
        districtText: null,
        partyText: null,
        electionLabel: '2025 General Election',
        magnitude: 1,
        candidates: [
          { name: 'Clara Vance', partyText: null, votes: 70, writeIn: true },
          { name: 'Gregory Mercer', partyText: 'REP', votes: 194, writeIn: false },
        ],
        writeInTotal: 3,
      },
    );

    const ve26 = await buildSyntheticPdf([
      [
        'O fficial Results',
        'Greene County',
        'Village Election 2026',
        'March 18, 2026',
        'Contest Overview Report',
        'Mayor (Vote for 1)',
        'Village of Athens: Precincts reported: 1 of 1 100.00%',
        'Elena Flores 312 100.00%',
        'Total 312 100.00%',
        'Trustee (Vote for 2)',
        'Village of Athens: Precincts reported: 1 of 1 100.00%',
        'Marcus Webb 295 51.75%',
        'Priya Patel 270 47.37%',
        'Write-in 5 0.88%',
        'Total 570 100.00%',
      ],
    ]);

    const parsedVe26 = await parseGreeneResults(ve26, '2026-03-18');
    expect(parsedVe26.official).toBe(true);
    expect(parsedVe26.tallies).toHaveLength(2);
    expect(parsedVe26.tallies[0]).toMatchObject({
      contestName: 'Mayor - Village of Athens',
      electionLabel: '2026 Village Election',
    });
    expect(parsedVe26.tallies[1]).toMatchObject({
      contestName: 'Trustee - Village of Athens',
      magnitude: 2,
      writeInTotal: 5,
    });
  });

  it('rejects unofficial Contest Overview PDFs', async () => {
    const unofficial = await buildSyntheticPdf([
      [
        'Unofficial Results',
        'Greene County',
        'General Election 2025',
        'Contest Overview',
        'Supervisor for Town of Catskill',
        '(Vote for 1)',
        'Precincts reported: 11 / 11',
        'Votes',
        'Alice Mercer 1,000 100.00%',
        'Total 1,000',
      ],
    ]);
    await expect(parseGreeneResults(unofficial, '2025-11-04')).rejects.toThrow(ResultsFormatError);
  });

  it('resolves Greene town and village contest headings through NY contest-map rules', () => {
    const parseCtx: ParseContext = {
      state: 'NY',
      today: '2026-12-27',
      checkedAt: '2026-12-27T00:00:00.000Z',
      jurisdictions: [
        {
          key: 'census:170834',
          kind: 'township',
          name: 'Catskill town',
          parentKey: 'census:170831',
        },
        { key: 'census:131358', kind: 'township', name: 'Athens town', parentKey: 'census:170831' },
        { key: 'census:170841', kind: 'city', name: 'Athens village', parentKey: 'census:170831' },
        { key: 'census:170831', kind: 'county', name: 'Greene County', parentKey: null },
      ],
      districts: [],
      offices: [
        {
          slug: 'ny-catskill-town-clerk',
          jurisdictionKey: 'census:170834',
          officeTypeId: 'township-officer',
          title: 'Catskill town Clerk',
          districtKey: 'tiger:cousub:3603913002',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ny-catskill-town-supervisor',
          jurisdictionKey: 'census:170834',
          officeTypeId: 'township-board',
          title: 'Catskill town Supervisor',
          districtKey: 'tiger:cousub:3603913002',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ny-catskill-town-highway-superintendent',
          jurisdictionKey: 'census:170834',
          officeTypeId: 'township-officer',
          title: 'Catskill town Superintendent of Highways',
          districtKey: 'tiger:cousub:3603913002',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ny-athens-village-mayor',
          jurisdictionKey: 'census:170841',
          officeTypeId: 'mayor',
          title: 'Athens village Mayor',
          districtKey: 'tiger:place:3602902',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ny-athens-village-trustee',
          jurisdictionKey: 'census:170841',
          officeTypeId: 'city-council',
          title: 'Athens village Trustee',
          districtKey: 'tiger:place:3602902',
          seats: 1,
          placeholder: false,
        },
      ],
      elections: [],
      tracks: [],
      officeholders: [],
    };

    const makeRow = (officeText: string, electionDate: string): AllowedFilingRow => ({
      name: 'Alice Mercer',
      first_name: 'Alice',
      middle_name: null,
      last_name: 'Mercer',
      suffix: null,
      office_text: officeText,
      district_text: null,
      jurisdiction_text: 'Greene County',
      party: null,
      filed_on: null,
      status: 'on_ballot',
      election_date: electionDate,
      source_url: 'https://greenecountyny.gov/wp-content/uploads/2025/12/Official-GE25.pdf',
    });

    expect(
      resolveOffice(makeRow('Town Clerk/ Collector - Town of Catskill', '2025-11-04'), parseCtx),
    ).toBe('ny-catskill-town-clerk');
    expect(resolveOffice(makeRow('Supervisor - Town of Catskill', '2025-11-04'), parseCtx)).toBe(
      'ny-catskill-town-supervisor',
    );
    expect(
      resolveOffice(
        makeRow('Superintendent of Highways - Town of Catskill', '2025-11-04'),
        parseCtx,
      ),
    ).toBe('ny-catskill-town-highway-superintendent');
    expect(resolveOffice(makeRow('Mayor - Village of Athens', '2026-03-18'), parseCtx)).toBe(
      'ny-athens-village-mayor',
    );
    expect(resolveOffice(makeRow('Trustee - Village of Athens', '2026-03-18'), parseCtx)).toBe(
      'ny-athens-village-trustee',
    );
  });
});
