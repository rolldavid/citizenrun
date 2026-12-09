// One State Election Commission election calendar as a fixture of the statewide family: every date
// is copied by hand from the calendar named in each fixture file, never computed.
import type { ContestRef, IsoDate, RulesFixture } from '../../../types.ts';
import { LIEUTENANT_GOVERNOR } from './offices.ts';

type Office = RulesFixture['cases'][number]['office'];

export type CalendarInput = {
  readonly year: number;
  readonly source: RulesFixture['source'];
  /** The calendar's dates: the primaries, the primary runoffs, the general and the papers. */
  readonly dates: {
    readonly primary: IsoDate;
    readonly runoff: IsoDate;
    readonly general: IsoDate;
    readonly opensOn: IsoDate;
    readonly closesOn: IsoDate;
    readonly petitionDue: IsoDate;
  };
  /** The calendar's own words for those dates. */
  readonly quotes: {
    readonly contests: string;
    readonly filing: string;
    readonly petition: string;
  };
  /** The Governor is on this year's calendar, so the Lieutenant Governor is elected with him. */
  readonly governorYear: boolean;
  /** The offices the calendar opens filing for this year. */
  readonly up: readonly Office[];
  /** Offices of the family the calendar does not elect this year. */
  readonly notUp: readonly Office[];
};

const PARTIES = ['democratic', 'republican'] as const;
const NOON = '12:00';

export function calendarFixture(input: CalendarInput): RulesFixture {
  const { year, dates, quotes } = input;
  const primaries = PARTIES.map((party): ContestRef => ({ date: dates.primary, kind: 'primary', party }));
  const runoffs = PARTIES.map(
    (party): ContestRef => ({ date: dates.runoff, kind: 'primary_runoff', party }),
  );
  const republicanPrimary: ContestRef = { date: dates.primary, kind: 'primary', party: 'republican' };
  const general: ContestRef = { date: dates.general, kind: 'general', party: null };
  const id = (office: Office, what: string) => `sc-${String(year)}-${office.templateKey}-${what}`;
  return {
    state: 'SC',
    source: input.source,
    contests: [
      ...input.up.map((office) => ({
        id: id(office, 'contests'),
        office,
        year,
        expect: [...primaries, ...runoffs, general],
        quote: quotes.contests,
      })),
      ...input.notUp.map((office) => ({
        id: id(office, 'contests'),
        office,
        year,
        expect: [],
        quote: quotes.filing,
      })),
      {
        id: id(LIEUTENANT_GOVERNOR, 'contests'),
        office: LIEUTENANT_GOVERNOR,
        year,
        expect: input.governorYear ? [general] : [],
        quote: input.governorYear ? quotes.contests : quotes.filing,
      },
    ],
    cases: input.up.flatMap((office) => [
      {
        id: id(office, 'primary'),
        office,
        contest: republicanPrimary,
        expect: [
          {
            track: 'party_primary',
            opensOn: dates.opensOn,
            closesOn: dates.closesOn,
            closesTime: NOON,
          },
        ],
        quote: quotes.filing,
      },
      {
        id: id(office, 'independent'),
        office,
        contest: general,
        expect: [
          {
            track: 'independent',
            closesOn: dates.petitionDue,
            petitionDue: dates.petitionDue,
            closesTime: NOON,
          },
        ],
        quote: quotes.petition,
      },
    ]),
  };
}
