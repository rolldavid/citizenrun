// The 2026 gubernatorial primary on the fourth Tuesday in June and the general election: the State
// Board of Elections' 2026 calendar (PIPE-rules-fixtures).
import type { RulesFixture } from '../../../types.ts';
import { APPELLATE_JUDGE_AT_LARGE, CIRCUIT_JUDGE, ORPHANS_COURT_JUDGE, SUPREME_COURT_JUSTICE } from './offices.ts';

type FixtureCase = RulesFixture['cases'][number];

const PRIMARY = 'Tuesday, June 23, 2026 7 am to 8 pm Primary Election Gubernatorial Primary Election Day. 4th Tuesday in June. EL § 8-201(a)(2)(i)';
const GENERAL = 'Tuesday, November 03, 2026 7 am to 8 pm General Election Gubernatorial General Election Day. Tuesday after the first Monday in November. MD Const. Art. XV, § 7; EL § 10-301';
const CERTIFICATE = 'Tuesday, February 24, 2026 9 pm Candidate Filing Deadline Deadline to file a Certificate of Candidacy. Last Tuesday in February in the year in which the primary election will be held. EL § 5-303(a)(1)';
const WITHDRAWAL = 'Friday, March 06, 2026 COB Withdrawal of Candidacy Deadline for a candidate to withdraw his or her candidacy before the primary election. Within 10 days after the deadline to file a Certificate of Candidacy. EL § 5-502(a)';
const PETITION = 'Monday, August 03, 2026 5 pm Filing Candidacy Petition & Certificate of Candidacy Deadline for general election petition candidate to file with SBE or the appropriate local board the Certificate of Candidacy and candidacy petition. 1st Monday in August.';
const WRITE_IN = 'Thursday, October 15, 2026 5 pm Write-in Candidate Deadline for write-in candidates to file a Certificate of Candidacy. Only filed write-in candidates will have their votes reported on the official canvass. Earlier of 7th day preceding the start of early voting or within 7 days after expenditure of $51 to promote candidacy. EL § 5-303(c)';
const APPELLATE = 'Monday, August 03, 2026 Appellate Judges Deadline for Clerk of the Court of Appeals and Clerk of the Court of Special Appeals to provide notice to SBE of the names of judges to be placed on the ballot. On or before the first Monday in August. EL § 5-301(f)(1)';
const PRIMARY_DAY = { date: '2026-06-23', kind: 'primary', party: null } as const;
const GENERAL_DAY = { date: '2026-11-03', kind: 'general', party: null } as const;
const DEMOCRATIC_PRIMARY = { date: '2026-06-23', kind: 'primary', party: 'democratic' } as const;
const REPUBLICAN_PRIMARY = { date: '2026-06-23', kind: 'primary', party: 'republican' } as const;
const RETENTION_DAY = { date: '2026-11-03', kind: 'retention', party: null } as const;
const CERTIFICATE_EXPECT = { closesOn: '2026-02-24', closesTime: '21:00', withdrawalDeadline: '2026-03-06' } as const;
const INDEPENDENT_EXPECT = { track: 'independent', closesOn: '2026-08-03', closesTime: '17:00', petitionDue: '2026-08-03' } as const;
const WRITE_IN_EXPECT = { track: 'write_in', closesOn: '2026-10-15', closesTime: '17:00' } as const;

const CASES: readonly FixtureCase[] = [
  {
    id: 'md-2026-circuit-certificate',
    office: CIRCUIT_JUDGE,
    contest: PRIMARY_DAY,
    expect: [{ track: 'nonpartisan', ...CERTIFICATE_EXPECT }],
    quote: `${CERTIFICATE} … ${WITHDRAWAL}`,
  },
  {
    id: 'md-2026-orphans-court-certificate',
    office: ORPHANS_COURT_JUDGE,
    contest: DEMOCRATIC_PRIMARY,
    expect: [{ track: 'party_primary', ...CERTIFICATE_EXPECT }],
    quote: `${CERTIFICATE} … ${WITHDRAWAL}`,
  },
  {
    id: 'md-2026-circuit-general',
    office: CIRCUIT_JUDGE,
    contest: GENERAL_DAY,
    expect: [INDEPENDENT_EXPECT, WRITE_IN_EXPECT],
    quote: `${PETITION} … ${WRITE_IN}`,
  },
  {
    id: 'md-2026-orphans-court-general',
    office: ORPHANS_COURT_JUDGE,
    contest: GENERAL_DAY,
    expect: [INDEPENDENT_EXPECT, WRITE_IN_EXPECT],
    quote: `${PETITION} … ${WRITE_IN}`,
  },
];

export const fixture: RulesFixture = {
  state: 'MD',
  source: {
    title: 'Maryland State Board of Elections, 2026 Gubernatorial Election Calendar (revised 2/24/2026)',
    url: 'https://elections.maryland.gov/elections/2026/2026_Election_Calendar.pdf',
    retrievedOn: '2026-12-07',
    sha256: '8319b01f12e0c257210bbfde622e209beea4a9e3ce145e6433c3040ec9237ae0',
  },
  contests: [
    {
      id: 'md-2026-circuit-contests',
      office: CIRCUIT_JUDGE,
      year: 2026,
      expect: [PRIMARY_DAY, GENERAL_DAY],
      quote: `${PRIMARY} … ${GENERAL}`,
    },
    {
      id: 'md-2026-orphans-court-contests',
      office: ORPHANS_COURT_JUDGE,
      year: 2026,
      expect: [DEMOCRATIC_PRIMARY, REPUBLICAN_PRIMARY, GENERAL_DAY],
      quote: `${PRIMARY} … ${GENERAL}`,
    },
    {
      id: 'md-2026-supreme-court-contests',
      office: SUPREME_COURT_JUSTICE,
      year: 2026,
      expect: [RETENTION_DAY],
      quote: `${APPELLATE} … ${GENERAL}`,
    },
    {
      id: 'md-2026-appellate-court-contests',
      office: APPELLATE_JUDGE_AT_LARGE,
      year: 2026,
      expect: [RETENTION_DAY],
      quote: `${APPELLATE} … ${GENERAL}`,
    },
  ],
  cases: CASES,
};
