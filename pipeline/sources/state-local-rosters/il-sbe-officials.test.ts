import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import { readSavedSample } from '../../testing/saved-sample.ts';
import {
  IL_RETENTION_THRESHOLD_PCT,
  IL_SBE_COUNTY_PDF_URL,
  IL_SBE_JUDICIAL_PDF_URL,
  IL_SBE_OFFICIALS,
  IL_SBE_PARTY_PDF_URL,
  IL_SBE_VOTE_TOTALS_URL,
  ilJudicialTermBoundary,
  latestIlJudicialTurnoverYear,
  parseIlOfficialVotePdfLink,
  parseIlSbeCanvassPages,
  parseIlSbeCountyPages,
  parseIlSbeJudicialPages,
  parseIlSbePartyPages,
  readIlSbeOfficials,
} from './il-sbe-officials.ts';
import { cleanRows, rowCarriesContact } from './types.ts';
import type { PdfItem } from './va.ts';

function linesToPage(lines: readonly string[]): PdfItem[] {
  return lines.map((str, idx) => ({
    str,
    x: 40,
    y: 720 - idx * 16,
    width: str.length * 5,
  }));
}

describe('Illinois State Board of Elections PDF readers', () => {
  it('parses party officials preserving county, precinct, ward, and township labels while stripping home PII', () => {
    const pages = [
      linesToPage([
        'Illinois State Board of Elections',
        'Party Officials as of July 15, 2026',
        'Adams County',
        'Democratic Central Committee',
        'County Chair: Laura Bennett',
        '412 Oak Street',
        'Quincy, IL 62301',
        'laura.private@example.com (217) 555-0144',
        'Precinct Committeepersons',
        'Marcus Vance Precinct: Quincy 12',
        '880 Elm Ave, Quincy, IL 62301',
        'Vacant Precinct: Quincy 13',
        'No Information Precinct: Quincy 14',
        'Republican Central Committee',
        'Ward Committeepersons',
        'Elena Novak Ward: 4',
        'Township Committeepersons',
        'David Kim Township: Melrose',
      ]),
    ];

    const parsed = parseIlSbePartyPages(pages, {
      sourceUrl: IL_SBE_PARTY_PDF_URL,
      readOn: '2026-12-24',
    });

    expect(parsed.asOf).toBe('2026-07-15');
    expect(parsed.vacant).toBe(2);
    expect(parsed.rows).toHaveLength(4);

    expect(
      parsed.rows.map((r) => [
        r.unit.name,
        r.unit.county,
        r.officeTitle,
        r.seat,
        r.holder?.full,
        r.party,
      ]),
    ).toEqual([
      [
        'Adams County Democratic Party',
        'Adams County',
        'County Party Chair',
        null,
        'Laura Bennett',
        'Democratic',
      ],
      [
        'Adams County Democratic Party',
        'Adams County',
        'Precinct Committeeperson, Precinct Quincy 12',
        'Precinct Quincy 12',
        'Marcus Vance',
        'Democratic',
      ],
      [
        'Adams County Republican Party',
        'Adams County',
        'Ward Committeeperson, Ward 4',
        'Ward 4',
        'Elena Novak',
        'Republican',
      ],
      [
        'Adams County Republican Party',
        'Adams County',
        'Township Committeeperson, Melrose Township',
        'Melrose Township',
        'David Kim',
        'Republican',
      ],
    ]);

    const serialized = JSON.stringify(parsed.rows);
    expect(serialized).not.toMatch(/Oak Street|Elm Ave|62301|555-0144|example\.com/iu);
    expect(cleanRows(parsed.rows).droppedContact).toBe(0);
    expect(parsed.rows.every((r) => !rowCarriesContact(r))).toBe(true);
  });

  it('parses county officers and enforces December 2026 edition turnover rules', () => {
    const preTurnoverPages = [
      linesToPage([
        'County Officers - December 15, 2025',
        'Peoria County',
        'County Clerk: Rachel Outgoing (D)',
        'County Treasurer: Tom Outgoing (R)',
        'County Auditor: Jessica Current (D)',
        'Recorder of Deeds: Nathan Current (R)',
        'Coroner: Priya Current (D)',
        'Circuit Clerk: Samuel Current (R)',
        "State's Attorney: Jodi Current (D)",
        'clerk@peoriacounty.example (309) 555-0111',
      ]),
    ];

    const afterTurnover = parseIlSbeCountyPages(preTurnoverPages, {
      sourceUrl: IL_SBE_COUNTY_PDF_URL,
      readOn: '2026-12-24',
    });
    expect(afterTurnover.asOf).toBe('2025-12-15');
    // Clerk and Treasurer expired Dec 2026 in a Dec 2025 edition and must be withheld
    expect(afterTurnover.rows.map((r) => r.officeTitle)).toEqual([
      'County Auditor',
      'Recorder of Deeds',
      'Coroner',
      'Circuit Clerk',
      "State's Attorney",
    ]);

    // A fresh post-December-2026 edition emits all county offices including Clerk and Treasurer
    const freshPages = [
      linesToPage([
        'County Officers - December 15, 2026',
        'Peoria County',
        'County Clerk: Rachel Renewed (D)',
        'County Treasurer: Tom Renewed (R)',
        'County Auditor: Jessica Current (D)',
      ]),
    ];
    const fresh = parseIlSbeCountyPages(freshPages, {
      sourceUrl: IL_SBE_COUNTY_PDF_URL,
      readOn: '2026-12-24',
    });
    expect(fresh.asOf).toBe('2026-12-15');
    expect(fresh.rows.map((r) => [r.officeTitle, r.holder?.full])).toEqual([
      ['County Clerk', 'Rachel Renewed'],
      ['County Treasurer', 'Tom Renewed'],
      ['County Auditor', 'Jessica Current'],
    ]);
  });

  it('holds the pre-turnover judicial book and emits zero rows when the certified canvass is missing or for the wrong year', () => {
    const pages = [
      linesToPage([
        'AMENDMENTS',
        'Last amendment made: April 21, 2026',
        'THE SUPREME COURT',
        'FIRST JUDICIAL DISTRICT',
        'Theis, Mary Jane Term Ends: 2032',
        'THE CIRCUIT COURT',
        'TWENTY-THIRD JUDICIAL CIRCUIT',
        'KENDALL COUNTY',
        'Gleason, Jody P. Term Ends: 2026',
        'Pilmer, Robert P. Term Ends: 2028',
        'COOK COUNTY JUDICIAL CIRCUIT',
        'Burke, Kathleen Marie (Retired) Term Ends: 2026',
      ]),
    ];

    expect(ilJudicialTermBoundary(2026)).toBe('2026-12-07');
    expect(ilJudicialTermBoundary(2032)).toBe('2032-12-06');
    expect(latestIlJudicialTurnoverYear('2026-12-26')).toBe(2026);
    expect(latestIlJudicialTurnoverYear('2026-12-06')).toBe(2024);

    // Without canvass: MUST hold and emit zero rows so expired 2026 terms are never shown.
    const held = parseIlSbeJudicialPages(pages, {
      sourceUrl: IL_SBE_JUDICIAL_PDF_URL,
      readOn: '2026-12-26',
    });
    expect(held.asOf).toBe('2026-04-21');
    expect(held.held).toBe(true);
    expect(held.rows).toEqual([]);
    expect(
      held.unread.some((line) => line.includes('certified 2026 general election canvass')),
    ).toBe(true);

    // With a wrong-year (2024) canvass: MUST also hold and emit zero rows.
    const wrongYearCanvass = [
      linesToPage([
        'OFFICIAL CANVASS',
        'General Election',
        'November 5, 2024',
        'JUDGE OF THE CIRCUIT COURT',
        'TWENTY-THIRD JUDICIAL CIRCUIT',
        'RETAIN Jody P. Gleason',
        '(RTN) YES 60,000 78.00 %',
      ]),
    ];
    const heldWrongYear = parseIlSbeJudicialPages(pages, {
      sourceUrl: IL_SBE_JUDICIAL_PDF_URL,
      readOn: '2026-12-26',
      canvassPages: wrongYearCanvass,
    });
    expect(heldWrongYear.held).toBe(true);
    expect(heldWrongYear.rows).toEqual([]);
  });

  it('extracts the official GE vote PDF link from DownloadVoteTotals.aspx and rejects off-host links', () => {
    const html = `
      <div id="ContentPlaceHolder1_CanTot">
        <a href="https://evil.example/2026GEOfficialVote.pdf">2026GEOfficialVote.pdf</a>
        <a href="https://elections.il.gov/NewDocDisplay.aspx?abc123">2026GPOfficialVote.pdf</a>
        <a href="https://elections.il.gov/NewDocDisplay.aspx?ge2026">2026GEOfficialVote.pdf</a>
      </div>
    `;
    expect(parseIlOfficialVotePdfLink(html, IL_SBE_VOTE_TOTALS_URL, 2026)).toBe(
      'https://elections.il.gov/NewDocDisplay.aspx?ge2026',
    );
    expect(parseIlOfficialVotePdfLink(html, IL_SBE_VOTE_TOTALS_URL, 2024)).toBeNull();
  });

  it('joins the judicial book with the certified Nov 2026 canvass: retains to 2032, seats winners with canvass area, leaves open seats empty, and emits zero 2026-ended terms', () => {
    const bookPages = [
      linesToPage([
        'AMENDMENTS',
        'Last amendment made: April 21, 2026',
        'THE APPELLATE COURT',
        'FIRST JUDICIAL DISTRICT',
        'Hoffman, Thomas E. (Deceased) Term Ends: 2026',
        'Lampkin, Bertina E. Term Ends: 2026',
        'Lavin, Terrence J. (Retired) Term Ends: 2028',
        'THE CIRCUIT COURT',
        'SECOND JUDICIAL CIRCUIT',
        'HARDIN COUNTY',
        'Wallace, Tara R. Term Ends: 2026',
        'FIFTH JUDICIAL CIRCUIT',
        'CLARK COUNTY',
        'Resch, Tracy W. Term Ends: 2026',
        'CUMBERLAND COUNTY',
        'Braden, Jonathan T.',
        'Term Ends: 2028',
        'SIXTH JUDICIAL CIRCUIT',
        'Geisler, Jeffrey S. (Retired) Term Ends: 2028',
        'Replaced by Jack Kiley',
        'EIGHTH JUDICIAL CIRCUIT',
        'Brenner, Talmadge G. Term Ends: 2026',
        'TENTH JUDICIAL CIRCUIT',
        'Vespa, John P. (Retired) Term Ends: 2026',
        'Replaced by Timothy Cusack',
        'Kouri, Stephen Term Ends: 2026',
        'TWENTY-SECOND JUDICIAL CIRCUIT',
        'MCHENRY COUNRY',
        'Johnson, Jennifer L . Term Ends: 2030',
        'TWENTY-THIRD JUDICIAL CIRCUIT',
        'KENDALL COUNTY',
        'Gleason, Jody P. Term Ends: 2026',
        'Pilmer, Robert P. Term Ends: 2028',
        'TWENTY-FOURTH JUDICIAL CIRCUIT',
        'MONROE',
        'Hitzemann, Chris Term Ends: 2026',
        'PERRY',
        'Campanella, James W. Term Ends: 2026',
        'RANDOLPH',
        'Walker, Jeremy R. Term Ends 2028',
        'WASHINGTON',
        'Emge, Daniel Term Ends: 2030',
        'COOK COUNTY JUDICIAL CIRCUIT',
        'Burke, Kathleen Marie (Retired) Term Ends: 2026',
        'deCastro, Pablo F. Term Ends: 2030',
        'Kubasiak, Daniel J. Term Ends: 2026',
        'RESIDENT (INSIDE CHICAGO)',
        'Hall, Sophia H. (Retired) Term Ends: 2028',
        'SEVENTH SUBCIRCUIT',
        'Rice, Judith Term Ends: 2026',
        'NINTH SUBCIRCUIT',
        'Tailor, Sanjay (Appointed to the Supreme Court) Term Ends: 2028',
      ]),
    ];

    const canvassPages = [
      linesToPage([
        'OFFICIAL CANVASS',
        'General Election',
        'November 3, 2026',
        'JUDGE OF THE APPELLATE COURT',
        'FIRST JUDICIAL DISTRICT',
        '(To fill the vacancy of the Hon. Thomas E. Hoffman)',
        '(Won) Judith C. Rice DEM 1,264,704 100.00 %',
        'JUDGE OF THE APPELLATE COURT',
        'FIRST JUDICIAL DISTRICT',
        'RETAIN Bertina E. Lampkin',
        '(RTN) YES 991,020 78.06 %',
        'JUDGE OF THE CIRCUIT COURT',
        'COOK COUNTY JUDICIAL CIRCUIT',
        '(To fill the vacancy of the Hon. Kathleen Marie Burke)',
        '(Won) Steven Q. McKenzie DEM 1,229,839 100.00 %',
        // Multi-page continuation header without results must not duplicate or fail.
        'JUDGE OF THE CIRCUIT COURT',
        'COOK COUNTY JUDICIAL CIRCUIT',
        '(To fill the vacancy of the Hon. Kathleen Marie Burke)',
        'JUDGE OF THE CIRCUIT COURT',
        'COOK COUNTY JUDICIAL CIRCUIT',
        'SIXTEENTH SUBCIRCUIT',
        '(Converted from Associate Judgeship of Callie L. Baird)',
        '(Won) Julian Sanchez Crozier DEM 38,208 100.00 %',
        'JUDGE OF THE CIRCUIT COURT',
        'TENTH JUDICIAL CIRCUIT',
        'PEORIA COUNTY',
        '(To fill the vacancy of the Hon. John P. Vespa)',
        '(Won) Michael P. Vespa DEM 31,829 52.83 %',
        'JUDGE OF THE CIRCUIT COURT',
        'SECOND JUDICIAL CIRCUIT',
        'RETAIN Tara R. Cook',
        '(RTN) YES 42,172 76.03 %',
        'JUDGE OF THE CIRCUIT COURT',
        'EIGHTH JUDICIAL CIRCUIT',
        'RETAIN Tad Brenner',
        '(RTN) YES 36,365 83.20 %',
        'JUDGE OF THE CIRCUIT COURT',
        'TWENTY-THIRD JUDICIAL CIRCUIT',
        'RETAIN Jody P. Gleason',
        '(RTN) YES 60,118 78.58 %',
        'JUDGE OF THE CIRCUIT COURT',
        'TWENTY - FOURTH JUDICIAL CIRCUIT',
        'RETAIN James W. Campanella',
        '(RTN) YES 25,605 74.36 %',
        'JUDGE OF THE CIRCUIT COURT',
        'TWENTY - FOURTH JUDICIAL CIRCUIT',
        'RETAIN Chris Hitzemann',
        '(RTN) YES 26,762 79.42 %',
        // Judith C. Rice also appeared on circuit retention, but won Appellate 1st District.
        'JUDGE OF THE CIRCUIT COURT',
        'COOK COUNTY JUDICIAL CIRCUIT',
        'RETAIN Judith C. Rice',
        '(RTN) YES 970,850 79.16 %',
      ]),
    ];

    const canvass = parseIlSbeCanvassPages(canvassPages);
    expect(canvass.electionYear).toBe(2026);
    expect(canvass.electionDate).toBe('2026-11-03');
    expect(canvass.contests).toHaveLength(11);

    const joined = parseIlSbeJudicialPages(bookPages, {
      sourceUrl: IL_SBE_JUDICIAL_PDF_URL,
      readOn: '2026-12-26',
      canvassPages,
      canvassUrl: 'https://elections.il.gov/NewDocDisplay.aspx?ge2026',
    });

    expect(joined.held).toBe(false);
    // Every emitted row must have a term end strictly after 2026-12-26 (zero 2026-ended terms).
    expect(joined.rows.every((r) => r.termEnd !== null && r.termEnd > '2026-12-26')).toBe(true);

    // Open/unfilled seats must remain empty: Lavin (Appellate retired), Resch (2026 no contest),
    // Kouri (2026 no contest), Kubasiak (2026 no contest), Hall (retired), Tailor (appointed away),
    // Rice's vacated 7th Subcircuit seat (promoted to Appellate).
    expect(joined.vacant).toBe(7);

    const byName = new Map(joined.rows.map((r) => [r.holder?.full ?? '', r]));

    // Retained judges stay through 2032-12-06 (circuit) or 2036-12-01 (appellate).
    expect(byName.get('Bertina E. Lampkin')?.termEnd).toBe('2036-12-01');
    expect(byName.get('Jody P. Gleason')?.termEnd).toBe('2032-12-06');
    expect(byName.get('Jody P. Gleason')?.termStart).toBe('2026-12-07');
    expect(byName.get('Talmadge G. Brenner')?.termEnd).toBe('2032-12-06');
    expect(byName.get('Tara R. Cook')?.officeTitle).toBe(
      'Hardin County Resident Circuit Judge, Second Circuit',
    );
    expect(byName.get('Tara R. Cook')?.termEnd).toBe('2032-12-06');
    expect(byName.get('Chris Hitzemann')?.officeTitle).toBe(
      'Monroe County Resident Circuit Judge, Twenty-fourth Circuit',
    );
    expect(byName.get('Chris Hitzemann')?.termEnd).toBe('2032-12-06');
    expect(byName.get('James W. Campanella')?.officeTitle).toBe(
      'Perry County Resident Circuit Judge, Twenty-fourth Circuit',
    );
    expect(byName.get('James W. Campanella')?.termEnd).toBe('2032-12-06');

    // Vacancy winners replace departing judges and take area from the canvass where they differ.
    expect(byName.get('Steven Q. McKenzie')?.officeTitle).toBe(
      'Judge of the Circuit Court of Cook County',
    );
    expect(byName.get('Steven Q. McKenzie')?.party).toBe('Democratic');
    expect(byName.get('Steven Q. McKenzie')?.termEnd).toBe('2032-12-06');
    expect(byName.get('Michael P. Vespa')?.officeTitle).toBe(
      'Peoria County Resident Circuit Judge, Tenth Circuit',
    );
    expect(byName.get('Michael P. Vespa')?.unit.name).toBe('Peoria County');
    expect(byName.get('Michael P. Vespa')?.termEnd).toBe('2032-12-06');
    // Interim replacement Timothy Cusack must NOT be seated after Michael P. Vespa won.
    expect(byName.has('Timothy Cusack')).toBe(false);

    // Promoted judge Judith C. Rice sits ONLY on Appellate 1st District, NOT on Circuit Subcircuit 7.
    const riceRows = joined.rows.filter((r) => r.holder?.last === 'Rice');
    expect(riceRows).toHaveLength(1);
    expect(riceRows[0]?.officeTitle).toBe('Illinois Appellate Court Justice, First District');
    expect(riceRows[0]?.termEnd).toBe('2036-12-01');

    // Converted associate judgeship seated in Cook Subcircuit 16.
    expect(byName.get('Julian Sanchez Crozier')?.officeTitle).toBe(
      'Judge of the Circuit Court of Cook County, Subcircuit 16',
    );
    expect(byName.get('Julian Sanchez Crozier')?.termEnd).toBe('2032-12-06');

    // Continuing judges, split-line terms, McHenry typo, and appointed replacement on continuing term.
    expect(byName.get('Jonathan T. Braden')?.termEnd).toBe('2028-12-04');
    expect(byName.get('Jack Kiley')?.selection).toBe('appointed');
    expect(byName.get('Jack Kiley')?.termEnd).toBe('2028-12-04');
    expect(byName.get('Jennifer L. Johnson')?.unit.name).toBe('McHenry County');
    expect(byName.get('Pablo F. de Castro')?.officeTitle).toBe(
      'Judge of the Circuit Court of Cook County',
    );

    // Departed / unfilled / 2026-ended judges must not appear.
    for (const absent of [
      'Thomas E. Hoffman',
      'Terrence J. Lavin',
      'Tracy W. Resch',
      'Jeffrey S. Geisler',
      'John P. Vespa',
      'Stephen Kouri',
      'Kathleen Marie Burke',
      'Daniel J. Kubasiak',
      'Sophia H. Hall',
      'Sanjay Tailor',
    ]) {
      expect(byName.has(absent)).toBe(false);
    }
    expect(cleanRows(joined.rows).droppedContact).toBe(0);
  });

  it('leaves a judge who fails retention empty rather than extending their term', () => {
    const bookPages = [
      linesToPage([
        'Last amendment made: April 21, 2026',
        'THE CIRCUIT COURT',
        'FIRST JUDICIAL CIRCUIT',
        'PULASKI COUNTY',
        'Example, Alex M. Term Ends: 2026',
      ]),
    ];
    const canvassPages = [
      linesToPage([
        'OFFICIAL CANVASS',
        'November 3, 2026',
        'JUDGE OF THE CIRCUIT COURT',
        'FIRST JUDICIAL CIRCUIT',
        'RETAIN Alex M. Example',
        'YES 10,000 54.00 %',
        'NO 8,519 46.00 %',
      ]),
    ];

    const joined = parseIlSbeJudicialPages(bookPages, {
      sourceUrl: IL_SBE_JUDICIAL_PDF_URL,
      readOn: '2026-12-26',
      canvassPages,
    });
    expect(joined.held).toBe(false);
    expect(joined.rows).toEqual([]);
    expect(joined.vacant).toBe(1);
  });

  it('reads party, county, and canvass-joined judicial books by default and holds judicial rows when canvass fetch fails', async () => {
    const ctx = { today: '2026-12-26', now: new Date('2026-12-26T12:00:00Z') } as RunContext;
    const requestedUrls: string[] = [];
    const requestedCanvassYears: number[] = [];

    // Case 1: canvass succeeds -> judicial rows released alongside party rows.
    const okResult = await readIlSbeOfficials(ctx, {
      readPages: (url) => {
        requestedUrls.push(url);
        if (url === IL_SBE_COUNTY_PDF_URL) {
          return Promise.resolve({
            kind: 'error',
            failure: { kind: 'refused', url, status: 403 },
          });
        }
        if (url === IL_SBE_PARTY_PDF_URL) {
          return Promise.resolve({
            kind: 'ok',
            finalUrl: url,
            pages: [linesToPage(['Adams County', 'Democratic', 'Marcus Vance Precinct: Quincy 1'])],
          });
        }
        return Promise.resolve({
          kind: 'ok',
          finalUrl: url,
          pages: [
            linesToPage([
              'Last amendment made: April 21, 2026',
              'THE CIRCUIT COURT',
              'TWENTY-FOURTH JUDICIAL CIRCUIT',
              'MONROE',
              'Hitzemann, Chris Term Ends: 2026',
            ]),
          ],
        });
      },
      readCanvassPages: (year) => {
        requestedCanvassYears.push(year);
        return Promise.resolve({
          kind: 'ok',
          finalUrl: 'https://elections.il.gov/NewDocDisplay.aspx?ge2026',
          pages: [
            linesToPage([
              'OFFICIAL CANVASS',
              'November 3, 2026',
              'JUDGE OF THE CIRCUIT COURT',
              'TWENTY - FOURTH JUDICIAL CIRCUIT',
              'RETAIN Chris Hitzemann',
              '(RTN) YES 26,762 79.42 %',
            ]),
          ],
        });
      },
    });

    expect(requestedUrls).toEqual([
      IL_SBE_PARTY_PDF_URL,
      IL_SBE_COUNTY_PDF_URL,
      IL_SBE_JUDICIAL_PDF_URL,
    ]);
    expect(requestedCanvassYears).toEqual([2026]);
    expect(okResult.kind).toBe('ok');
    if (okResult.kind !== 'ok') return;
    expect(okResult.directory).toBe(IL_SBE_OFFICIALS.key);
    expect(okResult.rows).toHaveLength(2);
    expect(okResult.refused).toEqual([IL_SBE_COUNTY_PDF_URL]);
    const judgeRow = okResult.rows.find((r) => r.holder?.full === 'Chris Hitzemann');
    expect(judgeRow?.officeTitle).toBe(
      'Monroe County Resident Circuit Judge, Twenty-fourth Circuit',
    );
    expect(judgeRow?.termEnd).toBe('2032-12-06');

    // Case 2: canvass fetch refused -> judicial book is HELD (0 judicial rows), party still ok.
    const heldResult = await readIlSbeOfficials(ctx, {
      books: ['party', 'judicial'],
      readPages: (url) =>
        Promise.resolve({
          kind: 'ok',
          finalUrl: url,
          pages:
            url === IL_SBE_PARTY_PDF_URL
              ? [linesToPage(['Adams County', 'Democratic', 'Marcus Vance Precinct: Quincy 1'])]
              : [
                  linesToPage([
                    'Last amendment made: April 21, 2026',
                    'THE CIRCUIT COURT',
                    'TWENTY-FOURTH JUDICIAL CIRCUIT',
                    'MONROE',
                    'Hitzemann, Chris Term Ends: 2026',
                  ]),
                ],
        }),
      readCanvassPages: () =>
        Promise.resolve({
          kind: 'error',
          failure: { kind: 'refused', url: IL_SBE_VOTE_TOTALS_URL, status: 403 },
        }),
    });
    expect(heldResult.kind).toBe('ok');
    if (heldResult.kind !== 'ok') return;
    expect(heldResult.rows).toHaveLength(1);
    expect(heldResult.rows[0]?.holder?.full).toBe('Marcus Vance');
    expect(heldResult.refused).toEqual([IL_SBE_VOTE_TOTALS_URL]);
    expect(heldResult.unreadLines.some((l) => l.includes('held'))).toBe(true);

    const empty = await readIlSbeOfficials(ctx, {
      books: ['party'],
      readPages: (url) => Promise.resolve({ kind: 'ok', finalUrl: url, pages: [] }),
    });
    expect(empty.kind).toBe('format');
  });

  it('preserves Democratic party when ISBE page headings say Democrat instead of Democratic', () => {
    const pages = [
      linesToPage([
        'Illinois State Board of Elections',
        'Party Officials as of July 15, 2026',
        'Adams County',
        'Republican',
        'Elena Novak Precinct: Quincy 1',
        'Democrat',
        'Marcus Vance Precinct: Quincy 2',
        'Democrat Central Committee',
        'Laura Bennett Precinct: Quincy 3',
        'Republican',
        'David Kim Precinct: Quincy 4',
      ]),
    ];

    const parsed = parseIlSbePartyPages(pages, {
      sourceUrl: IL_SBE_PARTY_PDF_URL,
      readOn: '2026-12-24',
    });

    expect(parsed.rows.map((r) => [r.holder?.full, r.party, r.unit.name])).toEqual([
      ['Elena Novak', 'Republican', 'Adams County Republican Party'],
      ['Marcus Vance', 'Democratic', 'Adams County Democratic Party'],
      ['Laura Bennett', 'Democratic', 'Adams County Democratic Party'],
      ['David Kim', 'Republican', 'Adams County Republican Party'],
    ]);
  });

  it('parses multi-line county party officer blocks, reads two-line footer dates, and refuses single-party multi-county books', () => {
    const pages = [
      linesToPage([
        'Illinois State Board of Elections',
        'Adams County',
        'Democrat',
        'County Central Committee Officers',
        'Chairman',
        'Quincy, Il 62301',
        'Laura Bennett Precinct: Quincy 12',
        'Secretary',
        ',',
        'Vacant',
        'Treasurer',
        'Quincy, Illinois 62301',
        'Samuel Ortega',
        'Republican',
        'Chairman',
        'Quincy, IL 62301',
        'Elena Novak',
        'July 15,',
        '2026',
      ]),
    ];

    const parsed = parseIlSbePartyPages(pages, {
      sourceUrl: IL_SBE_PARTY_PDF_URL,
      readOn: '2026-12-25',
    });

    expect(parsed.asOf).toBe('2026-07-15');
    expect(parsed.vacant).toBe(1);
    expect(parsed.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full, r.party])).toEqual([
      ['Adams County Democratic Party', 'County Party Chair', 'Laura Bennett', 'Democratic'],
      ['Adams County Democratic Party', 'Treasurer', 'Samuel Ortega', 'Democratic'],
      ['Adams County Republican Party', 'County Party Chair', 'Elena Novak', 'Republican'],
    ]);

    // A multi-county book that yields only one party must be refused (never publish mislabeled parties)
    const singlePartyMultiCounty = parseIlSbePartyPages(
      [
        linesToPage([
          'Adams County',
          'Republican',
          'Elena Novak Precinct: Quincy 1',
          'Sangamon County',
          'Republican',
          'David Kim Precinct: Capital 2',
        ]),
      ],
      { sourceUrl: IL_SBE_PARTY_PDF_URL, readOn: '2026-12-25' },
    );
    expect(singlePartyMultiCounty.rows).toEqual([]);
    expect(singlePartyMultiCounty.unread.some((u) => u.includes('single_party_book_refused'))).toBe(
      true,
    );
  });

  it('enforces the Ill. Const. art. VI, § 12(d) >= 60% YES retention threshold across (RTN), plain YES, and (NR) lines', () => {
    expect(IL_RETENTION_THRESHOLD_PCT).toBe(60);

    const bookPages = [
      linesToPage([
        'Last amendment made: April 21, 2026',
        'THE CIRCUIT COURT',
        'FIRST JUDICIAL CIRCUIT',
        'PULASKI COUNTY',
        'Threshold, Exact A. Term Ends: 2026',
        'UNION COUNTY',
        'Threshold, JustUnder B. Term Ends: 2026',
        'MASSAC COUNTY',
        'Threshold, Mislabeled C. Term Ends: 2026',
        'SALINE COUNTY',
        'Threshold, ExplicitNr D. Term Ends: 2026',
      ]),
    ];
    const canvassPages = [
      linesToPage([
        'OFFICIAL CANVASS',
        'November 3, 2026',
        'JUDGE OF THE CIRCUIT COURT',
        'FIRST JUDICIAL CIRCUIT',
        'RETAIN Exact A. Threshold',
        'YES 12,000 60.00 %',
        'NO 8,000 40.00 %',
        'JUDGE OF THE CIRCUIT COURT',
        'FIRST JUDICIAL CIRCUIT',
        'RETAIN JustUnder B. Threshold',
        'YES 11,998 59.99 %',
        'NO 8,002 40.01 %',
        'JUDGE OF THE CIRCUIT COURT',
        'FIRST JUDICIAL CIRCUIT',
        'RETAIN Mislabeled C. Threshold',
        '(RTN) YES 11,900 59.50 %',
        'NO 8,100 40.50 %',
        'JUDGE OF THE CIRCUIT COURT',
        'FIRST JUDICIAL CIRCUIT',
        'RETAIN ExplicitNr D. Threshold',
        '(NR) YES 11,000 55.00 %',
        'NO 9,000 45.00 %',
      ]),
    ];

    const parsedCanvass = parseIlSbeCanvassPages(canvassPages);
    expect(
      parsedCanvass.contests.map((c) =>
        c.kind === 'retention' ? [c.retainName, c.retained, c.yesPercent] : null,
      ),
    ).toEqual([
      ['Exact A. Threshold', true, 60],
      ['JustUnder B. Threshold', false, 59.99],
      ['Mislabeled C. Threshold', false, 59.5],
      ['ExplicitNr D. Threshold', false, 55],
    ]);

    const joined = parseIlSbeJudicialPages(bookPages, {
      sourceUrl: IL_SBE_JUDICIAL_PDF_URL,
      readOn: '2026-12-27',
      canvass: parsedCanvass,
    });
    expect(joined.held).toBe(false);
    expect(joined.vacant).toBe(3);
    expect(joined.rows.map((r) => [r.holder?.full, r.termStart, r.termEnd])).toEqual([
      ['Exact A. Threshold', '2026-12-07', '2032-12-06'],
    ]);
  });

  it('verifies real saved official ISBE DownloadVoteTotals, judicial book, and Nov 2026 canvass excerpts with zero PII', async () => {
    const fixtureDir = join(import.meta.dirname, '__fixtures__', 'il-sbe-officials');
    const [vtSample, bookSample, canvassSample] = await Promise.all([
      readSavedSample(join(fixtureDir, 'download-vote-totals-2026.html')),
      readSavedSample(join(fixtureDir, 'judicialofficers.excerpt.txt')),
      readSavedSample(join(fixtureDir, '2026GEOfficialVote.excerpt.txt')),
    ]);

    const vtHtml = new TextDecoder('utf-8').decode(vtSample.bytes);
    const pdfUrl = parseIlOfficialVotePdfLink(vtHtml, IL_SBE_VOTE_TOTALS_URL, 2026);
    expect(pdfUrl).not.toBeNull();
    expect(pdfUrl?.startsWith('https://elections.il.gov/NewDocDisplay.aspx?')).toBe(true);

    const bookText = new TextDecoder('utf-8').decode(bookSample.bytes);
    const canvassText = new TextDecoder('utf-8').decode(canvassSample.bytes);
    // Saved excerpts themselves must contain zero addresses, ZIPs, phone numbers, or emails.
    for (const text of [bookText, canvassText]) {
      expect(text).not.toMatch(/@|\b\d{3}[-.)\s]+\d{3}[-\s]+\d{4}\b|\bIL\s+\d{5}\b/iu);
    }

    const bookPages = [linesToPage(bookText.split('\n').filter((l) => l.trim() !== ''))];
    const canvassPages = [linesToPage(canvassText.split('\n').filter((l) => l.trim() !== ''))];

    const parsedCanvass = parseIlSbeCanvassPages(canvassPages);
    expect(parsedCanvass.electionYear).toBe(2026);
    expect(parsedCanvass.electionDate).toBe('2026-11-03');
    expect(parsedCanvass.contests).toHaveLength(10);
    const retentions = parsedCanvass.contests.filter((c) => c.kind === 'retention');
    expect(retentions).toHaveLength(6);
    expect(
      retentions.every((c) => c.retained && typeof c.yesPercent === 'number' && c.yesPercent >= 60),
    ).toBe(true);

    const joined = parseIlSbeJudicialPages(bookPages, {
      sourceUrl: bookSample.meta.url,
      readOn: '2026-12-27',
      canvass: parsedCanvass,
      canvassUrl: canvassSample.meta.url,
    });
    expect(joined.held).toBe(false);
    expect(joined.asOf).toBe('2026-04-21');
    expect(joined.rows.every((r) => r.termEnd !== null && r.termEnd > '2026-12-27')).toBe(true);
    expect(joined.vacant).toBe(7);
    expect(joined.joinCounts).toEqual({
      totalBookSeats: 21,
      continuing: 6,
      retained: 5,
      replacedByWinner: 3,
      convertedNewSeats: 1,
      openEmpty: 7,
    });

    const byName = new Map(joined.rows.map((r) => [r.holder?.full ?? '', r]));
    expect(byName.get('Bertina E. Lampkin')?.termEnd).toBe('2036-12-01');
    expect(byName.get('Tara R. Cook')?.termEnd).toBe('2032-12-06');
    expect(byName.get('Jody P. Gleason')?.termEnd).toBe('2032-12-06');
    expect(byName.get('Chris Hitzemann')?.termEnd).toBe('2032-12-06');
    expect(byName.get('James W. Campanella')?.termEnd).toBe('2032-12-06');
    expect(byName.get('Steven Q. McKenzie')?.termEnd).toBe('2032-12-06');
    expect(byName.get('Michael P. Vespa')?.officeTitle).toBe(
      'Peoria County Resident Circuit Judge, Tenth Circuit',
    );
    expect(byName.get('Julian Sanchez Crozier')?.officeTitle).toBe(
      'Judge of the Circuit Court of Cook County, Subcircuit 16',
    );
    expect(joined.rows.filter((r) => r.holder?.last === 'Rice')).toHaveLength(1);
    expect(cleanRows(joined.rows).droppedContact).toBe(0);
    expect(joined.rows.every((r) => !rowCarriesContact(r))).toBe(true);
  });
});
