import { dirname, join, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { looksPersonal } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { readSavedSample } from '../testing/saved-sample.ts';
import { parseAspxGridRows, parseColumnSearchResponse } from './notice-portals.ts';
import {
  ASPX_VACANCY_PORTALS,
  CA_VACANCY_PHRASES,
  DEFAULT_VACANCY_WINDOW_DAYS,
  MN_COUNTIES,
  MN_MARCH_2026_CLERK_TERM_END,
  MN_TOWNSHIP_ASPX_QUERIES,
  NEWZ_VACANCY_PORTALS,
  STATUTORY_NOTICE_PORTALS,
  UTAH_PMN_VACANCY_QUERIES,
  UTAH_PMN_VACANCY_WINDOW_DAYS,
  WI_SPRING_2027_ELECTION_DATE,
  WI_SPRING_2027_EXTENDED_FILING_DEADLINE,
  WI_SPRING_2027_FILING_DEADLINE,
  WI_SPRING_2027_JUDGE_TERM_END,
  WI_SPRING_2027_MUNICIPAL_TERM_END,
  WI_SPRING_2027_PRIMARY_DATE,
  WI_SPRING_2027_SCHOOL_TERM_END,
  WI_SPRING_2027_WRITE_IN_DEADLINE,
  buildAspxNextPageForm,
  buildAspxVacancySearchForm,
  buildCaVacancySearchUrl,
  buildNewzVacancySearchForm,
  classifyMnTownshipBoardRole,
  classifyStatutoryNotice,
  deduplicateVacancyNotices,
  extractCountyElectionNoticeHolders,
  extractGaQualifyingFeeNotice,
  extractMnPaperTownNoticeClerks,
  extractMnTownshipFilingNotice,
  extractNyFireDistrictNotice,
  extractNyFireDistrictNoticeDetails,
  extractNyVillageNotice,
  extractStatutoryNoticeOfficials,
  extractVacancyNotice,
  extractVacancyOrSpecialElectionNotice,
  extractWisconsinLocalFilingCalendar,
  extractWisconsinNoncandidacyNotices,
  extractWisconsinSchoolFilingEvents,
  extractWisconsinSpringNotice,
  extractWisconsinTypeANotices,
  fetchCaVacancyNotices,
  findStatutoryNoticePortalByUrl,
  inferMnCountyFromNewspaper,
  isSchoolBoardNotice,
  isStaffRollCallPrefix,
  isolateMnTownshipNoticeBlock,
  matchMnTownshipFilingNotice,
  matchNyFireDistrictUnit,
  mergeMnTownshipFilingNotices,
  mergeNyFireDistrictNotices,
  mnTownshipMarchElectionDate,
  parseAspxVacancyListHtml,
  parseCaVacancyListHtml,
  parseNewzVacancyListHtml,
  parseUtahPmnNoticeHtml,
  vacancyNoticeWindow,
  mnTownshipMarchFilingWindow,
  normalizeNoticeLigatures,
  unglueNoticeText,
} from './statutory-notices.ts';

const FIXTURES_DIR = join(
  dirname(fileURLToPath(import.meta.url)),
  '__fixtures__',
  'statutory-notices',
);

describe('STATUTORY_NOTICE_PORTALS and notice classifier', () => {
  it('registers all verified statewide portals with corrected WI/NY/KS/DE/CT hosts and matches portal URLs', () => {
    expect(STATUTORY_NOTICE_PORTALS.length).toBe(49);
    const byId = new Map(STATUTORY_NOTICE_PORTALS.map((p) => [p.id, p]));
    expect(byId.get('wi-public-notices')?.host).toBe('wna.eclipping.org');
    expect(byId.get('ny-public-notices')?.host).toBe('newyork.column.us');
    expect(byId.get('ks-public-notices')?.host).toBe('kansaspublicnotices.com');
    expect(byId.get('de-public-notices')?.host).toBe('www.mddcpublicnotices.com');
    expect(byId.get('ct-public-notices')?.answersPlainRequest).toBe(false);
    expect(byId.get('ok-public-notices')?.baseUrl).toBe('http://opa.eclipping.org/opa/legals/');
    expect(
      findStatutoryNoticePortalByUrl('https://www.utah.gov/pmn/sitemap/notice/987654.html')?.id,
    ).toBe('utah-pmn');
    expect(findStatutoryNoticePortalByUrl('https://www.utah.gov/other/page.html')).toBeNull();
    expect(findStatutoryNoticePortalByUrl('https://kansaspublicnotices.com/notice/123')?.id).toBe(
      'ks-public-notices',
    );
    expect(findStatutoryNoticePortalByUrl('https://wna.eclipping.org/page/123')?.id).toBe(
      'wi-public-notices',
    );
  });

  it('classifies only the seven high-signal statutory notice types and rejects low-signal notices', () => {
    expect(classifyStatutoryNotice('Notice of Non-Election', 'Candidates deemed elected.')).toBe(
      'non_election',
    );
    expect(
      classifyStatutoryNotice('Official Canvass of Municipal Election', 'Abstract of votes'),
    ).toBe('official_canvass');
    expect(classifyStatutoryNotice('Revenue Neutral Rate Resolution', 'Roll call vote')).toBe(
      'revenue_neutral_rate',
    );
    expect(
      classifyStatutoryNotice('Invitation to Bid - Culvert Repair', 'Sealed bids due Friday.'),
    ).toBeNull();
    expect(
      classifyStatutoryNotice('Notice of Foreclosure Sale', 'Trustee sale on courthouse steps.'),
    ).toBeNull();
  });
});

describe('extractStatutoryNoticeOfficials', () => {
  it('extracts winners from Utah PMN Official Canvass notices and excludes defeated candidates', () => {
    const result = extractStatutoryNoticeOfficials(
      {
        url: 'https://www.utah.gov/pmn/sitemap/notice/901122.html',
        title: 'Official Canvass - Municipal General Election',
        entityName: 'City of Moab',
        state: 'UT',
        county: 'Grand County',
        publishedDate: '2025-11-20',
        body: `
          OFFICIAL CANVASS OF MUNICIPAL GENERAL ELECTION

          Mayor (1 seat)
          Candidate                Votes     Status
          Joette Langianese        1,245     Elected
          Kent Green               892       Not Elected

          City Council At-Large (2 seats)
          Candidate                Votes
          Kaitlin Myers            1,310
          Colin Topper             1,105
          Miles Loftin             740
        `,
      },
      { lastElectionDate: '2025-11-04' },
    );

    expect(result.acceptedNotice).toBe(true);
    expect(result.noticeType).toBe('official_canvass');
    expect(result.countyKey).toBe('UT:grand');
    expect(result.jurisdictionScopeKey).toBe('UT:grand:city-of-moab');
    expect(result.records.map((r) => [r.office, r.name, r.votesReceived])).toEqual([
      ['Mayor', 'Joette Langianese', 1245],
      ['City Council At-Large', 'Kaitlin Myers', 1310],
      ['City Council At-Large', 'Colin Topper', 1105],
    ]);
    expect(result.records.some((r) => r.name === 'Kent Green')).toBe(false);
    expect(result.records.some((r) => r.name === 'Miles Loftin')).toBe(false);
  });

  it('parses Kansas Revenue Neutral Rate roll-call notices: rejects surname-only unless uniquely joined', () => {
    const surnameOnlyNotice = {
      url: 'https://www.kansaspublicnotices.com/notice/rnr-2026-44',
      title: 'Revenue Neutral Rate Resolution No. 2026-14',
      entityName: 'Douglas County',
      state: 'KS',
      county: 'Douglas County',
      publishedDate: '2026-09-12',
      body: `
        RESOLUTION TO EXCEED THE REVENUE NEUTRAL RATE
        Board of County Commissioners roll call vote:
        Voting Aye: Smith, Jones, Brown
        Voting Nay: Miller
      `,
    };

    // Without knownCandidates, every surname-only token MUST be rejected
    const withoutKnown = extractStatutoryNoticeOfficials(surnameOnlyNotice, {
      lastElectionDate: '2024-11-05',
    });
    expect(withoutKnown.acceptedNotice).toBe(true);
    expect(withoutKnown.records).toEqual([]);
    expect(withoutKnown.counts.surnameOnlyRejected).toBe(4);
    expect(withoutKnown.rejectedCandidates.every((r) => r.reason === 'surname_only_rejected')).toBe(
      true,
    );

    // With explicit knownCandidates: unique matches resolve, ambiguous surnames stay rejected!
    const withKnown = extractStatutoryNoticeOfficials(surnameOnlyNotice, {
      lastElectionDate: '2024-11-05',
      knownCandidates: [
        'Alice Smith',
        'David Smith', // ambiguous surname!
        'Robert Jones',
        'Elena Brown',
        'Karen Miller',
      ],
    });
    expect(withKnown.records.map((r) => [r.name, r.votePosition, r.nameResolution])).toEqual([
      ['Robert Jones', 'aye', 'known_candidate_join'],
      ['Elena Brown', 'aye', 'known_candidate_join'],
      ['Karen Miller', 'nay', 'known_candidate_join'],
    ]);
    expect(withKnown.rejectedCandidates).toContainEqual({
      rawText: 'Aye: Smith',
      reason: 'surname_only_ambiguous',
    });

    // Full-name Kansas RNR notice works directly without knownCandidates
    const fullNameRnr = extractStatutoryNoticeOfficials(
      {
        ...surnameOnlyNotice,
        body: `
          Board of County Commissioners roll call vote:
          Voting Aye: Shannon Reid, Patrick Kelly, Karen Willey
          Voting Nay: Gene Dorsey
        `,
      },
      { lastElectionDate: '2024-11-05' },
    );
    expect(fullNameRnr.records).toHaveLength(4);
    expect(fullNameRnr.records.every((r) => r.nameResolution === 'explicit_full_name')).toBe(true);
  });

  it('extracts Missouri and South Dakota Notice of Non-Election officials and strips all residential PII', () => {
    const moNotice = extractStatutoryNoticeOfficials(
      {
        url: 'https://www.mopublicnotices.com/notice/non-election-2026',
        title: 'Notice of Non-Election - Village of Oakview',
        entityName: 'Village of Oakview',
        state: 'MO',
        county: 'Clay County',
        publishedDate: '2026-04-10',
        body: `
          NOTICE OF NON-ELECTION
          Because the number of candidates who filed is equal to the number of positions to be filled,
          no election will be held and the following candidates are declared elected:
          Trustee: Patricia Henderson, residing at 418 Oak Lane, Oakview, MO 64118, (816) 555-0144
          Trustee: Marcus Delgado, PO Box 204, Kansas City, MO 64118, mdelgado@example.net
          Village Clerk-Staff: Susan Harper (District Clerk)
        `,
      },
      { lastElectionDate: '2026-04-07' },
    );

    expect(moNotice.acceptedNotice).toBe(true);
    expect(moNotice.noticeType).toBe('non_election');
    expect(moNotice.records.map((r) => [r.office, r.name])).toEqual([
      ['Trustee', 'Patricia Henderson'],
      ['Trustee', 'Marcus Delgado'],
    ]);
    expect(moNotice.counts.piiTokensStripped).toBeGreaterThanOrEqual(4);
    for (const row of moNotice.records) {
      expect(looksPersonal(row.name)).toBe(false);
      expect(looksPersonal(row.office ?? '')).toBe(false);
      expect(looksPersonal(row.entityName)).toBe(false);
    }

    const sdNotice = extractStatutoryNoticeOfficials(
      {
        url: 'https://www.sdpublicnotices.com/notice/no-election-2026',
        title: 'Notice of No Election - Brookings School District',
        entityName: 'Brookings School District',
        state: 'SD',
        county: 'Brookings',
        publishedDate: '2026-04-20',
        body: `
          NOTICE OF NO ELECTION
          School Board Member - Teresa Binkley
          School Board Member - Wesley Tschetter
        `,
      },
      { lastElectionDate: '2026-04-14' },
    );
    expect(sdNotice.records.map((r) => r.name)).toEqual(['Teresa Binkley', 'Wesley Tschetter']);
  });

  it('requires county + state disambiguation and enforces publishedDate >= lastElectionDate', () => {
    // Missing county must be rejected to prevent namesake township collisions across counties
    const missingCounty = extractStatutoryNoticeOfficials(
      {
        url: 'https://www.publicnoticeillinois.com/notice/100',
        title: 'Oath of Office - Lincoln Township',
        entityName: 'Lincoln Township',
        state: 'IL',
        county: '',
        publishedDate: '2025-05-20',
        body: 'The oath of office was administered to Arthur Bennett as Supervisor.',
      },
      { lastElectionDate: '2025-04-01' },
    );
    expect(missingCounty.acceptedNotice).toBe(false);
    expect(missingCounty.noticeRejectionReason).toBe('missing_county_state_disambiguation');
    expect(missingCounty.records).toEqual([]);

    // Two namesake Lincoln Townships in different counties get distinct jurisdictionScopeKeys
    const loganLincoln = extractStatutoryNoticeOfficials(
      {
        url: 'https://www.publicnoticeillinois.com/notice/101',
        title: 'Oath of Office - Lincoln Township',
        entityName: 'Lincoln Township',
        state: 'IL',
        county: 'Logan County',
        publishedDate: '2025-05-20',
        body: 'The oath of office was administered to Arthur Bennett as Supervisor.',
      },
      { lastElectionDate: '2025-04-01' },
    );
    const ogleLincoln = extractStatutoryNoticeOfficials(
      {
        url: 'https://www.publicnoticeillinois.com/notice/102',
        title: 'Oath of Office - Lincoln Township',
        entityName: 'Lincoln Township',
        state: 'IL',
        county: 'Ogle County',
        publishedDate: '2025-05-20',
        body: 'The oath of office was administered to Rachel Meyer as Supervisor.',
      },
      { lastElectionDate: '2025-04-01' },
    );
    expect(loganLincoln.jurisdictionScopeKey).toBe('IL:logan:lincoln-township');
    expect(ogleLincoln.jurisdictionScopeKey).toBe('IL:ogle:lincoln-township');
    expect(loganLincoln.jurisdictionScopeKey).not.toBe(ogleLincoln.jurisdictionScopeKey);

    // Stale notice published BEFORE lastElectionDate must be rejected
    const staleNotice = extractStatutoryNoticeOfficials(
      {
        url: 'https://www.nepublicnotices.com/notice/old-2024',
        title: 'Incumbent Directors - Platte Valley Irrigation District',
        entityName: 'Platte Valley Irrigation District',
        state: 'NE',
        county: 'Lincoln County',
        publishedDate: '2024-10-15',
        body: 'Incumbent Directors: James Patel, Linda Morales',
      },
      { lastElectionDate: '2024-11-05' },
    );
    expect(staleNotice.acceptedNotice).toBe(false);
    expect(staleNotice.noticeRejectionReason).toBe('stale_before_last_election');
    expect(staleNotice.records).toEqual([]);
  });

  it('unglues concatenated table text, isolates WI school vs village notices, and extracts WI Type A incumbents & caucus date', () => {
    expect(unglueNoticeText('OfficeIncumbentVillage TrusteeAnn Bee')).toBe(
      'Office Incumbent Village Trustee Ann Bee',
    );
    expect(isSchoolBoardNotice('NOTICE OF SCHOOL BOARD ELECTION City of Sun Prairie')).toBe(true);
    expect(isStaffRollCallPrefix('Staff ')).toBe(true);
    expect(isStaffRollCallPrefix('Other city ')).toBe(true);
    expect(isStaffRollCallPrefix('Board members ')).toBe(false);

    const wiText = `
      TYPE A NOTICE OF SPRING ELECTION
      VILLAGE OF OREGON
      Notice is hereby given that an election will be held on April 6, 2027.
      OfficeIncumbentVillage PresidentPhil Van KampenVillage TrusteeAmanda PetersonVillage TrusteeJason Mahnke
      The following are the present incumbents:
      Village President Phil Van Kampen
      Village Trustee Amanda Peterson
      Village Trustee Jason Mahnke
      The caucus for nominating candidates will be held on January 14, 2027.
      DONE in the Village of Oregon.
    `;
    const parsed = extractWisconsinTypeANotices(wiText);
    expect(parsed).toHaveLength(1);
    expect(parsed[0]).toMatchObject({
      unit: { kind: 'village', name: 'Oregon' },
      isSchoolNotice: false,
      caucusDate: 'January 14, 2027',
      printTimeIncumbents: true,
      termEndMonth: '04',
    });
    expect(parsed[0]?.incumbents).toEqual(['Phil Van Kampen', 'Amanda Peterson', 'Jason Mahnke']);

    // School board notice mentioning City of Madison MUST NOT attribute to City of Madison!
    const wiSchool = `
      NOTICE OF SCHOOL BOARD ELECTION
      City of Madison polling places for the School District of Verona Area.
      Present incumbents:
      Board Member Noah Roberts
      Board Member Kristina Gehler
      FURTHER GIVEN that nomination papers are due.
    `;
    const schoolParsed = extractWisconsinTypeANotices(wiSchool);
    expect(schoolParsed[0]?.isSchoolNotice).toBe(true);
    expect(schoolParsed[0]?.unit).toEqual({ kind: 'school', name: 'Verona Area' });
  });

  it('extracts structured WI Type A seats, term-end dates, vacant seats, and strips PII and clerk signatures', () => {
    // 1. City Type A notice with dash-separated districts, terms, and bottom /s/ City Clerk signature
    const oakCreek = extractWisconsinTypeANotices(`
      NOTICE OF SPRING ELECTION
      TUESDAY, APRIL 6, 2027
      CITY OF OAK CREEK
      NOTICE IS HEREBY GIVEN that at an election to be held in the City of Oak Creek on Tuesday,
      April 6, 2027, the following offices are to be elected to succeed the present incumbents listed.
      Aldermanic terms begin on April 20, 2027.
      Office - Incumbent - Term
      Mayor – Daniel Bukieiwicz – Three Year
      Alderperson, 1st District – Alicia Haase - Two Year
      Alderperson, 3rd District – James Ruetz - Two Year
      Alderperson, 5th District – Kenneth Gehl - Two Year
      NOTICE IS FURTHER GIVEN that the first day to circulate nomination papers is Tuesday, December 1, 2026.
      Prepared by the City of Oak Creek, Wisconsin November 11, 2026.
      /s/ Catherine A. Roeske
      Catherine A. Roeske
      City Clerk
    `);
    expect(oakCreek).toHaveLength(1);
    expect(oakCreek[0]?.electionDate).toBe(WI_SPRING_2027_ELECTION_DATE);
    expect(oakCreek[0]?.termEndDate).toBe(WI_SPRING_2027_MUNICIPAL_TERM_END);
    expect(oakCreek[0]?.seats).toEqual([
      {
        office: 'Mayor',
        seatLabel: null,
        incumbent: 'Daniel Bukieiwicz',
        vacant: false,
        termEndDate: '2027-04-20',
        termYears: 3,
        filedNoncandidacy: false,
      },
      {
        office: 'Alderperson',
        seatLabel: '1st District',
        incumbent: 'Alicia Haase',
        vacant: false,
        termEndDate: '2027-04-20',
        termYears: 2,
        filedNoncandidacy: false,
      },
      {
        office: 'Alderperson',
        seatLabel: '3rd District',
        incumbent: 'James Ruetz',
        vacant: false,
        termEndDate: '2027-04-20',
        termYears: 2,
        filedNoncandidacy: false,
      },
      {
        office: 'Alderperson',
        seatLabel: '5th District',
        incumbent: 'Kenneth Gehl',
        vacant: false,
        termEndDate: '2027-04-20',
        termYears: 2,
        filedNoncandidacy: false,
      },
    ]);
    expect(oakCreek[0]?.incumbents).not.toContain('Catherine A. Roeske');

    // 2. Village Type A with Municipal Judge (May 1 term end) + Clerk contact PII at bottom
    const oregon = extractWisconsinTypeANotices(`
      NOTICE OF SPRING ELECTION
      VILLAGE OF OREGON
      April 6, 2027
      An election will be held in the Village of Oregon, on Tuesday, April 6, 2027.
      The following offices are to be elected to succeed the present incumbents listed:
      Office Incumbent
      Village Trustee Tim Higgins
      Village President Phil Van Kampen
      Municipal Judge Sheri Pollock
      Office Terms
      The term for Village Trustee is for two-years and begins on April 20, 2027.
      The term for the Municipal Judge is a four-year term and begins on May 1, 2027.
      For Candidates
      File in the office of the Village Clerk, 101 Alpine Parkway, Oregon, WI.
      Done in the Village of Oregon on November 19, 2026.
      Candie M. Jones, Village Clerk, clerk@example.gov, 608-555-0199
    `);
    expect(oregon[0]?.piiTokensStripped).toBeGreaterThanOrEqual(2);
    expect(
      oregon[0]?.seats.map((s) => [s.office, s.incumbent, s.termEndDate, s.termYears]),
    ).toEqual([
      ['Village Trustee', 'Tim Higgins', '2027-04-20', 2],
      ['Village President', 'Phil Van Kampen', '2027-04-20', 2],
      ['Municipal Judge', 'Sheri Pollock', WI_SPRING_2027_JUDGE_TERM_END, 4],
    ]);
    expect(oregon[0]?.incumbents).not.toContain('Candie M. Jones');

    // 3. Prose Type A with explicit vacant seat (Kaukauna pattern) + contact clerk excluded
    const kaukauna = extractWisconsinTypeANotices(`
      2027 Spring Election Notice — City of Kaukauna
      The following officers are to be elected:
      An Alderperson, for the term of two years, to succeed Marty DeCoster, Ald. Dist. No. 1, Wards 1, 2 and 3, whose term will expire on April 20, 2027.
      An Alderperson, for the term of two years, to fill the vacant position for Ald. Dist. No. 4, Wards 8, 9, 10, 11, 12, 13, 14, 15 and 17, whose term will expire on April 20, 2027.
      If you have questions, please contact City Clerk Kayla Nessmann at 920-555-0144.
    `);
    expect(kaukauna[0]?.seats).toEqual([
      {
        office: 'Alderperson',
        seatLabel: 'District 1, Wards 1, 2 and 3',
        incumbent: 'Marty DeCoster',
        vacant: false,
        termEndDate: '2027-04-20',
        termYears: 2,
        filedNoncandidacy: false,
      },
      {
        office: 'Alderperson',
        seatLabel: 'District 4, Wards 8, 9, 10, 11, 12, 13, 14, 15 and 17',
        incumbent: null,
        vacant: true,
        termEndDate: '2027-04-20',
        termYears: 2,
        filedNoncandidacy: false,
      },
    ]);

    // 4. School board notice with April 26, 2027 start and April 21, 2030 expiration uses 2027-04-26 (not 2030!)
    const slinger = extractWisconsinTypeANotices(`
      2027 School Board Election
      An election is to be held in the School District of Slinger, on Tuesday, April 6, 2027.
      The following offices are to be elected to succeed the present incumbents listed:
      Incumbent Office
      Term Office
      Term Expiration Date
      Brenda Lighthizer
      Three Year Term
      April 2030
      Ken Strupp
      Three Year Term
      April 2030
      The term of office for school board members is three years beginning Monday, April 26, 2027 and expiring on Sunday, April 21, 2030.
    `);
    expect(slinger[0]?.isSchoolNotice).toBe(true);
    expect(slinger[0]?.termEndDate).toBe(WI_SPRING_2027_SCHOOL_TERM_END);
    expect(slinger[0]?.seats.map((s) => [s.office, s.incumbent, s.termEndDate])).toEqual([
      ['School Board Member', 'Brenda Lighthizer', '2027-04-26'],
      ['School Board Member', 'Ken Strupp', '2027-04-26'],
    ]);

    // 5. Fall General Election Type A notice (partisan county offices) MUST be rejected
    const fallNotice = extractWisconsinTypeANotices(`
      TYPE A NOTICE OF FALL GENERAL ELECTION
      November 3, 2026
      Town of Albany, Green County
      The following county offices are to be elected to succeed the present incumbents:
      County Clerk Arianna Voegeli
      Register of Deeds Cynthia Meudt
      County Sheriff Jeff Skatrud
    `);
    expect(fallNotice).toEqual([]);
  });

  it('distinguishes WI Form EL-163 Noncandidacy notices from Type A rosters and deadline reminders without emptying current seats', () => {
    // 1. PDF ligature normalization (U+019F -> ti) + key-value noncandidacy + bottom clerk excluded
    expect(normalizeNoticeLigatures('No\u019fce of No\u019ffica\u019fon')).toBe(
      'Notice of Notification',
    );
    const dayTown = extractWisconsinSpringNotice(`
      OFFICIAL NOTICE OF NONCANDIDACY
      Town of Day, Marathon County
      No\u019fce is hereby given to the electors of the Town of Day that the following
      incumbent officeholder has filed a No\u019ffica\u019fon of Noncandidacy for the Spring
      Elec\u019fon to be held April 6, 2027:
      Office: Supervisor #2
      Incumbent: Chad Hoffman
      Term Expiring: April 2027
      Noncandidacy filed: December 16, 2026
      Posted by Rebecca Post, Town Clerk, on December 18, 2026, pursuant to Wis. Stat. § 8.10(2)(am).
    `);
    expect(dayTown.noticeKind).toBe('noncandidacy');
    expect(dayTown.typeANotices).toEqual([]);
    expect(dayTown.noncandidacyNotices).toHaveLength(1);
    expect(dayTown.noncandidacyNotices[0]).toMatchObject({
      unit: { kind: 'town', name: 'Day' },
      electionDate: WI_SPRING_2027_ELECTION_DATE,
      statutoryCitation: 'Wis. Stat. § 8.10(2)(am)',
      filingDeadlineDate: WI_SPRING_2027_FILING_DEADLINE,
      extendedDeadlineDate: WI_SPRING_2027_EXTENDED_FILING_DEADLINE,
      deadlineMentionOnly: false,
    });
    expect(dayTown.noncandidacyNotices[0]?.filings).toEqual([
      {
        incumbent: 'Chad Hoffman',
        office: 'Town Board Supervisor',
        seatLabel: 'Seat 2',
        filedDate: '2026-12-16',
        electionDate: '2027-04-06',
        incumbentSeatedUntil: '2027-04-20',
        seekingReelection: false,
        raceStatus: 'open_next_election',
      },
    ]);

    // 2. School board EL-163 table with contact PII + acting clerk signature excluded
    const hayward = extractWisconsinNoncandidacyNotices(`
      2027 SCHOOL BOARD ELECTION:
      NOTICE OF INCUMBENTS WHO HAVE FILED A NOTIFICATION OF NONCANDIDACY
      Hayward Community School District
      The following incumbent school board member(s) whose seat will be contested at the 2027 Spring Election have filed a Notification of Noncandidacy, as provided under section 120.06(6)(b)3 of the state statutes:
      Name of Incumbent Description of
      Office/Seat Held
      Date Notification
      Filed
      Derek Hand School Board Member 12/07/2026
      By filing the Notification of Noncandidacy, the incumbent(s) listed above have given advance notice.
      Contact Mimi Anderson, 715-555-0101, staff@example.org, 10320 Greenwood Ln, Hayward, WI 54843.
      This notice given on December 8, 2026 by:
      Mimi Anderson, acting for the School District Clerk
    `);
    expect(hayward).toHaveLength(1);
    expect(hayward[0]?.isSchoolNotice).toBe(true);
    expect(hayward[0]?.statutoryCitation).toBe('Wis. Stat. § 120.06(6)(b)3');
    expect(hayward[0]?.piiTokensStripped).toBeGreaterThanOrEqual(3);
    expect(hayward[0]?.filings).toEqual([
      {
        incumbent: 'Derek Hand',
        office: 'School Board Member',
        seatLabel: null,
        filedDate: '2026-12-07',
        electionDate: '2027-04-06',
        incumbentSeatedUntil: '2027-04-26',
        seekingReelection: false,
        raceStatus: 'open_next_election',
      },
    ]);

    // 3. Combined Type A page + inline noncandidacy footnote (Evansville pattern)
    const evansville = extractWisconsinSpringNotice(`
      City Of Evansville - WI
      2027 Elections
      Spring Election Tuesday, April 6, 2027
      Alderperson up for re-election:
      Office
      Incumbent
      Date Papers Filed
      Alderperson, District 1
      Bill Hurtley
      *
      Alderperson, District 2
      Kelly Knoble
      *Bill Hurtley has filed his Noncandidacy paperwork December 9, 2026.
      Meet Our Staff
      Leah Hurtley
      City Clerk
      608-555-0166
      clerk@example.gov
    `);
    expect(evansville.noticeKind).toBe('type_a_and_noncandidacy');
    expect(evansville.typeANotices[0]?.seats).toEqual([
      {
        office: 'Alderperson',
        seatLabel: 'District 1',
        incumbent: 'Bill Hurtley',
        vacant: false,
        termEndDate: '2027-04-20',
        termYears: null,
        filedNoncandidacy: true,
      },
      {
        office: 'Alderperson',
        seatLabel: 'District 2',
        incumbent: 'Kelly Knoble',
        vacant: false,
        termEndDate: '2027-04-20',
        termYears: null,
        filedNoncandidacy: false,
      },
    ]);
    expect(evansville.noncandidacyNotices[0]?.filings).toEqual([
      {
        incumbent: 'Bill Hurtley',
        office: 'Alderperson',
        seatLabel: 'District 1',
        filedDate: '2026-12-09',
        electionDate: '2027-04-06',
        incumbentSeatedUntil: '2027-04-20',
        seekingReelection: false,
        raceStatus: 'open_next_election',
      },
    ]);

    // 4. Boilerplate Dec 28 EL-163 deadline reminder MUST NOT fabricate filed noncandidacy entries
    const deadlineOnly = extractWisconsinSpringNotice(`
      City of Monona
      Notice of Spring Election — April 6, 2027
      Monday, Dec. 28, 2026, 5:00 PM: Deadline for incumbents not seeking reelection to file Notification of Non-candidacy (EL-163).
      The following offices are to be elected to succeed the present incumbents listed.
      The term for Mayor begins on Tuesday, April 20, 2027.
      OFFICE
      INCUMBENT
      Mayor
      Nancy W. Moore
      NOTICE IS FURTHER GIVEN that nomination papers are due Tuesday, January 5, 2027.
    `);
    expect(deadlineOnly.noticeKind).toBe('type_a');
    expect(deadlineOnly.typeANotices[0]?.seats).toHaveLength(1);
    expect(deadlineOnly.typeANotices[0]?.seats[0]?.filedNoncandidacy).toBe(false);
    expect(deadlineOnly.noncandidacyNotices[0]?.deadlineMentionOnly).toBe(true);
    expect(deadlineOnly.noncandidacyNotices[0]?.filings).toEqual([]);

    // Zero PII across all outputs
    for (const f of [
      ...(dayTown.noncandidacyNotices[0]?.filings ?? []),
      ...(hayward[0]?.filings ?? []),
      ...(evansville.noncandidacyNotices[0]?.filings ?? []),
    ]) {
      expect(looksPersonal(f.incumbent)).toBe(false);
      expect(looksPersonal(f.office)).toBe(false);
      expect(looksPersonal(f.seatLabel ?? '')).toBe(false);
    }
  });

  it('extracts minutes roll-call members while rejecting staff prefixes, also present, and student representatives', () => {
    const minutes = extractStatutoryNoticeOfficials(
      {
        title: 'City Council Regular Meeting Minutes',
        entityName: 'City of Decorah',
        state: 'IA',
        county: 'Winneshiek County',
        publishedDate: '2026-12-18',
        body: `
          CITY COUNCIL REGULAR MEETING MINUTES
          The City Council met in regular session and was called to order.
          Staff members present: Travis Goedken, Keri Sand.
          Council members present: Emily Neal, Randy Schissel, Ross Hadley. Also present: John Clerk, Student Representative Alex Young.
        `,
      },
      { lastElectionDate: '2025-11-04' },
    );
    expect(minutes.acceptedNotice).toBe(true);
    expect(minutes.noticeType).toBe('minutes_roll_call');
    expect(minutes.records.map((r) => r.name)).toEqual([
      'Emily Neal',
      'Randy Schissel',
      'Ross Hadley',
    ]);
  });

  it('parses NY fire district, NY village, GA qualifying fee, and vacancy/special election notices cleanly', () => {
    const nyFire = extractNyFireDistrictNotice(`
      ANNUAL ELECTION OF THE BETHPAGE FIRE DISTRICT
      The annual election of the Bethpage Fire District will be held on December 8, 2026
      for the purpose of electing one Commissioner for a five-year term.
      Voter registration closes on November 16, 2026.
      Candidates must file a petition signed by at least 25 registered voters with the Fire District Secretary
      no later than 4:00 p.m. on November 18, 2026.
    `);
    expect(nyFire).toEqual({
      districtName: 'Bethpage Fire District',
      electionDateText: 'December 8, 2026',
      termYears: 5,
      ballotAccess: 'petition_25_signatures',
      filingDeadlineText: 'November 18, 2026',
      filingClosingTime: '4:00 p.m.',
    });

    const nyVillage = extractNyVillageNotice(
      'Notice of Village Election - Village of Rhinebeck',
      `The next General Village Election will be held on March 16, 2027 at Town Hall, 80 East Market Street, Village of Red Hook Annex.
       Offices to be filled: One Mayor for a two-year term; Two Trustees for a two-year term; One Trustee for a one-year unexpired term.`,
    );
    expect(nyVillage?.villageName).toBe('Rhinebeck');
    expect(nyVillage?.electionDateText).toBe('March 16, 2027');
    expect(nyVillage?.offices).toHaveLength(3);
    expect(nyVillage?.offices[2]?.shortTerm).toBe(true);

    const gaFee = extractGaQualifyingFeeNotice(`
      CITY OF DECATUR QUALIFYING FEES
      Pursuant to O.C.G.A. 21-2-131, qualifying fees for the November 2, 2027 election are:
      Mayor: $450.00
      Commissioner District 1: $360
      Qualifying will open August 16, 2027 through August 20, 2027.
    `);
    expect(gaFee).toMatchObject({
      cityName: 'Decatur',
      fees: [
        { office: 'Mayor', feeDollars: 450 },
        { office: 'Commissioner District 1', feeDollars: 360 },
      ],
    });
    // Estate notice must be rejected
    expect(
      extractGaQualifyingFeeNotice('Estate of John Doe, probate court qualifying fees notice.'),
    ).toBeNull();

    // Appointed board vacancy excluded; elected seat vacancy accepted; tax-only special excluded
    expect(
      extractVacancyOrSpecialElectionNotice(
        'Notice of Vacancy - Planning Board',
        'Applications sought for Planning Board vacancy.',
      )?.appointedBoardExcluded,
    ).toBe(true);
    expect(
      extractVacancyOrSpecialElectionNotice(
        'Special Election - Sales Tax Renewal',
        'Special election on sales tax renewal held on April 10, 2027.',
      )?.nonSeatMeasureExcluded,
    ).toBe(true);
    expect(
      extractVacancyOrSpecialElectionNotice(
        'Special Election - City Council Ward 2',
        'Special election to fill a vacancy for City Council Ward 2 will be held on January 12, 2027.',
      ),
    ).toMatchObject({
      kind: 'vacancy',
      appointedBoardExcluded: false,
      nonSeatMeasureExcluded: false,
      electionDateText: 'January 12, 2027',
    });
  });

  it('classifies recall questions, recall elections, and recall petitions as recall_question and never as open seats or vacancies', () => {
    const recallNotices = [
      {
        label: 'Seward County KS special recall election',
        title: 'County Commission 1 - Special Election',
        body: 'COUNTY COMMISSION DISTRICT 1 SPECIAL QUESTION ELECTION SEWARD COUNTY, KANSAS TO BE HELD TUESDAY, JANUARY 19, 2027. Notice is hereby given pursuant to K.S.A. 25-105 that the following question will appear on the ballot for special recall election: Shall Todd Stanton be recalled from the office of County Commissioner District 1? YES NO',
        expectedOffice: 'County Commissioner District 1',
        expectedDate: 'JANUARY 19, 2027',
      },
      {
        label: 'Black Canyon City Water Improvement District AZ recall election',
        title: 'Notice of Special Election - Black Canyon City Water Improvement District',
        body: 'Notice is hereby given that a special recall election will be held on November 3, 2026 for the recall of a member of the board of directors.',
        expectedOffice: 'board of directors',
        expectedDate: 'November 3, 2026',
      },
      {
        label: 'Town of Gilcrest CO recall election',
        title: 'Notice of Recall Election - Town of Gilcrest',
        body: 'A recall election for Town Trustee will be held on December 8, 2026. Voters will decide the recall question and, if recalled, fill the vacancy.',
        expectedOffice: 'Trustee',
        expectedDate: 'December 8, 2026',
      },
      {
        label: 'Loveland Rural Fire Protection District CO recall election',
        title: 'Loveland Rural Fire Protection District Recall Election',
        body: 'Following certification of a recall petition, a special recall election for Board of Directors will be conducted on May 5, 2026.',
        expectedOffice: 'Board of Directors',
        expectedDate: 'May 5, 2026',
      },
      {
        label: 'City of Freeport TX recall election',
        title: 'Notice of Special Recall Election - City of Freeport',
        body: 'Notice of special election for the recall of City Council member, to be held on November 3, 2026.',
        expectedOffice: 'City Council',
        expectedDate: 'November 3, 2026',
      },
      {
        label: 'City of Independence MO recall ballot question',
        title: 'Special Election Notice - City of Independence',
        body: 'Ballot question for recall election held on September 1, 2026: Shall the incumbent be recalled from the office of Council Member District 1? YES / NO.',
        expectedOffice: 'Council Member District 1',
        expectedDate: 'September 1, 2026',
      },
      {
        label: 'Recall petition notice without election date',
        title: 'Notice of Recall Petition Filing',
        body: 'A recall petition has been filed seeking the recall of Mayor. This notice does not create a vacant seat.',
        expectedOffice: 'Mayor',
        expectedDate: null,
      },
    ] as const;

    for (const sample of recallNotices) {
      expect(classifyStatutoryNotice(sample.title, sample.body), sample.label).toBe(
        'recall_question',
      );
      const parsed = extractVacancyOrSpecialElectionNotice(sample.title, sample.body);
      expect(parsed, sample.label).toEqual({
        kind: 'recall_question',
        office: sample.expectedOffice,
        electionDateText: sample.expectedDate,
        appointedBoardExcluded: false,
        nonSeatMeasureExcluded: false,
      });
    }

    // Product, vehicle, and budget recalls must not be classified as electoral recall questions.
    expect(
      extractVacancyOrSpecialElectionNotice(
        'Public Safety Notice - Vehicle Recall',
        'Municipal fleet vehicles are subject to a manufacturer brake recall.',
      ),
    ).toBeNull();
    expect(
      extractVacancyOrSpecialElectionNotice(
        'Notice of Budget Recall Hearing',
        'The committee will consider a budget recall adjustment at its regular meeting.',
      ),
    ).toBeNull();
    expect(
      classifyStatutoryNotice(
        'Food Safety Product Recall Notice',
        'Consumers should discard affected lots under the voluntary product recall.',
      ),
    ).toBeNull();
  });

  it('extracts Minnesota paper township clerks while holding pre-2026-03-10 notices', () => {
    const allowed = new Map([
      ['barsness', { town: 'Barsness', censusKey: 'census:168305' }],
      ['gillford', { town: 'Gillford', censusKey: 'census:129112' }],
      ['pepin', { town: 'Pepin', censusKey: 'census:107192' }],
    ]);

    const res = extractMnPaperTownNoticeClerks([
      {
        county: 'Pope',
        allowedTowns: allowed,
        title: 'Barsness Township Notice',
        body: 'Notice printed before election. Old Clerk, Clerk.',
        publishedDate: '2026-03-02',
        url: 'https://pctribune.com/barsness',
      },
      {
        county: 'Wabasha',
        allowedTowns: allowed,
        title: 'Gillford Township Notice',
        body: 'Notice of filing. Call 651-555-0100. Mary Peterson, Clerk.',
        publishedDate: '2026-12-24',
        url: 'https://www.lakecitygraphic.com/public-notices/township-notices-december-24-2026-edition',
      },
      {
        county: 'Wabasha',
        allowedTowns: allowed,
        title: 'Pepin Township Notice',
        body: 'Notice of filing. Clerk: Daniel Olson.',
        publishedDate: '2026-12-17',
        url: 'https://www.lakecitygraphic.com/public-notices/township-notices-december-17-2026-issue',
      },
    ]);

    expect(res.held).toEqual([
      {
        town: 'Barsness',
        county: 'Pope',
        publishedDate: '2026-03-02',
        reason: 'printed_before_march_2026_election',
      },
    ]);
    expect(res.records.map((r) => [r.town, r.name, r.termEnd])).toEqual([
      ['Gillford', 'Mary Peterson', MN_MARCH_2026_CLERK_TERM_END],
      ['Pepin', 'Daniel Olson', MN_MARCH_2026_CLERK_TERM_END],
    ]);
    expect(res.records.every((r) => !looksPersonal(r.quote))).toBe(true);
  });

  it('verifies real Wisconsin Column fixtures: school notices never land on towns and zero names place without a sure unit', async () => {
    const fixturePath = resolve(
      import.meta.dirname,
      '__fixtures__/notice-board-members/wi-column-type-a-sample.json',
    );
    const { bytes } = await readSavedSample(fixturePath);
    const payload: unknown = JSON.parse(Buffer.from(bytes).toString('utf8'));
    const parsed = parseColumnSearchResponse(payload);
    expect(parsed.notices).toHaveLength(8);

    const byId = new Map(parsed.notices.map((n) => [n.noticeId, n]));
    // All 4 real school notices mention towns/villages/cities in their text but MUST stay `kind: 'school'`.
    for (const [id, expectedSchool, expectedNames] of [
      ['r7GZJ6FDdREbmfWyuTWw-0', 'Wisconsin Dells', ['Del Morter', 'Jennifer Gavinski']],
      [
        'QFwPOajAhIQ5e5psEZKS-0',
        'Westosha Central High',
        ['Paige Sefton', 'Bill Lois', 'Cheryl Baysinger', 'Jake Biehn'],
      ],
      ['QqSJwJVMfikqxxv7co8o-0', 'Bangor', ['Tina Mathison', 'Jessica Munson', 'Lisa Horstman']],
      ['FsPtg24WBenVzrCwmSlE-0', 'Waupun Area', ['Karen Gibbs', 'Jodi Schultz']],
    ] as const) {
      const notice = byId.get(id);
      expect(notice, id).toBeDefined();
      const extracted = extractWisconsinTypeANotices(notice?.body ?? '');
      expect(extracted, id).toHaveLength(1);
      expect(extracted[0]?.isSchoolNotice, id).toBe(true);
      expect(extracted[0]?.unitSure, id).toBe(true);
      expect(extracted[0]?.unit, id).toEqual({ kind: 'school', name: expectedSchool });
      expect(extracted[0]?.incumbents, id).toEqual([...expectedNames]);
      expect(extracted[0]?.termEnd, id).toBe('2027-04-26');
    }

    // Glued-table municipal notices unglue cleanly and count printed vacancies.
    const marcellon = extractWisconsinTypeANotices(byId.get('DVBJ0LwoljrMzlC7Qgrj-0')?.body ?? '');
    expect(marcellon[0]?.unit).toEqual({ kind: 'town', name: 'Marcellon' });
    expect(marcellon[0]?.incumbents).toEqual([
      'Scott Holland',
      'Steven Wenzel',
      'Corey Rohrbeck',
      'Randell Fox',
      'Judith Jerome',
    ]);
    expect(marcellon[0]?.termEnd).toBe('2027-04-20');

    const wyocena = extractWisconsinTypeANotices(byId.get('TgJVo2uYgO5qORV68hb3-0')?.body ?? '');
    expect(wyocena[0]?.unit).toEqual({ kind: 'village', name: 'Wyocena' });
    expect(wyocena[0]?.vacantCount).toBe(1);
    expect(wyocena[0]?.incumbents).toEqual(['Ken Bond', 'Owen Landsverk', 'Kim Bauer']);

    // Statewide judicial notice has NO sure local unit and places ZERO records via extractStatutoryNoticeOfficials.
    const statewideNotice = byId.get('EjbmQWizxnMoXl8p2uQw-0');
    expect(statewideNotice).toBeDefined();
    if (statewideNotice === undefined) throw new Error('missing statewide notice fixture');
    const statewideWi = extractWisconsinTypeANotices(statewideNotice.body);
    expect(statewideWi[0]?.unit).toBeNull();
    expect(statewideWi[0]?.unitSure).toBe(false);
    const statutoryRes = extractStatutoryNoticeOfficials(statewideNotice);
    expect(statutoryRes.records).toEqual([]);
  });

  it('extracts MO and AR county election unopposed holders from real fixtures, blocks mixed columns, and drops truncated final contests', async () => {
    const moPath = resolve(
      import.meta.dirname,
      '__fixtures__/notice-board-members/mo-column-sample-ballot.json',
    );
    const moSample = await readSavedSample(moPath);
    const moParsed = parseColumnSearchResponse(
      JSON.parse(Buffer.from(moSample.bytes).toString('utf8')),
    );
    const moHolders = moParsed.notices.flatMap(
      (n) =>
        extractCountyElectionNoticeHolders({
          state: 'MO',
          county: n.county ?? null,
          body: n.body,
          textTruncated: n.textTruncated,
        }).holders,
    );
    expect(moHolders.map((h) => [h.entityName, h.office, h.name, h.termEnd])).toEqual(
      expect.arrayContaining([
        ['TOWN OF CARROLLTON', 'COUNCIL AT LARGE', 'Jacob Reffitt', '2028-04-04'],
        ['TOWN OF CARROLLTON', 'COUNCIL WARD I', 'Justin Lindo', '2028-04-04'],
        ['CITY OF BLUE SPRINGS', 'COUNCILMEMBER DISTRICT 3', 'Nick Brummel', null],
        ['CITY OF GRAIN VALLEY', 'ALDERMAN WARD I', 'Kyle Sole', null],
        ['CITY OF GRAIN VALLEY', 'ALDERMAN WARD II', 'Rick Knox', null],
      ]),
    );
    // Contested races (Blue Springs Dist 1/2, Grain Valley Mayor) must NOT be seated!
    expect(moHolders.some((h) => h.name === 'Jesse Grimm' || h.name === 'Scotty McMasters')).toBe(
      false,
    );

    // Mixed-column Laclede + Linneus guard & ended 1-year term guard
    const mixedAndEnded = extractCountyElectionNoticeHolders({
      state: 'MO',
      county: 'Linn',
      electionDate: '2025-04-08',
      asOfDate: '2026-12-27',
      body: [
        'CITY OF LACLEDE  CITY OF LINNEUS',
        'FOR ALDERMAN WARD 1 TWO YEAR TERM',
        'Vote For ONE',
        'Alex Turner',
        'CITY OF BROOKFIELD',
        'FOR ALDERMAN WARD 2 ONE YEAR TERM',
        'Vote For ONE',
        'Sam Carter',
      ].join('\n'),
    });
    expect(mixedAndEnded.holders).toEqual([]);
    expect(mixedAndEnded.held.map((h) => h.reason)).toEqual(
      expect.arrayContaining(['mixed_column_ambiguous', 'term_ended']),
    );

    // Truncated 9,000-character MO ballot drops the final contest so a cut contested race never looks unopposed!
    const truncatedMo = extractCountyElectionNoticeHolders({
      state: 'MO',
      county: 'Franklin',
      electionDate: '2026-04-07',
      textTruncated: true,
      body: [
        'CITY OF SULLIVAN',
        'FOR ALDERMAN WARD 1 TWO YEAR TERM',
        'Vote For ONE',
        'Martha Kelly',
        'FOR ALDERMAN WARD 2 TWO YEAR TERM',
        'Vote For ONE',
        'George Miller',
        'Rober', // cut mid-name at char 9,000!
      ].join('\n'),
    });
    expect(truncatedMo.truncatedFinalContestDropped).toBe(true);
    expect(truncatedMo.holders.map((h) => h.name)).toEqual(['Martha Kelly']);
    expect(truncatedMo.held.some((h) => h.reason === 'truncated_final_contest')).toBe(true);

    // Real AR unopposed fixture (Chicot + Van Buren): local unopposed only, zero contested leaks, zero PII
    const arPath = resolve(
      import.meta.dirname,
      '__fixtures__/notice-board-members/ar-column-unopposed.json',
    );
    const arSample = await readSavedSample(arPath);
    const arParsed = parseColumnSearchResponse(
      JSON.parse(Buffer.from(arSample.bytes).toString('utf8')),
    );
    const arHolders = arParsed.notices.flatMap(
      (n) =>
        extractCountyElectionNoticeHolders({
          state: 'AR',
          county: n.county ?? null,
          body: n.body,
          textTruncated: n.textTruncated,
        }).holders,
    );
    expect(arHolders.length).toBeGreaterThanOrEqual(60);
    expect(
      arHolders.some((h) => h.entityName === 'Lake Village' && h.name === 'Sharon Walker'),
    ).toBe(true);
    expect(
      arHolders.some((h) => h.entityName === 'Eudora' && h.name === 'Stephanie Robinson-Vetrano'),
    ).toBe(true);
    expect(arHolders.some((h) => h.entityName === 'Shirley' && h.name === 'Layna A. Jones')).toBe(
      true,
    );
    // Contested candidates in the same AR notices (e.g. Lake Village Mayor Tori L. Green) MUST NOT be seated!
    expect(arHolders.some((h) => h.name === 'Tori L. Green' || h.name === 'Jeff Pistole')).toBe(
      false,
    );
    expect(arHolders.every((h) => !looksPersonal(h.quote))).toBe(true);
  });
});

describe('Minnesota March township filing notices (mnpublicnotice.com)', () => {
  it('computes statutory March 9, 2027 town election date and Dec 29 – Jan 12 filing window and covers all 87 MN counties', () => {
    expect(MN_COUNTIES.size).toBe(87);
    expect(MN_TOWNSHIP_ASPX_QUERIES.length).toBeGreaterThanOrEqual(5);
    expect(mnTownshipMarchElectionDate(2027)).toBe('2027-03-09');
    expect(mnTownshipMarchFilingWindow('2027-03-09')).toEqual({
      opensOn: '2026-12-29',
      closesOn: '2027-01-12',
    });
    expect(inferMnCountyFromNewspaper('Perham Focus')).toBe('OTTER TAIL');
    expect(inferMnCountyFromNewspaper('Hinckley/Sandstone - North Pine County News')).toBeNull();
  });

  it('parses the saved official mnpublicnotice.com sample with valid sidecar, resolves county before matching, and stays PII-free', async () => {
    const sample = await readSavedSample(join(FIXTURES_DIR, 'mn-township-filing-list.html'));
    const html = Buffer.from(sample.bytes).toString('utf8');
    expect(looksPersonal(html)).toBe(false);

    const grid = parseAspxGridRows(html);
    expect(grid.rows).toHaveLength(10);

    const parsed = grid.rows.map((row) =>
      extractMnTownshipFilingNotice({
        noticeId: row.noticeId,
        newspaper: row.newspaper,
        publishedDate: row.publishedDate,
        text: row.previewText,
        sourceUrl: 'https://www.mnpublicnotice.com/default.aspx',
      }),
    );

    // Generic county-wide Red Lake County notice (id 1158397) names no specific township and is excluded.
    expect(parsed[1]).toBeNull();

    const accepted = parsed.filter((n) => n !== null);
    expect(accepted).toHaveLength(9);

    const byName = new Map(accepted.map((n) => [n.townshipName, n]));

    // Burbank Township (Kandiyohi via Lakes Area Review): 3-year Supervisor + 2-year Treasurer
    expect(byName.get('Burbank Township')).toMatchObject({
      county: 'KANDIYOHI',
      countySource: 'newspaper',
      statutoryElectionDate: '2027-03-09',
      statutoryFilingOpenDate: '2026-12-29',
      statutoryFilingCloseDate: '2027-01-12',
      seats: [
        { office: 'Supervisor', seatCount: 1, termYears: 3, isShortTerm: false },
        { office: 'Treasurer', seatCount: 1, termYears: 2, isShortTerm: false },
      ],
    });

    // Gorman Township (Otter Tail via Perham Focus): Dec 29 – Jan 12 + Supervisor 3yr + Treasurer 2yr
    expect(byName.get('Gorman Township')).toMatchObject({
      county: 'OTTER TAIL',
      countySource: 'newspaper',
      filingOpenDate: '2026-12-29',
      filingCloseDate: '2027-01-12',
      printedDatesMatchStatute: true,
      seats: [
        { office: 'Supervisor', seatCount: 1, termYears: 3, isShortTerm: false },
        { office: 'Treasurer', seatCount: 1, termYears: 2, isShortTerm: false },
      ],
    });

    // Pomroy Township printed in Hinckley/Sandstone (Pine County paper) MUST resolve to KANABEC from text!
    expect(byName.get('Pomroy Township')).toMatchObject({
      county: 'KANABEC',
      countySource: 'notice_text',
    });

    // Wyanett Township printed in Princeton Union-Times (Mille Lacs paper) MUST resolve to ISANTI from text!
    expect(byName.get('Wyanett Township')).toMatchObject({
      county: 'ISANTI',
      countySource: 'notice_text',
      filingOpenDate: '2026-12-29',
      filingCloseDate: '2027-01-12',
    });

    // HenryvilleTownship (glued in real notice) unglues cleanly, gets RENVILLE from text, and reads March 9, 2027
    expect(byName.get('Henryville Township')).toMatchObject({
      county: 'RENVILLE',
      countySource: 'notice_text',
      electionDate: '2027-03-09',
      placeToFile: 'Town Clerk',
    });

    for (const notice of accepted) {
      expect(looksPersonal(notice.townshipName)).toBe(false);
      expect(looksPersonal(notice.placeToFile ?? '')).toBe(false);
    }
  });

  it('matches strictly on township + county together (never name alone), strips home PII, detects short terms, and merges additively', () => {
    const units = [
      { censusId: '106950', name: 'LIBERTY TOWNSHIP', county: 'BELTRAMI' },
      { censusId: '168201', name: 'LIBERTY TOWNSHIP', county: 'POLK' },
      { censusId: '190600', name: 'PINE LAKE TOWNSHIP', county: 'PINE' },
      { censusId: '168150', name: 'PINE LAKE TOWNSHIP', county: 'OTTER TAIL' },
      { censusId: '167890', name: 'GALENA TOWNSHIP', county: 'MARTIN' },
    ] as const;

    // Same township name ("Pine Lake Township") in two counties never collides
    const otterTailNotice = extractMnTownshipFilingNotice({
      newspaper: 'Perham Focus',
      publishedDate: '2026-12-24',
      text: 'NOTICE OF FILING Pine Lake Township filing opens December 29, 2026 through January 12, 2027 for one Supervisor (3-year term) and one Supervisor (1-year unexpired term) and Clerk-Treasurer (2-year term).',
    });
    const otterTailMatch = matchMnTownshipFilingNotice(otterTailNotice, units);
    expect(otterTailMatch.matched).toBe(true);
    if (otterTailMatch.matched) {
      expect(otterTailMatch.unit.censusId).toBe('168150');
      expect(otterTailMatch.jurisdictionScopeKey).toBe('MN:otter-tail:pine-lake-township');
      expect(otterTailMatch.notice.seats).toEqual([
        { office: 'Supervisor', seatCount: 1, seatLabel: null, termYears: 3, isShortTerm: false },
        { office: 'Supervisor', seatCount: 1, seatLabel: null, termYears: 1, isShortTerm: true },
        {
          office: 'Clerk-Treasurer',
          seatCount: 1,
          seatLabel: null,
          termYears: 2,
          isShortTerm: false,
        },
      ]);
    }

    // Missing county (multi-county paper + no county in text) MUST be refused — never match by name alone!
    const noCountyNotice = extractMnTownshipFilingNotice({
      newspaper: 'Hinckley/Sandstone - North Pine County News',
      publishedDate: '2026-12-24',
      text: 'NOTICE OF FILING Pine Lake Township filing opens December 29, 2026 through January 12, 2027 for Supervisor (3-year term).',
    });
    expect(noCountyNotice?.county).toBeNull();
    expect(matchMnTownshipFilingNotice(noCountyNotice, units)).toMatchObject({
      matched: false,
      reason: 'missing_county_disambiguation',
    });

    // Residential home address & personal phone stripped in memory; erroneous printed dates flagged
    const piiNotice = extractMnTownshipFilingNotice({
      newspaper: 'Martin County Star (Sherburn)',
      publishedDate: '2026-12-24',
      text: 'Filing Notice Affidavits of Candidacy for Galena Township may be filed with the Clerk at her home in rural Trimont, MN, 56176 - 2247 90th Ave, calling 507-555-0199, from January 3, 2027 thru January 17, 2027 for One Supervisor (3-year term).',
    });
    expect(piiNotice).not.toBeNull();
    expect(piiNotice?.piiTokensStripped).toBeGreaterThanOrEqual(2);
    expect(piiNotice?.placeToFile).toBe('Town Clerk');
    expect(piiNotice?.printedDatesMatchStatute).toBe(false);
    expect(piiNotice?.statutoryFilingOpenDate).toBe('2026-12-29');
    expect(piiNotice?.statutoryFilingCloseDate).toBe('2027-01-12');

    // Foreclosure mentioning "Township" and stale 2026 election notices are rejected
    expect(
      extractMnTownshipFilingNotice({
        newspaper: 'Star Tribune (Minneapolis)',
        text: 'NOTICE OF MORTGAGE FORECLOSURE SALE Township 115 Range 22 filing notice.',
      }),
    ).toBeNull();
    expect(
      extractMnTownshipFilingNotice({
        newspaper: 'Perham Focus',
        text: 'Gorman Township Election held March 10, 2026. Affidavits of candidacy for Supervisor (3-year term).',
      }),
    ).toBeNull();

    // Additive-only merge: failed/null read preserves previously matched townships unchanged
    const galenaMatch = matchMnTownshipFilingNotice(piiNotice, units);
    expect(galenaMatch.matched).toBe(true);
    if (otterTailMatch.matched && galenaMatch.matched) {
      const merged = mergeMnTownshipFilingNotices([otterTailMatch], [galenaMatch]);
      expect(merged).toHaveLength(2);
      expect(mergeMnTownshipFilingNotices(merged, null)).toEqual(merged);
      expect(mergeMnTownshipFilingNotices(merged, [])).toEqual(merged);
    }

    // Distinct seat labels across punctuation formats: comma + Seat N (Rochester), parenthesized
    // letters (Turtle River), and curly quotes (Bridgewater) must each yield two distinct seats.
    const rochester = extractMnTownshipFilingNotice({
      newspaper: 'Post-Bulletin (Rochester)',
      publishedDate: '2026-12-10',
      text: 'NOTICE OF FILING FOR ROCHESTER TOWNSHIP ELECTION: Affidavits of candidacy for One (1) Supervisor, Seat 1, 3-year term and One (1) Supervisor, Seat 5, 3-year term. Filing opens December 29, 2026 through January 12, 2027 for the March 9, 2027 election.',
    });
    expect(rochester?.townshipName).toBe('Rochester Township');
    expect(rochester?.seats.map((s) => [s.office, s.seatLabel, s.termYears])).toEqual([
      ['Supervisor', 'Seat 1', 3],
      ['Supervisor', 'Seat 5', 3],
    ]);

    const turtleRiver = extractMnTownshipFilingNotice({
      newspaper: 'Bemidji Pioneer',
      publishedDate: '2026-12-02',
      text: 'Notice of Filing for Turtle River Township, Beltrami County: Supervisor (C) for 3 year term, Supervisor (E) for 3 year term, Clerk for 1 year term.',
    });
    expect(turtleRiver?.townshipName).toBe('Turtle River Township');
    expect(
      turtleRiver?.seats.map((s) => [s.office, s.seatLabel, s.termYears, s.isShortTerm]),
    ).toEqual([
      ['Supervisor', 'Seat C', 3, false],
      ['Supervisor', 'Seat E', 3, false],
      ['Clerk', null, 1, true],
    ]);

    const bridgewater = extractMnTownshipFilingNotice({
      newspaper: 'Northfield News',
      publishedDate: '2026-12-08',
      text: 'Notice of Filing Bridgewater Township, Rice County: Supervisor \u201cA\u201d for a 3-year term and Supervisor \u201cD\u201d for a 3-year term.',
    });
    expect(bridgewater?.townshipName).toBe('Bridgewater Township');
    expect(bridgewater?.seats.map((s) => [s.office, s.seatLabel, s.termYears])).toEqual([
      ['Supervisor', 'Seat A', 3],
      ['Supervisor', 'Seat D', 3],
    ]);

    // Noise prefixes before township names must be dropped cleanly.
    for (const prefix of ['Clerk Of', 'Be Elected', 'Following', 'Have Lived In', 'Residency In']) {
      const parsed = extractMnTownshipFilingNotice({
        newspaper: 'Detroit Lakes Tribune',
        publishedDate: '2026-12-10',
        text: `Affidavits of candidacy for ${prefix} Audubon Township election March 9, 2027: One Supervisor (3-year term).`,
      });
      expect(parsed?.townshipName, prefix).toBe('Audubon Township');
    }

    // Future-cycle (2028) and internally inconsistent dates are rejected from 2027 extraction.
    expect(
      extractMnTownshipFilingNotice(
        {
          newspaper: 'Independent News Herald (Clarissa)',
          publishedDate: '2026-12-10',
          text: 'NOTICE OF FILING Birchdale Township, Todd County for the March 14, 2028 election: Supervisor (A) for 3-year term.',
        },
        { targetElectionYear: 2027 },
      ),
    ).toBeNull();
    expect(
      extractMnTownshipFilingNotice(
        {
          newspaper: 'Independent News Herald (Clarissa)',
          publishedDate: '2026-12-10',
          text: 'NOTICE OF FILING Birchdale Township, Todd County: Supervisor (C) for 3-year term. Filing January 15, 2027 through January 10, 2027.',
        },
        { targetElectionYear: 2027 },
      ),
    ).toBeNull();

    // Merge helper: preserves unlabeled seat-count increases (1 -> 2), flags incompatible term on
    // same seat letter without duplicating it, and recomputes printedDatesMatchStatute on date conflict.
    const testUnits = [
      { censusId: 'census:129102', name: 'Birchdale township', county: 'Todd County' },
    ] as const;
    const oneUnlabeled = matchMnTownshipFilingNotice(
      extractMnTownshipFilingNotice({
        newspaper: 'Independent News Herald (Clarissa)',
        publishedDate: '2026-12-05',
        text: 'NOTICE OF FILING Birchdale Township, Todd County: One Supervisor (3-year term) and Supervisor (C) for 3-year term. Filing December 29, 2026 through January 12, 2027.',
      }),
      testUnits,
    );
    const twoUnlabeledAndConflict = matchMnTownshipFilingNotice(
      extractMnTownshipFilingNotice({
        newspaper: 'Independent News Herald (Clarissa)',
        publishedDate: '2026-12-10',
        text: 'NOTICE OF FILING Birchdale Township, Todd County: Two Supervisors (3-year term) and Supervisor (C) for 1-year unexpired term. Filing December 29, 2026 through January 13, 2027.',
      }),
      testUnits,
    );
    expect(oneUnlabeled.matched).toBe(true);
    expect(twoUnlabeledAndConflict.matched).toBe(true);
    if (oneUnlabeled.matched && twoUnlabeledAndConflict.matched) {
      const mergedFwd = mergeMnTownshipFilingNotices([oneUnlabeled], [twoUnlabeledAndConflict]);
      const mergedRev = mergeMnTownshipFilingNotices([twoUnlabeledAndConflict], [oneUnlabeled]);
      // Order independent!
      expect(mergedFwd[0]?.notice.seats).toEqual(mergedRev[0]?.notice.seats);
      expect(mergedFwd[0]?.notice.printedDatesMatchStatute).toBe(false);
      expect(mergedRev[0]?.notice.printedDatesMatchStatute).toBe(false);
      expect(mergedFwd[0]?.notice.dateConflicts).toEqual([
        { field: 'filing_close_date', values: ['2027-01-12', '2027-01-13'] },
      ]);
      // Newer count (2) wins on unlabeled Supervisor; Seat C is NOT duplicated as two seats.
      const unlabeledSup = mergedFwd[0]?.notice.seats.find(
        (s) => s.office === 'Supervisor' && s.seatLabel === null,
      );
      const seatCList = mergedFwd[0]?.notice.seats.filter((s) => s.seatLabel === 'Seat C');
      expect(unlabeledSup?.seatCount).toBe(2);
      expect(seatCList).toHaveLength(1);
      expect(mergedFwd[0]?.notice.seatConflicts?.map((c) => c.kind)).toEqual([
        'seat_count_change',
        'term_conflict',
      ]);
    }
  });
});

describe('New York fire district annual election notices (Column API)', () => {
  it('parses the saved official Column sample with valid sidecar, respects registration traps, and matches units strictly', async () => {
    const sample = await readSavedSample(join(FIXTURES_DIR, 'ny-fire-district-notices.json'));
    const rawJson = Buffer.from(sample.bytes).toString('utf8');
    expect(rawJson).not.toMatch(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i);
    expect(rawJson).not.toMatch(/\b[2-9]\d{2}[-.)\s]+\d{3}[-.\s]+\d{4}\b/);
    expect(rawJson).not.toMatch(/\bP\.?\s*O\.?\s*Box\s+\d+\b/i);

    const parsedFeed = parseColumnSearchResponse(JSON.parse(rawJson));
    expect(parsedFeed.notices).toHaveLength(6);

    const units = [
      { censusId: '109766', name: 'CLARENCE FIRE DISTRICT 1', county: 'ERIE' },
      { censusId: '109859', name: 'WADING RIVER FIRE DISTRICT', county: 'SUFFOLK' },
      { censusId: '131510', name: 'WESTPORT FIRE DISTRICT', county: 'ESSEX' },
      { censusId: '131580', name: 'SAND LAKE FIRE DISTRICT 3', county: 'RENSSELAER' },
      { censusId: '153357', name: 'MT MARION FIRE DISTRICT', county: 'ULSTER' },
      { censusId: '211403', name: 'MARION FIRE DISTRICT', county: 'WAYNE' },
      { censusId: '206847', name: 'COPAKE FIRE DISTRICT', county: 'COLUMBIA' },
    ] as const;

    const matched = parsedFeed.notices.map((n) =>
      matchNyFireDistrictUnit(
        extractNyFireDistrictNoticeDetails(n.body, { county: n.county ?? null }),
        units,
      ),
    );
    expect(matched.every((m) => m.matched)).toBe(true);

    const byId = new Map(matched.filter((m) => m.matched).map((m) => [m.unit.censusId, m]));

    // Clarence (Erie): 25-signature petition, 5:00 p.m. on Nov 18 (NOT Nov 16 voter reg!), 5-yr seat
    expect(byId.get('109766')?.details).toMatchObject({
      county: 'ERIE',
      electionDate: '2026-12-08',
      hasFiveYearSeat: true,
      ballotAccess: 'petition_25_signatures',
      filingDeadlineDate: '2026-11-18',
      filingClosingTime24: '17:00',
      namesWinner: false,
      isHistoricalPatternOnly: true,
    });

    // Wading River (Suffolk): 25-signature petition, 3:00 p.m. on Nov 18
    expect(byId.get('109859')?.details).toMatchObject({
      county: 'SUFFOLK',
      electionDate: '2026-12-08',
      ballotAccess: 'petition_25_signatures',
      filingDeadlineDate: '2026-11-18',
      filingClosingTime24: '15:00',
    });

    // Westport (Essex): 5-year seat + unexpired terms + 3-year Treasurer, written letter, 12:00 noon
    expect(byId.get('131510')?.details).toMatchObject({
      county: 'ESSEX',
      hasFiveYearSeat: true,
      hasUnexpiredSeat: true,
      hasTreasurerSeat: true,
      ballotAccess: 'letter_or_name',
      filingDeadlineDate: '2026-11-18',
      filingClosingTime24: '12:00',
    });

    // Sand Lake 3: notice text gives RENSSELAER (overriding Saratoga paper metadata), 11:59 p.m.
    expect(byId.get('131580')?.details).toMatchObject({
      county: 'RENSSELAER',
      countySource: 'notice_text',
      ballotAccess: 'letter_or_name',
      filingDeadlineDate: '2026-11-18',
      filingClosingTime24: '23:59',
    });

    // Mt. Marion (Ulster): matches 153357 and NEVER collides with Wayne County's Marion Fire District (211403)
    expect(byId.has('153357')).toBe(true);
    expect(byId.has('211403')).toBe(false);
    expect(byId.get('153357')?.details).toMatchObject({
      county: 'ULSTER',
      countySource: 'notice_text',
      ballotAccess: 'letter_or_name',
      filingDeadlineDate: '2026-11-18',
      filingClosingTime24: '17:00',
    });

    // Copake (Columbia): 5-year + 2-year unexpired seat, written name, namesWinner stays false even when candidates listed
    expect(byId.get('206847')?.details).toMatchObject({
      county: 'COLUMBIA',
      hasFiveYearSeat: true,
      shortOrUnexpiredTermYears: [2],
      ballotAccess: 'letter_or_name',
      filingDeadlineDate: '2026-11-18',
      filingClosingTime24: null,
      namesWinner: false,
      isHistoricalPatternOnly: true,
    });

    // Board of Registration hours MUST NOT leak into candidate filing closing time
    const regBoardNotice = extractNyFireDistrictNoticeDetails(`
      ANNUAL ELECTION OF THE NORTH SEA FIRE DISTRICT
      Annual election will be held on December 8, 2026 for one Commissioner for a 5-year term.
      Petitions signed by twenty-five (25) qualified voters must be filed with the District Secretary no later than November 18, 2026
      PLEASE TAKE FURTHER NOTICE that the Board of Registration of the North Sea Fire District will meet on November 23, 2026 at 4:30 p.m.
    `);
    expect(regBoardNotice?.ballotAccess).toBe('petition_25_signatures');
    expect(regBoardNotice?.filingDeadlineDate).toBe('2026-11-18');
    expect(regBoardNotice?.filingClosingTime24).toBeNull();

    // Additive-only merge: failed/null read preserves previously confirmed districts unchanged
    const initial = [...byId.values()];
    expect(mergeNyFireDistrictNotices(initial, null)).toEqual(initial);
    expect(mergeNyFireDistrictNotices(initial, [])).toEqual(initial);
  });

  it('parses Dolores School District RE-4A C.R.S. 1-5-208 cancellation notice for its two winners and enforces the odd-year watch window', async () => {
    const {
      CO_SCHOOL_CANCELLATION_WATCH_WINDOW,
      coSchoolCancellationWatchWindowForYear,
      extractCoSchoolBoardCancellationNotice,
      extractUtahCancelledElectionNotice,
      isCoSchoolCancellationWatchActive,
    } = await import('./statutory-notices.ts');

    const doloresNotice = `
      NOTICE OF CANCELLATION OF REGULAR BIENNIAL SCHOOL ELECTION
      DOLORES SCHOOL DISTRICT RE-4A
      MONTEZUMA COUNTY, COLORADO
      Pursuant to C.R.S. 1-5-208(1.5), notice is hereby given that the regular biennial school election
      scheduled for November 4, 2025 is hereby cancelled because there were not more candidates than
      offices to be filled.
      The following candidates are hereby deemed elected to the Board of Education for four-year terms (2025-2029):
      - Jordan Sample, District A, 4-Year Term (2025-2029)
      - Morgan Sample, At-Large, 4-Year Term (2025-2029)
      Dated this 8th day of September, 2025.
      Signed by: Riley Official, Designated Election Official, 970-555-0188, deo@example.invalid
    `;

    const parsedCo = extractCoSchoolBoardCancellationNotice({
      title: 'Notice of Cancellation of Election - Dolores School District RE-4A',
      text: doloresNotice,
      publishedDate: '2025-09-08',
      readOn: '2026-12-29',
      sourceUrl:
        'https://montezumacounty.org/wp-content/uploads/2025/09/Re-4A-Notice-of-election-cancellation-.-9-2025.pdf',
    });
    expect(parsedCo.accepted).toBe(true);
    expect(parsedCo.district).toBe('Dolores School District RE-4A');
    expect(parsedCo.electionYear).toBe(2025);
    expect(parsedCo.winners.map((w) => [w.name, w.seatLabel, w.termYears, w.termEnd])).toEqual([
      ['Jordan Sample', 'District A', 4, '2029-11-30'],
      ['Morgan Sample', 'At-Large', 4, '2029-11-30'],
    ]);
    // Designated Election Official and contact info must never appear
    expect(JSON.stringify(parsedCo.winners)).not.toContain('Riley Official');
    expect(JSON.stringify(parsedCo.winners)).not.toContain('970-555-0188');
    expect(JSON.stringify(parsedCo.winners)).not.toContain('deo@example.invalid');

    // Scheduled C.R.S. 1-5-208 odd-year watch window (Aug 25 - Sep 30, starting 2027)
    expect(CO_SCHOOL_CANCELLATION_WATCH_WINDOW).toMatchObject({
      state: 'CO',
      statute: 'C.R.S. 1-5-208',
      cadence: 'daily',
      firstWindowStart: '2027-08-25',
      firstWindowEnd: '2027-09-30',
    });
    expect(coSchoolCancellationWatchWindowForYear(2027)).toEqual({
      start: '2027-08-25',
      end: '2027-09-30',
    });
    expect(coSchoolCancellationWatchWindowForYear(2028)).toBeNull();
    expect(coSchoolCancellationWatchWindowForYear(2025)).toBeNull();
    expect(isCoSchoolCancellationWatchActive('2027-08-24')).toBe(false);
    expect(isCoSchoolCancellationWatchActive('2027-08-25')).toBe(true);
    expect(isCoSchoolCancellationWatchActive('2027-09-30')).toBe(true);
    expect(isCoSchoolCancellationWatchActive('2027-10-01')).toBe(false);
    expect(isCoSchoolCancellationWatchActive('2029-09-10')).toBe(true);

    // Utah 2023 2-year cancelled-election winner is dropped by the 1-year reader floor on 2027-01-08,
    // while 4-year 2023 winners (ending 2027-12-31) are retained.
    const utExpiredCheck = extractUtahCancelledElectionNotice({
      bodyName: 'Town of Sample',
      title: 'Notice of Cancellation of 2023 Municipal Election',
      text: `
        Pursuant to Utah Code 20A-1-206, the 2023 election is cancelled.
        Town Council:
        4-Year Term - Casey Sample
        2-Year Term - Pat Expired
      `,
      electionYear: 2023,
      publishedDate: '2023-09-15',
      readOn: '2027-01-08',
      sourceUrl: 'https://www.utah.gov/pmn/sitemap/notice/866919.html',
    });
    expect(utExpiredCheck.status).toBe('extracted');
    expect(utExpiredCheck.winners.map((w) => [w.name, w.termEnd])).toEqual([
      ['Casey Sample', '2027-12-31'],
    ]);
    expect(utExpiredCheck.droppedExpiredCount).toBe(1);
  });
});

describe('multi-state statutory vacancy notice extraction and portal builders', () => {
  it('covers Iowa, Nebraska, and 19 additional ASPX portals with short 2-3 word queries and empty btnGo', () => {
    expect(ASPX_VACANCY_PORTALS.length).toBe(21);
    const states = new Set(ASPX_VACANCY_PORTALS.map((p) => p.state));
    for (const st of [
      'IA',
      'NE',
      'PA',
      'WA',
      'NJ',
      'ID',
      'OR',
      'IL',
      'TN',
      'MA',
      'AZ',
      'AL',
      'TX',
      'NC',
      'MS',
      'MN',
      'CO',
      'MO',
      'SC',
      'GA',
      'VA',
    ]) {
      expect(states.has(st)).toBe(true);
    }

    const win = vacancyNoticeWindow('2026-12-24', DEFAULT_VACANCY_WINDOW_DAYS);
    expect(win).toEqual({ startDate: '2026-12-22', endDate: '2026-12-24' });

    const form = buildAspxVacancySearchForm({
      query: 'fill vacancy',
      startDate: win.startDate,
      endDate: win.endDate,
    });
    expect(form.get('dateRange')).toBe('rbRange');
    expect(form.get('btnGo')).toBe('');
    expect(form.get('ctl00$ContentPlaceHolder1$as1$btnGo')).toBe('');
    expect(form.has('btnGo.x')).toBe(false);
    expect(form.has('btnGo.y')).toBe(false);
    expect(form.get('ctl00$ContentPlaceHolder1$as1$txtDateFrom')).toBe('12/22/2026');
    expect(form.get('ctl00$ContentPlaceHolder1$as1$txtDateTo')).toBe('12/24/2026');

    const next = buildAspxNextPageForm();
    expect(next.get('btnNext.x')).toBe('1');
    expect(next.get('btnNext.y')).toBe('1');
  });

  it('builds quoted California GET URLs and bare-host Kansas/North Dakota Newz POST forms', () => {
    expect(CA_VACANCY_PHRASES).toContain('provisional appointment');
    const url = buildCaVacancySearchUrl({
      phrase: 'provisional appointment',
      startDate: '2026-12-22',
      endDate: '2026-12-24',
      page: 1,
    });
    const parsed = new URL(url);
    expect(parsed.hostname).toBe('www.capublicnotice.com');
    expect(parsed.searchParams.get('keywords')).toBe('"provisional appointment"');
    expect(parsed.searchParams.get('firstDate')).toBe('12/22/2026');
    expect(parsed.searchParams.get('lastDate')).toBe('12/24/2026');
    expect(parsed.searchParams.get('view')).toBe('list');
    expect(parsed.searchParams.has('category')).toBe(false);

    // Kansas and North Dakota MUST use bare hostnames without www (wrong TLS cert on www).
    for (const portal of NEWZ_VACANCY_PORTALS) {
      expect(new URL(portal.searchUrl).hostname.startsWith('www.')).toBe(false);
    }
    const ksPortal = NEWZ_VACANCY_PORTALS.find((p) => p.state === 'KS');
    expect(ksPortal?.queries).toContain('25-2022');

    const newzForm = buildNewzVacancySearchForm({
      searchTerm: '25-2022',
      startDate: '2026-12-22',
      endDate: '2026-12-24',
    });
    expect(newzForm.get('rowsPerPage')).toBe('100');
    expect(newzForm.get('searchTerm')).toBe('25-2022');
    expect(newzForm.get('counties')).toBe('Any');
    expect(newzForm.get('cities')).toBe('Any');
    expect(newzForm.get('pubs')).toBe('Any');
  });

  it('extracts since date, vacancy reason, application deadline, fill meeting date, and term end while stripping PII', () => {
    const notice = extractVacancyNotice({
      portalId: 'ia-public-notices',
      noticeId: '150381',
      state: 'IA',
      county: 'Clayton',
      publishedDate: '2026-12-23',
      sourceUrl: 'https://www.iowapublicnotices.com/',
      title: 'NOTICE OF VACANCY ON CITY COUNCIL',
      body:
        'Public Notice: City of Sampleville City Council Ward 2 seat became vacant effective January 1, 2027 ' +
        'after the sitting councilmember was elected Mayor. Interested residents may submit letters of interest ' +
        'by January 15, 2027 to clerk@sampleville.example.invalid or 555-0142 at 123 Main St, Sampleville, IA 52156. ' +
        'The council intends to fill the vacancy at its regular meeting on January 19, 2027 for the unexpired term ending December 31, 2027.',
    });

    expect(notice).not.toBeNull();
    expect(notice?.state).toBe('IA');
    expect(notice?.entityName).toBe('City of Sampleville');
    expect(notice?.seatLabel).toBe('Ward 2');
    expect(notice?.since).toBe('2027-01-01');
    expect(notice?.reason).toBe('moved_to_another_office');
    expect(notice?.applyUntil).toBe('2027-01-15');
    expect(notice?.fillMeetingDate).toBe('2027-01-19');
    expect(notice?.termEnd).toBe('2027-12-31');
    expect(notice?.piiTokensStripped).toBeGreaterThanOrEqual(2);
    expect(looksPersonal(notice?.quote ?? '')).toBe(false);
    expect(notice?.quote).not.toContain('555-0142');
    expect(notice?.quote).not.toContain('example.invalid');
    expect(notice?.quote).not.toContain('123 Main St');

    // Enriched extractVacancyOrSpecialElectionNotice also surfaces since, reason, and applyUntil
    const classified = extractVacancyOrSpecialElectionNotice(
      'NOTICE OF VACANCY',
      'City of Maplewood City Council seat vacant due to resignation effective November 19, 2026. Applications due by December 10, 2026.',
    );
    expect(classified?.kind).toBe('vacancy');
    expect(classified?.since).toBe('2026-11-19');
    expect(classified?.reason).toBe('resigned');
    expect(classified?.applyUntil).toBe('2026-12-10');
  });

  it('drops appointed boards, recall questions, and plain minutes without an open vacancy announcement', () => {
    const planning = extractVacancyNotice({
      portalId: 'pa-public-notices',
      state: 'PA',
      body: 'Notice of Vacancy on the Planning Commission of Sample Township. Apply by January 10, 2027.',
    });
    expect(planning).toBeNull();

    const library = extractVacancyNotice({
      portalId: 'wa-public-notices',
      state: 'WA',
      body: 'Notice of Vacancy: Library Board of Trustees has one open seat due to resignation effective December 1, 2026.',
    });
    expect(library).toBeNull();

    const recall = extractVacancyNotice({
      portalId: 'ne-public-notices',
      state: 'NE',
      body: 'Notice of Special Recall Election for City Council Ward 1 on May 11, 2027.',
    });
    expect(recall).toBeNull();

    const plainMinutes = extractVacancyNotice({
      portalId: 'ia-public-notices',
      state: 'IA',
      body: 'City of Sampleville City Council called to order at 7:00 pm. Members discussed a council vacancy from last summer. Motion carried. Adjourned at 8:15 pm.',
    });
    expect(plainMinutes).toBeNull();
  });

  it('parses ASPX list HTML, CA Ed Code 5092 provisional notices, KS Newz HTML, Utah PMN fixed labels, and deduplicates repeat printings', () => {
    const aspxHtml = `<table>
      <tr data-notice-id="148977">
        <td>Sampleville City Council</td>
        <td>12/17/2026</td>
        <td>NOTICE OF VACANCY: City of Sampleville City Council seat vacant effective November 19, 2026 due to passing of member. Applications must be received by January 5, 2027. Clarke County.</td>
      </tr>
      <tr data-notice-id="149102">
        <td>Sampleville City Council</td>
        <td>12/20/2026</td>
        <td>NOTICE OF VACANCY: City of Sampleville City Council seat vacant effective November 19, 2026 due to passing of member. Applications must be received by January 5, 2027. Clarke County.</td>
      </tr>
    </table>`;
    const aspxRows = parseAspxVacancyListHtml(aspxHtml, 'ia-public-notices');
    expect(aspxRows).toHaveLength(1);
    expect(aspxRows[0]).toMatchObject({
      state: 'IA',
      since: '2026-11-19',
      reason: 'died',
      applyUntil: '2027-01-05',
      publishedDate: '2026-12-17',
      noticeIds: ['148977', '149102'],
    });

    const caHtml = `<div class="search-result">
      <h3><a href="/notice/991042">Notice of Provisional Appointment</a></h3>
      <p>12/23/2026 — Oakridge Unified School District Board of Education Education Code Section 5092 provisional appointment for Trustee Area 3 vacancy caused by resignation effective November 10, 2026.</p>
    </div>`;
    const caRows = parseCaVacancyListHtml(caHtml);
    expect(caRows).toHaveLength(1);
    expect(caRows[0]?.provisionalAppointment).toBe(true);
    expect(caRows[0]?.since).toBe('2026-11-10');
    expect(caRows[0]?.reason).toBe('resigned');

    const ksHtml = `<div class="result-row">
      <h3><a href="/notice/55012">Notice of School Board Vacancy</a></h3>
      <p>12/15/2026 — Pursuant to K.S.A. 25-2022, Cedar Valley Unified School District 401 gives notice of vacancy on the School Board effective December 1, 2026 due to resignation. Apply until January 8, 2027.</p>
    </div>`;
    const ksRows = parseNewzVacancyListHtml(ksHtml, 'ks-public-notices');
    expect(ksRows).toHaveLength(1);
    expect(ksRows[0]).toMatchObject({
      state: 'KS',
      since: '2026-12-01',
      reason: 'resigned',
      applyUntil: '2027-01-08',
    });

    const utHtml = `<dl>
      <dt>Entity</dt><dd>Cedar Ridge City</dd>
      <dt>Public Body</dt><dd>City Council</dd>
      <dt>Notice Title</dt><dd>Public Notice</dd>
      <dt>Event Start Date</dt><dd>12/17/2026</dd>
      <dt>Description</dt><dd>Midterm vacancy on the City Council District 2 effective January 1, 2027 due to resignation. Letters of interest due by January 12, 2027 for unexpired term ending December 31, 2027.</dd>
    </dl>`;
    const utRow = parseUtahPmnNoticeHtml(
      utHtml,
      'https://www.utah.gov/pmn/sitemap/notice/1132941.html',
    );
    expect(utRow).not.toBeNull();
    expect(utRow).toMatchObject({
      portalId: 'utah-pmn',
      state: 'UT',
      entityName: 'Cedar Ridge City',
      since: '2027-01-01',
      reason: 'resigned',
      applyUntil: '2027-01-12',
      termEnd: '2027-12-31',
      noticeIds: ['1132941'],
    });
    expect(UTAH_PMN_VACANCY_WINDOW_DAYS).toBe(7);
    expect(UTAH_PMN_VACANCY_QUERIES.titleQueries).toContain('vacancy');

    const deduped = deduplicateVacancyNotices([...aspxRows, ...aspxRows]);
    expect(deduped).toHaveLength(1);
  });

  it('streams California vacancy searches strictly in memory without persisting raw pages', async () => {
    const requested: string[] = [];
    let transientSeen = false;
    const ctx = {
      today: '2026-12-24',
      fetcher: {
        stream: async (
          req: { url: string; transientStream?: boolean },
          consume: (body: AsyncIterable<Uint8Array>) => Promise<'done' | 'abort'>,
        ) => {
          requested.push(req.url);
          if (req.transientStream === true) transientSeen = true;
          const html = `<article><a href="/notice/881122">Provisional Appointment</a> 12/23/2026 Pinecrest Unified School District Board of Education Education Code 5092 vacancy effective November 15, 2026 due to resignation.</article>`;
          await consume(
            Readable.from([new TextEncoder().encode(html)]) as AsyncIterable<Uint8Array>,
          );
          return { kind: 'streamed' as const, aborted: false, status: 200, finalUrl: req.url };
        },
      },
    } as unknown as Parameters<typeof fetchCaVacancyNotices>[0];

    const res = await fetchCaVacancyNotices(ctx, { phrases: ['provisional appointment'] });
    expect(transientSeen).toBe(true);
    expect(requested).toHaveLength(1);
    expect(res.records).toHaveLength(1);
    expect(res.records[0]?.provisionalAppointment).toBe(true);
    expect(res.records[0]?.since).toBe('2026-11-15');
  });

  it('extracts unopposed winners from Georgia O.C.G.A. 21-2-291 cancellation notices while strictly excluding signing clerks and election superintendents', () => {
    const notice = extractStatutoryNoticeOfficials(
      {
        url: 'https://buttscountyga.com/2025/08/25/notice-election-cancellation-city-of-flovilla/',
        title: 'Notice of Election Cancellation - City of Flovilla',
        entityName: 'City of Flovilla',
        state: 'GA',
        county: 'Butts County',
        publishedDate: '2025-11-10',
        body: `
          NOTICE OF ELECTION CANCELLATION
          Pursuant to O.C.G.A. § 21-2-291, the municipal general election for the City of Flovilla is cancelled.
          The following unopposed candidates are deemed elected:
          Mayor: Alice Mercer
          City Council Post 1: Bob Carter
          City Council Post 2: Clara Vance

          Witness my hand and official seal this 25th day of August, 2025.
          Signed:
          David Signer, Election Superintendent
          Evelyn Clerk, City Clerk
        `,
      },
      { lastElectionDate: '2025-11-04' },
    );

    expect(notice.acceptedNotice).toBe(true);
    expect(notice.noticeType).toBe('non_election');
    expect(notice.records.map((r) => [r.office, r.name])).toEqual([
      ['Mayor', 'Alice Mercer'],
      ['City Council Post 1', 'Bob Carter'],
      ['City Council Post 2', 'Clara Vance'],
    ]);
    expect(notice.records.some((r) => r.name.includes('Signer'))).toBe(false);
    expect(notice.records.some((r) => r.name.includes('Clerk'))).toBe(false);
  });

  it('parses Wisconsin direct school formats (Chippewa Falls, Pulaski, Belleville, Spring Valley, Elkhart Lake-Glenbeulah) and local filing calendars (CR-69)', () => {
    // 1. Chippewa Falls-style HTML tables: require actual <th> headers, M.D.YYYY noncandidacy,
    //    M-D-YYYY candidate-filed (filed date first), and ignore candidate PDF links carrying PII.
    const chippewaHtml = `
      <main>
        <h1>Chippewa Falls Area Unified School District — Spring Election April 6, 2027</h1>
        <h2>Notification of Noncandidacy</h2>
        <table>
          <tr><th>Incumbent</th><th>Office</th><th>Date Filed</th></tr>
          <tr><td>Alex Mercer</td><td>School Board Member</td><td>12.14.2026</td></tr>
        </table>
        <h2>Candidates Filed</h2>
        <table>
          <tr><th>Date Filed</th><th>Candidate</th><th>Office</th><th>Form</th></tr>
          <tr>
            <td>12-18-2026</td>
            <td><a href="/private/jordan-vance-el162.pdf">Jordan Vance</a></td>
            <td>School Board Member</td>
            <td><a href="/private/jordan-vance-el162.pdf">Download PDF</a></td>
          </tr>
        </table>
        <!-- Headerless table MUST be ignored -->
        <table>
          <tr><td>Headerless Row</td><td>Not Parsed</td><td>12-19-2026</td></tr>
        </table>
      </main>
    `;
    const cf = extractWisconsinSpringNotice(chippewaHtml);
    expect(cf.noncandidacyNotices[0]?.filings).toEqual([
      {
        incumbent: 'Alex Mercer',
        office: 'School Board Member',
        seatLabel: null,
        filedDate: '2026-12-14',
        electionDate: '2027-04-06',
        incumbentSeatedUntil: '2027-04-26',
        seekingReelection: false,
        raceStatus: 'open_next_election',
      },
    ]);
    expect(cf.candidateFilings).toEqual([
      {
        kind: 'candidate_declaration',
        unit: { kind: 'school', name: 'Chippewa Falls Area Unified' },
        isSchoolNotice: true,
        office: 'School Board Member',
        seatLabel: null,
        candidateName: 'Jordan Vance',
        ordinal: null,
        filedDate: '2026-12-18',
        electionDate: '2027-04-06',
        matchedToIncumbent: false,
        party: null,
        filingStage: 'declared_or_filed',
      },
    ]);

    // 2. Pulaski-style repeated-date noncandidacy blocks: retain December 2 across At Large & Zone 5,
    //    leaving unmentioned Zone 2 without any noncandidacy signal!
    const pulaskiText = `
      Pulaski Community School District
      2027 School Board Election — Tuesday, April 6, 2027
      Seats up for election: At Large, Zone 2, Zone 5.
      Notification of Noncandidacy (Form EL-163)
      At Large - Morgan Reed - December 2, 2026
      Zone 5 - Casey Quinn - December 2, 2026
    `;
    const pulaski = extractWisconsinNoncandidacyNotices(pulaskiText);
    expect(pulaski).toHaveLength(1);
    expect(pulaski[0]?.filings.map((f) => [f.incumbent, f.seatLabel, f.filedDate])).toEqual([
      ['Morgan Reed', 'At Large', '2026-12-02'],
      ['Casey Quinn', 'Zone 5', '2026-12-02'],
    ]);
    expect(pulaski[0]?.filings.some((f) => f.seatLabel?.includes('Zone 2'))).toBe(false);

    // 3. Belleville-style combined noncandidacy + declaration notice + Jan 4 reopening cue:
    //    NEVER join a new declaration ("Jordan Mercer") to an older surname-only or different-given-name incumbent ("Alex Mercer")!
    const bellevilleText = `
      School District of Belleville
      Notice of 2027 School Board Election — Tuesday, April 6, 2027
      Alex Mercer, School Board Member, filed a Notification of Noncandidacy on December 4, 2026.
      Jordan Mercer filed a Declaration of Candidacy on December 22, 2026.
      The District Office reopens Monday, January 4, 2027 at 8:00 a.m.
      Candidate filing deadline is Tuesday, January 5, 2027 at 5:00 p.m.
    `;
    const belleville = extractWisconsinSpringNotice(bellevilleText);
    expect(belleville.noncandidacyNotices[0]?.filings).toEqual([
      expect.objectContaining({
        incumbent: 'Alex Mercer',
        filedDate: '2026-12-04',
        seekingReelection: false,
        raceStatus: 'open_next_election',
      }),
    ]);
    expect(belleville.candidateFilings).toEqual([
      expect.objectContaining({
        kind: 'candidate_declaration',
        candidateName: 'Jordan Mercer',
        filedDate: '2026-12-22',
        matchedToIncumbent: false,
        party: null,
      }),
    ]);
    expect(belleville.filingCalendar?.reopeningCue).toBe('2027-01-04T08:00');

    // 4. Spring Valley-style filename vs body election date discrepancy:
    //    Filename says April-7-2027, body says April 6, 2027 -> MUST trust body date 2027-04-06!
    const springValleyText = `
      School District of Spring Valley
      Notice of School Board Election — Tuesday, April 6, 2027
      Taylor Brooks, School Board Member, filed a Notification of Noncandidacy on December 28, 2026.
      Published December 29, 2026.
    `;
    const springValley = extractWisconsinSpringNotice(springValleyText, {
      filename: 'Type-A-Notice-April-7-2027.pdf',
      sourceUrl: 'https://springvalley.example.k12.wi.us/Type-A-Notice-April-7-2027.pdf',
    });
    expect(springValley.filingCalendar?.electionDate).toBe(WI_SPRING_2027_ELECTION_DATE);
    expect(springValley.filingCalendar?.reviewFlags).toContain(
      'filename_body_election_date_mismatch',
    );
    expect(springValley.noncandidacyNotices[0]?.filings[0]).toMatchObject({
      incumbent: 'Taylor Brooks',
      filedDate: '2026-12-28',
      electionDate: '2027-04-06',
    });

    // 5. Elkhart Lake-Glenbeulah-style anonymous/unsigned ordinal-only filings:
    //    Keep ordinal entries separate and NEVER guess which of the 3 named incumbents filed!
    const elkhartText = `
      Elkhart Lake-Glenbeulah School District
      Notice of School Board Election — Tuesday, April 6, 2027
      The following offices are to be elected to succeed the present incumbents listed.
      Office Incumbent
      School Board Member Riley Park
      School Board Member Devon Hollis
      School Board Member Avery Grant
      Candidate Filing Log:
      Incumbent #1 filed on December 21, 2026
      Incumbent #2 filed on December 21, 2026
    `;
    const elkhart = extractWisconsinSpringNotice(elkhartText);
    expect(elkhart.typeANotices[0]?.incumbents).toEqual([
      'Riley Park',
      'Devon Hollis',
      'Avery Grant',
    ]);
    const elkhartEvents = extractWisconsinSchoolFilingEvents(elkhartText);
    expect(elkhartEvents).toHaveLength(2);
    expect(elkhartEvents).toEqual([
      expect.objectContaining({
        kind: 'anonymous_ordinal_filing',
        ordinal: 1,
        candidateName: null,
        filedDate: '2026-12-21',
        matchedToIncumbent: false,
        party: null,
      }),
      expect.objectContaining({
        kind: 'anonymous_ordinal_filing',
        ordinal: 2,
        candidateName: null,
        filedDate: '2026-12-21',
        matchedToIncumbent: false,
        party: null,
      }),
    ]);

    // 6. Local filing calendar: conditional Jan 8 extension (including 4:30 p.m. local cutoff),
    //    Feb 16 primary, and April 2 noon write-in registration cutoff.
    const calendarText = `
      City of Greenwood — 2027 Spring Election Calendar (April 6, 2027)
      Nomination papers due Tuesday, January 5, 2027 at 5:00 p.m.
      If an incumbent fails to file Notification of Noncandidacy by December 28, 2026 and does not seek reelection,
      the filing deadline is extended 72 hours to Friday, January 8, 2027 at 4:30 p.m.
      Spring Primary (if required): February 16, 2027.
      Write-in candidate registration deadline: April 2, 2027 at noon.
    `;
    const cal = extractWisconsinLocalFilingCalendar(calendarText);
    expect(cal).toMatchObject({
      electionDate: WI_SPRING_2027_ELECTION_DATE,
      noncandidacyDeadline: '2026-12-28',
      filingDeadline: WI_SPRING_2027_FILING_DEADLINE,
      conditionalExtensionDeadline: WI_SPRING_2027_EXTENDED_FILING_DEADLINE,
      conditionalExtensionCutoffTime: '16:30',
      conditionalExtensionApplicable: true,
      springPrimaryDate: WI_SPRING_2027_PRIMARY_DATE,
      writeInDeadlineDate: WI_SPRING_2027_WRITE_IN_DEADLINE,
      writeInDeadlineTime: '12:00',
    });

    // Zero PII across all outputs
    for (const ev of [
      ...(cf.candidateFilings ?? []),
      ...(belleville.candidateFilings ?? []),
      ...elkhartEvents,
    ]) {
      if (ev.candidateName !== null) expect(looksPersonal(ev.candidateName)).toBe(false);
    }
  });
});

describe('CR-78: Direct Minnesota township filing notices, withdrawals, block isolation, combined roles, and board-method guards', () => {
  it('keeps role numbers, counts, and terms distinct (Glenwood / Moose Lake / Forest / Palmer) and recognizes Expiration of Office + Clerk/Treasurer (Isle Harbor)', () => {
    // Glenwood & Moose Lake: Supervisor 3-year + Treasurer 2-year MUST NOT become Supervisor:1:2:3!
    const glenwood = extractMnTownshipFilingNotice({
      countyHint: 'Pope',
      text: 'NOTICE OF FILING FOR GLENWOOD TOWNSHIP ELECTION. Affidavits of candidacy open December 29, 2026 through January 12, 2027 at 5:00 p.m. Filing fee $2. Election March 9, 2027. Offices open: one (1) Supervisor for a 3-year term and one (1) Treasurer for a 2-year term.',
    });
    expect(glenwood).not.toBeNull();
    expect(glenwood?.seats).toEqual([
      { office: 'Supervisor', seatCount: 1, seatLabel: null, termYears: 3, isShortTerm: false },
      { office: 'Treasurer', seatCount: 1, seatLabel: null, termYears: 2, isShortTerm: false },
    ]);
    expect(glenwood?.filingCloseTime24).toBe('17:00');
    expect(glenwood?.filingFeeUsd).toBe(2);
    expect(glenwood?.hasPrintedDates).toBe(true);
    expect(glenwood?.printedDatesMatchStatute).toBe(true);

    // Forest Township: regular 3-year supervisor + 1-year partial-term supervisor ("term of three years")
    const forest = extractMnTownshipFilingNotice({
      countyHint: 'Rice',
      text: 'Notice of Filing for Town Offices to be Elected - Forest Township. Filing opens December 29, 2026 through January 12, 2027 at 5:00 p.m. for the March 9, 2027 election: one (1) Supervisor for a term of three (3) years and one (1) Supervisor for a term of one (1) year (partial term ending March 2028).',
    });
    expect(forest?.seats).toEqual([
      { office: 'Supervisor', seatCount: 1, seatLabel: null, termYears: 3, isShortTerm: false },
      { office: 'Supervisor', seatCount: 1, seatLabel: null, termYears: 1, isShortTerm: true },
    ]);

    // Isle Harbor: Notice of Expiration of Office + slash-separated Clerk/Treasurer -> ONE combined contest!
    const isleHarbor = extractMnTownshipFilingNotice({
      countyHint: 'Mille Lacs',
      townshipHint: 'Isle Harbor',
      text: 'NOTICE OF EXPIRATION OF OFFICE. Isle Harbor Township annual election March 9, 2027. Filing December 29, 2026 through January 12, 2027 at 5:00 p.m. Filing fee is $2.00. Offices: one Supervisor for a 3-year term; one Clerk/Treasurer for a 2-year term.',
    });
    expect(isleHarbor?.townshipName).toBe('Isle Harbor Township');
    expect(isleHarbor?.seats).toEqual([
      { office: 'Supervisor', seatCount: 1, seatLabel: null, termYears: 3, isShortTerm: false },
      {
        office: 'Clerk-Treasurer',
        seatCount: 1,
        seatLabel: null,
        termYears: 2,
        isShortTerm: false,
      },
    ]);

    // Palmer: narrative board-composition prose ("board consists of three supervisors") MUST NOT inflate 1 advertised opening to 4!
    const palmer = extractMnTownshipFilingNotice({
      countyHint: 'Sherburne',
      text: 'Palmer Township Election Notice. The town board consists of three supervisors. Affidavits of candidacy open December 29, 2026 through January 12, 2027 at 5:00 p.m. for the March 9, 2027 election. Position open: one Supervisor for a 3-year term.',
    });
    expect(palmer?.seats).toEqual([
      { office: 'Supervisor', seatCount: 1, seatLabel: null, termYears: 3, isShortTerm: false },
    ]);
  });

  it('isolates township filing blocks from unrelated board meetings/federal specials, captures Jan 14 withdrawals, and holds weekday/mixed-cycle date conflicts', () => {
    // Cokato: unrelated Jan 4 board meeting and federal special block stripped before parsing
    const cokatoRaw = `
      Regular Board Meeting Calendar: The town board meets Monday, January 4, 2027 at 7:00 p.m.

      Federal Special Congressional Election will be held February 2, 2027.

      Cokato Township Election Notice: Annual township election will be held March 9, 2027. Filing opens December 29, 2026 through January 12, 2027. Offices to be elected: one Supervisor for a 3-year term and one Treasurer for a 2-year term.
    `;
    expect(isolateMnTownshipNoticeBlock(cokatoRaw)).not.toContain('January 4, 2027');
    const cokato = extractMnTownshipFilingNotice({ countyHint: 'Wright', text: cokatoRaw });
    expect(cokato?.electionDate).toBe('2027-03-09');
    expect(cokato?.seats).toHaveLength(2);

    // Ten Lake / Hayland / Canosia: Jan 14 at 5 p.m. withdrawal deadline + Canosia weather contingency & canvass order
    const canosia = extractMnTownshipFilingNotice({
      countyHint: 'St. Louis',
      text: 'Canosia Township Candidacy for Town Supervisor opens December 29, 2026 through January 12, 2027 at 5:00 p.m. Last day to withdraw is January 14, 2027 at 5:00 p.m. Filing fee $2. Annual township election March 9, 2027 (inclement weather contingency March 16, 2027). Board of Canvass meets before the annual meeting. One Supervisor for a 3-year term.',
    });
    expect(canosia?.withdrawalDeadlineDate).toBe('2027-01-14');
    expect(canosia?.withdrawalDeadlineTime24).toBe('17:00');
    expect(canosia?.weatherContingencyDate).toBe('2027-03-16');
    expect(canosia?.canvassOrder).toBe('before_annual_meeting');

    // Bradford: Jan 14 withdrawal WITHOUT an hour -> withdrawalDeadlineTime24 stays undefined/null (never fabricated!)
    const bradford = extractMnTownshipFilingNotice({
      countyHint: 'Isanti',
      text: 'Bradford Township Filing for Office Notice. Filing period December 29, 2026 through January 12, 2027 at 5:00 p.m. Withdrawal deadline is January 14, 2027. Offices: one Supervisor for a 3-year term and one Treasurer for a 2-year term.',
    });
    expect(bradford?.withdrawalDeadlineDate).toBe('2027-01-14');
    expect(bradford?.withdrawalDeadlineTime24).toBeUndefined();

    // Rock Dell: printed "Tuesday, January 13, 2027" conflicts with calendar (Jan 13, 2027 is Wednesday) -> held!
    const rockDell = extractMnTownshipFilingNotice({
      countyHint: 'Olmsted',
      text: 'Rock Dell Township Notice of Filing. Filing opens December 29, 2026 through Tuesday, January 13, 2027 for the March 9, 2027 election. One Supervisor for a 3-year term and one Treasurer for a 2-year term.',
    });
    expect(rockDell?.filingCloseDate).toBeNull();
    expect(rockDell?.printedDatesMatchStatute).toBe(false);
    expect(
      rockDell?.dateHoldReasons?.some((r) => r.startsWith('filing_close_weekday_mismatch')),
    ).toBe(true);

    // Money Creek: 2027 filing header beside stale March 10, 2026 body date -> preserve roles, hold election date!
    const moneyCreek = extractMnTownshipFilingNotice({
      countyHint: 'Houston',
      text: 'Money Creek Township 2027 Notice of Filing. Filing opens December 29, 2026 through January 12, 2027 at 5:00 p.m. Annual town election will be held March 10, 2026. Offices: one Supervisor for a 3-year term and one Treasurer for a 2-year term.',
    });
    expect(moneyCreek).not.toBeNull();
    expect(moneyCreek?.seats).toHaveLength(2);
    expect(moneyCreek?.electionDate).toBeNull();
    expect(moneyCreek?.printedDatesMatchStatute).toBe(false);
    expect(
      moneyCreek?.dateHoldReasons?.some((r) => r.startsWith('mixed_cycle_body_election_date_hold')),
    ).toBe(true);

    // Zero printed dates MUST NOT return printedDatesMatchStatute === true!
    const undated = extractMnTownshipFilingNotice({
      countyHint: 'Todd',
      text: 'Kandota Township Notice of Filing for Town Offices: Supervisor Seat A for a 3-year term.',
    });
    expect(undated?.hasPrintedDates).toBe(false);
    expect(undated?.printedDatesMatchStatute).toBe(false);
  });

  it('tracks elected, appointed, and interim-facing-election board roles without converting board rosters into candidacies or guessing unlabeled seats', () => {
    // Hayland: Treasurer appointed 2026 facing 2027 election; Supervisor 2 interim through March 2027; Clerk appointed
    expect(
      classifyMnTownshipBoardRole({
        role: 'Treasurer',
        isAppointedPosition: false,
        isInterimOrFacingUpcomingElection: true,
      }),
    ).toMatchObject({
      currentServiceMethod: 'interim_appointed_facing_election',
      seatRemainsElective: true,
      generatesCandidacyFromRoster: false,
    });
    expect(
      classifyMnTownshipBoardRole({
        role: 'Clerk',
        isAppointedPosition: true,
      }),
    ).toMatchObject({
      currentServiceMethod: 'appointed',
      seatRemainsElective: false,
      generatesCandidacyFromRoster: false,
    });
    // Ten Lake unlabeled 5-member roster -> cannot assign a person to Seat E without explicit label
    expect(
      classifyMnTownshipBoardRole({
        role: 'Supervisor',
        isAppointedPosition: false,
        hasPrintedSeatLabel: false,
        targetSeatLetter: 'E',
      }),
    ).toMatchObject({
      seatRemainsElective: true,
      generatesCandidacyFromRoster: false,
      seatAssignmentAllowed: false,
    });
  });
});
