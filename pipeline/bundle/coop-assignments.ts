import type { BOfficeholder } from '@citizenrun/shared';
import type { StateInputs } from './inputs.ts';

// Form 990 Part VII covers the whole reporting period. Part VI 1a counts
// voting members on the last day. An oversized list cannot say which names
// were simultaneous. Keep the original stage links for annual reporting.
export function annualOnlyConflicts(
  coops: StateInputs['coops'],
  holders: readonly BOfficeholder[],
  referenced: ReadonlySet<string>,
) {
  const held = new Set<BOfficeholder>();
  if (!coops.officeholders.length) return held;
  const annual = new Set(coops.officeholders);
  const members = new Set(
    coops.people
      .filter((p) => p.roster_only && p.origin.datasets.includes('irs990'))
      .map((p) => p.source_key),
  );
  const groups = new Map<string, BOfficeholder[]>();
  for (const office of coops.offices) {
    if (
      office.office_type_id === 'coop-board' &&
      !office.placeholder &&
      office.body_size === office.seats &&
      office.field_meta['seats']?.source_url
    )
      groups.set(office.source_key, []);
  }
  for (const row of holders) if (row.until === null) groups.get(row.office_key)?.push(row);
  for (const office of coops.offices) {
    const group = groups.get(office.source_key);
    if (!group || group.length <= office.seats) continue;
    // Do not hide duplicate-key errors or use a repeated term as an extra director.
    if (new Set(group.map((h) => h.person_key)).size !== group.length) continue;
    for (const row of group) {
      // A fresh direct roster, historical assignment, or independently
      // documented link is a separate observation. Preserve it unchanged.
      if (
        annual.has(row) &&
        members.has(row.person_key) &&
        row.person_key.startsWith('irs990:') &&
        !referenced.has(row.source_key) &&
        !Object.keys(row.field_meta).length &&
        row.since === null &&
        row.term_end === null &&
        row.seat_label === null &&
        row.seat_up_next === null &&
        row.term_limited === null &&
        row.not_running === null &&
        row.cash_on_hand_cents === null &&
        row.cash_as_of === null &&
        row.cash_source_url === null
      )
        held.add(row);
    }
  }
  return held;
}
