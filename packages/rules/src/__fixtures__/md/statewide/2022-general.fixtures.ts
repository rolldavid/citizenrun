import type { RulesFixture } from '../../../types.ts';
import type { Office } from './offices.ts';
import { STATE_OFFICES, US_SENATOR, generalCases } from './offices.ts';

// The State Board of Elections' 2022 Gubernatorial Election Calendar: the certificate and petition of a candidate of no
// party, and the write-in certificate, for the general.
const QUOTE_PETITION =
  'Monday, August 1, 2022 5 pm Filing Candidacy Petition & Certificate of Candidacy Deadline for general election petition candidate to file with SBE or the appropriate local board the Certificate of Candidacy and candidacy petition. 1st Monday in August.';
const QUOTE_WRITE_IN =
  'Thursday, October 20, 2022 ** 5 pm Write-in Candidate Deadline for write-in candidates to file a Certificate of Candidacy . Only filed write-in candidates will have their votes reported on the official canvass. Earlier of 7th day preceding the start of early voting (October 20, 2022) or within 7 days after expenditure of $51 to promote candidacy. EL § 5-303(c)';
const OFFICES: readonly (readonly [string, Office])[] = [...STATE_OFFICES, ['us-senate', US_SENATOR]];

export const fixture: RulesFixture = {
  state: 'MD',
  source: {
    title: '2022 Gubernatorial Election Calendar',
    url: 'https://elections.maryland.gov/elections/archive/2022/2022%20Election%20Calendar.pdf',
    retrievedOn: '2026-12-07',
    sha256: '78091c1f1c2ada5b7cfd85f92c025d8466a390573c9b1459c4482cd654fd256e',
  },
  contests: [],
  cases: [
    ...generalCases(2022, '2022-11-08', OFFICES, 'independent', {
      track: 'independent',
      closesOn: '2022-08-01',
      closesTime: '17:00',
      petitionDue: '2022-08-01',
    }, QUOTE_PETITION),
    ...generalCases(2022, '2022-11-08', OFFICES, 'write-in', {
      track: 'write_in',
      closesOn: '2022-10-20',
      closesTime: '17:00',
    }, QUOTE_WRITE_IN),
  ],
};
