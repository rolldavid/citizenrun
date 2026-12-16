// The 2022 nomination papers' due day of the municipal family's offices, as the Department of
// State's press release of 14 July 2022 on the state portal states it (PIPE-rules-fixtures): every
// declared candidate's papers, filed with the local boards of canvassers.
import type { RulesFixture } from '../../../types.ts';
import { PAPERS_2022, PAPERS_2022_QUOTE } from './calendars.ts';
import { NONPARTISAN_OFFICES, partisanOffices, partyOf } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'RI',
  source: PAPERS_2022,
  contests: [],
  cases: [
    ...partisanOffices(2022).flatMap((office, index) => [
      {
        id: `ri-municipal-2022-primary-papers-${office.templateKey}`,
        office,
        contest: { date: '2022-09-13', kind: 'primary' as const, party: partyOf(index + 1) },
        expect: [{ track: 'party_primary' as const, petitionDue: '2022-07-15' }],
        quote: PAPERS_2022_QUOTE,
      },
      {
        id: `ri-municipal-2022-general-papers-${office.templateKey}`,
        office,
        contest: { date: '2022-11-08', kind: 'general' as const, party: null },
        expect: [{ track: 'independent' as const, petitionDue: '2022-07-15' }],
        quote: PAPERS_2022_QUOTE,
      },
    ]),
    ...NONPARTISAN_OFFICES.map((office) => ({
      id: `ri-municipal-2022-nonpartisan-papers-${office.templateKey}`,
      office,
      contest: { date: '2022-11-08', kind: 'general' as const, party: null },
      expect: [{ track: 'nonpartisan' as const, petitionDue: '2022-07-15' }],
      quote: PAPERS_2022_QUOTE,
    })),
  ],
};
