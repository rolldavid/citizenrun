import type { RulesFixture } from '../../../types.ts';
import type { Office } from './offices.ts';
import { BIENNIAL_OFFICES, EXECUTIVE_OFFICES, PSC_3, PSC_5, US_SENATOR, cases } from './offices.ts';

// The Secretary of State's 2026 Election Calendar and Highlights, as the Fayette County elections
// office publishes it: an independent candidate's notice of candidacy in the qualifying week and
// nomination petition, and the write-in candidate's notice of intent, for the November election.
const QUOTE_NOTICE =
  'March 2, 2026 – 9AM through March 6, 2026 – 12PM CANDIDATE QUALIFYING WEEK/PERIOD FOR MAY PRIMARY AND NOVEMBER GENERAL The qualifying period for a candidate to file and qualify to appear on the ballot. O.C.G.A. § 21-2-132(d)';
const QUOTE_PETITION_OPENS =
  'June 22, 2026 9:00 am FIRST DAY TO FILE NOMINATION PETITION-POLITICAL BODY/INDEPENDENT CANDIDATE First day political body or independent candidate may file a nomination petition.';
const QUOTE_PETITION_DUE =
  'July 14, 2026 12:00 p.m. LAST DAY TO FILE NOMINATION PETITION-POLITICAL BODY/INDEPENDENT CANDIDATE Last day a political body or independent candidate may file a nomination petition with the local filing officer or SOS, if federal or state office.';
const QUOTE_WRITE_IN_OPENS =
  'January 1, 2026 EARLIEST DAY FOR WRITE-IN CANDIDATES TO FILE/PUBLISH NOTICE OF INTENT First day to publish Notice of Intent of Write-in Candidacy. O.C.G.A. § 21-2-133(a)';
const QUOTE_WRITE_IN =
  'September 8, 2026 DEADLINE FOR WRITE-IN CANDIDATE TO FILE AND PUBLISH NOTICE OF INTENT Last day for write-in candidate to file notice of intent and run publication. O.C.G.A. § 21-2-133(a)';
const OFFICES: readonly (readonly [string, Office])[] = [
  ...EXECUTIVE_OFFICES,
  ['psc-3', PSC_3],
  ['psc-5', PSC_5],
  ...BIENNIAL_OFFICES,
  ['us-senate', US_SENATOR],
];
const GENERAL = { date: '2026-11-03', kind: 'general', party: null } as const;

export const fixture: RulesFixture = {
  state: 'GA',
  source: {
    title: '2026 Election Calendar and Highlights',
    url: 'https://fayettecountyga.gov/Documents/Departments/Elections/2026%20Elections%20Calendar.pdf',
    retrievedOn: '2026-12-08',
    sha256: 'bddaafbe18e7dd6f8420e371af9870dcf8dddad7469b6def6d705a06c1b77b17',
  },
  contests: [],
  cases: [
    ...cases(
      2026,
      GENERAL,
      OFFICES,
      'independent',
      { track: 'independent', opensOn: '2026-03-02', closesOn: '2026-03-06', closesTime: '12:00' },
      QUOTE_NOTICE,
    ),
    ...cases(
      2026,
      GENERAL,
      OFFICES,
      'petition-opens',
      { track: 'independent', petitionOpens: '2026-06-22' },
      QUOTE_PETITION_OPENS,
    ),
    ...cases(
      2026,
      GENERAL,
      OFFICES,
      'petition-due',
      { track: 'independent', petitionDue: '2026-07-14' },
      QUOTE_PETITION_DUE,
    ),
    ...cases(
      2026,
      GENERAL,
      OFFICES,
      'write-in-opens',
      { track: 'write_in', opensOn: '2026-01-01' },
      QUOTE_WRITE_IN_OPENS,
    ),
    ...cases(
      2026,
      GENERAL,
      OFFICES,
      'write-in',
      { track: 'write_in', closesOn: '2026-09-08', closesTime: null },
      QUOTE_WRITE_IN,
    ),
  ],
};
