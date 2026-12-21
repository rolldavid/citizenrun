// One town committee primary as a state election calendar publishes it: the primary day and the
// last day to file a primary petition with the registrars, at 4:00 p.m.
import type { IsoDate, RulesFixture } from '../../../types.ts';
import { TOWN_COMMITTEE_MEMBER } from './offices.ts';

export function townCommitteeFixture(input: {
  readonly year: number;
  readonly source: RulesFixture['source'];
  readonly primary: IsoDate;
  readonly petitionDue: IsoDate;
  readonly datesQuote: string;
  readonly filingQuote: string;
}): RulesFixture {
  const contest = { date: input.primary, kind: 'primary', party: null } as const;
  return {
    state: 'CT',
    source: input.source,
    contests: [
      {
        id: `ct-party-${String(input.year)}-town-committee-contests`,
        office: TOWN_COMMITTEE_MEMBER,
        year: input.year,
        expect: [contest],
        quote: input.datesQuote,
      },
    ],
    cases: [
      {
        id: `ct-party-${String(input.year)}-town-committee-primary`,
        office: TOWN_COMMITTEE_MEMBER,
        contest,
        expect: [
          {
            track: 'party_primary',
            opensOn: null,
            petitionOpens: null,
            petitionDue: input.petitionDue,
            closesOn: input.petitionDue,
            closesTime: '16:00',
          },
        ],
        quote: `${input.datesQuote} … ${input.filingQuote}`,
      },
    ],
  };
}
