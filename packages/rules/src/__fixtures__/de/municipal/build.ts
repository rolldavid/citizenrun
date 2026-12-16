// Builds one state election calendar's fixture for Wilmington's offices: the contests of the
// schedule, a party-primary case and a general-election case per office, each with the dates the
// calendar publishes and its words.
import type { FixtureTrackExpect, IsoDate, RulesFixture } from '../../../types.ts';
import { WILMINGTON_OFFICES, caseKey } from './offices.ts';

export type CalendarDates = {
  readonly id: string; // 'de-municipal-2024'
  readonly source: RulesFixture['source'];
  readonly year: number;
  readonly primary: IsoDate;
  readonly election: IsoDate;
  readonly filingCloses: IsoDate;
  readonly withdrawal: IsoDate;
  readonly unaffiliatedDue: IsoDate;
  /** Null where the calendar's printed day is not the statute's (the family record says why). */
  readonly writeInCloses: IsoDate | null;
  readonly datesQuote: string;
  readonly primaryQuote: string;
  readonly generalQuote: string;
};

export function calendarFixture(c: CalendarDates): RulesFixture {
  const [first] = WILMINGTON_OFFICES;
  if (first === undefined) {
    throw new RangeError(`${c.id}: no office`);
  }
  const writeIn: FixtureTrackExpect = {
    track: 'write_in',
    ...(c.writeInCloses === null ? {} : { closesOn: c.writeInCloses, closesTime: '16:30' }),
  };
  return {
    state: 'DE',
    source: c.source,
    contests: [
      {
        id: `${c.id}-contests`,
        office: first,
        year: c.year,
        expect: [
          { date: c.primary, kind: 'primary', party: 'democratic' },
          { date: c.primary, kind: 'primary', party: 'republican' },
          { date: c.election, kind: 'general', party: null },
        ],
        quote: c.datesQuote,
      },
    ],
    cases: WILMINGTON_OFFICES.flatMap((office) => [
      {
        id: `${c.id}-primary-${caseKey(office)}`,
        office,
        contest: { date: c.primary, kind: 'primary', party: 'democratic' },
        expect: [
          {
            track: 'party_primary',
            closesOn: c.filingCloses,
            closesTime: '12:00',
            withdrawalDeadline: c.withdrawal,
          },
        ],
        quote: c.primaryQuote,
      },
      {
        id: `${c.id}-general-${caseKey(office)}`,
        office,
        contest: { date: c.election, kind: 'general', party: null },
        expect: [
          { track: 'independent', closesOn: c.unaffiliatedDue, petitionDue: c.unaffiliatedDue },
          writeIn,
        ],
        quote: c.generalQuote,
      },
    ]),
  };
}
