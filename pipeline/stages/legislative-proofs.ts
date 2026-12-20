// Preserve the current CSV evidence on a mapped seat. A source for the dates of
// service alone does not establish who holds the office today.
import { looksPersonal } from '@citizenrun/shared';
import type { FieldMetaRow } from '@citizenrun/shared';
import { isCurrentRole, isLegislativeRole } from '../sources/openstates-executive.ts';
import type { KnownInput } from './s02-known.ts';

export function legislativeProofs(input: KnownInput) {
  const proofs = new Map<string, FieldMetaRow>();
  const seen = new Set<string>();
  for (const row of input.openStates) {
    const key = 'openstates:' + row.id;
    if (seen.has(key)) {
      proofs.delete(key);
      continue;
    }
    seen.add(key);
    const name = row.name.trim();
    if (!name || name.length > 200 || looksPersonal(name) || !row.currentDistrict.trim()) continue;
    const member = input.legislature?.rows.get(row.id);
    if (member) {
      const current = member.roles.filter(
        (r) => isLegislativeRole(r.type) && isCurrentRole(r, input.today),
      );
      if (
        member.state !== input.state ||
        member.id !== row.id ||
        !current.length ||
        current.some(
          (r) => r.type !== row.currentChamber || r.district?.trim() !== row.currentDistrict.trim(),
        )
      )
        continue;
    }
    proofs.set(key, {
      source_url:
        'https://data.openstates.org/people/current/' + input.state.toLowerCase() + '.csv',
      quote: name,
      checked_at: input.openStatesCheckedAt,
      confidence: 'medium',
    });
  }
  return proofs;
}
