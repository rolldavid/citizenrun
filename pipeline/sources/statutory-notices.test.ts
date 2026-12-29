import { dirname, join } from 'node:path';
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
  buildAspxNextPageForm,
  buildAspxVacancySearchForm,
  buildCaVacancySearchUrl,
  buildNewzVacancySearchForm,
  classifyStatutoryNotice,
  deduplicateVacancyNotices,
  extractGaQualifyingFeeNotice,
  extractMnPaperTownNoticeClerks,
  extractMnTownshipFilingNotice,
  extractNyFireDistrictNotice,
  extractNyFireDistrictNoticeDetails,
  extractNyVillageNotice,
  extractStatutoryNoticeOfficials,
  extractVacancyNotice,
  extractVacancyOrSpecialElectionNotice,
  extractWisconsinTypeANotices,
  fetchCaVacancyNotices,
  findStatutoryNoticePortalByUrl,
  inferMnCountyFromNewspaper,
  isSchoolBoardNotice,
  isStaffRollCallPrefix,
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
});
