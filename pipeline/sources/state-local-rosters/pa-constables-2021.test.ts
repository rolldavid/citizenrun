import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { fixturePdf } from '../../__fixtures__/s06/zz-pdf.ts';
import type { FetchRequest, Fetcher } from '../../lib/fetch/types.ts';
import { fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  PA_2021_COUNTY_RESULT_SOURCES,
  PA_2027_CONSTABLE_ELECTION_DATE,
  PA_2027_COUNTY_RESULT_SOURCES,
  PA_COUNTY_CONSTABLE_RESULTS_2021,
  PA_ERIE_COURT_CONSTABLES,
  PA_ERIE_COURT_CONSTABLES_LANDING_URL,
  PA_ERIE_COURT_CONSTABLES_URL,
  buildPa2027CountyResultSource,
  collectPaCountyConstableResults,
  derivePaConstableBoardSizes,
  discoverErieCourtConstablesPdfUrl,
  extractCountyWinnersForPccdJoin,
  firstMondayOfJanuary,
  gatePaWriteInConstables,
  mergePaConstableWinnersWithWriteIns,
  paConstableTermDates,
  parsePa2021LiveVoterTurnoutXml,
  parsePa2021ResultsHtml,
  parsePa2021ResultsText,
  parsePa2021WprdcCsv,
  parsePaCountyConstableListText,
  parsePaCountyWriteInConstablesCsv,
  parsePaCountyWriteInConstablesText,
  parsePaErieCourtConstablesPages,
  readPaCountyConstableResults,
  readPaErieCourtConstables,
  selectSupplementalPaTownshipAuditors,
  stripPrivateContactDetails,
} from './pa-constables-2021.ts';
import { parsePaAcceptanceStatusCsv } from '../state-results/pa-writein-acceptance.ts';
import {
  PA_PCCD_CONSTABLES_URL,
  extractPaPccdCertifiedRecords,
  joinPccdWithCountyWinners,
} from './pa-pccd-constables.ts';

function makeSimplePdf(lines: readonly string[]): Uint8Array {
  return fixturePdf([lines.join('\n')]);
}

describe('Pennsylvania 2021/2023 county constable & township auditor unified reader', () => {
  it('registers verified 2021 and 2023 PA county election sources with unofficial status tagged accurately', () => {
    expect(PA_2021_COUNTY_RESULT_SOURCES.length).toBeGreaterThanOrEqual(45);
    const byId = new Map(PA_2021_COUNTY_RESULT_SOURCES.map((s) => [s.id, s]));
    expect(byId.get('pa-lehigh-2021')).toMatchObject({
      format: 'xml',
      officialStatus: 'unofficial',
      url: 'https://www.livevoterturnout.com/ENR/lehighpaenr/1/summary_1.xml',
    });
    expect(byId.get('pa-luzerne-2021')?.officialStatus).toBe('unofficial');
    expect(byId.get('pa-schuylkill-2021')?.officialStatus).toBe('unofficial');
    expect(byId.get('pa-allegheny-2021')?.format).toBe('csv');
    expect(byId.get('pa-lebanon-2023')?.electionYear).toBe(2023);
    expect(PA_2021_COUNTY_RESULT_SOURCES.every((s) => s.url.startsWith('https://'))).toBe(true);
  });

  it('parses PDF summary reports for constable town/ward/size, rejects bare collision names, and extracts 6-year township auditors only', () => {
    const samplePdfText = [
      'Official Results - November 2, 2021 Municipal Election',
      '',
      'CONSTABLE BETHLEHEM CITY WARD 1',
      'Vote For 1',
      'DEM John A. Rivera                      412    64.2%',
      'REP Mark T. Keller                      220    34.3%',
      'Write-In                                 10     1.5%',
      '',
      'CONSTABLE BETHLEHEM CITY WARD 2',
      'Vote For 1',
      'Write-In                                 18   100.0%',
      '',
      'CONSTABLE BETHLEHEM TOWNSHIP',
      'Vote For 2',
      'REP Sarah E. Kline                      815    52.0%',
      'DEM Daniel P. Morris                    740    47.2%',
      'Write-In                                 12     0.8%',
      '',
      'CONSTABLE BETHLEHEM',
      'Vote For 1',
      'DEM Ambiguous Candidate                 150   100.0%',
      '',
      'CONSTABLE HANOVER TOWNSHIP',
      'Vote For 1',
      'No Valid Petition Filed',
      '',
      'AUDITOR BETHLEHEM TOWNSHIP (6 Year Term)',
      'Vote For 1',
      'DEM Patricia L. Gomez                   902    55.0%',
      'REP Bruce H. Meyer                      738    45.0%',
      '',
      'AUDITOR BETHLEHEM TOWNSHIP (2 Year Term)',
      'Vote For 1',
      'REP Expired Shortterm                   510   100.0%',
      '',
      'AUDITOR LOWER NAZARETH TOWNSHIP (6 Year Term)',
      'Vote For 1',
      'DAR Angela R. Novak                     610   100.0%',
      '',
      'COUNTY AUDITOR',
      'Vote For 2',
      'DEM County Officer                      4000   100.0%',
    ].join('\n');

    const parsed = parsePa2021ResultsText(samplePdfText, {
      county: 'Northampton',
      electionYear: 2021,
      officialStatus: 'official',
      sourceUrl:
        'https://www.norcopa.gov/corecode/uploads/document6/uploaded_pdfs/corecode/ge2021_242.pdf',
    });

    // Bare "Bethlehem" without City/Township type word is rejected cleanly into unread.
    expect(parsed.unread).toContain(
      'ambiguous_municipality_missing_type_word:northampton|bethlehem',
    );

    // Four resolved constable contests: Bethlehem City W1 & W2, Bethlehem Twp (Vote For 2), Hanover Twp (no candidate).
    expect(
      parsed.constables.map((c) => [
        c.municipality,
        c.unitKind,
        c.ward,
        c.voteFor,
        c.outcomeKind,
        c.winners.map((w) => [w.holder.full, w.party]),
      ]),
    ).toEqual([
      ['Bethlehem', 'city', 'Ward 1', 1, 'ballot_winner', [['John A. Rivera', 'DEM']]],
      ['Bethlehem', 'city', 'Ward 2', 1, 'write_in_only', []],
      [
        'Bethlehem',
        'township',
        null,
        2,
        'ballot_winner',
        [
          ['Sarah E. Kline', 'REP'],
          ['Daniel P. Morris', 'DEM'],
        ],
      ],
      ['Hanover', 'township', null, 1, 'no_candidate', []],
    ]);

    // Unified board-size derivation from the exact same parsed contests:
    // Bethlehem City -> 2 wards (2 seats); Bethlehem Township -> Vote For 2 (2 seats); Hanover Township -> 1 seat.
    expect(
      parsed.boardSizes.map((b) => [b.municipality, b.unitKind, b.seatCount, b.wards]),
    ).toEqual([
      ['Bethlehem', 'city', 2, ['Ward 1', 'Ward 2']],
      ['Bethlehem', 'township', 2, []],
      ['Hanover', 'township', 1, []],
    ]);

    // Only 6-year township auditors survive (2-year expired term and County Auditor are dropped).
    expect(parsed.auditors.map((a) => [a.township, a.holder.full, a.party, a.termEnd])).toEqual([
      ['Bethlehem', 'Patricia L. Gomez', 'DEM', '2028'],
      ['Lower Nazareth', 'Angela R. Novak', 'DEM/REP', '2028'],
    ]);
  });

  it('derives ward + high constable sizes for warded boroughs in the same pass', () => {
    const text = [
      'CONSTABLE DARLINGTON BOROUGH WARD 1',
      'Vote For 1',
      'REP Owen Grant                          120   100.0%',
      'CONSTABLE DARLINGTON BOROUGH WARD 2',
      'Vote For 1',
      'DEM Nora Hayes                          110   100.0%',
      'HIGH CONSTABLE DARLINGTON BOROUGH',
      'Vote For 1',
      'DAR Peter Walsh                         215   100.0%',
    ].join('\n');

    const parsed = parsePa2021ResultsText(text, {
      county: 'Beaver',
      electionYear: 2021,
      officialStatus: 'official',
      sourceUrl:
        'https://www.beavercountypa.gov/getmedia/32706371-5dab-436d-8241-c858d3bfa6bb/SummaryResults11022021.pdf',
    });

    const sizes = derivePaConstableBoardSizes(parsed.constables);
    expect(sizes).toEqual([
      {
        county: 'Beaver',
        municipality: 'Darlington',
        unitKind: 'borough',
        electionYear: 2021,
        seatCount: 3,
        arrangement: 'by_district',
        wards: ['Ward 1', 'Ward 2'],
        wardSeatCounts: { 'Ward 1': 1, 'Ward 2': 1 },
        hasHighConstable: true,
        sourceUrl:
          'https://www.beavercountypa.gov/getmedia/32706371-5dab-436d-8241-c858d3bfa6bb/SummaryResults11022021.pdf',
        derivedFrom:
          '44 Pa.C.S. § 7113: 2 ward constable contests plus high constable in 2021 county results',
      },
    ]);
  });

  it('selects supplemental 2021 township auditors ONLY where the PA DCED state list has fewer than 3', () => {
    const text = [
      'AUDITOR EDEN TOWNSHIP (6 Year Term)',
      'Vote For 1',
      'REP Hannah Weaver                       320   100.0%',
      'AUDITOR FULTON TOWNSHIP (6 Year Term)',
      'Vote For 1',
      'DEM Samuel King                         290   100.0%',
      'AUDITOR DRUMORE TOWNSHIP (6 Year Term)',
      'Vote For 1',
      'REP Existing Member                     250   100.0%',
    ].join('\n');

    const parsed = parsePa2021ResultsText(text, {
      county: 'Lancaster',
      electionYear: 2021,
      officialStatus: 'official',
      sourceUrl:
        'https://vr.co.lancaster.pa.us/ElectionReturns/November_2,_2021_-_Municipal_Election/Categories.html',
    });

    const stateListAuditors = new Map<
      string,
      { readonly count: number; readonly personKeys?: ReadonlySet<string> }
    >([
      // Eden already has 3 auditors on PA DCED -> skip!
      ['lancaster|eden', { count: 3 }],
      // Fulton has only 1 auditor on PA DCED -> accept Samuel King!
      ['lancaster|fulton', { count: 1, personKeys: new Set(['other person']) }],
      // Drumore has 2 auditors on PA DCED, and Existing Member is already one of them -> skip duplicate!
      ['lancaster|drumore', { count: 2, personKeys: new Set(['existing member']) }],
    ]);

    const result = selectSupplementalPaTownshipAuditors(
      parsed.auditors,
      stateListAuditors,
      '2026-12-26',
    );
    expect(result.skippedFullStateList).toBe(1);
    expect(result.skippedDuplicateStateHolder).toBe(1);
    expect(
      result.rows.map((r) => [
        r.unit.county,
        r.unit.name,
        r.unit.kind,
        r.officeTitle,
        r.holder?.full,
        r.termEnd,
      ]),
    ).toEqual([['Lancaster', 'Fulton', 'township', 'Auditor', 'Samuel King', '2028']]);
  });

  it('parses Lehigh LiveVoterTurnout XML with DEM/REP/DAR leading prefixes and joins cleanly to PCCD', () => {
    const lehighXml = `<?xml version="1.0" encoding="UTF-8"?>
<ElectionResult>
  <Contest text="Constable Allentown City Ward 1" voteFor="1">
    <Choice text="DEM Maria Alvarez" totalVotes="512" isWriteIn="false" />
    <Choice text="Write-In" totalVotes="4" isWriteIn="true" />
  </Contest>
  <Contest text="Constable Emmaus Borough" voteFor="1">
    <Choice text="REP Thomas Becker" totalVotes="890" isWriteIn="false" />
    <Choice text="Write-In" totalVotes="5" isWriteIn="true" />
  </Contest>
  <Contest text="Constable Whitehall Township" voteFor="1">
    <Choice text="DAR Devon Carter" totalVotes="1420" isWriteIn="false" />
  </Contest>
  <Contest text="Constable Salisbury Township" voteFor="1">
    <Choice text="DEM Frank Miller" totalVotes="730" isWriteIn="false" />
  </Contest>
</ElectionResult>`;

    const lehighParsed = parsePa2021LiveVoterTurnoutXml(lehighXml, {
      county: 'Lehigh',
      electionYear: 2021,
      officialStatus: 'unofficial',
      sourceUrl: 'https://www.livevoterturnout.com/ENR/lehighpaenr/1/summary_1.xml',
    });

    const countyWinners = extractCountyWinnersForPccdJoin(lehighParsed.constables);
    expect(countyWinners).toHaveLength(4);

    const pccdHtml = `<table>
      <tr><th>County</th><th>Last Name</th><th>First Name</th><th>Type</th><th>Cert Expiration</th></tr>
      <tr><td>Lehigh</td><td>ALVAREZ</td><td>MARIA</td><td>Constable</td><td>12/31/2026</td></tr>
      <tr><td>Lehigh</td><td>BECKER</td><td>THOMAS</td><td>Constable</td><td>12/31/2027</td></tr>
      <tr><td>Lehigh</td><td>CARTER</td><td>DEVON</td><td>Constable</td><td>12/31/2026</td></tr>
    </table>`;

    const extracted = extractPaPccdCertifiedRecords(pccdHtml, {
      sourceUrl: PA_PCCD_CONSTABLES_URL,
      readOn: '2026-12-26',
    });
    const joined = joinPccdWithCountyWinners(extracted?.records ?? [], countyWinners);

    expect(joined.rows.map((r) => [r.unit.name, r.unit.kind, r.seat, r.holder?.full])).toEqual([
      ['Allentown', 'city', 'Ward 1', 'Maria Alvarez'],
      ['Emmaus', 'borough', null, 'Thomas Becker'],
      ['Whitehall', 'township', null, 'Devon Carter'],
    ]);
    // Frank Miller won in 2021 but is absent from PCCD -> last elected only, not sitting.
    expect(joined.lastElectedOnly.map((w) => [w.municipality, w.holder.full, w.status])).toEqual([
      ['Salisbury', 'Frank Miller', 'last_elected_unconfirmed'],
    ]);
  });

  it('parses Allegheny WPRDC CSV and Delaware/Greene HTML summary formats', () => {
    const csv = [
      'contest_name,choice_name,party_name,total_votes,vote_for',
      'Constable Dormont Borough,Jane Doe,DEM,410,1',
      'Constable Dormont Borough,Jane Doe,REP,320,1',
      'Constable Dormont Borough,Write-in,NON,15,1',
      'Constable Elizabeth Township,John Roe,REP,612,1',
    ].join('\n');

    const csvParsed = parsePa2021WprdcCsv(csv, {
      county: 'Allegheny',
      electionYear: 2021,
      officialStatus: 'official',
      sourceUrl: 'https://data.wprdc.org/datastore/dump/73b61240-e3c5-444c-bd1b-68d19d5eb4d5',
    });
    expect(
      csvParsed.constables.map((c) => [
        c.municipality,
        c.unitKind,
        c.winners[0]?.holder.full,
        c.winners[0]?.votes,
        c.winners[0]?.party,
      ]),
    ).toEqual([
      ['Dormont', 'borough', 'Jane Doe', 730, 'DEM/REP'],
      ['Elizabeth', 'township', 'John Roe', 612, 'REP'],
    ]);

    const html = `<table>
      <tr><th>CONSTABLE EDEN TOWNSHIP (Vote For 1)</th></tr>
      <tr><td>REP Samuel Hershey</td><td>518</td></tr>
      <tr><td>Write-In</td><td>3</td></tr>
    </table>`;
    const htmlParsed = parsePa2021ResultsHtml(html, {
      county: 'Lancaster',
      electionYear: 2021,
      officialStatus: 'official',
      sourceUrl:
        'https://vr.co.lancaster.pa.us/ElectionReturns/November_2,_2021_-_Municipal_Election/Categories.html',
    });
    expect(htmlParsed.constables).toHaveLength(1);
    expect(htmlParsed.constables[0]?.winners[0]?.holder.full).toBe('Samuel Hershey');
  });
});

describe('Erie County Court of Common Pleas & PA county certified constable list reader', () => {
  it('uses the verified Erie court PDF URL and strips private contact details cleanly', () => {
    expect(PA_ERIE_COURT_CONSTABLES_URL).toBe(
      'https://courts.eriecountypa.gov/wp-content/uploads/2026/08/Constables-2026-8-27-26-update.pdf',
    );
    expect(PA_ERIE_COURT_CONSTABLES.url).toBe(PA_ERIE_COURT_CONSTABLES_URL);
    expect(
      stripPrivateContactDetails(
        'John A. Smith 1234 Peach St, Erie, PA 16501 (814) 555-0199 jsmith@example.test PO Box 99',
      ),
    ).toBe('John A. Smith');
  });

  it('drops every deputy and vacant line, strips home addresses/phones/emails, and enforces borough/township type words', () => {
    const erieListText = [
      'Erie County Court of Common Pleas Certified Constables',
      'Updated 8/27/2026',
      '',
      'Erie City Ward 1          Michael J. Brennan     1234 Peach St, Erie, PA 16501    814-555-0101   mbrennan@example.test   12/31/2027',
      'Erie City Ward 1          Deputy Kevin Ward      567 State St, Erie, PA 16501     814-555-0102   12/31/2027',
      'Erie City Ward 2          Vacant',
      'Millcreek Township        Laura K. Novak         4810 West Ridge Rd, Erie, PA 16506  814-555-0103   12/31/2026',
      'North East Borough        David R. Porter        PO Box 112, North East, PA 16428  814-555-0104   12/31/2027',
      'North East Township       Steven M. Clark        9001 Station Rd, North East, PA 16428  814-555-0105  12/31/2027',
      'North East                Bare Ambiguous         100 Main St  814-555-0106  12/31/2027',
      'Girard Borough            Rachel L. Evans        220 Main St, Girard, PA 16417    814-555-0107   12/31/2027',
      'Girard Township           Dep. Charles Ross      8800 Ridge Rd, Girard, PA 16417  814-555-0108   12/31/2027',
    ].join('\n');

    const parsed = parsePaCountyConstableListText(erieListText, {
      directory: PA_ERIE_COURT_CONSTABLES.key,
      county: 'Erie',
      sourceUrl: PA_ERIE_COURT_CONSTABLES_URL,
      readOn: '2026-12-26',
    });

    expect(parsed).not.toBeNull();
    expect(parsed?.skippedDeputies).toBe(2);
    expect(parsed?.skippedVacancies).toBe(1);
    expect(parsed?.unread).toContain('ambiguous_municipality_missing_type_word:erie|north east');

    expect(
      parsed?.rows.map((r) => [
        r.unit.county,
        r.unit.name,
        r.unit.kind,
        r.seat,
        r.holder?.full,
        r.selection,
      ]),
    ).toEqual([
      ['Erie', 'Erie', 'city', 'Ward 1', 'Michael J. Brennan', 'elected'],
      ['Erie', 'Girard', 'borough', null, 'Rachel L. Evans', 'elected'],
      ['Erie', 'Millcreek', 'township', null, 'Laura K. Novak', 'elected'],
      ['Erie', 'North East', 'borough', null, 'David R. Porter', 'elected'],
      ['Erie', 'North East', 'township', null, 'Steven M. Clark', 'elected'],
    ]);

    // Zero private contact details in any emitted row or quote!
    const serialized = JSON.stringify(parsed?.rows);
    expect(serialized).not.toMatch(
      /555-|example\.test|Peach St|State St|West Ridge|Station Rd|Main St|Ridge Rd|PO Box|16501|16506|16428|16417/iu,
    );
  });

  it('discovers the newest Erie court constables PDF link and parses the real 4-column table layout cleanly', () => {
    const landingHtml = `
      <a href="https://courts.eriecountypa.gov/wp-content/uploads/2026/04/ConstableReviewBoardProcedures.pdf">Open PDF</a>
      <a href="https://courts.eriecountypa.gov/wp-content/uploads/2026/04/ConstableReviewBoardComplaintFILLABLEFORM.pdf">Open Fillable PDF</a>
      <a href="https://courts.eriecountypa.gov/wp-content/uploads/2026/02/Constables-2026-2-10-26-update.pdf">Old PDF</a>
      <a href="https://courts.eriecountypa.gov/wp-content/uploads/2026/08/Constables-2026-8-27-26-update.pdf">Open PDF</a>
    `;
    expect(
      discoverErieCourtConstablesPdfUrl(landingHtml, PA_ERIE_COURT_CONSTABLES_LANDING_URL),
    ).toBe(
      'https://courts.eriecountypa.gov/wp-content/uploads/2026/08/Constables-2026-8-27-26-update.pdf',
    );

    const pages = [
      [
        [{ str: 'APPROVED CONSTABLE LIST 8/27/2026', x: 301, y: 560, width: 10 }],
        [
          { str: 'NAME', x: 68, y: 520, width: 10 },
          { str: 'TELEPHONE', x: 115, y: 520, width: 10 },
          { str: 'ADDRESS', x: 215, y: 520, width: 10 },
          { str: 'DISTRICT', x: 318, y: 520, width: 10 },
          { str: 'FIREARM CERTIFIED', x: 364, y: 520, width: 10 },
          { str: 'PCCD EXPIRATION', x: 485, y: 520, width: 10 },
          { str: 'INSURANCE EXPIRATION', x: 538, y: 520, width: 10 },
          { str: 'E-MAIL', x: 699, y: 520, width: 10 },
        ],
        [
          { str: 'Byers, Christopher 814-555-0101', x: 55, y: 500, width: 10 },
          { str: '100 Main St, Lake City PA 16423', x: 163, y: 500, width: 10 },
          { str: 'Lake City', x: 314, y: 500, width: 10 },
          { str: 'Yes', x: 381, y: 500, width: 10 },
          { str: '12/31/2026', x: 491, y: 500, width: 10 },
          { str: '2/12/2027', x: 558, y: 500, width: 10 },
          { str: 'cbyers@example.test', x: 652, y: 500, width: 10 },
        ],
        [
          { str: 'Diehl, Daryl Jr.', x: 55, y: 480, width: 10 },
          { str: '814-555-0102', x: 113, y: 480, width: 10 },
          { str: '200 Elm St, McKean PA 16426', x: 163, y: 480, width: 10 },
          { str: 'McKean Township', x: 301, y: 480, width: 10 },
          { str: 'Yes', x: 381, y: 480, width: 10 },
          { str: '12/31/2026', x: 491, y: 480, width: 10 },
          { str: '2/12/2027', x: 558, y: 480, width: 10 },
          { str: 'ddiehl@example.test', x: 652, y: 480, width: 10 },
        ],
        [
          { str: 'Trejchel, Todd', x: 55, y: 460, width: 10 },
          { str: '814-555-0103', x: 113, y: 460, width: 10 },
          { str: '300 Peach St, Erie PA 16501', x: 163, y: 460, width: 10 },
          { str: '5th Ward', x: 307, y: 460, width: 10 },
          { str: 'Erie', x: 338, y: 460, width: 10 },
          { str: 'Yes', x: 381, y: 460, width: 10 },
          { str: '12/31/2026', x: 491, y: 460, width: 10 },
          { str: '2/12/2027', x: 558, y: 460, width: 10 },
          { str: 'ttrejchel@example.test', x: 652, y: 460, width: 10 },
        ],
        [
          { str: 'Gates, Richard', x: 55, y: 440, width: 10 },
          { str: '814-555-0104', x: 113, y: 440, width: 10 },
          { str: '400 Oak St, North East PA 16428', x: 163, y: 440, width: 10 },
          { str: 'North East', x: 311, y: 440, width: 10 },
          { str: 'Yes', x: 381, y: 440, width: 10 },
          { str: '12/31/2026', x: 491, y: 440, width: 10 },
        ],
        [
          { str: 'Walter Miller', x: 55, y: 420, width: 10 },
          { str: '814-555-0105', x: 113, y: 420, width: 10 },
          { str: '500 Pine St, Pleasantville PA 16341', x: 163, y: 420, width: 10 },
          { str: 'out of county', x: 308, y: 420, width: 10 },
          { str: 'Yes', x: 381, y: 420, width: 10 },
          { str: '12/31/2026', x: 491, y: 420, width: 10 },
        ],
      ],
    ];

    const parsed = parsePaErieCourtConstablesPages(pages, {
      directory: PA_ERIE_COURT_CONSTABLES.key,
      county: 'Erie',
      sourceUrl: PA_ERIE_COURT_CONSTABLES_URL,
      readOn: '2026-12-27',
    });

    expect(parsed).not.toBeNull();
    expect(parsed?.skippedOutOfCounty).toBe(1);
    expect(parsed?.unread).toEqual(['ambiguous_municipality_missing_type_word:erie|north east']);
    expect(parsed?.rows.map((r) => [r.unit.name, r.unit.kind, r.seat, r.holder?.full])).toEqual([
      ['Erie', 'city', 'Ward 5', 'Todd Trejchel'],
      ['Lake City', 'borough', null, 'Christopher Byers'],
      ['McKean', 'township', null, 'Daryl Diehl Jr.'],
    ]);
    const serialized = JSON.stringify(parsed?.rows);
    expect(serialized).not.toMatch(
      /555-|example\.test|Main St|Elm St|Peach St|16423|16426|16501/iu,
    );
  });

  it('streams the Erie court landing page and PDF strictly with transientStream: true', async () => {
    const landingHtml = `<a href="${PA_ERIE_COURT_CONSTABLES_URL}">Open PDF</a>`;
    const pdfBytes = makeSimplePdf([
      'Erie County Court of Common Pleas Certified Constables',
      'Erie City Ward 1',
      'Michael J. Brennan 1234 Peach St, Erie, PA 16501 814-555-0101 12/31/2027',
      'Deputy Kevin Ward 567 State St, Erie, PA 16501 814-555-0102 12/31/2027',
      'Millcreek Township',
      'Laura K. Novak 4810 West Ridge Rd, Erie, PA 16506 814-555-0103 12/31/2026',
    ]);

    const bucket = createMemoryBucket();
    const requests: FetchRequest[] = [];
    const fetcher: Fetcher = {
      fetch: () => Promise.reject(new Error('must use transientStream, never fetch')),
      download: () => Promise.reject(new Error('must use transientStream, never download')),
      async stream(req, consume) {
        requests.push(req);
        const isLanding = req.url === PA_ERIE_COURT_CONSTABLES_LANDING_URL;
        const payload = isLanding ? Buffer.from(landingHtml, 'utf8') : Buffer.from(pdfBytes);
        const outcome = await consume(Readable.from([payload]), {
          status: 200,
          contentType: isLanding ? 'text/html' : 'application/pdf',
          etag: null,
          lastModified: null,
          contentRange: null,
          contentLength: payload.length,
        });
        return {
          kind: 'streamed',
          finalUrl: req.url,
          status: 200,
          bytes: payload.length,
          aborted: outcome === 'abort',
        };
      },
    };

    const read = await readPaErieCourtConstables(
      fixtureContext({ bucket, fetcher, now: new Date('2026-12-26T12:00:00.000Z') }),
    );
    expect(requests).toHaveLength(2);
    expect(requests[0]).toMatchObject({
      url: PA_ERIE_COURT_CONSTABLES_LANDING_URL,
      transientStream: true,
      class: 'adapter',
      state: 'PA',
    });
    expect(requests[1]).toMatchObject({
      url: PA_ERIE_COURT_CONSTABLES_URL,
      transientStream: true,
      class: 'adapter',
      state: 'PA',
    });
    expect(read.kind).toBe('ok');
    if (read.kind === 'ok') {
      expect(read.rows.map((r) => [r.unit.name, r.unit.kind, r.seat, r.holder?.full])).toEqual([
        ['Erie', 'city', 'Ward 1', 'Michael J. Brennan'],
        ['Millcreek', 'township', null, 'Laura K. Novak'],
      ]);
      const serialized = JSON.stringify(read.rows);
      expect(serialized).not.toMatch(/555-|Peach St|West Ridge|16501|16506/iu);
    }
  });

  it('reports host refusal cleanly when the Erie court host answers 403', async () => {
    const bucket = createMemoryBucket();
    const fetcher: Fetcher = {
      fetch: () => Promise.reject(new Error('not used')),
      download: () => Promise.reject(new Error('not used')),
      stream: () => Promise.resolve({ kind: 'challenge', status: 403 }),
    };

    const read = await readPaErieCourtConstables(
      fixtureContext({ bucket, fetcher, now: new Date('2026-12-26T12:00:00.000Z') }),
    );
    expect(read).toEqual({
      kind: 'refused',
      directory: PA_ERIE_COURT_CONSTABLES.key,
      url: PA_ERIE_COURT_CONSTABLES_LANDING_URL,
      status: 403,
    });
  });

  it('computes 6-year constable terms from first Monday in January and registers 15 Nov 2027 county sources', () => {
    expect(firstMondayOfJanuary(2028)).toBe('2028-01-03');
    expect(firstMondayOfJanuary(2034)).toBe('2034-01-02');
    expect(paConstableTermDates(2027)).toEqual({
      termStart: '2028-01-03',
      termEnd: '2034-01-02',
    });
    expect(paConstableTermDates(2021)).toEqual({
      termStart: '2022-01-03',
      termEnd: '2028-01-03',
    });
    expect(PA_2027_CONSTABLE_ELECTION_DATE).toBe('2027-11-02');
    expect(PA_2027_COUNTY_RESULT_SOURCES.length).toBeGreaterThanOrEqual(15);
    expect(PA_2027_COUNTY_RESULT_SOURCES.every((s) => s.electionYear === 2027)).toBe(true);
    expect(PA_2027_COUNTY_RESULT_SOURCES.every((s) => s.url.startsWith('https://'))).toBe(true);
  });

  it('parses separate county write-in tally files and gates constable write-ins through acceptance/declination before seating', () => {
    const regularText = [
      'Official Results - November 2, 2027 Municipal Election',
      'CONSTABLE BETHLEHEM CITY WARD 1',
      'Vote For 1',
      'DEM Jordan A. Morales                   510   100.0%',
      'CONSTABLE BETHLEHEM CITY WARD 2',
      'Vote For 1',
      'Write-In                                 24   100.0%',
      'CONSTABLE HANOVER TOWNSHIP',
      'Vote For 1',
      'Write-In                                 19   100.0%',
      'CONSTABLE BETHLEHEM CITY WARD 10',
      'Vote For 1',
      'REP Avery L. Cooper                     340   100.0%',
    ].join('\n');

    const regular = parsePa2021ResultsText(regularText, {
      county: 'Northampton',
      electionYear: 2027,
      officialStatus: 'official',
      sourceUrl: 'https://www.norcopa.gov/elections-results/2027-official.pdf',
    });

    expect(regular.constables[0]).toMatchObject({
      electionYear: 2027,
      termStart: '2028-01-03',
      termEnd: '2034-01-02',
    });

    // Numeric ward ordering puts Ward 1, Ward 2, Ward 10 in proper order with by_district arrangement.
    const bethlehemCitySize = regular.boardSizes.find(
      (b) => b.municipality === 'Bethlehem' && b.unitKind === 'city',
    );
    expect(bethlehemCitySize).toMatchObject({
      seatCount: 3,
      arrangement: 'by_district',
      wards: ['Ward 1', 'Ward 2', 'Ward 10'],
      wardSeatCounts: { 'Ward 1': 1, 'Ward 2': 1, 'Ward 10': 1 },
    });

    const writeInText = [
      'Northampton County Write-In Tallies - November 2, 2027',
      'CONSTABLE BETHLEHEM CITY WARD 2',
      'Vote For 1',
      'Write-In: Quinn R. Bennett               18',
      'Write-In: Other Person                    6',
      '',
      'CONSTABLE HANOVER TOWNSHIP',
      'Vote For 1',
      'Write-In: Taylor S. Morgan               19',
      '',
      'CONSTABLE ALLEN TOWNSHIP',
      'Vote For 1',
      'Write-In: Casey N. Reed                  12',
    ].join('\n');

    const writeIns = parsePaCountyWriteInConstablesText(writeInText, {
      county: 'Northampton',
      electionYear: 2027,
      officialStatus: 'official',
      sourceUrl: 'https://www.norcopa.gov/elections-results/2027-writeins.pdf',
    });
    expect(writeIns.tallies.map((t) => [t.municipality, t.ward, t.winnerName, t.votes])).toEqual([
      ['Bethlehem', 'Ward 2', 'Quinn R. Bennett', 18],
      ['Hanover', null, 'Taylor S. Morgan', 19],
      ['Allen', null, 'Casey N. Reed', 12],
    ]);

    const acceptanceCsv = [
      'county,office,precinct_as_printed,status,page,line',
      'Northampton,Constable,Bethlehem City Ward 2,accepted,1,2',
      'Northampton,Constable,Hanover Township,declined,1,5',
    ].join('\n');
    const statusRows = parsePaAcceptanceStatusCsv(acceptanceCsv);

    const gated = gatePaWriteInConstables(writeIns.tallies, statusRows);
    expect(gated.seatedWinners).toHaveLength(1);
    expect(gated.seatedWinners[0]).toMatchObject({
      municipality: 'Bethlehem',
      ward: 'Ward 2',
      termStart: '2028-01-03',
      termEnd: '2034-01-02',
      seatingAuthority: 'write_in_acceptance',
      holder: { full: 'Quinn R. Bennett' },
    });
    expect(gated.historicalDeclined.map((d) => d.winnerName)).toEqual(['Taylor S. Morgan']);
    expect(gated.heldPendingAcceptance.map((d) => d.winnerName)).toEqual(['Casey N. Reed']);

    const mergedWinners = mergePaConstableWinnersWithWriteIns(
      regular.constables,
      gated.seatedWinners,
    );
    expect(
      mergedWinners.map((w) => [w.municipality, w.ward, w.rawCandidateName, w.electionYear]),
    ).toEqual([
      ['Bethlehem', 'Ward 1', 'DEM Jordan A. Morales', 2027],
      ['Bethlehem', 'Ward 10', 'REP Avery L. Cooper', 2027],
      ['Bethlehem', 'Ward 2', 'Quinn R. Bennett', 2027],
    ]);

    // CSV write-in parser works identically.
    const csvWriteIns = parsePaCountyWriteInConstablesCsv(
      [
        'contest,candidate,votes,vote_for',
        'High Constable Darlington Borough,Robin E. Foster,14,1',
      ].join('\n'),
      {
        county: 'Beaver',
        electionYear: 2027,
        officialStatus: 'official',
        sourceUrl: 'https://www.beavercountypa.gov/2027-writeins.csv',
      },
    );
    expect(csvWriteIns.tallies).toHaveLength(1);
    expect(csvWriteIns.tallies[0]).toMatchObject({
      municipality: 'Darlington',
      isHighConstable: true,
      winnerName: 'Robin E. Foster',
    });
  });

  it('streams regular and separate write-in county files via readPaCountyConstableResults and seats only accepted write-ins', async () => {
    const regularUrl = 'https://data.wprdc.org/2027-allegheny-constables.csv';
    const writeInUrl = 'https://data.wprdc.org/2027-allegheny-writeins.csv';
    const regularCsv = [
      'contest_name,choice_name,party_name,total_votes,vote_for',
      'Constable Dormont Borough,Alex T. Harper,DEM,412,1',
      'Constable Crafton Borough,Write-In,,15,1',
    ].join('\n');
    const writeInCsv = [
      'contest,candidate,votes,vote_for',
      'Constable Crafton Borough,Morgan P. Diaz,11,1',
      'Constable Ingram Borough,Drew K. Lin,9,1',
    ].join('\n');

    const bucket = createMemoryBucket();
    const fetcher: Fetcher = {
      fetch: () => Promise.reject(new Error('not used')),
      download: () => Promise.reject(new Error('not used')),
      async stream(req, consume) {
        const text =
          req.url === regularUrl ? regularCsv : req.url === writeInUrl ? writeInCsv : null;
        if (text === null) return { kind: 'error', status: 404, reason: 'http_status' };
        const buf = Buffer.from(text, 'utf8');
        const outcome = await consume(Readable.from([buf]), {
          status: 200,
          contentType: 'text/csv',
          etag: null,
          lastModified: null,
          contentRange: null,
          contentLength: buf.length,
        });
        return {
          kind: 'streamed',
          finalUrl: req.url,
          status: 200,
          bytes: buf.length,
          aborted: outcome === 'abort',
        };
      },
    };

    const source = buildPa2027CountyResultSource({
      county: 'Allegheny',
      format: 'csv',
      url: regularUrl,
      writeInUrl,
      writeInFormat: 'csv',
    });

    const acceptanceStatusRows = parsePaAcceptanceStatusCsv(
      [
        'county,office,precinct_as_printed,status,page,line',
        'Allegheny,Constable,Crafton Borough,accepted,1,1',
        'Allegheny,Constable,Ingram Borough,declined,1,2',
      ].join('\n'),
    );

    const ctx = fixtureContext({
      bucket,
      fetcher,
      now: new Date('2027-12-10T12:00:00.000Z'),
    });

    const collected = await collectPaCountyConstableResults(ctx, {
      sources: [source],
      acceptanceStatusRows,
    });
    expect(collected.read.kind).toBe('ok');
    expect(collected.countyWinners.map((w) => [w.municipality, w.rawCandidateName])).toEqual([
      ['Dormont', 'DEM Alex T. Harper'],
      ['Crafton', 'Morgan P. Diaz'],
    ]);
    expect(collected.historicalDeclinedWriteIns.map((d) => d.winnerName)).toEqual(['Drew K. Lin']);

    const read = await readPaCountyConstableResults(ctx, {
      sources: [source],
      acceptanceStatusRows,
    });
    expect(read.kind).toBe('ok');
    if (read.kind === 'ok') {
      expect(read.directory).toBe(PA_COUNTY_CONSTABLE_RESULTS_2021.key);
      expect(read.rows.map((r) => [r.unit.name, r.holder?.full, r.termEnd])).toEqual([
        ['Crafton', 'Morgan P. Diaz', '2034-01-02'],
      ]);
    }
  });
});
