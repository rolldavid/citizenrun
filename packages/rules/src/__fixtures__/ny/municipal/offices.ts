// The offices the municipal family's fixtures run its part on, with every OfficeRef key the part
// reads, and the builders of a political calendar's contests and cases: town officers, New York
// City's offices and village officers, one of each office type of the family.
import type { ContestRef, RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];
type Case = RulesFixture['cases'][number];
type Contest = RulesFixture['contests'][number];

function office(
  templateKey: string,
  officeTypeId: string,
  jurisdictionKind: 'city' | 'township',
  schedule: string,
  trackSet: string,
  termYears: number,
): FixtureOffice {
  return {
    templateKey,
    officeTypeId,
    jurisdictionKind,
    schedule,
    trackSet,
    termYears,
    staggerGroup: null,
    // The dated village calendars cover every village in scope, without one named place.
    districtKey: null,
    countyGeoid: null,
    partisan: true,
    payAnnualCents: null,
    population: null,
  };
}

export const OFFICES = {
  townSupervisor: office(
    'town-supervisor',
    'township-board',
    'township',
    'ny_muni_town',
    'ny_muni_partisan',
    2,
  ),
  townClerk: office('town-clerk', 'township-officer', 'township', 'ny_muni_town', 'ny_muni_partisan', 2),
  nycMayor: office('nyc-mayor', 'mayor', 'city', 'ny_muni_nyc', 'ny_muni_partisan', 4),
  nycComptroller: office('nyc-comptroller', 'city-officer', 'city', 'ny_muni_nyc', 'ny_muni_partisan', 4),
  nycCouncil: office('nyc-council', 'city-council', 'city', 'ny_muni_nyc', 'ny_muni_partisan', 4),
  villageMayor: office('village-mayor', 'mayor', 'city', 'ny_muni_village', 'ny_muni_village', 2),
  villageTrustees: office(
    'village-trustees',
    'city-council',
    'city',
    'ny_muni_village',
    'ny_muni_village',
    2,
  ),
} as const;

export type OfficeName = keyof typeof OFFICES;

/** The parties that nominate at the primary, in the module's order. */
const PARTIES = ['democratic', 'republican', 'conservative', 'working_families'] as const;

/** The dates one year's political calendar publishes for the primary and the general election. */
export type PoliticalDates = {
  readonly primary: string;
  readonly general: string;
  readonly designatingSigning: string;
  readonly designatingOpens: string;
  readonly designatingCloses: string;
  readonly otbSigning: string;
  readonly otbCloses: string;
  readonly independentSigning: string;
  readonly independentOpens: string;
  readonly independentCloses: string;
};

/** The quotes of those dates, each the calendar's own text. */
export type PoliticalQuotes = {
  readonly elections: string;
  readonly designating: string;
  readonly otb: string;
  readonly independent: string;
};

/**
 * Each party's primary, then the general election: an office elected in the calendar's year. `tag`
 * keeps the ids of two calendars of one year apart.
 */
export function partisanContests(
  year: number,
  dates: PoliticalDates,
  quote: string,
  names: readonly OfficeName[],
  tag = 'muni',
): Contest[] {
  return names.map((name) => ({
    id: `ny-${String(year)}-${tag}-elections-${name}`,
    office: OFFICES[name],
    year,
    expect: [
      ...PARTIES.map((party) => ({ date: dates.primary, kind: 'primary' as const, party })),
      { date: dates.general, kind: 'general' as const, party: null },
    ],
    quote,
  }));
}

/**
 * The year's cases for the named offices: the designating petition and the opportunity to ballot
 * petition at a party's primary, and the independent petition at the general election.
 */
export function partisanCases(
  year: number,
  dates: PoliticalDates,
  quotes: PoliticalQuotes,
  names: readonly OfficeName[],
  tag = 'muni',
): Case[] {
  const y = String(year);
  const primary: ContestRef = { date: dates.primary, kind: 'primary', party: 'democratic' };
  const general: ContestRef = { date: dates.general, kind: 'general', party: null };
  return names.flatMap((name): Case[] => [
    {
      id: `ny-${y}-${tag}-designating-${name}`,
      office: OFFICES[name],
      contest: primary,
      expect: [
        {
          track: 'party_primary',
          petitionOpens: dates.designatingSigning,
          opensOn: dates.designatingOpens,
          closesOn: dates.designatingCloses,
          petitionDue: dates.designatingCloses,
          closesTime: null,
        },
      ],
      quote: quotes.designating,
    },
    {
      id: `ny-${y}-${tag}-otb-${name}`,
      office: OFFICES[name],
      contest: primary,
      expect: [
        {
          track: 'write_in',
          petitionOpens: dates.otbSigning,
          closesOn: dates.otbCloses,
          petitionDue: dates.otbCloses,
        },
      ],
      quote: quotes.otb,
    },
    {
      id: `ny-${y}-${tag}-independent-${name}`,
      office: OFFICES[name],
      contest: general,
      expect: [
        {
          track: 'independent',
          petitionOpens: dates.independentSigning,
          opensOn: dates.independentOpens,
          closesOn: dates.independentCloses,
          petitionDue: dates.independentCloses,
          closesTime: null,
        },
      ],
      quote: quotes.independent,
    },
  ]);
}

/** The dates a village election calendar publishes. */
export type VillageDates = {
  readonly election: string;
  readonly signing: string;
  readonly opens: string;
  readonly closes: string;
};

/** The general village election's contest and its independent petition, for the mayor and trustees. */
export function villageFixtureParts(
  year: number,
  dates: VillageDates,
  quotes: { readonly election: string; readonly petitions: string },
): Pick<RulesFixture, 'contests' | 'cases'> {
  const y = String(year);
  const names: readonly OfficeName[] = ['villageMayor', 'villageTrustees'];
  const contest: ContestRef = { date: dates.election, kind: 'general', party: null };
  return {
    contests: names.map((name) => ({
      id: `ny-${y}-muni-village-election-${name}`,
      office: OFFICES[name],
      year,
      expect: [contest],
      quote: quotes.election,
    })),
    cases: names.map((name) => ({
      id: `ny-${y}-muni-village-independent-${name}`,
      office: OFFICES[name],
      contest,
      expect: [
        {
          track: 'independent' as const,
          petitionOpens: dates.signing,
          opensOn: dates.opens,
          closesOn: dates.closes,
          petitionDue: dates.closes,
          closesTime: null,
        },
      ],
      quote: quotes.petitions,
    })),
  };
}
