// The City and County of Honolulu's offices that the family's fixtures run its part on, with every
// OfficeRef key the part reads.
import type { ContestRef, RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

function office(templateKey: string, officeTypeId: string, schedule: string): FixtureOffice {
  return {
    templateKey,
    officeTypeId,
    jurisdictionKind: 'city',
    schedule,
    trackSet: 'hi_muni_nonpartisan',
    termYears: 4,
    staggerGroup: null,
    countyGeoid: '15003',
    partisan: false,
    payAnnualCents: null,
    population: null,
  };
}

export const HONOLULU_OFFICES = {
  mayor: office('honolulu-mayor', 'mayor', 'hi_muni_mayor'),
  /** Council district I, of the districts elected in 2024 (I, III, V, VII, IX). */
  councilI: office('honolulu-council-district-i', 'city-council', 'hi_muni_council_odd'),
  /** Council district II, of the districts elected in 2026 (II, IV, VI, VIII). */
  councilII: office('honolulu-council-district-ii', 'city-council', 'hi_muni_council_even'),
} as const;

/** The first special election (with the primary) and the second (with the general). */
export function cityContests(primary: string, general: string): readonly ContestRef[] {
  return [
    { date: primary, kind: 'primary', party: null },
    { date: general, kind: 'general', party: null },
  ];
}
