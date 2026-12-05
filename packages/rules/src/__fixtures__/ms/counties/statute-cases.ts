// Statute cases (D-967, D-969): the county deadlines of the cycles after the last published guide,
// worked by hand from the sections themselves, as the Legislature's text of each act sets them out.
// No Secretary of State calendar publishes these dates yet (the 2027 Candidate Qualifying Guide is
// awaited), so they are not published fixtures (D-380): each case is marked `statute_case: true`
// and they are kept apart from MS_COUNTIES_FIXTURES; the family and state tests run them beside the
// roll declarations.
import type { StatuteCase } from '../../../testing/check-fixtures.ts';
import type { ContestRef, RulesFixture } from '../../../types.ts';
import { COMMISSIONER_DISTRICT_2, SHERIFF } from './offices.ts';

// 23-15-299(2)(a) and (b) and 23-15-359(4), as Laws 2025, H.B. 293 sets them out.
const PARTY =
  "Assessments made pursuant to subsection (1)(e) and (f) of Section 23-15-297, shall be paid by each candidate who seeks a nomination in the political party election to the circuit clerk of that candidate's county of residence by 5:00 p.m. on February 1 of the year in which the primary election for the office is held or on the date of the qualifying deadline provided by statute for the office, whichever is earlier; however, no such assessments may be paid before January 1 of the year in which the election for the office is held. If February 1 or the date of the qualifying deadline provided by statute for the office occurs on a Saturday, Sunday or legal holiday, then the assessments required to be paid by this paragraph (a) shall be paid by 5:00 p.m. on the business day immediately following the Saturday, Sunday or legal holiday.";
const INDEPENDENT =
  "Assessments made pursuant to subsection (3)(d) and (e) of Section 23-15-297 shall be paid by each independent candidate or special election candidate to the circuit clerk of that candidate's county of residence by 5:00 p.m. on February 1 of the year in which the primary election for the office is held or on the date of the qualifying deadline provided by statute for the office, whichever is earlier; however, no such assessments may be paid before January 1 of the year in which the primary election for the office is held. If February 1 or the date of the qualifying deadline provided by statute for the office occurs on a Saturday, Sunday or legal holiday, then the assessments required to be paid by this paragraph (b) shall be paid by 5:00 p.m. on the business day immediately following the Saturday, Sunday or legal holiday.";
const PETITION =
  '(4) Petitions for offices described in paragraphs (f) and (g) of subsection (1) of this section shall be filed with the proper circuit clerk by no later than 5:00 p.m. on the same date by which candidates are required to pay the fee provided for in Section 23-15-297;';

// 23-15-213(3), as Laws 2024, S.B. 2144 sets it out.
const COMMISSION =
  'requesting that they be a candidate, by 5:00 p.m. not later than February 1 of the year in which the election occurs and unless the petition is filed within the required time, their names shall not be placed upon the ballot.';

// The county cycle of 23-15-193(1): the primary on the first Tuesday after the first Monday of
// August (23-15-191) and the general on the first Tuesday after the first Monday of November.
const PRIMARY_2027: ContestRef = { date: '2027-08-03', kind: 'primary', party: 'democratic' };
const GENERAL_2027: ContestRef = { date: '2027-11-02', kind: 'general', party: null };
const PRIMARY_2031: ContestRef = { date: '2031-08-05', kind: 'primary', party: 'democratic' };
const GENERAL_2031: ContestRef = { date: '2031-11-04', kind: 'general', party: null };

const QUALIFYING_CASES: readonly StatuteCase[] = [
  // February 1, 2027 is a Monday.
  {
    id: 'ms-2027-statute-primary-sheriff',
    office: SHERIFF,
    contest: PRIMARY_2027,
    expect: [{ track: 'party_primary', closesOn: '2027-02-01', closesTime: '17:00' }],
    quote: PARTY,
    statute_case: true,
  },
  {
    id: 'ms-2027-statute-general-sheriff',
    office: SHERIFF,
    contest: GENERAL_2027,
    expect: [
      {
        track: 'independent',
        closesOn: '2027-02-01',
        closesTime: '17:00',
        petitionDue: '2027-02-01',
      },
    ],
    quote: `${INDEPENDENT} ${PETITION}`,
    statute_case: true,
  },
  // February 1, 2031 is a Saturday: the business day immediately following is Monday, February 3.
  {
    id: 'ms-2031-statute-primary-sheriff',
    office: SHERIFF,
    contest: PRIMARY_2031,
    expect: [{ track: 'party_primary', closesOn: '2031-02-03', closesTime: '17:00' }],
    quote: PARTY,
    statute_case: true,
  },
  {
    id: 'ms-2031-statute-general-sheriff',
    office: SHERIFF,
    contest: GENERAL_2031,
    expect: [
      {
        track: 'independent',
        closesOn: '2031-02-03',
        closesTime: '17:00',
        petitionDue: '2031-02-03',
      },
    ],
    quote: `${INDEPENDENT} ${PETITION}`,
    statute_case: true,
  },
];

// Districts Two and Four stand in 2027 (23-15-213(2)); February 1, 2027 is a Monday.
const COMMISSION_CASES: readonly StatuteCase[] = [
  {
    id: 'ms-2027-statute-general-election-commissioner-district-2',
    office: COMMISSIONER_DISTRICT_2,
    contest: GENERAL_2027,
    expect: [
      {
        track: 'nonpartisan',
        closesOn: '2027-02-01',
        closesTime: '17:00',
        petitionDue: '2027-02-01',
      },
    ],
    quote: COMMISSION,
    statute_case: true,
  },
];

const qualifying: RulesFixture = {
  state: 'MS',
  source: {
    title:
      'Mississippi Legislature, 2025 Regular Session, House Bill 293 as sent to the Governor (statute cases worked by hand)',
    url: 'https://billstatus.ls.state.ms.us/documents/2025/html/HB/0200-0299/HB0293SG.htm',
    retrievedOn: '2026-12-04',
    sha256: 'f88a46ccd076b7906179e1514b9dd6f380f9919cbf0706a68edce154a2169616',
  },
  contests: [],
  cases: QUALIFYING_CASES,
};

const commission: RulesFixture = {
  state: 'MS',
  source: {
    title:
      'Mississippi Legislature, 2024 Regular Session, Senate Bill 2144 as sent to the Governor (statute cases worked by hand)',
    url: 'https://billstatus.ls.state.ms.us/documents/2024/html/SB/2100-2199/SB2144SG.htm',
    retrievedOn: '2026-12-04',
    sha256: '1fc37df8b1effa7c9ed3b42929372d8e98f10a0d35bf92991076b679e516061b',
  },
  contests: [],
  cases: COMMISSION_CASES,
};

export const MS_COUNTIES_STATUTE_CASES: readonly RulesFixture[] = [qualifying, commission];
