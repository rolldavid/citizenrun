// House districts with separately elected positions. An exact position is required even when
// only one name and one empty office remain. Both an ID collision and a seat collision abstain.
import { looksPersonal } from '@citizenrun/shared';
import type { FieldMetaRow } from '@citizenrun/shared';
import { toGeoid } from '../sources/openstates-districts/id.ts';
import { isCurrentRole, isLegislativeRole } from '../sources/openstates-executive.ts';
import { WA_HOUSE_URL, waHouseNameMatches } from '../sources/wa-house.ts';
import type { KnownInput } from './s02-known.ts';

type Positioned = { person: string; proof: FieldMetaRow };

export function housePositions(input: KnownInput) {
  const { state, openStates, legislature, today } = input;
  const seats = new Map<string, Positioned | null>();
  const lettered = state === 'ID' && input.stateFips === '16';
  const numbered = state === 'WA' && input.stateFips === '53';
  if (!lettered && !numbered) return seats;

  // Inspect the source before the normal person-ID deduplication. A conflicting second district
  // cannot be hidden by the first row. The separate roles archive can veto a claim, never make one.
  const seen = new Set<string>();
  const repeated = new Set<string>();
  for (const row of openStates) {
    if (seen.has(row.id)) repeated.add(row.id);
    seen.add(row.id);
  }
  const otherClaims = new Map<string, Set<string>>();
  if (lettered && legislature) {
    for (const person of legislature.rows.values()) {
      if (person.state !== state) continue;
      for (const role of person.roles) {
        if (role.type !== 'lower' || !role.district || !isCurrentRole(role, today)) continue;
        const label = role.district.trim().toUpperCase();
        const ids = otherClaims.get(label) ?? new Set<string>();
        ids.add(person.id);
        otherClaims.set(label, ids);
      }
    }
  }

  for (const row of openStates) {
    if (row.currentChamber !== 'lower') continue;
    const label = row.currentDistrict.trim().toUpperCase();
    let slot: string;
    let proof: FieldMetaRow;
    if (lettered) {
      const geoid = toGeoid('lower', label);
      if (!geoid || !/[AB]$/.test(label)) continue;
      slot = `tiger:sldl:${geoid}|Position ${label.slice(-1)}`;
      proof = {
        source_url: 'https://data.openstates.org/people/current/id.csv',
        quote: row.name,
        checked_at: input.openStatesCheckedAt,
        confidence: 'medium',
      };
    } else {
      const match = input.waHouse?.get(row.id);
      if (
        !match ||
        match.district !== label ||
        !/^(?:[1-9]|[1-4][0-9])$/.test(label) ||
        match.party !== row.currentParty ||
        !match.quote.trim() ||
        !waHouseNameMatches(match.name, row, legislature?.rows.get(row.id), today)
      )
        continue;
      slot = `tiger:sldl:53${label.padStart(3, '0')}|Position ${String(match.position)}`;
      proof = {
        source_url: WA_HOUSE_URL,
        quote: match.quote,
        checked_at: input.now.toISOString(),
        confidence: 'medium',
      };
    }
    const roles = legislature?.rows.get(row.id);
    const current = roles?.roles.filter(
      (r) => isLegislativeRole(r.type) && isCurrentRole(r, today),
    );
    const conflict =
      roles &&
      (roles.state !== state ||
        roles.id !== row.id ||
        !current?.length ||
        current.some((r) => r.type !== 'lower' || r.district?.trim().toUpperCase() !== label));
    const claims = otherClaims.get(label);
    const disputed = claims && (claims.size !== 1 || !claims.has(row.id));
    const unsafe =
      seats.has(slot) ||
      repeated.has(row.id) ||
      conflict ||
      disputed ||
      looksPersonal(proof.quote ?? '');
    seats.set(slot, unsafe ? null : { person: `openstates:${row.id}`, proof });
  }
  return seats;
}
