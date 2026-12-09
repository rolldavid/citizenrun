// The November 5, 2024 general election: an independent candidate's declaration in the March
// period (NRS 293.200(11)) as the Secretary of State's 2024 Campaign Guide publishes it.
import type { RulesFixture } from '../../../types.ts';
import { QUOTE_2024 } from './2024-primary.fixtures.ts';
import { GUIDE_2024 } from './calendars.ts';
import { legislatorsOf } from './offices.ts';

const GENERAL = { date: '2024-11-05', kind: 'general', party: null } as const;

export const fixture: RulesFixture = {
  state: 'NV',
  source: GUIDE_2024,
  contests: [],
  cases: legislatorsOf(2024).map(([name, office]) => ({
    id: `nv-2024-general-${name}-independent`,
    office,
    contest: GENERAL,
    expect: [
      {
        track: 'independent',
        opensOn: '2024-03-04',
        closesOn: '2024-03-15',
        closesTime: '17:00',
      },
    ],
    quote: QUOTE_2024,
  })),
};
