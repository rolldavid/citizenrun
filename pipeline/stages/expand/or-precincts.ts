import type { FieldMetaRow } from '@citizenrun/shared';
import { MARION, MULTNOMAH, oregonPrecinct } from '../../sources/or-precincts.ts';
import type { OfficeEntry } from '../../templates/schema.ts';
import type { EntryTarget } from './offices.ts';

export function multnomahQuota(entry: OfficeEntry, target: EntryTarget) {
  if (!target.ownDistrictKey.startsWith(MULTNOMAH.prefix))
    throw Error('Unreviewed Multnomah committee scope');
  return oregonQuota(entry, target);
}

export function oregonQuota(entry: OfficeEntry, target: EntryTarget) {
  const resolved = oregonPrecinct(target.ownDistrictKey);
  if (!resolved) throw Error('Unreviewed Oregon committee precinct');
  const { map, code } = resolved;
  const party = target.party?.key;
  if (
    !code ||
    target.countyGeoid !== map.county ||
    target.jurisdictionKind !== 'party' ||
    (party !== 'democratic' && party !== 'republican') ||
    target.party?.selection !== 'primary_ballot' ||
    target.jurisdictionKey !== 'party:OR:' + map.county + ':' + party ||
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
    throw Error(
      'Unreviewed ' +
        (map.county === MULTNOMAH.county
          ? 'Multnomah'
          : map.county === MARION.county
            ? 'Marion'
            : 'Lane') +
        ' committee scope',
    );
  const count = map.count(code);
  if (count === null) return null;
  const lane = map.county === '41039';
  const meta: FieldMetaRow =
    map.county === MARION.county
      ? {
          checked_at: MARION.checkedAt,
          source_url: MARION.allocation,
          second_source_url: MARION.directory,
          confidence: 'medium',
          quote: code + ' … ' + String(count),
          rule_citation:
            'Marion County, May 2026 PCP Calculation Report dated September 4, 2025, precinct ' +
            code +
            ', Number Of PCPs',
        }
      : lane
        ? {
            checked_at: map.checkedAt,
            source_url: map.allocation,
            // These are two tabulations from one publisher. Do not count a second publisher.
            confidence: 'medium',
            quote:
              'Precinct Committee Person - ' +
              (party === 'democratic' ? 'Democrat' : 'Republican') +
              ' - ' +
              code +
              (party === 'democratic' ? ' (DEM)' : ' (REP)') +
              ' (Vote for ' +
              String(count) +
              ')',
            rule_citation:
              'Lane County, May 19, 2026 primary, Statement of Votes Cast by Contests, precinct ' +
              code,
          }
        : {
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
