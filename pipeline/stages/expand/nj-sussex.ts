// Sussex County clerk's member lists have the same 119 districts in both
// parties. Compare the entire label set and the staged name-to-VTD pairs.
// This does not establish that boundaries have been unchanged since 2020.
import { createHash } from 'node:crypto';
import type { BDistrict, FieldMetaRow } from '@citizenrun/shared';
import type { OfficeEntry } from '../../templates/schema.ts';
import type { EntryTarget } from './offices.ts';

export const SUSSEX_2026 = {
  listing: 'https://www.sussexcountyclerk.org/217/Party-County-Committee',
  checkedAt: '2026-12-21T00:37:36.000Z',
  democratic:
    'https://www.sussexcountyclerk.org/DocumentCenter/View/4830/2026-Nov-9-OFFICIAL-DEM-CC-PDF',
  republican:
    'https://www.sussexcountyclerk.org/DocumentCenter/View/4341/2026-May-18-Official-GOP-CC-PDF',
  // The older Republican list confirms the allocation only. Never read its names.
  labelHash: '1043e86d61ede7409f2a5fbc24c22d197086b50ed543db7c515931c795d1d01b',
  pairHash: 'f2accd90a59793d5f6cedc410ce00ee5686c6b2f3798ba4fa0cae3bf2d29cf4e',
  quote:
    'there are 119 districts in Sussex County; each district has two members elected to represent the district',
} as const;

// Municipality codes 01 through 24 from both clerk lists. The first two
// distinguish Andover Borough and Andover Township explicitly.
const towns = [
  'Andover borough',
  'Andover township',
  'Branchville borough',
  'Byram township',
  'Frankford township',
  'Franklin borough',
  'Fredon township',
  'Green township',
  'Hamburg borough',
  'Hampton township',
  'Hardyston township',
  'Hopatcong borough',
  'Lafayette township',
  'Montague township',
  'Newton town',
  'Ogdensburg borough',
  'Sandyston township',
  'Sparta township',
  'Stanhope borough',
  'Stillwater township',
  'Sussex borough',
  'Vernon township',
  'Walpack township',
  'Wantage township',
];
export function sussexLabel(label: string) {
  const m = /^([A-Z]+(?: [A-Z]+)?)-(\d{2})-(\d{2})$/u.exec(label);
  if (!m || !m[2] || !m[3] || !Number(m[3])) return null;
  const town = towns[Number(m[2]) - 1];
  if (!town) return null;
  const exact = town.startsWith('Andover ') ? town : town.split(' ')[0];
  return exact?.toUpperCase() === m[1] ? town + ' voting district ' + String(Number(m[3])) : null;
}
const digest = (rows: unknown[]) =>
  createHash('sha256').update(JSON.stringify(rows.sort())).digest('hex');
export function completeSussex(labels: readonly string[]) {
  return labels.length === 119 && digest([...labels]) === SUSSEX_2026.labelHash;
}
export function reviewedSussexPairs(pairs: [string, string][]) {
  return pairs.length === 119 && digest([...pairs]) === SUSSEX_2026.pairHash;
}
type District = Pick<
  BDistrict,
  'source_key' | 'name' | 'level' | 'jurisdiction_key' | 'geometry_quality'
>;
export function sussexPrecincts(vtds: readonly District[], today: string, now: Date) {
  if (
    today < '2026-12-21' ||
    today >= '2027-03-21' ||
    !(now.getTime() >= Date.parse(SUSSEX_2026.checkedAt))
  )
    return null;
  const pairs: [string, string][] = [];
  for (const d of vtds) {
    const name = /^Precinct (.+) \(2020 map\)$/u.exec(d.name)?.[1];
    if (
      !name ||
      d.jurisdiction_key !== 'state:NJ' ||
      d.geometry_quality !== 'exact' ||
      d.level !== 'special'
    )
      return null;
    pairs.push([d.source_key, name]);
  }
  return reviewedSussexPairs(pairs) ? new Map(pairs) : null;
}
export function sussexQuota(
  entry: OfficeEntry,
  target: EntryTarget,
  reviewed: ReadonlyMap<string, string>,
) {
  const p = target.party?.key;
  const label = reviewed.get(target.ownDistrictKey);
  if (
    !label ||
    (p !== 'democratic' && p !== 'republican') ||
    target.jurisdictionKey !== 'party:NJ:34037:' + p ||
    target.jurisdictionKind !== 'party' ||
    target.countyGeoid !== '34037' ||
    target.party?.selection !== 'primary_ballot' ||
    entry.district !== null ||
    entry.key !== 'county-committee-member' ||
    entry.office_type !== 'party-precinct-committee' ||
    entry.schedule !== 'nj_party_county_committee' ||
    entry.track_set !== 'nj_party_county_committee' ||
    entry.seats.arrangement !== 'at_large' ||
    entry.seats.count !== null ||
    entry.placeholder !== true ||
    entry.per_precinct !== true ||
    entry.partisan?.value !== true ||
    entry.title !== '{jurisdiction} County Committee Member'
  )
    return null;
  const meta: FieldMetaRow = {
    checked_at: SUSSEX_2026.checkedAt,
    source_url: SUSSEX_2026.listing,
    second_source_url: SUSSEX_2026[p],
    confidence: 'medium',
    quote: SUSSEX_2026.quote,
    rule_citation: 'Sussex County Clerk, Municipal / County Committee Membership, ' + label,
  };
  const scoped = { ...entry };
  delete scoped.placeholder;
  return { entry: scoped, seats: { seats: 2, templateSeats: 2, meta } };
}
