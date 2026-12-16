// The executive committees at the May 24, 2022 gubernatorial primary, from the Secretary of State's
// 2022 administrative calendar (revised June 3, 2022).
import type { RulesFixture } from '../../../types.ts';
import { ELMORE_STATE_MEMBER } from './offices.ts';

const PRIMARY = 'Alabama Statewide Primary Election - May 24, 2022';
const DECLARATION =
  'Candidates seeking nomination by a party primary must file declaration of candidacy with state party chairman (if seeking federal, state, circuit, district, or legislative office) or county party chairman (if seeking county office) no later than this day by 5 PM; 116 days before the election. [§ 17-13-5(a)] Friday, January 28, 2022';

export const fixture: RulesFixture = {
  state: 'AL',
  source: {
    title:
      'Alabama Secretary of State, Administrative Calendar, 2022 Statewide Election, revised June 3, 2022',
    url: 'https://www.sos.alabama.gov/sites/default/files/Admin%20Calendar%20-2022%20-%2020220603.pdf',
    retrievedOn: '2026-12-10',
    sha256: '012331a62624d8525ee5f3ce3e6287063faaa48edff6e120de71abafae46ff36',
  },
  contests: [
    {
      id: 'al-2022-executive-committee-contests',
      office: ELMORE_STATE_MEMBER,
      year: 2022,
      expect: [
        { date: '2022-05-24', kind: 'primary', party: 'democratic' },
        { date: '2022-05-24', kind: 'primary', party: 'republican' },
      ],
      quote: PRIMARY,
    },
  ],
  cases: [
    {
      id: 'al-2022-primary-state-committee-republican',
      office: ELMORE_STATE_MEMBER,
      contest: { date: '2022-05-24', kind: 'primary', party: 'republican' },
      expect: [{ track: 'party_primary', closesOn: '2022-01-28', closesTime: '17:00' }],
      quote: `${PRIMARY} … ${DECLARATION}`,
    },
  ],
};
