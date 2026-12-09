// Missouri Secretary of State: 2026 Missouri Election Calendar: the general municipal election day and its candidate filing dates.
import type { RulesFixture } from '../../../types.ts';
import { MUNICIPAL_OFFICES as O } from './offices.ts';

const APRIL = 'April 7, 2026 General Municipal Election Day March 11, 2026 December 9, 2025 December 30, 2025';

export const fixture: RulesFixture = {
  state: 'MO',
  source: {
    title: 'Missouri Secretary of State: 2026 Missouri Election Calendar',
    url: 'https://www.sos.mo.gov/elections/calendar/2026cal',
    retrievedOn: '2026-12-07',
    sha256: 'e79a772e966fb96cd34a1b5e555cfd1a75bd715ac207252ba1f148de81d7493c',
  },
  contests: [
    { id: 'mo-2026-contests-village-board-of-trustees', office: O.villageBoard, year: 2026, expect: [{ date: '2026-04-07', kind: 'general', party: null }], quote: APRIL },
    { id: 'mo-2026-contests-city-council', office: O.cityCouncil, year: 2026, expect: [{ date: '2026-04-07', kind: 'general', party: null }], quote: APRIL },
  ],
  cases: [
    { id: 'mo-2026-nonpartisan-village-board-of-trustees', office: O.villageBoard, contest: { date: '2026-04-07', kind: 'general', party: null }, expect: [{ track: 'nonpartisan', opensOn: '2025-12-09', closesOn: '2025-12-30' }], quote: APRIL },
    { id: 'mo-2026-nonpartisan-city-council', office: O.cityCouncil, contest: { date: '2026-04-07', kind: 'general', party: null }, expect: [{ track: 'nonpartisan', opensOn: '2025-12-09', closesOn: '2025-12-30' }], quote: APRIL },
  ],
};
