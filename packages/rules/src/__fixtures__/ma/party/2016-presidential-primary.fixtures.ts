// The ward and town committees at the March 1, 2016 presidential primary, from the Secretary of
// the Commonwealth's 2016 calendar for ward and town committees.
import type { RulesFixture } from '../../../types.ts';
import { WARD_TOWN_COMMITTEE_MEMBER } from './offices.ts';

const PRIMARY = 'PRESIDENTIAL PRIMARY Tuesday, March 1, 2016';
const REGISTRARS =
  '5:00 p.m. last day and hour to submit nomination papers to local registrars of voters and election commissioners for certification of signatures. (Registrars must sign both sides of the nomination papers.) Friday, November 6, 2015';
const SECRETARY =
  '5:00 p.m. last day and hour to file papers with the Office of the Secretary of the Commonwealth, Elections Division. Tuesday, November 17, 2015';

export const fixture: RulesFixture = {
  state: 'MA',
  source: {
    title:
      'Secretary of the Commonwealth, Election 2016 Ward and Town Committees (updated 5/1/15), as the Town of East Longmeadow publishes it',
    url: 'https://www.eastlongmeadowma.gov/DocumentCenter/View/2576',
    retrievedOn: '2026-12-07',
    sha256: 'bc2a6ad3524eea33bd99df4fd43476f82c97f550500dc0ce62149d62fb7f93e2',
  },
  contests: [
    {
      id: 'ma-2016-ward-town-committee-contests',
      office: WARD_TOWN_COMMITTEE_MEMBER,
      year: 2016,
      expect: [{ date: '2016-03-01', kind: 'primary', party: null }],
      quote: `MASSACHUSETTS ELECTION CALENDAR WARD AND TOWN COMMITTEES 2016 PRESIDENTIAL PRIMARY … ${PRIMARY}`,
    },
  ],
  cases: [
    {
      id: 'ma-2016-presidential-primary-wardTownCommittee',
      office: WARD_TOWN_COMMITTEE_MEMBER,
      contest: { date: '2016-03-01', kind: 'primary', party: null },
      expect: [
        {
          track: 'party_primary',
          opensOn: null,
          petitionOpens: null,
          petitionDue: '2015-11-06',
          closesOn: '2015-11-17',
          closesTime: '17:00',
        },
      ],
      quote: `${REGISTRARS} … ${SECRETARY} … ${PRIMARY}`,
    },
  ],
};
