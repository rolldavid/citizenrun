// The 2018 gubernatorial primary and general elections: the State Board of Elections' 2018 calendar
// (PIPE-rules-fixtures). The fixture holds the contests; the filing cases need a holiday calendar of
// 2017 and 2018, which the federal list (from 2021) does not serve, so they are exported for the state
// test, which runs them with the state's holidays.
import type { RulesFixture } from '../../../types.ts';
import { APPELLATE_JUDGE_AT_LARGE, CIRCUIT_JUDGE, ORPHANS_COURT_JUDGE, SUPREME_COURT_JUSTICE } from './offices.ts';

type FixtureCase = RulesFixture['cases'][number];

const PRIMARY = 'Tuesday, June 26, 2018 7 am to 8 pm Primary Election Gubernatorial Primary Election Day. Last Tuesday in June. EL § 8-201(a)(2)(i)';
const GENERAL = 'Tuesday, November 06, 2018 7 am to 8 pm General Election Gubernatorial General Election Day. Tuesday after the first Monday in November. MD Const. Art. XV, § 7; EL § 10-301';
const CERTIFICATE = 'Tuesday, February 27, 2018 9 pm Candidate Filing Deadline Deadline to file a Certificate of Candidacy . Last Tuesday in February in the year in which the primary election will be held. EL § 5-303(a)(1)';
const WITHDRAWAL = 'Thursday, March 01, 2018 COB Withdrawal of Candidacy Deadline for a candidate to withdraw his or her candidacy before the primary election. Within 2 days after the deadline to file a Certificate of Candidacy . EL § 5-502(a)';
const PETITION = 'Monday, August 06, 2018 5 pm Filing Candidacy Petition & Certificate of Candidacy Deadline for general election petition candidate to file with SBE or the appropriate local board the Certificate of Candidacy and candidacy petition. 1st Monday in August.';
const WRITE_IN = 'Thursday, October 18, 2018 5 pm Write-in Candidate Deadline for write-in candidates to file a Certificate of Candidacy . Only filed write-in candidates will have their votes reported on the official canvass. Earlier of 7th day preceding the start of early voting or within 7 days after expenditure of $51 to promote candidacy. EL § 5-303(c)';
const PRIMARY_DAY = { date: '2018-06-26', kind: 'primary', party: null } as const;
const GENERAL_DAY = { date: '2018-11-06', kind: 'general', party: null } as const;
const DEMOCRATIC_PRIMARY = { date: '2018-06-26', kind: 'primary', party: 'democratic' } as const;
const REPUBLICAN_PRIMARY = { date: '2018-06-26', kind: 'primary', party: 'republican' } as const;
const RETENTION_DAY = { date: '2018-11-06', kind: 'retention', party: null } as const;
const CERTIFICATE_EXPECT = { closesOn: '2018-02-27', closesTime: '21:00', withdrawalDeadline: '2018-03-01' } as const;
const INDEPENDENT_EXPECT = { track: 'independent', closesOn: '2018-08-06', closesTime: '17:00', petitionDue: '2018-08-06' } as const;
const WRITE_IN_EXPECT = { track: 'write_in', closesOn: '2018-10-18', closesTime: '17:00' } as const;

const CASES: readonly FixtureCase[] = [
  {
    id: 'md-2018-circuit-certificate',
    office: CIRCUIT_JUDGE,
    contest: PRIMARY_DAY,
    expect: [{ track: 'nonpartisan', ...CERTIFICATE_EXPECT }],
    quote: `${CERTIFICATE} … ${WITHDRAWAL}`,
  },
  {
    id: 'md-2018-orphans-court-certificate',
    office: ORPHANS_COURT_JUDGE,
    contest: DEMOCRATIC_PRIMARY,
    expect: [{ track: 'party_primary', ...CERTIFICATE_EXPECT }],
    quote: `${CERTIFICATE} … ${WITHDRAWAL}`,
  },
  {
    id: 'md-2018-circuit-general',
    office: CIRCUIT_JUDGE,
    contest: GENERAL_DAY,
    expect: [INDEPENDENT_EXPECT, WRITE_IN_EXPECT],
    quote: `${PETITION} … ${WRITE_IN}`,
  },
  {
    id: 'md-2018-orphans-court-general',
    office: ORPHANS_COURT_JUDGE,
    contest: GENERAL_DAY,
    expect: [INDEPENDENT_EXPECT, WRITE_IN_EXPECT],
    quote: `${PETITION} … ${WRITE_IN}`,
  },
];

export const fixture: RulesFixture = {
  state: 'MD',
  source: {
    title: 'Maryland State Board of Elections, 2018 Gubernatorial Election Calendar (revised 8/22/2018)',
    url: 'https://elections.maryland.gov/elections/archive/2018/2018_Election_Calendar.pdf',
    retrievedOn: '2026-12-07',
    sha256: 'e0b0549e06854e2e9b45dbbcb199d1fcff0e5fa19b7fcd679785d84223d8ddd5',
  },
  contests: [
    {
      id: 'md-2018-circuit-contests',
      office: CIRCUIT_JUDGE,
      year: 2018,
      expect: [PRIMARY_DAY, GENERAL_DAY],
      quote: `${PRIMARY} … ${GENERAL}`,
    },
    {
      id: 'md-2018-orphans-court-contests',
      office: ORPHANS_COURT_JUDGE,
      year: 2018,
      expect: [DEMOCRATIC_PRIMARY, REPUBLICAN_PRIMARY, GENERAL_DAY],
      quote: `${PRIMARY} … ${GENERAL}`,
    },
    {
      id: 'md-2018-supreme-court-contests',
      office: SUPREME_COURT_JUSTICE,
      year: 2018,
      expect: [RETENTION_DAY],
      quote: GENERAL,
    },
    {
      id: 'md-2018-appellate-court-contests',
      office: APPELLATE_JUDGE_AT_LARGE,
      year: 2018,
      expect: [RETENTION_DAY],
      quote: GENERAL,
    },
  ],
  cases: [],
};

/** The 2018 filing cases, for the state test (the family test's federal list starts in 2021). */
export const STATE_TEST_CASES: readonly FixtureCase[] = CASES;
