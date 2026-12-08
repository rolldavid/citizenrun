// Missouri Secretary of State: 2024 Missouri Election Calendar: the general municipal election day and its candidate filing dates.
import type { RulesFixture } from '../../../types.ts';
import { MUNICIPAL_OFFICES as O } from './offices.ts';

const APRIL = 'April 2, 2024 General Municipal Election Day March 6, 2024 December 5, 2023 December 26, 2023';

export const fixture: RulesFixture = {
  state: 'MO',
  source: {
    title: 'Missouri Secretary of State: 2024 Missouri Election Calendar',
    url: 'https://www.sos.mo.gov/elections/calendar/2024cal',
    retrievedOn: '2026-12-07',
    sha256: '3a0a8e7ef7282ff6621fa8ea28b948f2d18f78204968c189f4732decf4ce4c11',
  },
  contests: [
    { id: 'mo-2024-contests-village-board-of-trustees', office: O.villageBoard, year: 2024, expect: [{ date: '2024-04-02', kind: 'general', party: null }], quote: APRIL },
    { id: 'mo-2024-contests-city-council', office: O.cityCouncil, year: 2024, expect: [{ date: '2024-04-02', kind: 'general', party: null }], quote: APRIL },
  ],
  cases: [
    { id: 'mo-2024-nonpartisan-village-board-of-trustees', office: O.villageBoard, contest: { date: '2024-04-02', kind: 'general', party: null }, expect: [{ track: 'nonpartisan', opensOn: '2023-12-05', closesOn: '2023-12-26' }], quote: APRIL },
    { id: 'mo-2024-nonpartisan-city-council', office: O.cityCouncil, contest: { date: '2024-04-02', kind: 'general', party: null }, expect: [{ track: 'nonpartisan', opensOn: '2023-12-05', closesOn: '2023-12-26' }], quote: APRIL },
  ],
};
