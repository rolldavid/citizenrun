// Missouri Secretary of State: 2025 Missouri Election Calendar: the general municipal election day and its candidate filing dates.
import type { RulesFixture } from '../../../types.ts';
import { MUNICIPAL_OFFICES as O } from './offices.ts';

const APRIL = 'April 8, 2025 General Municipal Election Day March 12, 2025 December 10, 2024 December 31, 2024';

export const fixture: RulesFixture = {
  state: 'MO',
  source: {
    title: 'Missouri Secretary of State: 2025 Missouri Election Calendar',
    url: 'https://www.sos.mo.gov/elections/calendar/2025cal',
    retrievedOn: '2026-12-07',
    sha256: 'd56577f08c784c683c872d619ff88e7001fa7faa2a37d9c5cbe5b99b9f98225d',
  },
  contests: [
    { id: 'mo-2025-contests-village-board-of-trustees', office: O.villageBoard, year: 2025, expect: [{ date: '2025-04-08', kind: 'general', party: null }], quote: APRIL },
    { id: 'mo-2025-contests-city-council', office: O.cityCouncil, year: 2025, expect: [{ date: '2025-04-08', kind: 'general', party: null }], quote: APRIL },
    { id: 'mo-2025-contests-township-trustee', office: O.townshipTrustee, year: 2025, expect: [{ date: '2025-04-08', kind: 'general', party: null }], quote: APRIL },
    { id: 'mo-2025-contests-township-board', office: O.townshipBoard, year: 2025, expect: [{ date: '2025-04-08', kind: 'general', party: null }], quote: APRIL },
  ],
  cases: [
    { id: 'mo-2025-nonpartisan-village-board-of-trustees', office: O.villageBoard, contest: { date: '2025-04-08', kind: 'general', party: null }, expect: [{ track: 'nonpartisan', opensOn: '2024-12-10', closesOn: '2024-12-31' }], quote: APRIL },
    { id: 'mo-2025-nonpartisan-city-council', office: O.cityCouncil, contest: { date: '2025-04-08', kind: 'general', party: null }, expect: [{ track: 'nonpartisan', opensOn: '2024-12-10', closesOn: '2024-12-31' }], quote: APRIL },
    { id: 'mo-2025-nonpartisan-township-trustee', office: O.townshipTrustee, contest: { date: '2025-04-08', kind: 'general', party: null }, expect: [{ track: 'nonpartisan', opensOn: '2024-12-10', closesOn: '2024-12-31' }], quote: APRIL },
    { id: 'mo-2025-nonpartisan-township-board', office: O.townshipBoard, contest: { date: '2025-04-08', kind: 'general', party: null }, expect: [{ track: 'nonpartisan', opensOn: '2024-12-10', closesOn: '2024-12-31' }], quote: APRIL },
  ],
};
