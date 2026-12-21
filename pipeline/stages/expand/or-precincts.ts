import type { FieldMetaRow } from '@citizenrun/shared';
import { MULTNOMAH, multnomahCode, multnomahCount } from '../../sources/or-precincts.ts';
import type { OfficeEntry } from '../../templates/schema.ts';
import type { EntryTarget } from './offices.ts';

export function multnomahQuota(entry: OfficeEntry, target: EntryTarget) {
  const code = multnomahCode(target.ownDistrictKey);
  const party = target.party?.key;
  if (
    !code ||
    target.countyGeoid !== MULTNOMAH.county ||
    target.jurisdictionKind !== 'party' ||
    (party !== 'democratic' && party !== 'republican') ||
    target.party?.selection !== 'primary_ballot' ||
    target.jurisdictionKey !== 'party:OR:41051:' + party ||
    entry.key !== 'precinct-committeeperson' ||
    entry.office_type !== 'party-precinct-committee' ||
    entry.title !== '{jurisdiction} Precinct Committeeperson' ||
    entry.district !== null ||
    entry.seats.arrangement !== 'at_large' ||
    entry.seats.count !== null ||
    entry.partisan?.value !== true ||
    entry.placeholder !== true ||
    entry.per_precinct !== true ||
    entry.schedule !== 'or_party_primary' ||
    entry.track_set !== 'or_party_precinct_committee'
  )
    throw Error('Unreviewed Multnomah committee scope');
  const count = multnomahCount(code);
  if (count === null) return null;
  const meta: FieldMetaRow = {
    checked_at: MULTNOMAH.checkedAt,
    source_url: MULTNOMAH.allocation,
    second_source_url: MULTNOMAH.directory,
    confidence: 'medium',
    quote: code + ' … ' + String(count),
    rule_citation:
      'Multnomah County, PCP calculation for May 2026 primary, precinct ' +
      code +
      ', Number Of PCPs',
  };
  const scoped = { ...entry };
  delete scoped.placeholder;
  return { entry: scoped, seats: { seats: count, templateSeats: count, meta } };
}
