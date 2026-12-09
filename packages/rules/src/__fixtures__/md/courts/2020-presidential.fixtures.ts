// The 2020 presidential primary, moved to 2 June by the Governor's proclamation after the 95-day filing
// day had passed, and the general election: the State Board of Elections' revised 2020 calendar
// (PIPE-rules-fixtures). The fixture holds the contests; the filing cases need a holiday calendar of
// 2020, which the federal list (from 2021) does not serve, so they are exported for the state test.
import type { RulesFixture } from '../../../types.ts';
import { APPELLATE_JUDGE_AT_LARGE, CIRCUIT_JUDGE, ORPHANS_COURT_JUDGE, SUPREME_COURT_JUSTICE } from './offices.ts';

type FixtureCase = RulesFixture['cases'][number];

const PRIMARY = 'Tuesday, June 2, 2020 7 am to 8 pm Primary Election Primary Election Day: Presidential Primary & Baltimore City Municipal Primary. Governor\'s Proclamation';
const GENERAL = 'Tuesday, November 3, 2020 7 am to 8 pm General Election General Election Day: Presidential General & Baltimore City Municipal General. Tuesday after the first Monday in November. MD Const. Art. XV, § 7; EL § 10-301';
const CERTIFICATE = 'Friday, January 24, 2020 9 pm Certificate of Candidacy Deadline for candidates to file a Certificate of Candidacy . 95 days before the primary election. EL § 5-303(a)(2)';
const WITHDRAWAL = 'Monday, February 3, 2020 Withdrawal of Candidacy Deadline to withdraw candidacy. Within 10 days after deadline for filing Certificate of Candidacy . EL § 5-502(a)';
const PETITION = 'Monday, August 3, 2020 5 pm Filing Candidacy Petition & Certificate of Candidacy Deadline for general election petition candidate to file with SBE or the appropriate local board the Certificate of Candidacy and candidacy petition. 1st Monday in August.';
const WRITE_IN = 'Monday, October 19, 2020 5 pm Write-in Candidate Deadline for write-in candidates to file a Certificate of Candidacy . Only filed write-in candidates will have their votes reported on the official canvass. Earlier of 7th day preceding the start of early voting or within 7 days after expenditure of $51 to promote candidacy. EL § 5-303(c)';
const APPELLATE = 'Monday, August 3, 2020 Appellate Judges Deadline for Clerk of the Court of Appeals and Clerk of the Court of Special Appeals to provide notice to SBE of the names of judges to be placed on the ballot. 1st Monday in August. EL § 5-301(f)';
const PRIMARY_DAY = { date: '2020-06-02', kind: 'primary', party: null } as const;
const GENERAL_DAY = { date: '2020-11-03', kind: 'general', party: null } as const;
const RETENTION_DAY = { date: '2020-11-03', kind: 'retention', party: null } as const;
const CERTIFICATE_EXPECT = { closesOn: '2020-01-24', closesTime: '21:00', withdrawalDeadline: '2020-02-03' } as const;
const INDEPENDENT_EXPECT = { track: 'independent', closesOn: '2020-08-03', closesTime: '17:00', petitionDue: '2020-08-03' } as const;
const WRITE_IN_EXPECT = { track: 'write_in', closesOn: '2020-10-19', closesTime: '17:00' } as const;

const CASES: readonly FixtureCase[] = [
  {
    id: 'md-2020-circuit-certificate',
    office: CIRCUIT_JUDGE,
    contest: PRIMARY_DAY,
    expect: [{ track: 'nonpartisan', ...CERTIFICATE_EXPECT }],
    quote: `${CERTIFICATE} … ${WITHDRAWAL}`,
  },
  {
    id: 'md-2020-circuit-general',
    office: CIRCUIT_JUDGE,
    contest: GENERAL_DAY,
    expect: [INDEPENDENT_EXPECT, WRITE_IN_EXPECT],
    quote: `${PETITION} … ${WRITE_IN}`,
  },
];

export const fixture: RulesFixture = {
  state: 'MD',
  source: {
    title: 'Maryland State Board of Elections, 2020 Presidential Election Calendar (revised 9/21/2020)',
    url: 'https://elections.maryland.gov/elections/archive/2020/2020%20Election%20Calendar.pdf',
    retrievedOn: '2026-12-07',
    sha256: 'ee603dc9cbdc0a42b03f93699244affaa1623124481652895df3ba57e61f883f',
  },
  contests: [
    {
      id: 'md-2020-circuit-contests',
      office: CIRCUIT_JUDGE,
      year: 2020,
      expect: [PRIMARY_DAY, GENERAL_DAY],
      quote: `${PRIMARY} … ${GENERAL}`,
    },
    {
      id: 'md-2020-orphans-court-contests',
      office: ORPHANS_COURT_JUDGE,
      year: 2020,
      expect: [],
      quote: GENERAL,
    },
    {
      id: 'md-2020-supreme-court-contests',
      office: SUPREME_COURT_JUSTICE,
      year: 2020,
      expect: [RETENTION_DAY],
      quote: `${APPELLATE} … ${GENERAL}`,
    },
    {
      id: 'md-2020-appellate-court-contests',
      office: APPELLATE_JUDGE_AT_LARGE,
      year: 2020,
      expect: [RETENTION_DAY],
      quote: `${APPELLATE} … ${GENERAL}`,
    },
  ],
  cases: [],
};

/** The 2020 filing cases, for the state test (the family test's federal list starts in 2021). */
export const STATE_TEST_CASES: readonly FixtureCase[] = CASES;
