import { CADENCE_WINDOW_HOURS, CHECK_CADENCES } from './check-cadences.ts';
import type { CheckCadence } from './check-cadences.ts';
import { SOURCE_CADENCES } from './source-cadences.ts';

// How often a source is checked, as a value's proof says it. For the server alone: it holds the list.

const BY_ADDRESS: ReadonlyMap<string, CheckCadence> = new Map(
  CHECK_CADENCES.flatMap((cadence) =>
    SOURCE_CADENCES[cadence].map((url): [string, CheckCadence] => [url, cadence]),
  ),
);

/**
 * How often the source at this very address is checked. A rhythm is a goal, so it is said only of a
 * source the register schedules on it, and only while the last check is inside it. Null for every
 * other address, also of the same site: nothing says how often that page is read.
 */
export function checkCadenceOf(
  sourceUrl: string | null,
  checkedAt: string,
  now: Date,
): CheckCadence | null {
  const cadence = sourceUrl === null ? undefined : BY_ADDRESS.get(sourceUrl);
  if (cadence === undefined) {
    return null;
  }
  const hours = (now.getTime() - Date.parse(checkedAt)) / 3_600_000;
  return hours <= CADENCE_WINDOW_HOURS[cadence] ? cadence : null;
}
