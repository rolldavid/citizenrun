// Maryland State Board of Elections: 2020 Presidential Election Calendar: the dates it publishes for
// Baltimore City's municipal offices. The primary was moved from 28 April to 2 June by the
// Governor's proclamation after the certificate deadline had passed.
import type { RulesFixture } from '../../../types.ts';
import { caseRows, contestRows } from './offices.ts';

const CONTESTS =
  "Primary Election - June 2, 2020 (changed from April 28, 2020) General Election - November 3, 2020 Tuesday, June 2, 2020 7 am to 8 pm Primary Election Primary Election Day: Presidential Primary & Baltimore City Municipal Primary. Governor's Proclamation Tuesday, November 3, 2020 7 am to 8 pm General Election General Election Day: Presidential General & Baltimore City Municipal General. Tuesday after the first Monday in November.";
const CERTIFICATE =
  'Friday, January 24, 2020 9 pm Certificate of Candidacy Deadline for candidates to file a Certificate of Candidacy . 95 days before the primary election. EL § 5-303(a)(2) Monday, February 3, 2020 Withdrawal of Candidacy Deadline to withdraw candidacy. Within 10 days after deadline for filing Certificate of Candidacy . EL § 5-502(a)';
const PETITION =
  'Monday, August 3, 2020 5 pm Filing Candidacy Petition & Certificate of Candidacy Deadline for general election petition candidate to file with SBE or the appropriate local board the Certificate of Candidacy and candidacy petition. 1st Monday in August. EL § 5-703(d) & (f)';
const WRITE_IN =
  'Monday, October 19, 2020 5 pm Write-in Candidate Deadline for write-in candidates to file a Certificate of Candidacy . Only filed write-in candidates will have their votes reported on the official canvass. Earlier of 7th day preceding the start of early voting or within 7 days after expenditure of $51 to promote candidacy. EL § 5-303(c)';

const PRIMARY = { date: '2020-06-02', kind: 'primary', party: 'democratic' } as const;
const GENERAL = { date: '2020-11-03', kind: 'general', party: null } as const;

export const fixture: RulesFixture = {
  state: 'MD',
  source: {
    title: 'Maryland State Board of Elections: 2020 Presidential Election Calendar',
    url: 'https://elections.maryland.gov/elections/archive/2020/2020%20Election%20Calendar.pdf',
    retrievedOn: '2026-12-07',
    sha256: 'ee603dc9cbdc0a42b03f93699244affaa1623124481652895df3ba57e61f883f',
  },
  contests: contestRows(2020, '2020-06-02', '2020-11-03', CONTESTS),
  cases: [
    ...caseRows(
      2020,
      'party-primary',
      PRIMARY,
      [
        {
          track: 'party_primary',
          closesOn: '2020-01-24',
          closesTime: '21:00',
          withdrawalDeadline: '2020-02-03',
        },
      ],
      CERTIFICATE,
    ),
    ...caseRows(
      2020,
      'independent',
      GENERAL,
      [
        {
          track: 'independent',
          petitionDue: '2020-08-03',
          closesOn: '2020-08-03',
          closesTime: '17:00',
        },
      ],
      PETITION,
    ),
    ...caseRows(2020, 'write-in', GENERAL, [{ track: 'write_in', closesOn: '2020-10-19' }], WRITE_IN),
  ],
};
