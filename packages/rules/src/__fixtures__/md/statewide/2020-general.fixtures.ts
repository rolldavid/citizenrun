import type { RulesFixture } from '../../../types.ts';
import type { Office } from './offices.ts';
import { US_REPRESENTATIVE, generalCases } from './offices.ts';

// The State Board of Elections' 2020 Presidential Election Calendar: the certificate and petition of a candidate of no
// party, and the write-in certificate, for the general.
const QUOTE_PETITION =
  'Monday, August 3, 2020 5 pm Filing Candidacy Petition & Certificate of Candidacy Deadline for general election petition candidate to file with SBE or the appropriate local board the Certificate of Candidacy and candidacy petition. 1st Monday in August. EL § 5-703(d) & (f)';
const QUOTE_WRITE_IN =
  'Monday, October 19, 2020 5 pm Write-in Candidate Deadline for write-in candidates to file a Certificate of Candidacy . Only filed write-in candidates will have their votes reported on the official canvass.';
const OFFICES: readonly (readonly [string, Office])[] = [['us-house', US_REPRESENTATIVE]];

export const fixture: RulesFixture = {
  state: 'MD',
  source: {
    title: '2020 Presidential Election Calendar',
    url: 'https://elections.maryland.gov/elections/archive/2020/2020%20Election%20Calendar.pdf',
    retrievedOn: '2026-12-07',
    sha256: 'ee603dc9cbdc0a42b03f93699244affaa1623124481652895df3ba57e61f883f',
  },
  contests: [],
  cases: [
    ...generalCases(2020, '2020-11-03', OFFICES, 'independent', {
      track: 'independent',
      closesOn: '2020-08-03',
      closesTime: '17:00',
      petitionDue: '2020-08-03',
    }, QUOTE_PETITION),
    ...generalCases(2020, '2020-11-03', OFFICES, 'write-in', {
      track: 'write_in',
      closesOn: '2020-10-19',
      closesTime: '17:00',
    }, QUOTE_WRITE_IN),
  ],
};
