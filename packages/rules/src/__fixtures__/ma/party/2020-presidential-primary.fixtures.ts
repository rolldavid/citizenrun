// The ward and town committees at the March 3, 2020 presidential primary, from the Secretary of
// the Commonwealth's 2020 calendar for ward and town committees.
import type { RulesFixture } from '../../../types.ts';
import { WARD_TOWN_COMMITTEE_MEMBER } from './offices.ts';

const PRIMARY = 'PRESIDENTIAL PRIMARY Tuesday, March 3, 2020';
const REGISTRARS =
  '5:00 p.m. last day and hour to submit nomination papers to local registrars of voters and election commissioners for certification of signatures. (Registrars must sign both sides of the nomination papers.) Friday, November 8, 2019';
const SECRETARY =
  '5:00 p.m. last day and hour to file papers with the Office of the Secretary of the Commonwealth, Elections Division. Tuesday, November 19, 2019';

export const fixture: RulesFixture = {
  state: 'MA',
  source: {
    title:
      'Secretary of the Commonwealth, Election 2020 Ward and Town Committees (updated 1/10/19), as the Office of Campaign and Political Finance publishes it',
    url: 'https://ocpf2.blob.core.windows.net/website-content/Ward_and_Town_Committee_brochure_2020.pdf',
    retrievedOn: '2026-12-07',
    sha256: 'f6f80b7dee87594066bed84f0ac5cc432f86c29251b9c116254156826984f1e9',
  },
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
