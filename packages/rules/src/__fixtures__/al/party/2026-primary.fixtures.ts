// The executive committees at the May 19, 2026 gubernatorial primary, from the Secretary of State's
// 2026 administrative calendar (revised December 29, 2025).
import type { RulesFixture } from '../../../types.ts';
import { ELMORE_COUNTY_MEMBER, MADISON_STATE_MEMBER } from './offices.ts';

const PRIMARY = 'Alabama Statewide Primary Election - May 19, 2026';
const DECLARATION =
  'Candidates seeking nomination by a party primary must file declaration of candidacy with state party chairman (if seeking federal, state, circuit, district, or legislative office) or county party chairman (if seeking county office) no later than this day by 5 PM; 116 days before the election. [§ 17-13-5(a)] Friday, January 23, 2026';

export const fixture: RulesFixture = {
  state: 'AL',
  source: {
    title:
      'Alabama Secretary of State, Administrative Calendar, 2026 Statewide Election, revised December 29, 2025',
    url: 'https://www.sos.alabama.gov/sites/default/files/election-2026/AdminCalendar%20-2026.pdf',
    retrievedOn: '2026-12-10',
    sha256: 'd76a84de83afdeb3046273fa615f3c3ccef9ba0445c56cc921df0b3f22cff3fa',
  },
  contests: [
    {
      id: 'al-2026-executive-committee-contests',
      office: ELMORE_COUNTY_MEMBER,
      year: 2026,
      expect: [
        { date: '2026-05-19', kind: 'primary', party: 'democratic' },
        { date: '2026-05-19', kind: 'primary', party: 'republican' },
      ],
      quote: PRIMARY,
    },
  ],
  cases: [
    {
      id: 'al-2026-primary-state-committee-democratic',
      office: MADISON_STATE_MEMBER,
      contest: { date: '2026-05-19', kind: 'primary', party: 'democratic' },
      expect: [{ track: 'party_primary', closesOn: '2026-01-23', closesTime: '17:00' }],
      quote: `${PRIMARY} … ${DECLARATION}`,
    },
    {
      id: 'al-2026-primary-county-committee-republican',
      office: ELMORE_COUNTY_MEMBER,
      contest: { date: '2026-05-19', kind: 'primary', party: 'republican' },
      expect: [{ track: 'party_primary', closesOn: '2026-01-23', closesTime: '17:00' }],
      quote: `${PRIMARY} … ${DECLARATION}`,
    },
  ],
};
