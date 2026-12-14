// The filer cases of one published calendar: for each office of the fragment, the declaration of
// candidacy for its party primary and the independent candidate's petition for its general
// election, each with the calendar's own words for its date.
import type { RulesFixture } from '../../../types.ts';
import { FRAGMENT_OFFICES } from './offices.ts';

type FixtureCase = RulesFixture['cases'][number];

export type CalendarYear = {
  readonly year: number;
  readonly primary: string;
  readonly general: string;
  /** The last day to file the declaration of candidacy (§ 17-13-5(a)), by 5 p.m. */
  readonly declaration: string;
  readonly declarationQuote: string;
  /** The last day to file an independent candidate's petition (§ 17-9-3(a)(3)), by 5 p.m. */
  readonly petition: string;
  readonly petitionQuote: string;
};

export function filerCases(calendar: CalendarYear): readonly FixtureCase[] {
  return FRAGMENT_OFFICES.flatMap((office): FixtureCase[] => {
    const id = `al-${String(calendar.year)}-${office.templateKey}`;
    return [
      {
        id: `${id}-party-primary`,
        office,
        contest: { date: calendar.primary, kind: 'primary', party: 'republican' },
        expect: [{ track: 'party_primary', closesOn: calendar.declaration, closesTime: '17:00' }],
        quote: calendar.declarationQuote,
      },
      {
        id: `${id}-independent`,
        office,
        contest: { date: calendar.general, kind: 'general', party: null },
        expect: [{ track: 'independent', closesOn: calendar.petition, closesTime: '17:00' }],
        quote: calendar.petitionQuote,
      },
    ];
  });
}
