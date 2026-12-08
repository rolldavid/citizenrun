import type { RulesFixture } from '../../../types.ts';
import type { Office } from './offices.ts';
import { STATE_OFFICES, US_SENATOR, generalCases } from './offices.ts';

// The State Board of Elections' 2018 Gubernatorial Election Calendar: the certificate and petition of a candidate of no
// party, and the write-in certificate, for the general.
const QUOTE_PETITION =
  'Monday, August 06, 2018 5 pm Filing Candidacy Petition & Certificate of Candidacy Deadline for general election petition candidate to file with SBE or the appropriate local board the Certificate of Candidacy and candidacy petition. 1st Monday in August. EL § 5-703(d) & (f)';
const QUOTE_WRITE_IN =
  'Thursday, October 18, 2018 5 pm Write-in Candidate Deadline for write-in candidates to file a Certificate of Candidacy . Only filed write-in candidates will have their votes reported on the official canvass.';
const OFFICES: readonly (readonly [string, Office])[] = [...STATE_OFFICES, ['us-senate', US_SENATOR]];

export const fixture: RulesFixture = {
  state: 'MD',
  source: {
    title: '2018 Gubernatorial Election Calendar',
    url: 'https://elections.maryland.gov/elections/archive/2018/2018_Election_Calendar.pdf',
    retrievedOn: '2026-12-07',
    sha256: 'e0b0549e06854e2e9b45dbbcb199d1fcff0e5fa19b7fcd679785d84223d8ddd5',
  },
  contests: [],
  cases: [
    ...generalCases(2018, '2018-11-06', OFFICES, 'independent', {
      track: 'independent',
      closesOn: '2018-08-06',
      closesTime: '17:00',
      petitionDue: '2018-08-06',
    }, QUOTE_PETITION),
    ...generalCases(2018, '2018-11-06', OFFICES, 'write-in', {
      track: 'write_in',
      closesOn: '2018-10-18',
      closesTime: '17:00',
    }, QUOTE_WRITE_IN),
  ],
};
