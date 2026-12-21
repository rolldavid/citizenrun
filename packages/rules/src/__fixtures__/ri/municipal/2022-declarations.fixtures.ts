// The 2022 declaration of candidacy period of the municipal family's offices, as the Department of
// State's press release of June 2022 on the state portal states it (PIPE-rules-fixtures): one
// declaration, with the local board, for a party primary, as an independent or for a nonpartisan
// office.
import type { RulesFixture } from '../../../types.ts';
import { DECLARATIONS_2022, DECLARATIONS_2022_QUOTE } from './calendars.ts';
import { NONPARTISAN_OFFICES, partisanOffices, partyOf } from './offices.ts';

const DECLARATION = { opensOn: '2022-06-27', closesOn: '2022-06-29', closesTime: '16:00' };

export const fixture: RulesFixture = {
  state: 'RI',
  source: DECLARATIONS_2022,
  contests: [],
  cases: [
    ...partisanOffices(2022).flatMap((office, index) => [
      {
        id: `ri-municipal-2022-primary-declaration-${office.templateKey}`,
        office,
        contest: { date: '2022-09-13', kind: 'primary' as const, party: partyOf(index) },
        expect: [{ track: 'party_primary' as const, ...DECLARATION }],
        quote: DECLARATIONS_2022_QUOTE,
      },
      {
        id: `ri-municipal-2022-general-declaration-${office.templateKey}`,
        office,
        contest: { date: '2022-11-08', kind: 'general' as const, party: null },
        expect: [{ track: 'independent' as const, ...DECLARATION }],
        quote: DECLARATIONS_2022_QUOTE,
      },
    ]),
    ...NONPARTISAN_OFFICES.map((office) => ({
      id: `ri-municipal-2022-nonpartisan-declaration-${office.templateKey}`,
      office,
      contest: { date: '2022-11-08', kind: 'general' as const, party: null },
      expect: [{ track: 'nonpartisan' as const, ...DECLARATION }],
      quote: DECLARATIONS_2022_QUOTE,
    })),
  ],
};
