// The November 8, 2022 general election: an independent candidate files a declaration of candidacy
// in the same March period as every other non-judicial candidate (NRS 293.200(11)), which the
// Secretary of State's 2022 Campaign Guide publishes.
import type { RulesFixture } from '../../../types.ts';
import { QUOTE_2022 } from './2022-primary.fixtures.ts';
import { GUIDE_2022 } from './calendars.ts';
import { EXECUTIVES, legislatorsOf } from './offices.ts';

const GENERAL = { date: '2022-11-08', kind: 'general', party: null } as const;

export const fixture: RulesFixture = {
  state: 'NV',
  source: GUIDE_2022,
  contests: [],
  cases: [...EXECUTIVES, ...legislatorsOf(2022)].map(([name, office]) => ({
    id: `nv-2022-general-${name}-independent`,
    office,
    contest: GENERAL,
    expect: [
      {
        track: 'independent',
        opensOn: '2022-03-07',
        closesOn: '2022-03-18',
        closesTime: '17:00',
      },
    ],
    quote: QUOTE_2022,
  })),
};
