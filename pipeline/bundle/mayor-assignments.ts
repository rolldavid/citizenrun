// A municipality can appear in OpenStates and the local collection under
// different identities. Reconcile only the assignment, never the people.
import { isDeepStrictEqual } from 'node:util';
import type { BOffice, BOfficeholder, BPerson, FieldMetaRow } from '@citizenrun/shared';

function exact(text: string) {
  return text.trim().replace(/\s+/gu, ' ').toLowerCase();
}

function supports(proof: FieldMetaRow | undefined, today: string) {
  return (
    !!proof?.source_url &&
    !!proof.quote &&
    proof.checked_at.slice(0, 10) <= today &&
    !proof.derived &&
    !proof.conflict?.length
  );
}

/** A first day is proven by its source, or by the certified vote whose winner a list names. */
function supportsStart(proof: FieldMetaRow | undefined, today: string) {
  if (proof?.derived?.rule !== 'result_winner') return supports(proof, today);
  const { derived, ...result } = proof;
  return derived.inputs.length === 1 && supports(result, today);
}

function combine(
  group: readonly BOfficeholder[],
  people: ReadonlyMap<string, BPerson>,
  referenced: ReadonlySet<string>,
  today: string,
): BOfficeholder | null {
  const term = group.find((h) => h.person_key.startsWith('openstates:'));
  const local = group.find(
    (h) =>
      h.person_key.startsWith('wikidata:') ||
      h.person_key.startsWith('roster:' + h.office_key + ':') ||
      (h.person_key.startsWith('result:' + h.office_key + ':') && !h.field_meta['person']?.derived),
  );
  if (
    !term ||
    !local ||
    referenced.has(local.source_key) ||
    term.source_key !== term.office_key + '|' + term.person_key + '|' ||
    local.source_key !==
      local.office_key +
        '|' +
        local.person_key +
        '|' +
        (local.field_meta['since']?.derived ? '' : (local.since ?? '')) ||
    (local.since === null && local.field_meta['since']) ||
    (local.term_end === null && local.field_meta['term_end'])
  )
    return null;
  const canonical = people.get(term.person_key),
    second = people.get(local.person_key);
  if (
    !canonical ||
    !second ||
    !exact(canonical.name).includes(' ') ||
    exact(canonical.name) !== exact(second.name)
  )
    return null;
  for (const k of ['first_name', 'middle_name', 'last_name', 'suffix', 'party'] as const) {
    const a = canonical[k],
      b = second[k];
    if (a && b && exact(a) !== exact(b)) return null;
  }
  if (
    !term.term_end ||
    term.term_end < today ||
    term.field_meta['person'] ||
    !supports(term.field_meta['term_end'], today) ||
    !supports(local.field_meta['person'], today) ||
    (local.term_end !== null && local.term_end !== term.term_end) ||
    (term.since !== null && local.since !== null && term.since !== local.since) ||
    group.some(
      (h) =>
        h.seat_label !== null ||
        (h.since !== null && (h.since > today || !supportsStart(h.field_meta['since'], today))) ||
        Object.values(h.field_meta).some((m) => m.conflict?.length),
    )
  )
    return null;
  // Leave links carrying other facts separate. No cash, ballot or derived
  // evidence may be lost or reassigned to a different person key.
  if (
    local.cash_on_hand_cents !== null ||
    local.cash_as_of !== null ||
    local.cash_source_url !== null ||
    local.seat_up_next !== null ||
    local.not_running !== null ||
    local.term_limited !== null
  )
    return null;
  const meta = { ...term.field_meta };
  for (const [key, proof] of Object.entries(local.field_meta)) {
    if (key !== 'person' && key !== 'since' && key !== 'term_end') return null;
    if (!(key === 'since' ? supportsStart : supports)(proof, today)) return null;
    if (meta[key] && !isDeepStrictEqual(meta[key], proof)) return null;
    meta[key] = proof;
  }
  return { ...term, since: term.since ?? local.since, field_meta: meta };
}

export function mayorAssignments(input: {
  offices: readonly BOffice[];
  officeholders: readonly BOfficeholder[];
  people: readonly BPerson[];
  referenced: ReadonlySet<string>;
  today: string;
}) {
  const groups = new Map<string, BOfficeholder[]>();
  for (const o of input.offices)
    if (o.office_type_id === 'mayor' && !o.placeholder && o.seats === 1)
      groups.set(o.source_key, []);
  for (const h of input.officeholders) if (h.until === null) groups.get(h.office_key)?.push(h);
  const people = new Map(input.people.map((p) => [p.source_key, p]));
  const replacements = new Map<BOfficeholder, BOfficeholder>();
  const omitted = new Set<BOfficeholder>();
  for (const group of groups.values()) {
    if (group.length !== 2) continue;
    const row = combine(group, people, input.referenced, input.today);
    if (!row) continue;
    for (const h of group) {
      if (h.source_key === row.source_key) replacements.set(h, row);
      else omitted.add(h);
    }
  }
  return {
    rows: input.officeholders.filter((h) => !omitted.has(h)).map((h) => replacements.get(h) ?? h),
    omitted,
  };
}
