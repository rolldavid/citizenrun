// The city offices the Kentucky municipal family's fixtures run its part on, with every OfficeRef
// key the part reads, and the contests and cases each published election calendar gives them.
import { fixtureDerivedCycle } from '../../../testing/derived-cycle.ts';
import type { ContestRef, FixtureTrackExpect, RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];
type Case = RulesFixture['cases'][number];
type Contest = RulesFixture['contests'][number];

/** Jefferson County, where most saved units of the family's expansion test lie. */
const JEFFERSON = '21111';

function cityOffice(fields: {
  readonly templateKey: string;
  readonly officeTypeId: string;
  readonly schedule: string;
  readonly trackSet: string;
  readonly partisan: boolean;
  readonly termYears: number;
}): FixtureOffice {
  return {
    ...fields,
    jurisdictionKind: 'city',
    staggerGroup: null,
    countyGeoid: JEFFERSON,
    payAnnualCents: null,
    population: null,
  };
}

/** The offices of the fixtures. */
export const MUNICIPAL_OFFICES = {
  /** A city's legislative body under the partisan default of KRS 83A.050(1). */
  partisanCouncil: cityOffice({
    templateKey: 'ky-muni-legislative-body',
    officeTypeId: 'city-council',
    schedule: 'ky_muni_biennial',
    trackSet: 'ky_muni_partisan',
    partisan: true,
    termYears: 2,
  }),
  /** The legislative body of a city whose ordinance makes its elections nonpartisan (KRS 83A.050(1)). */
  nonpartisanCouncil: cityOffice({
    templateKey: 'ky-muni-nonpartisan-council',
    officeTypeId: 'city-council',
    schedule: 'ky_muni_biennial',
    trackSet: 'ky_muni_nonpartisan',
    partisan: false,
    termYears: 2,
  }),
  /** The legislative body of a nonpartisan city whose ordinance waives the primary (KRS 83A.045(2)(b)). */
  nonpartisanNoPrimaryCouncil: cityOffice({
    templateKey: 'ky-muni-legislative-body-nonpartisan-june',
    officeTypeId: 'city-council',
    schedule: 'ky_muni_biennial',
    trackSet: 'ky_muni_nonpartisan_no_primary',
    partisan: false,
    termYears: 2,
  }),
  /** A partisan city's mayor, on a fixture derived cycle of 2022 and every four years after. */
  mayor: {
    ...cityOffice({
      templateKey: 'ky-muni-mayor',
      officeTypeId: 'mayor',
      schedule: 'ky_muni_quadrennial',
      trackSet: 'ky_muni_partisan',
      partisan: true,
      termYears: 4,
    }),
    derivedCycle: fixtureDerivedCycle(2022, 4),
  },
} as const;

export type CycleDates = {
  readonly opens: string;
  readonly primaryFiling: string;
  readonly juneFiling: string;
  readonly primary: string;
  readonly general: string;
};

/** The partisan council's primaries and regular election, and the nonpartisan council's regular election. */
export function cityContests(year: number, dates: CycleDates, quote: string): readonly Contest[] {
  const partisan: readonly ContestRef[] = [
    { date: dates.primary, kind: 'primary', party: 'democratic' },
    { date: dates.primary, kind: 'primary', party: 'republican' },
    { date: dates.general, kind: 'general', party: null },
  ];
  return [
    {
      id: `ky-${String(year)}-municipal-contests-partisan-council`,
      office: MUNICIPAL_OFFICES.partisanCouncil,
      year,
      expect: partisan,
      quote,
    },
    {
      id: `ky-${String(year)}-municipal-contests-nonpartisan-council`,
      office: MUNICIPAL_OFFICES.nonpartisanCouncil,
      year,
      expect: [{ date: dates.general, kind: 'general', party: null }],
      quote,
    },
  ];
}

function expectTrack(
  track: FixtureTrackExpect['track'],
  opens: string,
  closes: string,
): FixtureTrackExpect {
  return { track, opensOn: opens, closesOn: closes, petitionDue: closes, closesTime: '16:00' };
}

/** The filing cases of a year: a party primary filer, an independent and a nonpartisan filer. */
export function filingCases(
  year: number,
  dates: CycleDates,
  quotes: { readonly primaryFiling: string; readonly juneFiling: string },
  withMayor: boolean,
): readonly Case[] {
  const primary = { date: dates.primary, kind: 'primary', party: 'democratic' } as const;
  const general = { date: dates.general, kind: 'general', party: null } as const;
  const partisanOffices: readonly (readonly [string, FixtureOffice])[] = withMayor
    ? [
        ['council', MUNICIPAL_OFFICES.partisanCouncil],
        ['mayor', MUNICIPAL_OFFICES.mayor],
      ]
    : [['council', MUNICIPAL_OFFICES.partisanCouncil]];
  return [
    ...partisanOffices.flatMap(([name, office]): Case[] => [
      {
        id: `ky-${String(year)}-municipal-party-primary-${name}`,
        office,
        contest: primary,
        expect: [expectTrack('party_primary', dates.opens, dates.primaryFiling)],
        quote: quotes.primaryFiling,
      },
      {
        id: `ky-${String(year)}-municipal-independent-${name}`,
        office,
        contest: general,
        expect: [expectTrack('independent', dates.opens, dates.juneFiling)],
        quote: quotes.juneFiling,
      },
    ]),
    {
      id: `ky-${String(year)}-municipal-nonpartisan-council`,
      office: MUNICIPAL_OFFICES.nonpartisanCouncil,
      contest: general,
      expect: [expectTrack('nonpartisan', dates.opens, dates.primaryFiling)],
      quote: quotes.primaryFiling,
    },
    {
      id: `ky-${String(year)}-municipal-nonpartisan-no-primary-council`,
      office: MUNICIPAL_OFFICES.nonpartisanNoPrimaryCouncil,
      contest: general,
      expect: [expectTrack('nonpartisan', dates.opens, dates.juneFiling)],
      quote: quotes.juneFiling,
    },
  ];
}
