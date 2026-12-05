// The May 10, 2022 statewide primary's write-in deadline: the second Friday before the election,
// April 29, was Arbor Day, a holiday of 25-2221 that the federal list lacks, so the published day
// is Monday, May 2. The family test runs on the federal list and leaves this case to the state test.
import type { RulesFixture } from '../../../types.ts';
import { HOSPITAL_DISTRICT_DIRECTOR } from './offices.ts';

const WRITE_IN =
  '2-May Last day for write-in candidate to file notarized affidavit and filing fee with the filing officer. §32-615';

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
      id: 'ne-2022-primary-write-in-hospitalDistrictDirectors',
      office: HOSPITAL_DISTRICT_DIRECTOR,
      contest: { date: '2022-05-10', kind: 'general', party: null },
      expect: [{ track: 'write_in', closesOn: '2022-05-02' }],
      quote: WRITE_IN,
    },
  ],
};
