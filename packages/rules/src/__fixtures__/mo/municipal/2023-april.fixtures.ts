// Missouri Secretary of State: 2023 Missouri Election Calendar: the general municipal election day and its candidate filing dates.
import type { RulesFixture } from '../../../types.ts';
import { MUNICIPAL_OFFICES as O } from './offices.ts';

const APRIL = 'April 4, 2023 General Municipal Election Day March 8, 2023 December 6, 2022 December 27, 2022';

export const fixture: RulesFixture = {
  state: 'MO',
  source: {
    title: 'Missouri Secretary of State: 2023 Missouri Election Calendar',
    url: 'https://www.sos.mo.gov/elections/calendar/2023cal',
    retrievedOn: '2026-12-07',
    sha256: '42b6cebb0a876d81c9aa9ff10218560ee3fdb5b83448d3a8ee8e7f5bb93511d0',
  },
  contests: [
    { id: 'mo-2023-contests-village-board-of-trustees', office: O.villageBoard, year: 2023, expect: [{ date: '2023-04-04', kind: 'general', party: null }], quote: APRIL },
    { id: 'mo-2023-contests-city-council', office: O.cityCouncil, year: 2023, expect: [{ date: '2023-04-04', kind: 'general', party: null }], quote: APRIL },
    { id: 'mo-2023-contests-township-trustee', office: O.townshipTrustee, year: 2023, expect: [{ date: '2023-04-04', kind: 'general', party: null }], quote: APRIL },
    { id: 'mo-2023-contests-township-board', office: O.townshipBoard, year: 2023, expect: [{ date: '2023-04-04', kind: 'general', party: null }], quote: APRIL },
  ],
  cases: [
    { id: 'mo-2023-nonpartisan-village-board-of-trustees', office: O.villageBoard, contest: { date: '2023-04-04', kind: 'general', party: null }, expect: [{ track: 'nonpartisan', opensOn: '2022-12-06', closesOn: '2022-12-27' }], quote: APRIL },
    { id: 'mo-2023-nonpartisan-city-council', office: O.cityCouncil, contest: { date: '2023-04-04', kind: 'general', party: null }, expect: [{ track: 'nonpartisan', opensOn: '2022-12-06', closesOn: '2022-12-27' }], quote: APRIL },
    { id: 'mo-2023-nonpartisan-township-trustee', office: O.townshipTrustee, contest: { date: '2023-04-04', kind: 'general', party: null }, expect: [{ track: 'nonpartisan', opensOn: '2022-12-06', closesOn: '2022-12-27' }], quote: APRIL },
    { id: 'mo-2023-nonpartisan-township-board', office: O.townshipBoard, contest: { date: '2023-04-04', kind: 'general', party: null }, expect: [{ track: 'nonpartisan', opensOn: '2022-12-06', closesOn: '2022-12-27' }], quote: APRIL },
  ],
};
