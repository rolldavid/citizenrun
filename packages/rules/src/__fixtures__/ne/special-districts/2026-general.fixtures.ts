// The 2026 statewide general: the write-in affidavit is due the second Friday before the election.
import type { RulesFixture } from '../../../types.ts';
import { METROPOLITAN_UTILITIES_DIRECTOR } from './offices.ts';

const GENERAL_WRITE_IN =
  '23-Oct At 5 PM - last day for write-in candidate to file notarized affidavit and filing fee with the filing officer or to withdraw a previously filed write-in affidavit. §32-615';

export const fixture: RulesFixture = {
  state: 'NE',
  source: {
    title: 'Nebraska Secretary of State: 2026 Official Election Calendar',
    url: 'https://sos.nebraska.gov/sites/default/files/doc/elections/2026/2026_Election_Calendar.pdf',
    retrievedOn: '2026-12-04',
    sha256: 'eaed3cbc0ed98b22335afb280de9fd89f4ec66c2e8892a46c78add3b7ab11dba',
  },
  contests: [],
  cases: [
    {
      id: 'ne-2026-general-metropolitanUtilitiesDirectors',
      office: METROPOLITAN_UTILITIES_DIRECTOR,
      contest: { date: '2026-11-03', kind: 'general', party: null },
      expect: [{ track: 'write_in', closesOn: '2026-10-23' }],
      quote: GENERAL_WRITE_IN,
    },
  ],
};
