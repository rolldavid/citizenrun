import type { FieldMetaRow } from '@citizenrun/shared';
import { MANHATTAN, manhattanPositions } from '../../sources/ny-manhattan.ts';
import { cityEd } from '../../sources/nyc-precincts.ts';
import type { OfficeEntry } from '../../templates/schema.ts';
import type { EntryTarget } from './offices.ts';

// Only the issuing party and county. The statutory minimum by itself is never
// a position count. Preserve placeholders for the other districts and parties.
export function manhattanQuota(entry: OfficeEntry, target: EntryTarget, day: string) {
  const key = cityEd(target.ownDistrictKey);
  if (
    key?.county !== MANHATTAN.county ||
    target.party?.key !== 'democratic' ||
    day < MANHATTAN.checkedAt.slice(0, 10) ||
    day >= MANHATTAN.reviewBy
  )
    return null;
  if (
    target.countyGeoid !== key.county ||
    target.jurisdictionKey !== 'party:NY:36061:democratic' ||
    target.jurisdictionKind !== 'party' ||
    target.party.selection !== 'primary_ballot' ||
    entry.key !== 'county-committee-member' ||
    entry.office_type !== 'party-precinct-committee' ||
    entry.title !== '{jurisdiction} County Committee Member' ||
    entry.district !== null ||
    entry.seats.arrangement !== 'at_large' ||
    entry.seats.count !== null ||
    entry.partisan?.value !== true ||
    entry.placeholder !== true ||
    entry.per_precinct !== true ||
    entry.schedule !== 'ny_party_county_committee' ||
    entry.track_set !== 'ny_party_county_committee'
  )
    throw Error('Unreviewed New York county committee scope');
  const seats = manhattanPositions(key.code);
  if (!seats) return null;
  const meta: FieldMetaRow = {
    checked_at: MANHATTAN.checkedAt,
    source_url: MANHATTAN.published,
    confidence: 'medium',
    quote: 'ED … AD … Full Name … Part',
    rule_citation:
      'Manhattan Democratic County Committee, 2025 full directory, AD ' +
      key.code.slice(0, 2) +
      ', ED ' +
      key.code.slice(2) +
      '. Count of listed positions including vacancies.',
  };
  const scoped = { ...entry };
  delete scoped.placeholder;
  return { entry: scoped, seats: { seats, templateSeats: seats, meta } };
}
