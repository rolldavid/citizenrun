// The ward and town committees at the March 3, 2020 presidential primary, from the Secretary of
// the Commonwealth's 2020 calendar for ward and town committees.
import type { RulesFixture } from '../../../types.ts';
import { CALENDAR_2020, WARD_TOWN_COMMITTEE_MEMBER } from './offices.ts';

const PRIMARY = 'PRESIDENTIAL PRIMARY Tuesday, March 3, 2020';
const REGISTRARS =
  '5:00 p.m. last day and hour to submit nomination papers to local registrars of voters and election commissioners for certification of signatures. (Registrars must sign both sides of the nomination papers.) Friday, November 8, 2019';
const SECRETARY =
  '5:00 p.m. last day and hour to file papers with the Office of the Secretary of the Commonwealth, Elections Division. Tuesday, November 19, 2019';

export const fixture: RulesFixture = {
  state: 'MA',
  source: CALENDAR_2020,
  contests: [
    {
      id: 'ma-2020-ward-town-committee-contests',
      office: WARD_TOWN_COMMITTEE_MEMBER,
      year: 2020,
      expect: [{ date: '2020-03-03', kind: 'primary', party: null }],
      quote: `MASSACHUSETTS ELECTION CALENDAR WARD AND TOWN COMMITTEES 2020 PRESIDENTIAL PRIMARY … ${PRIMARY}`,
    },
  ],
  cases: [
    {
      id: 'ma-2020-presidential-primary-wardTownCommittee',
      office: WARD_TOWN_COMMITTEE_MEMBER,
      contest: { date: '2020-03-03', kind: 'primary', party: null },
      expect: [
        {
          track: 'party_primary',
          opensOn: null,
          petitionOpens: null,
          petitionDue: '2019-11-08',
          closesOn: '2019-11-19',
          closesTime: '17:00',
        },
      ],
      quote: `${REGISTRARS} … ${SECRETARY} … ${PRIMARY}`,
    },
  ],
};
