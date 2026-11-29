import { clamp } from '../num/rounding.ts';
import {
  PIVOT_MAJORITY,
  PIVOT_OTHER,
  PIVOT_SINGLE,
  PIVOT_THIRD_OR_UNKNOWN,
  SCALE_BASE_POPULATION,
  SCALE_LOG_SPAN,
  SCALE_MIN,
  SCALE_UNKNOWN,
  TERM_BASE_YEARS,
  TERM_MAX,
  TERM_MIN,
  TERM_UNKNOWN,
} from './impact-constants.ts';

/** Seats up make a majority when twice their count exceeds the board (L-pivot). */
const MAJORITY_MULTIPLE = 2;
/** Seats up are at least a third when three times their count reaches the board (L-pivot). */
const THIRD_MULTIPLE = 3;

/** Office types that are one person, not a seat on a body, unless body_size says otherwise (L-pivot). */
export const SINGLE_PERSON_OFFICE_TYPES: ReadonlySet<string> = new Set([
  'governor',
  'statewide-executive-other',
  'attorney-general',
  'secretary-of-state',
  'state-treasurer',
  'insurance-commissioner',
  'labor-commissioner',
  'county-executive',
  'sheriff',
  'district-attorney',
  'county-clerk',
  'county-treasurer',
  'county-assessor',
  'trial-judge',
  'county-row-other',
  'mayor',
  'city-officer',
]);

function assertPopulation(population: number | null): void {
  if (population !== null && !(population >= 0)) {
    throw new RangeError('A population is never negative.');
  }
}

/** S: 0.5 for 1,000 people up to 1.0 for 10 million, from the district's population, else the jurisdiction's; 0.6 when both are null. RangeError for a negative population. */
export function scale(
  districtPopulation: number | null,
  jurisdictionPopulation: number | null,
): number {
  assertPopulation(districtPopulation);
  assertPopulation(jurisdictionPopulation);
  const population = districtPopulation ?? jurisdictionPopulation;
  if (population === null) {
    return SCALE_UNKNOWN;
  }
  // log10(0) is -Infinity, which the clamp turns into the minimum.
  const span = clamp(Math.log10(population / SCALE_BASE_POPULATION) / SCALE_LOG_SPAN, 0, 1);
  return SCALE_MIN + SCALE_MIN * span;
}

/** P: how much one seat moves control of its body, 0.5 to 1.0; a null size or seat count takes the middle value 0.75 unless the office is one person. */
export function pivot(
  officeTypeId: string,
  bodySize: number | null,
  seatsUpNext: number | null,
): number {
  if (bodySize === 1 || (bodySize === null && SINGLE_PERSON_OFFICE_TYPES.has(officeTypeId))) {
    return PIVOT_SINGLE;
  }
  if (bodySize === null || seatsUpNext === null) {
    return PIVOT_THIRD_OR_UNKNOWN;
  }
  if (MAJORITY_MULTIPLE * seatsUpNext > bodySize) {
    return PIVOT_MAJORITY;
  }
  if (THIRD_MULTIPLE * seatsUpNext >= bodySize) {
    return PIVOT_THIRD_OR_UNKNOWN;
  }
  return PIVOT_OTHER;
}

/** T: term length in years over 4, limited to 0.75..1.25; 1.0 when the term is null. */
export function termFactor(termYears: number | null): number {
  if (termYears === null) {
    return TERM_UNKNOWN;
  }
  return clamp(termYears / TERM_BASE_YEARS, TERM_MIN, TERM_MAX);
}
