// The 2022 gubernatorial primary and its filing days, set by the Court of Appeals' order, and the
// general election: the State Board of Elections' 2022 calendar (PIPE-rules-fixtures).
import type { RulesFixture } from '../../../types.ts';
import { APPELLATE_JUDGE_AT_LARGE, CIRCUIT_JUDGE, ORPHANS_COURT_JUDGE, SUPREME_COURT_JUSTICE } from './offices.ts';

type FixtureCase = RulesFixture['cases'][number];

const PRIMARY = 'Tuesday, July 19, 2022 7 am to 8 pm Primary Election Gubernatorial Primary Election Day. Order by Court of Appeals';
const GENERAL = 'Tuesday, November 8, 2022 7 am to 8 pm General Election Gubernatorial General Election Day. Tuesday after the first Monday in November. MD Const. Art. XV, § 7; EL § 10-301';
const CERTIFICATE = 'Friday, April 15, 2022 9 pm Candidate Filing Deadline Deadline to file a Certificate of Candidacy . Order by Court of Appeals';
const WITHDRAWAL = 'Monday, April 18, 2022 COB Withdrawal of Candidacy Deadline to withdraw candidacy. Order by Court of Appeals';
const PETITION = 'Monday, August 1, 2022 5 pm Filing Candidacy Petition & Certificate of Candidacy Deadline for general election petition candidate to file with SBE or the appropriate local board the Certificate of Candidacy and candidacy petition. 1st Monday in August.';
const WRITE_IN = 'Thursday, October 20, 2022 ** 5 pm Write-in Candidate Deadline for write-in candidates to file a Certificate of Candidacy . Only filed write-in candidates will have their votes reported on the official canvass. Earlier of 7th day preceding the start of early voting (October 20, 2022) or within 7 days after expenditure of $51 to promote candidacy. EL § 5-303(c)';
const APPELLATE = 'Monday, August 1, 2022 Filing of Appellate Judges Deadline for Clerk of the Court of Appeals and Clerk of the Court of Special Appeals to provide notice to SBE of the names of judges to be placed on the ballot. 1st Monday in August. EL § 5-301(f)';
const PRIMARY_DAY = { date: '2022-07-19', kind: 'primary', party: null } as const;
const GENERAL_DAY = { date: '2022-11-08', kind: 'general', party: null } as const;
const DEMOCRATIC_PRIMARY = { date: '2022-07-19', kind: 'primary', party: 'democratic' } as const;
const REPUBLICAN_PRIMARY = { date: '2022-07-19', kind: 'primary', party: 'republican' } as const;
const RETENTION_DAY = { date: '2022-11-08', kind: 'retention', party: null } as const;
const CERTIFICATE_EXPECT = { closesOn: '2022-04-15', closesTime: '21:00', withdrawalDeadline: '2022-04-18' } as const;
const INDEPENDENT_EXPECT = { track: 'independent', closesOn: '2022-08-01', closesTime: '17:00', petitionDue: '2022-08-01' } as const;
const WRITE_IN_EXPECT = { track: 'write_in', closesOn: '2022-10-20', closesTime: '17:00' } as const;

const CASES: readonly FixtureCase[] = [
  {
    id: 'md-2022-circuit-certificate',
    office: CIRCUIT_JUDGE,
    contest: PRIMARY_DAY,
    expect: [{ track: 'nonpartisan', ...CERTIFICATE_EXPECT }],
    quote: `${CERTIFICATE} … ${WITHDRAWAL}`,
  },
  {
    id: 'md-2022-orphans-court-certificate',
    office: ORPHANS_COURT_JUDGE,
    contest: DEMOCRATIC_PRIMARY,
    expect: [{ track: 'party_primary', ...CERTIFICATE_EXPECT }],
    quote: `${CERTIFICATE} … ${WITHDRAWAL}`,
  },
  {
    id: 'md-2022-circuit-general',
    office: CIRCUIT_JUDGE,
    contest: GENERAL_DAY,
    expect: [INDEPENDENT_EXPECT, WRITE_IN_EXPECT],
    quote: `${PETITION} … ${WRITE_IN}`,
  },
  {
    id: 'md-2022-orphans-court-general',
    office: ORPHANS_COURT_JUDGE,
    contest: GENERAL_DAY,
    expect: [INDEPENDENT_EXPECT, WRITE_IN_EXPECT],
    quote: `${PETITION} … ${WRITE_IN}`,
  },
];

export const fixture: RulesFixture = {
  state: 'MD',
  source: {
    title: 'Maryland State Board of Elections, 2022 Gubernatorial Election Calendar',
    url: 'https://elections.maryland.gov/elections/archive/2022/2022%20Election%20Calendar.pdf',
    retrievedOn: '2026-12-07',
    sha256: '78091c1f1c2ada5b7cfd85f92c025d8466a390573c9b1459c4482cd654fd256e',
  },
  contests: [
    {
      id: 'md-2022-circuit-contests',
      office: CIRCUIT_JUDGE,
      year: 2022,
      expect: [PRIMARY_DAY, GENERAL_DAY],
      quote: `${PRIMARY} … ${GENERAL}`,
    },
    {
      id: 'md-2022-orphans-court-contests',
      office: ORPHANS_COURT_JUDGE,
      year: 2022,
      expect: [DEMOCRATIC_PRIMARY, REPUBLICAN_PRIMARY, GENERAL_DAY],
      quote: `${PRIMARY} … ${GENERAL}`,
    },
    {
      id: 'md-2022-supreme-court-contests',
      office: SUPREME_COURT_JUSTICE,
      year: 2022,
      expect: [RETENTION_DAY],
      quote: `${APPELLATE} … ${GENERAL}`,
    },
    {
      id: 'md-2022-appellate-court-contests',
      office: APPELLATE_JUDGE_AT_LARGE,
      year: 2022,
      expect: [RETENTION_DAY],
      quote: `${APPELLATE} … ${GENERAL}`,
    },
  ],
  cases: CASES,
};
