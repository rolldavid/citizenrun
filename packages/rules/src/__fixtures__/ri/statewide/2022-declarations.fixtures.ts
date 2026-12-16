// The 2022 declaration of candidacy period of the statewide family's offices, as the Department of
// State's press release of June 2022 on the state portal states it (PIPE-rules-fixtures): one
// declaration for a party primary or as an independent candidate in the general election.
import type { RulesFixture } from '../../../types.ts';
import { ALL_OFFICES, partyOf } from './offices.ts';

export const DECLARATIONS_2022: RulesFixture['source'] = {
  title:
    "Rhode Island Department of State, Secretary Gorbea Reminds Candidates of Next Week's Declaration of Candidacy Filing Period (press release, 2022)",
  url: 'https://www.ri.gov/press/view/43832',
  retrievedOn: '2026-12-16',
  sha256: 'da2c2d7a8a4296a429cb5aa9ad078605a4dbc748dbca10ebeb4bd624d17c069e',
};

const QUOTE =
  'Candidates may file the required form on June 27th, 28th, and 29th. … All Declaration of Candidacy forms must be received by 4:00 p.m. on Wednesday, June 29th.';

export const fixture: RulesFixture = {
  state: 'RI',
  source: DECLARATIONS_2022,
  contests: [],
  cases: ALL_OFFICES.flatMap((office, index) => [
    {
      id: `ri-statewide-2022-primary-declaration-${office.templateKey}`,
      office,
      contest: { date: '2022-09-13', kind: 'primary' as const, party: partyOf(index) },
      expect: [
        {
          track: 'party_primary' as const,
          opensOn: '2022-06-27',
          closesOn: '2022-06-29',
          closesTime: '16:00',
        },
      ],
      quote: QUOTE,
    },
    {
      id: `ri-statewide-2022-general-declaration-${office.templateKey}`,
      office,
      contest: { date: '2022-11-08', kind: 'general' as const, party: null },
      expect: [
        {
          track: 'independent' as const,
          opensOn: '2022-06-27',
          closesOn: '2022-06-29',
          closesTime: '16:00',
        },
      ],
      quote: QUOTE,
    },
  ]),
};
