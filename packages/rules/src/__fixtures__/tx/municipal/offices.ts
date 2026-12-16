// The city offices the Texas municipal family's fixtures run its part on, with every OfficeRef key
// the part reads, and the contests each published document gives them.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['contests'][number]['office'];
type Contest = RulesFixture['contests'][number];

function office(templateKey: string, officeTypeId: string, countyGeoid: string): FixtureOffice {
  return {
    templateKey,
    officeTypeId,
    jurisdictionKind: 'city',
    schedule: 'tx_muni_charter_november',
    trackSet: 'tx_local',
    termYears: null,
    staggerGroup: null,
    countyGeoid,
    partisan: false,
    payAnnualCents: null,
    population: null,
    derivedCycle: null,
  };
}

const HARRIS = '48201';
const BEXAR = '48029';

export const MUNICIPAL_OFFICES = {
  houstonMayor: office('houston-mayor', 'mayor', HARRIS),
  houstonController: office('houston-controller', 'city-officer', HARRIS),
  houstonCouncilDistrict: office('houston-council-district', 'city-council', HARRIS),
  houstonCouncilAtLarge: office('houston-council-at-large-position-1', 'city-council', HARRIS),
  sanAntonioMayor: office('san-antonio-mayor', 'mayor', BEXAR),
  sanAntonioCouncilDistrict: office('san-antonio-council-district', 'city-council', BEXAR),
} as const;

export type MunicipalOfficeName = keyof typeof MUNICIPAL_OFFICES;

/** Each named office's general on `date` in `year`, or no contest that year when `date` is null. */
export function generals(
  year: number,
  date: string | null,
  names: readonly MunicipalOfficeName[],
  quote: string,
): readonly Contest[] {
  return names.map((name) => ({
    id: `tx-${String(year)}-municipal-${name}`,
    office: MUNICIPAL_OFFICES[name],
    year,
    expect: date === null ? [] : [{ date, kind: 'general', party: null }],
    quote,
  }));
}
