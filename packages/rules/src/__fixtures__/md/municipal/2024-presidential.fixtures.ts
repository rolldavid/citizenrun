// Maryland State Board of Elections: 2024 Presidential Election Calendar: the dates it publishes for
// Baltimore City's municipal offices. The primary was held on the second Tuesday in May by 2023 Md.
// Laws ch. 152; the withdrawal deadline moved off Presidents' Day.
import type { RulesFixture } from '../../../types.ts';
import { caseRows, contestRows } from './offices.ts';

const CONTESTS =
  'Tuesday, May 14, 2024 7 am to 8 pm Primary Election Presidential Primary Election Day. Tuesday, November 5, 2024 7 am to 8 pm General Election Presidential General Election Day. Tuesday after the first Monday in November.';
const CERTIFICATE =
  'Friday, February 9, 2024 9 pm Candidate Filing Deadline Deadline to file a Certificate of Candidacy . 95 days before the primary election. EL § 5-303(a)(2) Monday, February 19, 2024 Monday, February 19, 2024 Tuesday, February 20, 2024 COB Withdrawal of Candidacy Deadline for a candidate to withdraw candidacy before primary election. Within 10 days after the deadline to file a Certificate of Candidacy . EL § 5-502(a)';
const PETITION =
  'Monday, August 5, 2024 5 pm Filing Candidacy Petition & Certificate of Candidacy Deadline for general election petition candidate to file with SBE or the appropriate local board the Certificate of Candidacy and candidacy petition. 1st Monday in August. EL § 5-703(d) & (f)';
const WRITE_IN =
  'Thursday, October 17, 2024 ** 5 pm Write-in Candidate Deadline for write-in candidates to file a Certificate of Candidacy . Only filed write-in candidates will have their votes reported on the official canvass. Earlier of 7th day preceding the start of early voting (October 17, 2024) or within 7 days after expenditure of $51 to promote candidacy. EL § 5-303(c)';

const PRIMARY = { date: '2024-05-14', kind: 'primary', party: 'democratic' } as const;
const GENERAL = { date: '2024-11-05', kind: 'general', party: null } as const;

export const fixture: RulesFixture = {
  state: 'MD',
  source: {
    title: 'Maryland State Board of Elections: 2024 Presidential Election Calendar',
    url: 'https://elections.maryland.gov/elections/archive/2024/2024_Elections_Calendar.pdf',
    retrievedOn: '2026-12-07',
    sha256: '23ab7b0c4ef5b4420e5cad70ac293ee57d262b5714bbfea484920a04b943d89e',
  },
  contests: contestRows(2024, '2024-05-14', '2024-11-05', CONTESTS),
  cases: [
    ...caseRows(
      2024,
      'party-primary',
      PRIMARY,
      [
        {
          track: 'party_primary',
          closesOn: '2024-02-09',
          closesTime: '21:00',
          withdrawalDeadline: '2024-02-20',
        },
      ],
      CERTIFICATE,
    ),
    ...caseRows(
      2024,
      'independent',
      GENERAL,
      [
        {
          track: 'independent',
          petitionDue: '2024-08-05',
          closesOn: '2024-08-05',
          closesTime: '17:00',
        },
      ],
      PETITION,
    ),
    ...caseRows(
      2024,
      'write-in',
      GENERAL,
      [{ track: 'write_in', closesOn: '2024-10-17', closesTime: '17:00' }],
      WRITE_IN,
    ),
  ],
};
