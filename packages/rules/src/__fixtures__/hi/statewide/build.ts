// Builders the Hawaii statewide fixtures share: each fixture states its own dates, parties and
// quotes; these only shape them. Not a fixture file; the fixtures import it.
import type { ContestRef, IsoDate, RulesFixture } from '../../../types.ts';
import type { FixtureOffice } from './offices.ts';

type Contest = RulesFixture['contests'][number];
type Case = RulesFixture['cases'][number];

/** One primary per party on `primary` and the general on `general`. */
export function partisanContest(
  id: string,
  office: FixtureOffice,
  year: number,
  dates: {
    readonly primary: IsoDate;
    readonly general: IsoDate;
    readonly parties: readonly string[];
  },
  quote: string,
): Contest {
  return {
    id,
    office,
    year,
    expect: [
      ...dates.parties.map((party): ContestRef => ({
        date: dates.primary,
        kind: 'primary',
        party,
      })),
      { date: dates.general, kind: 'general', party: null },
    ],
    quote,
  };
}

/** A trustee's nonpartisan primary and the general. */
export function nonpartisanContest(
  id: string,
  office: FixtureOffice,
  year: number,
  dates: { readonly primary: IsoDate; readonly general: IsoDate },
  quote: string,
): Contest {
  return {
    id,
    office,
    year,
    expect: [
      { date: dates.primary, kind: 'primary', party: null },
      { date: dates.general, kind: 'general', party: null },
    ],
    quote,
  };
}

/** The nomination paper of `track`, due on `closesOn` at 4:30 p.m., for one contest. */
export function paperCase(
  id: string,
  office: FixtureOffice,
  contest: ContestRef,
  track: 'party_primary' | 'independent' | 'nonpartisan',
  closesOn: IsoDate,
  quote: string,
): Case {
  return {
    id,
    office,
    contest,
    expect: [{ track, closesOn, closesTime: '16:30' }],
    quote,
  };
}
