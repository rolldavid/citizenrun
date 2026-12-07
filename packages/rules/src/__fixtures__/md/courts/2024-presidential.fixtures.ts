// The 2024 presidential primary, moved to 14 May by Chapter 152 of 2023, and the general election: the
// State Board of Elections' 2024 calendar, whose withdrawal day moved from Monday 19 February
// (Presidents' Day) to Tuesday 20 February (PIPE-rules-fixtures).
import type { RulesFixture } from '../../../types.ts';
import { APPELLATE_JUDGE_AT_LARGE, CIRCUIT_JUDGE, ORPHANS_COURT_JUDGE, SUPREME_COURT_JUSTICE } from './offices.ts';

type FixtureCase = RulesFixture['cases'][number];

const PRIMARY = 'Tuesday, May 14, 2024 7 am to 8 pm Primary Election Presidential Primary Election Day.';
const GENERAL = 'Tuesday, November 5, 2024 7 am to 8 pm General Election Presidential General Election Day. Tuesday after the first Monday in November. MD Const. Art. XV, § 7; EL § 10-301';
const CERTIFICATE = 'Friday, February 9, 2024 9 pm Candidate Filing Deadline Deadline to file a Certificate of Candidacy . 95 days before the primary election. EL § 5-303(a)(2)';
const WITHDRAWAL = 'Monday, February 19, 2024 Monday, February 19, 2024 Tuesday, February 20, 2024 COB Withdrawal of Candidacy Deadline for a candidate to withdraw candidacy before primary election. Within 10 days after the deadline to file a Certificate of Candidacy . EL § 5-502(a)';
const PETITION = 'Monday, August 5, 2024 5 pm Filing Candidacy Petition & Certificate of Candidacy Deadline for general election petition candidate to file with SBE or the appropriate local board the Certificate of Candidacy and candidacy petition. 1st Monday in August.';
const WRITE_IN = 'Thursday, October 17, 2024 ** 5 pm Write-in Candidate Deadline for write-in candidates to file a Certificate of Candidacy . Only filed write-in candidates will have their votes reported on the official canvass. Earlier of 7th day preceding the start of early voting (October 17, 2024) or within 7 days after expenditure of $51 to promote candidacy. EL § 5-303(c)';
const APPELLATE = 'Monday, August 5, 2024 Filing of Appellate Judges Deadline for Clerk of the Supreme Court of Maryland and Clerk of the Appellate Court of Maryland to provide notice to SBE of the names of judges to be placed on the ballot. 1st Monday in August. EL § 5-301(f)';
const PRIMARY_DAY = { date: '2024-05-14', kind: 'primary', party: null } as const;
const GENERAL_DAY = { date: '2024-11-05', kind: 'general', party: null } as const;
const RETENTION_DAY = { date: '2024-11-05', kind: 'retention', party: null } as const;
const CERTIFICATE_EXPECT = { closesOn: '2024-02-09', closesTime: '21:00', withdrawalDeadline: '2024-02-20' } as const;
const INDEPENDENT_EXPECT = { track: 'independent', closesOn: '2024-08-05', closesTime: '17:00', petitionDue: '2024-08-05' } as const;
const WRITE_IN_EXPECT = { track: 'write_in', closesOn: '2024-10-17', closesTime: '17:00' } as const;

const CASES: readonly FixtureCase[] = [
  {
    id: 'md-2024-circuit-certificate',
    office: CIRCUIT_JUDGE,
    contest: PRIMARY_DAY,
    expect: [{ track: 'nonpartisan', ...CERTIFICATE_EXPECT }],
    quote: `${CERTIFICATE} … ${WITHDRAWAL}`,
  },
  {
    id: 'md-2024-circuit-general',
    office: CIRCUIT_JUDGE,
    contest: GENERAL_DAY,
    expect: [INDEPENDENT_EXPECT, WRITE_IN_EXPECT],
    quote: `${PETITION} … ${WRITE_IN}`,
  },
];

export const fixture: RulesFixture = {
  state: 'MD',
  source: {
    title: 'Maryland State Board of Elections, 2024 Presidential Election Calendar',
    url: 'https://elections.maryland.gov/elections/archive/2024/2024_Elections_Calendar.pdf',
    retrievedOn: '2026-12-07',
    sha256: '23ab7b0c4ef5b4420e5cad70ac293ee57d262b5714bbfea484920a04b943d89e',
  },
  contests: [
    {
      id: 'md-2024-circuit-contests',
      office: CIRCUIT_JUDGE,
      year: 2024,
      expect: [PRIMARY_DAY, GENERAL_DAY],
      quote: `${PRIMARY} … ${GENERAL}`,
    },
    {
      id: 'md-2024-orphans-court-contests',
      office: ORPHANS_COURT_JUDGE,
      year: 2024,
      expect: [],
      quote: GENERAL,
    },
    {
      id: 'md-2024-supreme-court-contests',
      office: SUPREME_COURT_JUSTICE,
      year: 2024,
      expect: [RETENTION_DAY],
      quote: `${APPELLATE} … ${GENERAL}`,
    },
    {
      id: 'md-2024-appellate-court-contests',
      office: APPELLATE_JUDGE_AT_LARGE,
      year: 2024,
      expect: [RETENTION_DAY],
      quote: `${APPELLATE} … ${GENERAL}`,
    },
  ],
  cases: CASES,
};
