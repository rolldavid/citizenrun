import type { RulesFixture } from '../../../types.ts';
import type { Office } from './offices.ts';
import { US_REPRESENTATIVE, US_SENATOR, generalCases } from './offices.ts';

// The State Board of Elections' 2024 Presidential Election Calendar: the certificate and petition of a candidate of no
// party, and the write-in certificate, for the general.
const QUOTE_PETITION =
  'Monday, August 5, 2024 5 pm Filing Candidacy Petition & Certificate of Candidacy Deadline for general election petition candidate to file with SBE or the appropriate local board the Certificate of Candidacy and candidacy petition. 1st Monday in August. EL § 5-703(d) & (f)';
const QUOTE_WRITE_IN =
  'Thursday, October 17, 2024 ** 5 pm Write-in Candidate Deadline for write-in candidates to file a Certificate of Candidacy . Only filed write-in candidates will have their votes reported on the official canvass. Earlier of 7th day preceding the start of early voting (October 17, 2024) or within 7 days after expenditure of $51 to promote candidacy. EL § 5-303(c)';
const OFFICES: readonly (readonly [string, Office])[] = [
  ['us-house', US_REPRESENTATIVE],
  ['us-senate', US_SENATOR],
];

export const fixture: RulesFixture = {
  state: 'MD',
  source: {
    title: '2024 Presidential Election Calendar',
    url: 'https://elections.maryland.gov/elections/archive/2024/2024_Elections_Calendar.pdf',
    retrievedOn: '2026-12-07',
    sha256: '23ab7b0c4ef5b4420e5cad70ac293ee57d262b5714bbfea484920a04b943d89e',
  },
  contests: [],
  cases: [
    ...generalCases(2024, '2024-11-05', OFFICES, 'independent', {
      track: 'independent',
      closesOn: '2024-08-05',
      closesTime: '17:00',
      petitionDue: '2024-08-05',
    }, QUOTE_PETITION),
    ...generalCases(2024, '2024-11-05', OFFICES, 'write-in', {
      track: 'write_in',
      closesOn: '2024-10-17',
      closesTime: '17:00',
    }, QUOTE_WRITE_IN),
  ],
};
