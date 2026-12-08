// Missouri Secretary of State: 2027 Missouri Election Calendar: the general municipal election day and its candidate filing dates.
import type { RulesFixture } from '../../../types.ts';
import { MUNICIPAL_OFFICES as O } from './offices.ts';

const APRIL = 'April 6, 2027 General Municipal Election Day March 10, 2027 December 15, 2026 January 5, 2027';
const CHARTER = 'March 2, 2027 (see local charter) Charter cities and charter counties ONLY';

export const fixture: RulesFixture = {
  state: 'MO',
  source: {
    title: 'Missouri Secretary of State: 2027 Missouri Election Calendar',
    url: 'https://www.sos.mo.gov/elections/calendar/2027cal',
    retrievedOn: '2026-12-07',
    sha256: '34e8e1e35454408ae30bd53dd525897757df8e3d448100597a3e7c409925c701',
  },
  contests: [
    { id: 'mo-2027-contests-village-board-of-trustees', office: O.villageBoard, year: 2027, expect: [{ date: '2027-04-06', kind: 'general', party: null }], quote: APRIL },
    { id: 'mo-2027-contests-city-council', office: O.cityCouncil, year: 2027, expect: [{ date: '2027-04-06', kind: 'general', party: null }], quote: APRIL },
    { id: 'mo-2027-contests-township-trustee', office: O.townshipTrustee, year: 2027, expect: [{ date: '2027-04-06', kind: 'general', party: null }], quote: APRIL },
    { id: 'mo-2027-contests-township-board', office: O.townshipBoard, year: 2027, expect: [{ date: '2027-04-06', kind: 'general', party: null }], quote: APRIL },
    { id: 'mo-2027-contests-st-louis-board-president', office: O.stLouisBoardPresident, year: 2027, expect: [{ date: '2027-03-02', kind: 'primary', party: null }, { date: '2027-04-06', kind: 'general', party: null }], quote: `${CHARTER} ${APRIL}` },
  ],
  cases: [
    { id: 'mo-2027-nonpartisan-village-board-of-trustees', office: O.villageBoard, contest: { date: '2027-04-06', kind: 'general', party: null }, expect: [{ track: 'nonpartisan', opensOn: '2026-12-15', closesOn: '2027-01-05' }], quote: APRIL },
    { id: 'mo-2027-nonpartisan-city-council', office: O.cityCouncil, contest: { date: '2027-04-06', kind: 'general', party: null }, expect: [{ track: 'nonpartisan', opensOn: '2026-12-15', closesOn: '2027-01-05' }], quote: APRIL },
    { id: 'mo-2027-nonpartisan-township-trustee', office: O.townshipTrustee, contest: { date: '2027-04-06', kind: 'general', party: null }, expect: [{ track: 'nonpartisan', opensOn: '2026-12-15', closesOn: '2027-01-05' }], quote: APRIL },
    { id: 'mo-2027-nonpartisan-township-board', office: O.townshipBoard, contest: { date: '2027-04-06', kind: 'general', party: null }, expect: [{ track: 'nonpartisan', opensOn: '2026-12-15', closesOn: '2027-01-05' }], quote: APRIL },
  ],
};
