// The executive committees at the June 5, 2018 gubernatorial primary, from the Secretary of
// State's 2018 administrative calendar.
import type { RulesFixture } from '../../../types.ts';
import { MADISON_COUNTY_MEMBER } from './offices.ts';

const PRIMARY = 'Alabama Statewide Primary Election - June 5, 2018';
const DECLARATION =
  'Candidates seeking nomination by a party primary must file declaration of candidacy with state party chairman (if seeking federal, state, circuit, district, or legislative office) or county party chairman (if seeking county office) no later than this day by 5:00 PM; 116 days before the election. [17-13-5(a)]. Friday, February 9, 2018';

export const fixture: RulesFixture = {
  state: 'AL',
  source: {
    title: 'Alabama Secretary of State, Administrative Calendar, 2018 Statewide Election',
    url: 'https://www.sos.alabama.gov/sites/default/files/voter-pdfs/2018/2018AdministrativeCalendar.pdf',
    retrievedOn: '2026-12-10',
    sha256: 'dbca6918974ad5b9d7fed614d954164a580e39bc50ede9d2b773133a4160e485',
  },
  contests: [
    {
      id: 'al-2018-executive-committee-contests',
      office: MADISON_COUNTY_MEMBER,
      year: 2018,
      expect: [
        { date: '2018-06-05', kind: 'primary', party: 'democratic' },
        { date: '2018-06-05', kind: 'primary', party: 'republican' },
      ],
      quote: PRIMARY,
    },
  ],
  cases: [
    {
      id: 'al-2018-primary-county-committee-democratic',
      office: MADISON_COUNTY_MEMBER,
      contest: { date: '2018-06-05', kind: 'primary', party: 'democratic' },
      expect: [{ track: 'party_primary', closesOn: '2018-02-09', closesTime: '17:00' }],
      quote: `${PRIMARY} … ${DECLARATION}`,
    },
  ],
};
