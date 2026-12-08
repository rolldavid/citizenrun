// Missouri Secretary of State: 2022 Missouri Election Calendar: the general municipal election day and its candidate filing dates.
import type { RulesFixture } from '../../../types.ts';
import { MUNICIPAL_OFFICES as O } from './offices.ts';

const APRIL = 'April 5, 2022 General Municipal Election Day March 9, 2022 December 7, 2021 December 28, 2021';

export const fixture: RulesFixture = {
  state: 'MO',
  source: {
    title: 'Missouri Secretary of State: 2022 Missouri Election Calendar',
    url: 'https://www.sos.mo.gov/elections/calendar/2022cal',
    retrievedOn: '2026-12-07',
    sha256: 'd15c1f033c78e902859b6a0b48aa98383e95706ba9a796ef6fe781acb39ef11e',
  },
  contests: [
    { id: 'mo-2022-contests-village-board-of-trustees', office: O.villageBoard, year: 2022, expect: [{ date: '2022-04-05', kind: 'general', party: null }], quote: APRIL },
    { id: 'mo-2022-contests-city-council', office: O.cityCouncil, year: 2022, expect: [{ date: '2022-04-05', kind: 'general', party: null }], quote: APRIL },
  ],
  cases: [
    { id: 'mo-2022-nonpartisan-village-board-of-trustees', office: O.villageBoard, contest: { date: '2022-04-05', kind: 'general', party: null }, expect: [{ track: 'nonpartisan', opensOn: '2021-12-07', closesOn: '2021-12-28' }], quote: APRIL },
    { id: 'mo-2022-nonpartisan-city-council', office: O.cityCouncil, contest: { date: '2022-04-05', kind: 'general', party: null }, expect: [{ track: 'nonpartisan', opensOn: '2021-12-07', closesOn: '2021-12-28' }], quote: APRIL },
  ],
};
