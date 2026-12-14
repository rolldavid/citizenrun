// The Secretary of State's 2026 election dates: the March 3, 2026 preferential primary, the March 31
// general primary, the November 3 general election and the December 1 county runoff, for the county
// officers elected for four years and the justices of the peace; the party filing period from noon
// November 3, 2025 to noon on the eighth day, November 11, Veterans Day, so the deadline moved to
// Wednesday November 12, 2025 (Ark. Code § 7-1-108); independent candidates' petitions circulated
// from January 31 and due at noon May 1, 2026.
// The prosecuting attorneys' nonpartisan general election on March 3, 2026 and its runoff on
// November 3; their petitions circulated from July 20, 2025 and due at noon September 18, 2025,
// and their filing fee period from 3:00 pm November 3 to 3:00 pm on the party filing period's last
// day, which moved to November 12, 2025 with it.
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2026, electedYear } from './calendars.ts';
import type { FixtureOffice } from './offices.ts';
import {
  BAXTER_TREASURER,
  CALHOUN_ASSESSOR,
  CALHOUN_CIRCUIT_CLERK,
  CALHOUN_COUNTY_CLERK,
  CRAIGHEAD_JUSTICE_OF_THE_PEACE,
  PULASKI_COUNTY_JUDGE,
  PROSECUTOR_DISTRICT_6,
  PULASKI_SHERIFF,
} from './offices.ts';

const DATES =
  'MARCH 3, 2026 Preferential Primary Election Ark. Code § 7-7-203(b), Act 405 of 2025 MARCH 31, 2026 General Primary Election Ark. Code § 7-7-203(a) NOVEMBER 3, 2026 General Election Ark. Code § 7-5-102 DECEMBER 1, 2026 General Runoff Election (County and Municipal) Ark. Code § 7-5-106';
const PARTY_FILING =
  'November 3, 2025 – Monday PARTY FILING PERIOD BEGINS AT 12:00 NOON November 11, 2025 – Tuesday* PARTY FILING ENDS AT 12:00 NOON [*Deadlines falling on a Saturday, Sunday, or legal holiday are extended to the following business day, per Ark. Code § 7-1-108. The actual deadline will be Wednesday, November 12, 2025.]';
const INDEPENDENT =
  'BEGIN FILING: INDEPENDENT CANDIDATES Start of the period for a person desiring to have his/her name placed on the ballot as an independent candidate without political party affiliation to file political practices pledge, affidavit of eligibility, and notice of candidacy. Ark. Code § 7-7-103(a)(1) January 31, 2026 – Saturday* DEADLINE FOR CERTAIN DISCLOSURE FILINGS 90 DAYS PRIOR TO THE DEADLINE FOR FILING PETITIONS AS AN INDEPENDENT CANDIDATE First day for individuals who want to qualify as an independent candidate for any United States office (other than President or Vice President) or state, county, township, or district office to circulate petitions (due May 1, 2026). May 1, 2026 – Friday DEADLINE FOR INDEPENDENT CANDIDATES TO FILE PETITIONS. 12:00 Noon – Deadline for independent candidates to file petitions and signature collection affidavits for federal, state, county, township, or district offices with the Secretary of State or county clerk.';

function partyCase(id: string, office: FixtureOffice): RulesFixture['cases'][number] {
  return {
    id: `ar-2026-primary-${id}`,
    office,
    contest: { date: '2026-03-03', kind: 'primary', party: 'republican' },
    expect: [
      {
        track: 'party_primary',
        opensOn: '2025-11-03',
        closesOn: '2025-11-12',
        closesTime: '12:00',
      },
    ],
    quote: PARTY_FILING,
  };
}

function independentCase(id: string, office: FixtureOffice): RulesFixture['cases'][number] {
  return {
    id: `ar-2026-general-${id}-independent`,
    office,
    contest: { date: '2026-11-03', kind: 'general', party: null },
    expect: [
      {
        track: 'independent',
        opensOn: '2025-11-03',
        closesOn: '2025-11-12',
        closesTime: '12:00',
        petitionOpens: '2026-01-31',
        petitionDue: '2026-05-01',
      },
    ],
    quote: `${PARTY_FILING} ${INDEPENDENT}`,
  };
}

const OFFICES: readonly (readonly [string, FixtureOffice])[] = [
  ['pulaski-sheriff', PULASKI_SHERIFF],
  ['pulaski-county-judge', PULASKI_COUNTY_JUDGE],
  ['craighead-justice-of-the-peace', CRAIGHEAD_JUSTICE_OF_THE_PEACE],
  ['baxter-treasurer', BAXTER_TREASURER],
  ['calhoun-assessor', CALHOUN_ASSESSOR],
  ['calhoun-circuit-clerk', CALHOUN_CIRCUIT_CLERK],
];

const NONPARTISAN_DATES =
  'MARCH 3, 2026 Preferential Primary Election Ark. Code § 7-7-203(b), Act 405 of 2025 Nonpartisan General Election Ark. Code § 7-10-102(b)(1) NOVEMBER 3, 2026 General Election Ark. Code § 7-5-102 Nonpartisan Runoff Election Ark. Code § 7-10-102(c)(2)';
const NONPARTISAN =
  'July 20, 2025 – Sunday 60 DAYS PRIOR TO THE PETITION FILING DEADLINE FOR NONPARTISAN CANDIDATES First day for nonpartisan candidates wishing to file by petition to begin circulating petitions. September 18, 2025 – Thursday 46 DAYS BEFORE BEGINNING OF PARTY FILING PERIOD 12:00 Noon – Deadline for nonpartisan prosecutor and judicial candidates to file petitions for ballot access in the Nonpartisan Election without paying a filing fee. NOVEMBER 3, 2025 Party Filing Period Begins at 12:00 Noon Ark. Code § 7-7-203(c)(1), Act 405 of 2025 Nonpartisan Filing Period Begins at 3:00 pm Ark. Code § 7-10-103(b)(2)(B) DEADLINE: PAYMENT OF FILING FEES FOR NONPARTISAN CANDIDATES 3:00 pm – The period for paying fees and filing political practices pledges for nonpartisan offices not filing by petition shall end at 3:00 pm on the last day of the party filing period. Ark. Code § 7-10-103(b)(2)(B) [*Deadlines falling on a Saturday, Sunday, or legal holiday are extended to the following business day, per Ark. Code § 7-1-108. The actual deadline will be Wednesday, November 12, 2025.]';

export const fixture: RulesFixture = {
  state: 'AR',
  source: CALENDAR_2026,
  contests: [
    {
      id: 'ar-2026-county-office-contests',
      office: PULASKI_SHERIFF,
      year: 2026,
      expect: electedYear('2026-03-03', '2026-03-31', '2026-11-03', '2026-12-01'),
      quote: DATES,
    },
    {
      id: 'ar-2026-county-clerk-contests',
      office: CALHOUN_COUNTY_CLERK,
      year: 2026,
      expect: electedYear('2026-03-03', '2026-03-31', '2026-11-03', '2026-12-01'),
      quote: DATES,
    },
    {
      id: 'ar-2026-justice-of-the-peace-contests',
      office: CRAIGHEAD_JUSTICE_OF_THE_PEACE,
      year: 2026,
      expect: electedYear('2026-03-03', '2026-03-31', '2026-11-03', '2026-12-01'),
      quote: DATES,
    },
    {
      id: 'ar-2026-prosecuting-attorney-contests',
      office: PROSECUTOR_DISTRICT_6,
      year: 2026,
      expect: [
        { date: '2026-03-03', kind: 'primary', party: null },
        { date: '2026-11-03', kind: 'general', party: null },
      ],
      quote: NONPARTISAN_DATES,
    },
  ],
  cases: [
    ...OFFICES.map(([id, office]) => partyCase(id, office)),
    ...OFFICES.map(([id, office]) => independentCase(id, office)),
    {
      id: 'ar-2026-primary-prosecuting-attorney-district-6',
      office: PROSECUTOR_DISTRICT_6,
      contest: { date: '2026-03-03', kind: 'primary', party: null },
      expect: [
        {
          track: 'nonpartisan',
          opensOn: '2025-11-03',
          closesOn: '2025-11-12',
          closesTime: '15:00',
          petitionOpens: '2025-07-20',
          petitionDue: '2025-09-18',
        },
      ],
      quote: NONPARTISAN,
    },
  ],
};
