import type { RulesFixture } from '../../../types.ts';
import type { Office } from './offices.ts';
import { STATE_OFFICES, generalCases } from './offices.ts';

// The State Board of Elections' 2026 Gubernatorial Election Calendar: the certificate and petition of a candidate of no
// party, and the write-in certificate, for the general.
const QUOTE_PETITION =
  'Monday, August 03, 2026 5 pm Filing Candidacy Petition & Certificate of Candidacy Deadline for general election petition candidate to file with SBE or the appropriate local board the Certificate of Candidacy and candidacy petition. 1st Monday in August. EL § 5-703(d) & (f)';
const QUOTE_WRITE_IN =
  'Thursday, October 15, 2026 5 pm Write-in Candidate Deadline for write-in candidates to file a Certificate of Candidacy. Only filed write-in candidates will have their votes reported on the official canvass.';
const OFFICES: readonly (readonly [string, Office])[] = STATE_OFFICES;

export const fixture: RulesFixture = {
  state: 'MD',
  source: {
    title: '2026 Gubernatorial Election Calendar',
    url: 'https://elections.maryland.gov/elections/2026/2026_Election_Calendar.pdf',
    retrievedOn: '2026-12-07',
    sha256: '8319b01f12e0c257210bbfde622e209beea4a9e3ce145e6433c3040ec9237ae0',
  },
  contests: [],
  cases: [
    ...generalCases(2026, '2026-11-03', OFFICES, 'independent', {
      track: 'independent',
      closesOn: '2026-08-03',
      closesTime: '17:00',
      petitionDue: '2026-08-03',
    }, QUOTE_PETITION),
    ...generalCases(2026, '2026-11-03', OFFICES, 'write-in', {
      track: 'write_in',
      closesOn: '2026-10-15',
      closesTime: '17:00',
    }, QUOTE_WRITE_IN),
  ],
};
