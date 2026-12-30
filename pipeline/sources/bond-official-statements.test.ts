import { looksPersonal } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import {
  BOND_ADVISOR_PORTALS,
  buildWordPressMediaUrl,
  extractBondBoardMetadata,
  extractSaleDateFromOsText,
  parseBondOfficialStatementRoster,
  parseBondTermEnd,
  parseHtmlBondListings,
  parseWordPressMediaListing,
  projectBondBoardLines,
} from './bond-official-statements.ts';

describe('BOND_ADVISOR_PORTALS and portal listing parsers', () => {
  it('registers all six public municipal advisor portals', () => {
    expect(BOND_ADVISOR_PORTALS.map((p) => p.id)).toEqual([
      'fiscal-advisors',
      'capmark',
      'munistat',
      'ehlers',
      'speer-financial',
      'samco',
    ]);
    expect(buildWordPressMediaUrl('capmark')).toBe(
      'https://capmark.org/wp-json/wp/v2/media?search=POS',
    );
    expect(buildWordPressMediaUrl('munistat', { page: 2, perPage: 50 })).toBe(
      'https://munistat.com/wp-json/wp/v2/media?page=2&per_page=50',
    );
  });

  it('parses CapMark and Munistat WordPress REST media listings and skips non-PDF or off-host items', () => {
    const capmarkPayload = [
      {
        source_url: 'https://capmark.org/wp-content/uploads/2026/06/Smithtown-CSD-POS-2026.pdf',
        mime_type: 'application/pdf',
        date_gmt: '2026-06-04T15:00:00',
        title: { rendered: 'Smithtown Central School District, NY POS' },
      },
      {
        source_url: 'https://capmark.org/wp-content/uploads/2026/06/logo.png',
        mime_type: 'image/png',
        date_gmt: '2026-06-04T15:00:00',
        title: { rendered: 'Logo' },
      },
      {
        source_url: 'https://evil.example.com/spoof-pos.pdf',
        mime_type: 'application/pdf',
        date_gmt: '2026-06-04T15:00:00',
        title: { rendered: 'Spoofed' },
      },
    ];

    const listings = parseWordPressMediaListing('capmark', capmarkPayload);
    expect(listings).toHaveLength(1);
    expect(listings[0]).toMatchObject({
      portalId: 'capmark',
      pdfUrl: 'https://capmark.org/wp-content/uploads/2026/06/Smithtown-CSD-POS-2026.pdf',
      publishedDate: '2026-06-04',
      stateHint: 'NY',
    });
  });

  it('parses HTML bond-sale tables from Ehlers and Fiscal Advisors', () => {
    const ehlersHtml = `
      <table>
        <tr>
          <td>Village of Sun Prairie, WI</td>
          <td>June 18, 2026</td>
          <td><a href="/uploads/2026/sun-prairie-wi-os.pdf">Official Statement</a></td>
        </tr>
        <tr>
          <td>External Link</td>
          <td>June 18, 2026</td>
          <td><a href="https://other.example.org/doc.pdf">POS</a></td>
        </tr>
      </table>
    `;

    const listings = parseHtmlBondListings('ehlers', ehlersHtml);
    expect(listings).toHaveLength(1);
    expect(listings[0]).toMatchObject({
      portalId: 'ehlers',
      pdfUrl: 'https://www.ehlers-inc.com/uploads/2026/sun-prairie-wi-os.pdf',
      publishedDate: '2026-06-18',
      stateHint: 'WI',
    });
  });
});

describe('parseBondOfficialStatementRoster', () => {
  it('parses NY school district and fire district OS tables while excluding staff, counsel, and PII', () => {
    const nyOsText = `
      PRELIMINARY OFFICIAL STATEMENT DATED JUNE 10, 2026
      SMITHTOWN CENTRAL SCHOOL DISTRICT
      SUFFOLK COUNTY, NEW YORK

      Board of Education
      Name                         Title                   Term Expires
      Margaret Callahan            President               June 30, 2028
      David Morales                Vice President          June 30, 2027
      Priya Subramanian            Trustee                 June 30, 2029  priya@example.org  (631) 555-0192
      Thomas O'Connor              Trustee                 June 30, 2027  142 Maple Street, Smithtown, NY 11787
      Dr. Mark Secaur              Superintendent          N/A
      Andrew Lenihan               Business Manager        N/A
      Maureen Ryan                 District Clerk          June 30, 2027
      Hawkins Delafield & Wood LLP  Bond Counsel           N/A
      Capital Markets Advisors LLC  Municipal Advisor      N/A

      Administration
      Sarah Jenkins                Assistant Superintendent  June 30, 2028

      Board of Fire Commissioners
      Name                         Office                  Term Ends
      Kenneth Russo                Chairman                December 31, 2028
      Elena Kowalczyk              Fire Commissioner       December 31, 2027
      Vacant                       Fire Commissioner       December 31, 2027
    `;

    expect(extractSaleDateFromOsText(nyOsText)).toBe('2026-06-10');

    const result = parseBondOfficialStatementRoster(nyOsText, {
      today: '2026-12-24',
      lastElectionDate: '2026-05-19',
      issuerName: 'Smithtown Central School District',
      state: 'NY',
      portalId: 'capmark',
      documentUrl: 'https://capmark.org/wp-content/uploads/2026/06/Smithtown-CSD-POS-2026.pdf',
    });

    expect(result.saleDate).toBe('2026-06-10');
    expect(result.records).toHaveLength(6);
    expect(result.records.map((r) => [r.bodyName, r.name, r.role, r.termEnd])).toEqual([
      ['Board of Education', 'Margaret Callahan', 'President', '2028-06-30'],
      ['Board of Education', 'David Morales', 'Vice President', '2027-06-30'],
      ['Board of Education', 'Priya Subramanian', 'Trustee', '2029-06-30'],
      ['Board of Education', "Thomas O'Connor", 'Trustee', '2027-06-30'],
      ['Board of Fire Commissioners', 'Kenneth Russo', 'Chairman', '2028-12-31'],
      ['Board of Fire Commissioners', 'Elena Kowalczyk', 'Fire Commissioner', '2027-12-31'],
    ]);

    // Staff, district clerk, bond counsel, municipal advisor, and vacant seats must be excluded
    const rejectedReasons = result.rejected.map((r) => [r.candidateName, r.reason]);
    expect(rejectedReasons).toContainEqual(['Mark Secaur', 'excluded_staff_role']);
    expect(rejectedReasons).toContainEqual(['Andrew Lenihan', 'excluded_staff_role']);
    expect(rejectedReasons).toContainEqual(['Maureen Ryan', 'excluded_staff_role']);
    expect(rejectedReasons).toContainEqual(['Hawkins Delafield & Wood LLP', 'excluded_staff_role']);
    expect(rejectedReasons).toContainEqual(['Capital Markets Advisors LLC', 'excluded_staff_role']);
    expect(rejectedReasons).toContainEqual(['Vacant', 'vacant_placeholder']);

    // Administration section stopped parsing before Assistant Superintendent
    expect(result.records.some((r) => r.name === 'Sarah Jenkins')).toBe(false);

    // Zero PII in emitted records and scrubbed PII lines counted
    expect(result.counts.piiLinesScrubbed).toBe(2);
    for (const row of result.records) {
      expect(looksPersonal(row.name)).toBe(false);
      expect(looksPersonal(row.role ?? '')).toBe(false);
      expect(row.freshnessBasis).toBe('post_election_sale_and_unexpired_term');
    }
  });

  it('parses Midwest village/town OS tables with role-first columns and month-year expirations', () => {
    const midwestOsText = `
      OFFICIAL STATEMENT
      Sale Date: May 12, 2026
      VILLAGE OF WAUNAKEE, WISCONSIN

      Village Board
      Title                  Name                  Term Expires
      Village President      Kristin Runge         April 2027
      Trustee                Robert McPherson      April 2028
      Trustee                Nora Delgado          April 2027
      Village Administrator  Todd Schmidt          Indefinite

      Town Board
      Position               Name                  Term Ends
      Town Chair             Arthur Lindholm       04/20/2027
      Supervisor             Brenda Sorensen       04/20/2027

      Bond Counsel
      Quarles & Brady LLP    Bond Counsel          N/A
    `;

    const result = parseBondOfficialStatementRoster(midwestOsText, {
      today: '2026-12-24',
      lastElectionDate: '2026-04-07',
      issuerName: 'Village of Waunakee',
      state: 'WI',
      portalId: 'ehlers',
    });

    expect(result.records).toHaveLength(5);
    expect(
      result.records.map((r) => [r.bodyName, r.role, r.name, r.termEnd, r.termEndPrecision]),
    ).toEqual([
      ['Village Board', 'Village President', 'Kristin Runge', '2027-04-30', 'month'],
      ['Village Board', 'Trustee', 'Robert McPherson', '2028-04-30', 'month'],
      ['Village Board', 'Trustee', 'Nora Delgado', '2027-04-30', 'month'],
      ['Town Board', 'Town Chair', 'Arthur Lindholm', '2027-04-20', 'day'],
      ['Town Board', 'Supervisor', 'Brenda Sorensen', '2027-04-20', 'day'],
    ]);
    expect(result.records.some((r) => r.name === 'Todd Schmidt')).toBe(false);
    expect(result.records.some((r) => r.name.includes('Quarles'))).toBe(false);
  });

  it('enforces the mandatory freshness guard: rejects stale pre-election OS rows unless termEnd > today', () => {
    const staleOsText = `
      OFFICIAL STATEMENT DATED MARCH 1, 2025

      Board of Directors
      Name                    Title              Term Expires
      Patricia Alvarez        President          June 30, 2028
      Gregory Chen            Director           June 30, 2026
      Hannah Novak            Director
      Samuel Brooks           Director           2026
      Claire Bennett          Director           2028
    `;

    // Sale date (2025-03-01) is BEFORE the last election date (2026-05-05)
    const result = parseBondOfficialStatementRoster(staleOsText, {
      today: '2026-12-24',
      saleDate: '2025-03-01',
      lastElectionDate: '2026-05-05',
      issuerName: 'Oak Creek Water District',
      state: 'TX',
      portalId: 'samco',
    });

    // Only Patricia Alvarez (2028-06-30 > 2026-12-24) and Claire Bennett (2028 > 2026) survive!
    expect(result.records.map((r) => [r.name, r.termEnd, r.freshnessBasis])).toEqual([
      ['Patricia Alvarez', '2028-06-30', 'unexpired_term_end'],
      ['Claire Bennett', '2028-12-31', 'unexpired_term_end'],
    ]);

    // Gregory Chen (expired June 2026), Samuel Brooks (bare year 2026 ambiguous/expired),
    // and Hannah Novak (no termEnd on stale pre-election OS) are all rejected.
    expect(result.rejected.map((r) => [r.candidateName, r.reason])).toEqual([
      ['Gregory Chen', 'expired_term'],
      ['Hannah Novak', 'stale_pre_election_os'],
      ['Samuel Brooks', 'expired_term'],
    ]);
    expect(result.counts.staleRejected).toBe(1);
    expect(result.counts.expiredTermRejected).toBe(2);
  });

  it('accepts undated board rows when the OS sale date is strictly after the last election date', () => {
    const postElectionOsText = `
      Board of Trustees
      Name                    Office
      Evelyn Ramirez          Mayor
      Daniel Cho              Trustee
    `;

    const result = parseBondOfficialStatementRoster(postElectionOsText, {
      today: '2026-12-24',
      saleDate: '2026-06-15',
      lastElectionDate: '2026-03-17',
      issuerName: 'Village of Nyack',
      state: 'NY',
      portalId: 'munistat',
    });

    expect(result.records).toHaveLength(2);
    expect(result.records[0]).toMatchObject({
      name: 'Evelyn Ramirez',
      role: 'Mayor',
      termEnd: null,
      freshnessBasis: 'post_election_sale_date',
    });
    expect(parseBondTermEnd('2024-2028')).toMatchObject({
      isoDate: '2028-12-31',
      precision: 'year',
      year: 2028,
    });
  });

  it('projects 2D multi-column NY school board tables (paired names, stacked roles, dotted leaders) into one trustee per cell', () => {
    const multiColOsText = `
      PRELIMINARY OFFICIAL STATEMENT DATED AUGUST 3, 2026
      HARBORVIEW UNION FREE SCHOOL DISTRICT
      SUFFOLK COUNTY, NEW YORK

      2026-2027
      BOARD OF EDUCATION

      President                        First Vice President
      Alice Mercer                     Brian Holloway

      Claire O'Donnell ........ Second Vice President
      David Morales, - Trustee         Elena Vance, Trustee
      Grace Lin, Jr., Trustee
      Henry Park
      Irene Solis                      Secretary

      DISTRICT OFFICIALS
      Dr. Jordan Avery                 Superintendent of Schools

      THE DISTRICT
      The Board of Education consists of seven (7) members elected by the qualified voters of the
      District for three-year overlapping terms. Candidates must satisfy a one-year residency
      requirement prior to election.
    `;

    const projected = projectBondBoardLines([
      'President                        First Vice President',
      'Alice Mercer                     Brian Holloway',
      "Claire O'Donnell ........ Second Vice President",
      'David Morales, - Trustee         Elena Vance, Trustee',
      'Grace Lin, Jr., Trustee',
      'Henry Park',
    ]);
    expect(projected).toHaveLength(7);

    const result = parseBondOfficialStatementRoster(multiColOsText, {
      today: '2026-12-30',
      lastElectionDate: '2026-05-19',
      serviceEffectiveDate: '2026-07-01',
      issuerName: 'Harborview Union Free School District',
      state: 'NY',
      portalId: 'munistat',
    });

    expect(result.evidenceDate).toBe('2026-08-03');
    expect(result.boardYear).toBe('2026-2027');
    expect(result.serviceWindowStatus).toBe('current');
    expect(result.metadata).toEqual({
      boardYear: '2026-2027',
      explicitBoardSize: 7,
      annualElectionCount: null,
      termYears: 3,
      electionMethod: 'elected',
    });
    expect(result.completeness).toEqual({
      status: 'complete',
      explicitBoardSize: 7,
      observedCount: 7,
      shortfall: 0,
    });
    expect(result.records.map((r) => [r.name, r.role])).toEqual([
      ['Alice Mercer', 'President'],
      ['Brian Holloway', 'First Vice President'],
      ["Claire O'Donnell", 'Second Vice President'],
      ['David Morales', 'Trustee'],
      ['Elena Vance', 'Trustee'],
      ['Grace Lin, Jr.', 'Trustee'],
      ['Henry Park', null],
    ]);
    // Standalone Secretary is held until voting status is confirmed, and Superintendent is stopped.
    expect(result.rejected).toContainEqual(
      expect.objectContaining({
        candidateName: 'Irene Solis',
        reason: 'excluded_unconfirmed_voting_role',
      }),
    );
    expect(result.records.some((r) => r.name.includes('Jordan Avery'))).toBe(false);
  });

  it('validates completeness shortfalls, separates annual election allotments, checks election language, and guards pre-July service windows', () => {
    const shortfallOsText = `
      OFFICIAL STATEMENT DATED AUGUST 12, 2026
      MAPLEWOOD CENTRAL SCHOOL DISTRICT

      Board of Education (2026-2027)
      Alice Mercer      Brian Holloway
      Claire Morales    David Park
      Elena Solis       Frank Rivera

      The Board of Education consists of seven (7) members serving three-year overlapping terms.
    `;
    const shortfall = parseBondOfficialStatementRoster(shortfallOsText, {
      today: '2026-12-30',
      lastElectionDate: '2026-05-19',
      serviceEffectiveDate: '2026-07-01',
      issuerName: 'Maplewood Central School District',
      state: 'NY',
    });
    // Retains explicit 7-member capacity and flags a 1-member shortfall without shrinking or inventing a vacancy.
    expect(shortfall.completeness).toEqual({
      status: 'shortfall',
      explicitBoardSize: 7,
      observedCount: 6,
      shortfall: 1,
    });
    // Heading alone cannot prove election method.
    expect(shortfall.metadata.electionMethod).toBe('unconfirmed');

    // Separate capacity (9) from annual contest allotment (3 elected annually), and guard May-to-June outgoing window.
    const mayWindowText = `
      PRELIMINARY OFFICIAL STATEMENT DATED MAY 26, 2026
      NORTHRIDGE CENTRAL SCHOOL DISTRICT

      Board of Education
      Alice Mercer, President          Brian Holloway, Vice President

      The District is governed by a nine-member Board of Education elected by district voters for
      three-year overlapping terms, with three members elected annually.
    `;
    const meta = extractBondBoardMetadata(mayWindowText);
    expect(meta.explicitBoardSize).toBe(9);
    expect(meta.annualElectionCount).toBe(3);
    expect(meta.termYears).toBe(3);
    expect(meta.electionMethod).toBe('elected');

    const mayResult = parseBondOfficialStatementRoster(mayWindowText, {
      today: '2026-12-30',
      lastElectionDate: '2026-05-19',
      serviceEffectiveDate: '2026-07-01',
      issuerName: 'Northridge Central School District',
      state: 'NY',
    });
    expect(mayResult.serviceWindowStatus).toBe('outgoing_pre_effective');
    expect(mayResult.records).toHaveLength(0);
    expect(mayResult.rejected.map((r) => r.reason)).toEqual([
      'pre_effective_service_window',
      'pre_effective_service_window',
    ]);
  });
});
