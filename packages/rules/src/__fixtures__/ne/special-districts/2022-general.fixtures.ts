// The 2022 statewide general: the write-in affidavit is due the second Friday before the election.
import type { RulesFixture } from '../../../types.ts';
import { METROPOLITAN_UTILITIES_DIRECTOR } from './offices.ts';

const GENERAL_WRITE_IN =
  '28-Oct Last day for write-in candidate to file notarized affidavit and filing fee with the filing officer. §32-615';

export const fixture: RulesFixture = {
  state: 'NE',
  source: {
    title: 'Nebraska Secretary of State: 2022 Election Calendar',
    url: 'https://sos.nebraska.gov/sites/sos.nebraska.gov/files/doc/elections/2022/2022_Election_Calendar.pdf',
    retrievedOn: '2026-12-04',
    sha256: 'cbcc375c3cc7cbeef89247cf90b6ee58116e500692ef3ef936eba393f2b946d6',
  },
  contests: [],
  cases: [
    {
      id: 'ne-2022-general-metropolitanUtilitiesDirectors',
      office: METROPOLITAN_UTILITIES_DIRECTOR,
      contest: { date: '2022-11-08', kind: 'general', party: null },
      expect: [{ track: 'write_in', closesOn: '2022-10-28' }],
      quote: GENERAL_WRITE_IN,
    },
  ],
};
