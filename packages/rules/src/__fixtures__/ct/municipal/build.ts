// Builds one calendar's fixture: the contests of the first office's schedule, a party-primary case
// and a general-election case per office, each with the dates the calendar publishes and its words.
import type { FixtureTrackExpect, IsoDate, RulesFixture } from '../../../types.ts';
import { caseKey } from './offices.ts';
import type { FixtureOffice } from './offices.ts';

export type CalendarDates = {
  readonly id: string; // 'ct-municipal-2025-november'
  readonly source: RulesFixture['source'];
  readonly year: number;
  readonly offices: readonly FixtureOffice[];
  readonly primary: IsoDate;
  readonly election: IsoDate;
  readonly primaryPetitionDue: IsoDate;
  readonly nominatingPetitionDue: IsoDate;
  /** Null where the calendar prints no first day. */
  readonly writeInOpens: IsoDate | null;
  /** Null where the calendar's printed day is not the statute's (the record says why). */
  readonly writeInCloses: IsoDate | null;
  readonly datesQuote: string;
  readonly primaryQuote: string;
  readonly generalQuote: string;
};

export function calendarFixture(c: CalendarDates): RulesFixture {
  const [first] = c.offices;
  if (first === undefined) {
    throw new RangeError(`${c.id}: no office`);
  }
  const writeIn: FixtureTrackExpect = {
    track: 'write_in',
    ...(c.writeInOpens === null ? {} : { opensOn: c.writeInOpens }),
    ...(c.writeInCloses === null ? {} : { closesOn: c.writeInCloses, closesTime: '16:00' }),
  };
  return {
    state: 'CT',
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
    cases: c.offices.flatMap((office) => [
      {
        id: `${c.id}-primary-${caseKey(office)}`,
        office,
        contest: { date: c.primary, kind: 'primary', party: 'democratic' },
        expect: [
          {
            track: 'party_primary',
            closesOn: c.primaryPetitionDue,
            petitionDue: c.primaryPetitionDue,
            closesTime: '16:00',
          },
        ],
        quote: c.primaryQuote,
      },
      {
        id: `${c.id}-general-${caseKey(office)}`,
        office,
        contest: { date: c.election, kind: 'general', party: null },
        expect: [
          {
            track: 'independent',
            closesOn: c.nominatingPetitionDue,
            petitionDue: c.nominatingPetitionDue,
            closesTime: '16:00',
          },
          writeIn,
        ],
        quote: c.generalQuote,
      },
    ]),
  };
}
