// Read-only comparison of the same full filing snapshot before and after a
// proposed precinct ramp. An exact new hint is a review item, never permission
// to move a candidacy, follow, admin decision or declaration.
import { isDeepStrictEqual } from 'node:util';
import type { BFiling } from '@citizenrun/shared';
import { filingPrecinct } from './party-precinct.ts';
import type { ParseContext } from './types.ts';

export function comparePrecinctFilings(
  state: 'ID' | 'TX',
  before: readonly BFiling[] | null,
  replay: readonly BFiling[] | null,
  expanded: ParseContext,
) {
  const counts = { same: 0, proposed: 0, unresolved: 0, conflicts: 0 };
  const source = state.toLowerCase() + '-sos';
  if (!before?.length || !replay?.length || expanded.state !== state) return null;
  const original = new Map(before.map((r) => [r.filing_key, r]));
  const seen = new Set<string>();
  if (original.size !== before.length) return null;
  for (const row of replay) {
    const old = original.get(row.filing_key);
    if (seen.has(row.filing_key)) return null;
    seen.add(row.filing_key);
    if (
      !old ||
      old.state !== state ||
      old.source !== source ||
      row.source_key !== row.filing_key ||
      !isDeepStrictEqual({ ...row, office_hint: old.office_hint }, old)
    ) {
      counts.conflicts++;
      continue;
    }
    if (!/\bprecinct (?:committeemen|chair)\b/iu.test(row.raw.office_text)) {
      if (
        row.office_hint === old.office_hint &&
        (row.office_hint === null ||
          expanded.offices.filter((o) => o.slug === row.office_hint).length === 1)
      )
        counts.same++;
      else counts.conflicts++;
      continue;
    }
    const hint = filingPrecinct(row.raw, expanded, state, row.election_kind);
    if (hint === undefined) {
      const matches = expanded.offices.filter((o) => o.slug === row.office_hint);
      const office = matches[0];
      if (
        !office ||
        matches.length !== 1 ||
        office.placeholder ||
        !office.jurisdictionKey.endsWith(':' + String(row.raw.party)) ||
        office.slug !== old.office_hint ||
        office.officeTypeId !== 'party-precinct-committee' ||
        office.districtKey !== 'county_approx:' + office.jurisdictionKey
      )
        counts.conflicts++;
      else counts.same++;
    } else if (hint === null) counts.unresolved++;
    else if (hint !== row.office_hint) counts.conflicts++;
    else if (hint !== old.office_hint) counts.proposed++;
    else counts.same++;
  }
  for (const key of original.keys()) if (!seen.has(key)) counts.conflicts++;
  return counts;
}
