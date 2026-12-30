// Vermont Justice of the Peace ballot seat-count reader and constitutional cap guard.
//
// Reads the town shard (`-t-`) of the Vermont Secretary of State open election results feed
// (`static.electionresults.vermont.gov/elections/<guid>.json`), taking each municipality's
// official `vf` ("vote for") count on its `JUSTICE OF THE PEACE` contest rather than deriving
// seat counts from annual Census estimates.
//
// Signals and guards:
// - `VT_EXPECTED_JUSTICE_TOWNS = 247`: fails closed (`town_count_mismatch`) if the shard does not
//   cover all 247 Vermont towns and cities so callers retain the last verified counts and alert.
// - Vt. Const. ch. II, § 52 (read with 1 V.S.A. § 130, last preceding U.S. decennial census):
//   caps justices at 5 (<1,000), 7 (1,000-1,999), 10 (2,000-2,999), 12 (3,000-4,999), and
//   15 (>=5,000). This ceiling is strictly a validation check, never a derived seat size: when
//   census populations are supplied, any town whose ballot `vf` exceeds its constitutional cap
//   is placed in `heldAboveCap` rather than `accepted`.
import { canonicalVtMunicipality } from './vt-open-results.ts';
import type { VtOpenContestRow } from './vt-open-results.ts';

/** Expected number of Vermont municipalities (237 towns + 10 cities) electing Justices of the Peace. */
export const VT_EXPECTED_JUSTICE_TOWNS = 247;

export const VT_JUSTICE_BALLOT_INDEX_URL =
  'https://static.electionresults.vermont.gov/elections/68d61e96-1d28-4210-8c1d-8e90512ae105.json';
export const VT_JUSTICE_BALLOT_TOWN_SHARD_URL =
  'https://static.electionresults.vermont.gov/elections/68d61e96-1d28-4210-8c1d-8e90512ae105-t-20261117185828.json';

/**
 * Constitutional maximum number of Justices of the Peace for a Vermont town or city under
 * Vt. Const. ch. II, § 52 (population measured by the last preceding U.S. decennial census
 * per 1 V.S.A. § 130):
 *   - under 1,000 inhabitants: up to 5
 *   - 1,000 to 1,999 inhabitants: up to 7
 *   - 2,000 to 2,999 inhabitants: up to 10
 *   - 3,000 to 4,999 inhabitants: up to 12
 *   - 5,000 or more inhabitants: up to 15
 *
 * Strictly a plausibility ceiling check — never use this function to derive an office's seat count.
 */
export function vtJusticeConstitutionalCap(population: number | null): number | null {
  if (population === null || !Number.isSafeInteger(population) || population < 0) {
    return null;
  }
  if (population < 1000) return 5;
  if (population < 2000) return 7;
  if (population < 3000) return 10;
  if (population < 5000) return 12;
  return 15;
}

export type VtBallotJusticeSeatEntry = {
  readonly rawTown: string;
  readonly name: string;
  readonly kind: 'city' | 'township';
  readonly label: string;
  readonly county: string | null;
  readonly seats: number;
  readonly censusPopulation: number | null;
  readonly constitutionalCap: number | null;
};

export type VtHeldJusticeSeatEntry = VtBallotJusticeSeatEntry & {
  readonly censusPopulation: number;
  readonly constitutionalCap: number;
};

export type VtBallotJusticeSeatExtraction =
  | {
      readonly ok: true;
      readonly totalTowns: number;
      readonly totalBallotSeats: number;
      readonly accepted: readonly VtBallotJusticeSeatEntry[];
      readonly heldAboveCap: readonly VtHeldJusticeSeatEntry[];
    }
  | {
      readonly ok: false;
      readonly reason:
        'invalid_payload' | 'invalid_vote_for' | 'duplicate_town' | 'town_count_mismatch';
      readonly expectedTowns: number;
      readonly actualTowns: number;
      readonly detail: string;
    };

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function extractTownContests(payload: unknown): readonly VtOpenContestRow[] | null {
  if (!isRecord(payload) || !Array.isArray(payload['d'])) return null;
  const out: VtOpenContestRow[] = [];
  for (const group of payload['d']) {
    if (!isRecord(group) || !Array.isArray(group['o'])) continue;
    for (const contest of group['o']) {
      if (isRecord(contest)) out.push(contest);
    }
  }
  return out;
}

export type ExtractVtBallotJusticeSeatCountsOptions = {
  /**
   * Optional map of canonical municipality name (case-insensitive, e.g. `"Newport city"` or
   * `"Pittsford town"`) to 2020 U.S. decennial Census population (1 V.S.A. § 130) used to enforce
   * the Vt. Const. ch. II, § 52 cap check.
   */
  readonly censusPopulations?: ReadonlyMap<string, number> | undefined;
  /** Expected number of municipalities; defaults to `VT_EXPECTED_JUSTICE_TOWNS` (247). */
  readonly expectedTowns?: number | undefined;
};

/**
 * Extracts official Justice of the Peace seat counts (`vf`) from a Vermont Secretary of State
 * open-results town shard (`-t-` JSON).
 * - Rejects malformed payloads, missing/non-positive `vf` values, duplicate municipalities, and
 *   any shard whose municipality count does not match `expectedTowns` (247).
 * - Holds any municipality whose ballot `vf` exceeds `vtJusticeConstitutionalCap(censusPopulation)`
 *   in `heldAboveCap` instead of `accepted`.
 */
export function extractVtBallotJusticeSeatCounts(
  townPayload: unknown,
  options: ExtractVtBallotJusticeSeatCountsOptions = {},
): VtBallotJusticeSeatExtraction {
  const expectedTowns = options.expectedTowns ?? VT_EXPECTED_JUSTICE_TOWNS;
  const contests = extractTownContests(townPayload);
  if (contests === null) {
    return {
      ok: false,
      reason: 'invalid_payload',
      expectedTowns,
      actualTowns: 0,
      detail: 'town shard missing d[] contest array',
    };
  }

  const popLookup = new Map<string, number>();
  if (options.censusPopulations !== undefined) {
    for (const [k, v] of options.censusPopulations) {
      popLookup.set(k.trim().toLowerCase(), v);
    }
  }

  const seen = new Set<string>();
  const accepted: VtBallotJusticeSeatEntry[] = [];
  const heldAboveCap: VtHeldJusticeSeatEntry[] = [];
  let totalBallotSeats = 0;

  for (const contest of contests) {
    if (contest.bq != null) continue;
    const officeRaw = typeof contest.on === 'string' ? contest.on.replace(/\s+/gu, ' ').trim() : '';
    if (!/^JUSTICE OF THE PEACE\b/iu.test(officeRaw)) continue;

    const rawTown = typeof contest.tn === 'string' ? contest.tn.replace(/\s+/gu, ' ').trim() : '';
    const vf = contest.vf;
    if (rawTown === '' || typeof vf !== 'number' || !Number.isSafeInteger(vf) || vf < 1) {
      return {
        ok: false,
        reason: 'invalid_vote_for',
        expectedTowns,
        actualTowns: seen.size,
        detail: `invalid vote-for count for ${rawTown || '(blank town)'}: ${String(vf)}`,
      };
    }

    const municipality = canonicalVtMunicipality(rawTown);
    const key = `${municipality.kind}|${municipality.name.toLowerCase()}`;
    if (seen.has(key)) {
      return {
        ok: false,
        reason: 'duplicate_town',
        expectedTowns,
        actualTowns: seen.size,
        detail: `duplicate justice contest for ${municipality.name}`,
      };
    }
    seen.add(key);
    totalBallotSeats += vf;

    const countyRaw =
      typeof contest.ctyn === 'string' ? contest.ctyn.replace(/\s+/gu, ' ').trim() : '';
    const censusPopulation = popLookup.get(municipality.name.toLowerCase()) ?? null;
    const constitutionalCap = vtJusticeConstitutionalCap(censusPopulation);
    const entry: VtBallotJusticeSeatEntry = {
      rawTown,
      name: municipality.name,
      kind: municipality.kind,
      label: municipality.label,
      county: countyRaw === '' ? null : countyRaw,
      seats: vf,
      censusPopulation,
      constitutionalCap,
    };

    if (censusPopulation !== null && constitutionalCap !== null && vf > constitutionalCap) {
      heldAboveCap.push({
        ...entry,
        censusPopulation,
        constitutionalCap,
      });
    } else {
      accepted.push(entry);
    }
  }

  if (seen.size !== expectedTowns) {
    return {
      ok: false,
      reason: 'town_count_mismatch',
      expectedTowns,
      actualTowns: seen.size,
      detail: `expected ${String(expectedTowns)} Vermont municipalities, got ${String(seen.size)}`,
    };
  }

  accepted.sort((a, b) => byteOrder(a.name.toLowerCase(), b.name.toLowerCase()));
  heldAboveCap.sort((a, b) => byteOrder(a.name.toLowerCase(), b.name.toLowerCase()));

  return {
    ok: true,
    totalTowns: seen.size,
    totalBallotSeats,
    accepted,
    heldAboveCap,
  };
}
