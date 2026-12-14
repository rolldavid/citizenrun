// The municipal offices the Arkansas municipal family's fixtures run its part on, with every
// OfficeRef key the part reads, and the contests and cases each published handbook gives them.
import type { ContestRef, FixtureTrackExpect, RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];
type Case = RulesFixture['cases'][number];
type Contest = RulesFixture['contests'][number];

/** Pulaski County, where the saved units of the family's expansion test lie. */
const PULASKI = '05119';

function council(templateKey: string): FixtureOffice {
  return {
    templateKey,
    officeTypeId: 'city-council',
    jurisdictionKind: 'city',
    schedule: 'ar_muni_biennial',
    trackSet: 'ar_muni_mayor_council',
    termYears: 2,
    staggerGroup: null,
    countyGeoid: PULASKI,
    partisan: false,
    payAnnualCents: null,
    population: null,
  };
}

/** The councils elected for two years at every general election, one per class of municipality. */
export const MUNICIPAL_OFFICES = {
  /** A city of the first class under 50,000 people. */
  firstClassCouncil: council('ar-muni-first-class-council'),
  /** A city of the second class. */
  secondClassCouncil: council('ar-muni-second-class-council'),
  /** An incorporated town. */
  townCouncil: council('ar-muni-town-council'),
} as const;

const OFFICES = Object.entries(MUNICIPAL_OFFICES);

/** The general election and the general runoff of a year, for each office of the family. */
export function municipalContests(
  year: number,
  dates: { readonly general: string; readonly runoff: string },
  quote: string,
): readonly Contest[] {
  const expect: readonly ContestRef[] = [
    { date: dates.general, kind: 'general', party: null },
    { date: dates.runoff, kind: 'general_runoff', party: null },
  ];
  return OFFICES.map(([name, target]) => ({
    id: `ar-${String(year)}-municipal-contests-${name}`,
    office: target,
    year,
    expect,
    quote,
  }));
}

/** The petition's filing week for the general election, for each office; noon as the text states. */
export function petitionCases(
  year: number,
  dates: { readonly general: string; readonly opens: string; readonly closes: string },
  quote: string,
): readonly Case[] {
  const expected: FixtureTrackExpect = {
    track: 'independent',
    opensOn: dates.opens,
    closesOn: dates.closes,
    petitionDue: dates.closes,
    closesTime: '12:00',
  };
  return OFFICES.map(
    ([name, target]): Case => ({
      id: `ar-${String(year)}-municipal-petition-${name}`,
      office: target,
      contest: { date: dates.general, kind: 'general', party: null },
      expect: [expected],
      quote,
    }),
  );
}
