// The 2024 statewide general: the write-in affidavit is due the second Friday before the election.
import type { RulesFixture } from '../../../types.ts';
import { METROPOLITAN_UTILITIES_DIRECTOR } from './offices.ts';

const GENERAL_WRITE_IN =
  '25-Oct At 5 PM - last day for write-in candidate to file notarized affidavit and filing fee with the filing officer. §32-615';

export const fixture: RulesFixture = {
  state: 'NE',
  source: {
    title: 'Nebraska Secretary of State: 2024 Official Election Calendar',
    url: 'https://sos.nebraska.gov/sites/default/files/doc/elections/2024/2024%20Election%20Calendar.pdf',
    retrievedOn: '2026-12-04',
    sha256: '85bbbd02faca66d12c536ef80968b8d29488f7e970a9a0a6b24e29549fbee79a',
  },
  contests: [],
  cases: [
    {
      id: 'ne-2024-general-metropolitanUtilitiesDirectors',
      office: METROPOLITAN_UTILITIES_DIRECTOR,
      contest: { date: '2024-11-05', kind: 'general', party: null },
      expect: [{ track: 'write_in', closesOn: '2024-10-25' }],
      quote: GENERAL_WRITE_IN,
    },
  ],
};
