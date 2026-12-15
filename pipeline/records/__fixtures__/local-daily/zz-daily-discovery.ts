// Helpers for the daily local run's tests with the month's discovery pass: made-up municipalities
// of the fixture state ZZ in the Census listing's shape, each giving four probe names, and the
// fixture client's state with its backfill still to do. Fixture names and keys only.
import type { ParsedListingRow } from '../../../sources/census-gus.ts';
import type { ClientState } from '../../local-client.ts';
import { listingRow } from '../local-discover/zz-local-discover.ts';
import { readyState } from '../local/zz-local-stage.ts';

/**
 * `count` made-up municipalities of ZZ (`FIXTURE TOWN <n> CITY`, PID6 `95<n>`), largest first,
 * each of 5,000 people or more and with no web address: four probe names each.
 */
export function fixtureTowns(count: number): ParsedListingRow[] {
  return Array.from({ length: count }, (_, i) =>
    listingRow({
      pid6: `95${String(i + 1).padStart(4, '0')}`,
      unit_name: `FIXTURE TOWN ${String(i + 1)} CITY`,
      population: 5_000 + count - i,
    }),
  );
}

/** The fixture city's state with its main body known and its backfill stopped at `before`. */
export function backfillOwed(before: string): ClientState {
  return { ...readyState('1'), backfill_before: before, backfill_done: false };
}
