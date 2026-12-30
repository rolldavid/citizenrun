// Person-level winner holds applied before Stage 10a holder derivation.
// Removes verified resigned/declined/ineligible/voided winners from the candidate winner flags
// handed to `deriveHolders` so they are never emitted as elect or seated holders (or used to
// replace an appointed sourced holder), while preserving the underlying Stage 7 result rows and
// leaving co-winners on multi-seat boards unaffected. Pure.
import { nameKeyReadings, parseName } from '@citizenrun/shared';
import type { BOffice, BResult } from '@citizenrun/shared';
import type { WinnerHoldEntry } from '../../lib/data-files.ts';

export type WinnerHoldsResult = {
  readonly results: readonly BResult[];
  readonly heldCount: number;
};

function candidateReadings(rawName: string): ReadonlySet<string> {
  const parsed = parseName(rawName, 'auto');
  const readings = new Set(nameKeyReadings(parsed));
  if (parsed.nickname !== null) {
    for (const reading of nameKeyReadings({ ...parsed, first: parsed.nickname })) {
      readings.add(reading);
    }
  }
  return readings;
}

function matchesOffice(office: BOffice, hold: WinnerHoldEntry): boolean {
  if (hold.office_slug !== undefined && office.slug === hold.office_slug) {
    return true;
  }
  if (hold.district_key !== undefined && office.district_key === hold.district_key) {
    return hold.office_type_id === undefined || office.office_type_id === hold.office_type_id;
  }
  if (hold.title_pattern !== undefined) {
    if (hold.office_type_id !== undefined && office.office_type_id !== hold.office_type_id) {
      return false;
    }
    return new RegExp(hold.title_pattern, 'iu').test(office.title);
  }
  return false;
}

type CompiledHold = {
  readonly readings: ReadonlySet<string>;
  readonly electionDate: string | null;
  readonly recalledOn: string | null;
};

/**
 * Filters out verified person-level winner holds for `state` before `deriveHolders` runs.
 * Matching uses office slug, `(office_type_id, district_key)`, or `(office_type_id, title_pattern)`,
 * exact `election_date` (or any election on or before `recalled_on` when `election_date` is null),
 * and parsed person name readings so a hold never suppresses a different candidate or later special
 * election winner.
 */
export function applyWinnerHolds(input: {
  readonly state: string;
  readonly today?: string;
  readonly offices: readonly BOffice[];
  readonly results: readonly BResult[];
  readonly holds: readonly WinnerHoldEntry[];
}): WinnerHoldsResult {
  const stateHolds = input.holds.filter(
    (hold) =>
      hold.state === input.state &&
      (input.today === undefined ||
        hold.effective_on === undefined ||
        input.today >= hold.effective_on),
  );
  if (stateHolds.length === 0 || input.results.length === 0) {
    return { results: input.results, heldCount: 0 };
  }

  const holdsByOffice = new Map<string, CompiledHold[]>();
  for (const hold of stateHolds) {
    const readings = candidateReadings(hold.winner_name);
    if (readings.size === 0) continue;
    const compiled: CompiledHold = {
      readings,
      electionDate: hold.election_date,
      recalledOn: hold.recalled_on ?? null,
    };
    for (const office of input.offices) {
      if (!matchesOffice(office, hold)) continue;
      const list = holdsByOffice.get(office.slug) ?? [];
      list.push(compiled);
      holdsByOffice.set(office.slug, list);
    }
  }

  if (holdsByOffice.size === 0) {
    return { results: input.results, heldCount: 0 };
  }

  let heldCount = 0;
  const filtered: BResult[] = [];
  for (const result of input.results) {
    const officeHolds = holdsByOffice.get(result.office_key);
    if (officeHolds === undefined || result.candidates === null || result.candidates.length === 0) {
      filtered.push(result);
      continue;
    }
    const activeHolds = officeHolds.filter((hold) =>
      hold.electionDate !== null
        ? hold.electionDate === result.election_date
        : hold.recalledOn !== null && result.election_date <= hold.recalledOn,
    );
    if (activeHolds.length === 0) {
      filtered.push(result);
      continue;
    }
    const beforeCount = heldCount;
    const nextCandidates = result.candidates.map((candidate) => {
      if (!candidate.winner) return candidate;
      const readings = candidateReadings(candidate.name);
      const isHeld = activeHolds.some((held) => {
        for (const r of readings) {
          if (held.readings.has(r)) return true;
        }
        return false;
      });
      if (!isHeld) return candidate;
      heldCount += 1;
      return { ...candidate, winner: false };
    });
    filtered.push(heldCount > beforeCount ? { ...result, candidates: nextCandidates } : result);
  }

  return { results: heldCount > 0 ? filtered : input.results, heldCount };
}
