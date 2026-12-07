// Maryland State Board of Elections: 2016 Presidential Election Calendar: the dates it publishes for
// Baltimore City's municipal offices.
import type { RulesFixture } from '../../../types.ts';
import { caseRows, contestRows } from './offices.ts';

const CONTESTS =
  'Tuesday, April 26, 2016 7 am to 8 pm Primary Election Primary Election Day: Presidential Primary & Baltimore City Municipal Primary Fourth Tuesday in April. EL § 8-201(a)(2)(i) Tuesday, November 08, 2016 7 am to 8 pm General Election General Election Day: Presidential General & Baltimore City Municipal General Tuesday after the first Monday in November.';
const CERTIFICATE =
  'Wednesday, February 03, 2016 9 pm Certificate of Candidacy Deadline for candidates to file a Certificate of Candidacy . Wednesday that is 83 days before the primary election. EL § 5-303(a)(2)';
const PETITION =
  'Monday, August 01, 2016 5 pm Filing Candidacy Petition & Certificate of Candidacy Deadline for general election petition candidate to file with SBE or the appropriate local board the Certificate of Candidacy and candidacy petition. 1st Monday in August. EL § 5-703(d) & (f)';
const WRITE_IN =
  'Thursday, October 20, 2016 5 pm Write-in Candidate Deadline for write-in candidates to file a Certificate of Candidacy . Only filed write-in candidates will have their votes reported on the official canvass. Earlier of 7th day preceding the start of early voting or within 7 days after expenditure of $51 to promote candidacy. EL § 5-303(c)';

const PRIMARY = { date: '2016-04-26', kind: 'primary', party: 'democratic' } as const;
const GENERAL = { date: '2016-11-08', kind: 'general', party: null } as const;

export const fixture: RulesFixture = {
  state: 'MD',
  source: {
    title: 'Maryland State Board of Elections: 2016 Presidential Election Calendar',
    url: 'https://elections.maryland.gov/elections/archive/2016/2016_Election_Calendar.pdf',
    retrievedOn: '2026-12-07',
    sha256: 'b1ba552c4ae9790dac27f070371ff57ae4f406fa10391457af9eaed51d7b6801',
  },
  contests: contestRows(2016, '2016-04-26', '2016-11-08', CONTESTS),
  cases: [
    ...caseRows(
      2016,
      'party-primary',
      PRIMARY,
      [{ track: 'party_primary', closesOn: '2016-02-03', closesTime: '21:00' }],
      CERTIFICATE,
    ),
    ...caseRows(
      2016,
      'independent',
      GENERAL,
      [{ track: 'independent', petitionDue: '2016-08-01', closesOn: '2016-08-01' }],
      PETITION,
    ),
    ...caseRows(2016, 'write-in', GENERAL, [{ track: 'write_in', closesOn: '2016-10-20' }], WRITE_IN),
  ],
};
