// Texas Secretary of State unlisted precinct chair derivation guard:
// Computes dated "The state list names no chair" status records for precincts on the loaded
// Texas 2026 primary map that do not appear on the Secretary of State's precinct chair export.
//
// Core safety rules:
// 1. Alarm floor (default 7,000 rows): never derive unlisted answers from a short or failed page.
// 2. Never write "vacant": emits "The state list names no chair as of <asOf>".
// 3. Unknown stays unknown: counties with zero state rows (71 counties) and the absent party in
//    single-party counties (61 counties) stay "not known yet" — never marked "no chair".
// 4. Map parity hold: if any listed precinct label in a (county, party) is absent from the loaded
//    precinct map for that county, hold that entire (county, party).
// 5. Name clash hold: seats with two or more conflicting names on the state list are held.
// 6. Zero PII: contact columns are never accepted or stored.
import { nameKey } from '@citizenrun/shared';
import { holderName, words } from './types.ts';

export const TX_SOS_PRECINCT_CHAIR_URL =
  'https://emr.sos.texas.gov/cpc-filings/cpc-contact-report.aspx';

/** Minimum total rows required before unlisted-chair subtraction is allowed. */
export const TX_SOS_MIN_TOTAL_ROWS = 7_000;

export type TxPartyKey = 'democratic' | 'republican';

export type TxSosChairRecord = {
  readonly countyFips: string;
  readonly party: TxPartyKey | null;
  readonly precinctLabel: string;
  readonly chairName: string;
};

export type TxUnlistedChairAnswer = {
  readonly countyFips: string;
  readonly party: TxPartyKey;
  readonly precinctLabel: string;
  readonly status: 'not_listed_on_state_report';
  readonly statement: string;
  readonly asOf: string;
  readonly sourceUrl: string;
};

export type TxUnlistedAnalysis =
  | {
      readonly kind: 'short_export';
      readonly totalRows: number;
      readonly minRows: number;
    }
  | {
      readonly kind: 'ok';
      readonly totalRows: number;
      readonly unlisted: readonly TxUnlistedChairAnswer[];
      readonly unknownCountyParties: readonly string[];
      readonly heldMapMismatchCountyParties: readonly string[];
      readonly conflictingSeats: readonly string[];
    };

function normalizePrecinctLabel(raw: string): string {
  const cleaned = words(raw).toUpperCase();
  return /^\d{1,4}$/u.test(cleaned) ? cleaned.padStart(4, '0') : cleaned;
}

function personKey(rawName: string): string {
  const cleaned = words(rawName);
  const parsed = holderName(cleaned);
  if (parsed) {
    const nk = nameKey(parsed.first, parsed.last);
    if (nk) return nk;
  }
  return cleaned
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}]/gu, '');
}

/**
 * Derives dated "The state list names no chair" answers for loaded Texas counties and parties.
 *
 * `mapPrecinctsByCounty` maps 5-digit county FIPS (`48xxx`) to the full set of precinct labels
 * present on the loaded Texas precinct map (preserving letter suffixes such as `1A`).
 */
export function deriveTxSosUnlistedChairs(input: {
  readonly stateRows: readonly TxSosChairRecord[];
  readonly mapPrecinctsByCounty: ReadonlyMap<string, readonly string[]>;
  readonly asOf: string;
  readonly minTotalRows?: number;
  readonly sourceUrl?: string;
}): TxUnlistedAnalysis {
  const minRows = input.minTotalRows ?? TX_SOS_MIN_TOTAL_ROWS;
  if (input.stateRows.length < minRows) {
    return { kind: 'short_export', totalRows: input.stateRows.length, minRows };
  }

  const sourceUrl = input.sourceUrl ?? TX_SOS_PRECINCT_CHAIR_URL;
  const listedByCountyParty = new Map<string, Map<string, Set<string>>>();

  for (const row of input.stateRows) {
    if (row.party === null) continue;
    const label = normalizePrecinctLabel(row.precinctLabel);
    if (!label) continue;
    const cpKey = `${row.countyFips}:${row.party}`;
    let seats = listedByCountyParty.get(cpKey);
    if (!seats) {
      seats = new Map<string, Set<string>>();
      listedByCountyParty.set(cpKey, seats);
    }
    let names = seats.get(label);
    if (!names) {
      names = new Set<string>();
      seats.set(label, names);
    }
    const pk = personKey(row.chairName);
    if (pk) names.add(pk);
  }

  const unlisted: TxUnlistedChairAnswer[] = [];
  const unknownCountyParties: string[] = [];
  const heldMapMismatchCountyParties: string[] = [];
  const conflictingSeats: string[] = [];

  const parties: readonly TxPartyKey[] = ['democratic', 'republican'];
  const counties = [...input.mapPrecinctsByCounty.keys()].sort();

  for (const countyFips of counties) {
    const rawPrecincts = input.mapPrecinctsByCounty.get(countyFips) ?? [];
    const normalizedMap = new Map<string, string>();
    for (const raw of rawPrecincts) {
      const norm = normalizePrecinctLabel(raw);
      if (norm && !normalizedMap.has(norm)) normalizedMap.set(norm, words(raw));
    }

    for (const party of parties) {
      const cpKey = `${countyFips}:${party}`;
      const listed = listedByCountyParty.get(cpKey);

      // Zero rows for this county/party (covers both the 71 zero-row counties and the absent party
      // in the 61 single-party counties): stays "not known yet", never "no chair".
      if (!listed || listed.size === 0) {
        unknownCountyParties.push(cpKey);
        continue;
      }

      // Hold any (county, party) where a listed precinct label is missing from our loaded map.
      let hasUnmappedLabel = false;
      for (const [label, names] of listed) {
        if (names.size > 1) {
          conflictingSeats.push(`${cpKey}:${label}`);
        }
        if (!normalizedMap.has(label)) {
          hasUnmappedLabel = true;
        }
      }
      if (hasUnmappedLabel) {
        heldMapMismatchCountyParties.push(cpKey);
        continue;
      }

      for (const [normLabel, displayLabel] of [...normalizedMap.entries()].sort(([a], [b]) =>
        a < b ? -1 : a > b ? 1 : 0,
      )) {
        if (listed.has(normLabel)) continue;
        unlisted.push({
          countyFips,
          party,
          precinctLabel: displayLabel,
          status: 'not_listed_on_state_report',
          statement: `The state list names no chair as of ${input.asOf}`,
          asOf: input.asOf,
          sourceUrl,
        });
      }
    }
  }

  return {
    kind: 'ok',
    totalRows: input.stateRows.length,
    unlisted,
    unknownCountyParties,
    heldMapMismatchCountyParties,
    conflictingSeats,
  };
}
