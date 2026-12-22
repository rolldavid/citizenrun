// A chamber membership can span several offices. For older floor choices require
// the current, dated office itself, independently of any vote or inferred term.
import type { BRecordBodyMember } from '@citizenrun/shared/kinds';
import type { OfficeFactsRow, OfficeholderFactsRow } from './own-words-people.ts';

type Service = { office: string; since: string };
export type StateService = ReadonlyMap<string, Service>;

// The full edition is pinned once for every scope in a batch. Keep only the
// small state legislative subset. Multiple active assignments for one person
// are never grounds for choosing an office, even if the dates agree.
export function stateService(
  rows: {
    offices: readonly Pick<OfficeFactsRow, 'source_key' | 'office_type_id'>[];
    officeholders: readonly Pick<
      OfficeholderFactsRow,
      'person_key' | 'office_key' | 'since' | 'until' | 'term_end'
    >[];
  },
  today: string,
): StateService {
  const offices = new Set(
    rows.offices
      .filter((o) => o.office_type_id === 'state-house' || o.office_type_id === 'state-senate')
      .map((o) => o.source_key),
  );
  const seen = new Set<string>();
  const service = new Map<string, Service>();
  for (const h of rows.officeholders) {
    if (h.until !== null || !offices.has(h.office_key)) continue;
    if (seen.has(h.person_key)) {
      service.delete(h.person_key);
      continue;
    }
    seen.add(h.person_key);
    if (!h.since || h.since > today || (h.term_end && h.term_end < today)) continue;
    service.set(h.person_key, { office: h.office_key, since: h.since });
  }
  return service;
}

export function confirmedStart(service: StateService, member: BRecordBodyMember) {
  const term = service.get(member.person_key);
  if (!term || term.office !== member.office_key || !member.is_current || member.last_day !== null)
    return null;
  return term.since > member.first_day ? term.since : member.first_day;
}

// Report distinct reasons without treating an available roll as an individual
// vote, or a failure to link a source identity as a proven absence.
export function serviceDiagnostics(
  current: ReadonlyMap<string, string>,
  service: StateService,
  members: readonly BRecordBodyMember[],
  latest: string | null,
) {
  const linked = new Map(
    members
      .filter((m) => m.is_current && m.last_day === null)
      .map((m) => [m.person_key, m.office_key]),
  );
  let unknown = 0,
    noCalls = 0,
    unlinked = 0;
  for (const [person, office] of current) {
    const term = service.get(person);
    if (!term || term.office !== office) unknown++;
    else if (!latest || term.since > latest) noCalls++;
    else if (linked.get(person) !== office) unlinked++;
  }
  return {
    state_holders_unconfirmed_service: unknown,
    state_holders_without_in_term_roll: noCalls,
    state_holders_missing_member_link: unlinked,
  };
}
