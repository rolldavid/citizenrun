import { NO_DATE_REVISION } from '@citizenrun/shared';
import type { BElection, BOffice } from '@citizenrun/shared';

function without(office: BOffice): BOffice {
  const row = { ...office, field_meta: { ...office.field_meta } };
  delete row.no_date;
  delete row.field_meta['no_date'];
  return row;
}

/**
 * The offices as this writer's revision sends them: from NO_DATE_REVISION with the reason why the next
 * election has no date, and never beside an election of the bundle from `today` on.
 */
export function withNoDates(
  offices: readonly BOffice[],
  elections: readonly BElection[],
  today: string,
  writerRevision: number,
): BOffice[] {
  const sent = writerRevision >= NO_DATE_REVISION;
  const dated = new Set(
    sent ? elections.filter((e) => e.election_date >= today).map((e) => e.office_key) : [],
  );
  return offices.map((office) =>
    office.no_date === undefined || (sent && !dated.has(office.slug)) ? office : without(office),
  );
}
