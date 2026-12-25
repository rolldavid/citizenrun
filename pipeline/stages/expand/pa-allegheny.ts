// Rule III §1 and Allegheny's May primary independently establish two
// precinct members. §2 officers are separate. The membership page and rule
// disagree on frequency, so leave the schedule and term unspecified.
import { createHash } from 'node:crypto';
import type { BDistrict, FieldMetaRow } from '@citizenrun/shared';
import type { OfficeEntry } from '../../templates/schema.ts';
import type { EntryTarget } from './offices.ts';

export const ALLEGHENY_2026 = {
  checkedAt: '2026-12-20T23:38:07.000Z',
  // Next Pennsylvania general primary (fourth Tuesday in April 2028, 25 P.S. § 2753).
  recheckOn: '2028-04-25',
  party: 'party:PA:42003:democratic',
  unit: 'Allegheny County Democratic Party',
  membership: 'https://www.alleghenydems.com/committee-members',
  rules:
    'https://www.alleghenydems.com/api/members/doc/internalDoc-seed-allegheny-county-democratic-committee-by-laws',
  primary:
    'https://results.enr.clarityelections.com/PA/Allegheny/126196/374579/reports/detailxml.zip',
  primaryHash: 'a388f43c3f323cbc595481249cb3fac918792fbea10dcd4c18d9e881ade36a11',
  totals: {
    districts: 1325,
    primary: 1327,
    agreed: 1176,
    vtdHash: '41388b2313301cf11a15c7e6841cd95576292f717fb8c119a324169164184275',
    primaryLabels: 'e4c8465ae5ae0f8bd79a2e8cc8ff7aa3244d14b98bc2479c8a15c4d061973ec8',
    agreedHash: 'c680335cc26afb79acbc5b12c1bfb91f215cb1b954efa097134c12efaeb7e218',
  },
} as const;

type District = Pick<
  BDistrict,
  'source_key' | 'name' | 'jurisdiction_key' | 'geometry_quality' | 'level'
>;
const digest = (rows: unknown[]) =>
  createHash('sha256').update(JSON.stringify(rows.sort())).digest('hex');
const town = (label: string) => label.split(/ WARD | DISTRICT /u)[0] ?? '';

function labelsOf(vtds: readonly District[]) {
  const pairs = new Map<string, string>();
  for (const d of vtds) {
    const label = /^Precinct (.+) \(2020 map\)$/u.exec(d.name)?.[1];
    if (
      !label ||
      d.jurisdiction_key !== 'state:PA' ||
      d.level !== 'special' ||
      d.geometry_quality !== 'exact' ||
      !/^tiger:vtd:42003[A-Z0-9]{6}$/u.test(d.source_key) ||
      pairs.has(d.source_key)
    )
      return null;
    pairs.set(d.source_key, label);
  }
  return pairs;
}

// Replay with just the Democratic County Committee captions, party codes,
// magnitudes and region from the registered Clarity export. A null inferred
// party (write-ins only) still requires an explicit DEM contest caption.
export function reviewAllegheny(
  vtds: readonly District[],
  rows: readonly (readonly [string, string | null, number | null, string | null])[],
) {
  const pairs = labelsOf(vtds);
  if (!pairs || !rows.length) return null;
  const races = new Map<string, Set<string>>();
  for (const [caption, party, voteFor, region] of rows) {
    const match = /^DEM County Committee (Female|Male) Member (.+)$/u.exec(caption);
    if (
      !match?.[1] ||
      !match[2] ||
      region !== 'Allegheny' ||
      (party !== null && party !== 'DEM') ||
      voteFor !== 1
    )
      return null;
    const label = match[2].toUpperCase().replace(/\b(WARD|DISTRICT) (\d)\b/gu, '$1 0$2');
    const group = races.get(label) ?? new Set<string>();
    if (group.has(match[1])) return null;
    group.add(match[1]);
    races.set(label, group);
  }
  if ([...races.values()].some((g) => g.size !== 2)) return null;
  const exclude = new Set<string>(),
    seen = new Set<string>();
  for (const label of pairs.values()) {
    if (seen.has(label) || !races.has(label)) exclude.add(town(label));
    seen.add(label);
  }
  for (const label of races.keys()) if (!seen.has(label)) exclude.add(town(label));
  const agreed = [...pairs].filter(([, label]) => !exclude.has(town(label)));
  return {
    districts: pairs.size,
    primary: races.size,
    agreed: agreed.length,
    vtdHash: digest([...pairs]),
    primaryLabels: digest([...races.keys()]),
    agreedHash: digest(agreed),
    excluded: [...new Set([...seen].map(town).filter((t) => exclude.has(t)))].sort(),
  };
}

export function alleghenyReviewActive(today: string, now: Date) {
  const { checkedAt, recheckOn } = ALLEGHENY_2026;
  const instant = now.toISOString();
  return (
    today >= checkedAt.slice(0, 10) &&
    today < recheckOn &&
    instant >= checkedAt &&
    instant.slice(0, 10) < recheckOn
  );
}

// reviewAllegheny excludes whole municipalities on any split, duplicate,
// changed name or missing precinct. No claim of unchanged 2020 boundaries.
const excluded = new Set([
  'BALDWIN',
  'BLAWNOX',
  'CHALFANT',
  'COLLIER',
  'ELIZABETH',
  'FRAZER',
  'HEIDELBERG',
  'JEFFERSON HILLS',
  'LEETSDALE',
  'MCDONALD',
  'MOON',
  'MOUNT LEBANON',
  'MOUNT OLIVER',
  'RANKIN',
  'SOUTH FAYETTE',
  'SPRINGDALE',
  'THORNBURG',
  'TRAFFORD',
  'UPPER ST. CLAIR',
]);
export function reviewedAlleghenyPairs(agreed: [string, string][]) {
  const { totals } = ALLEGHENY_2026;
  return agreed.length === totals.agreed && digest(agreed) === totals.agreedHash;
}
export function alleghenyPrecincts(vtds: readonly District[], today: string, now: Date) {
  const { totals } = ALLEGHENY_2026;
  if (!alleghenyReviewActive(today, now) || vtds.length !== totals.districts) return null;
  const pairs = labelsOf(vtds);
  if (!pairs || digest([...pairs]) !== totals.vtdHash) return null;
  const agreed = [...pairs].filter(([, label]) => !excluded.has(town(label)));
  return reviewedAlleghenyPairs(agreed) ? new Map(agreed) : null;
}

export function alleghenyQuota(
  entry: OfficeEntry,
  target: EntryTarget,
  precincts: ReadonlyMap<string, string>,
) {
  const label = precincts.get(target.ownDistrictKey);
  if (
    !label ||
    !/^tiger:vtd:42003[A-Z0-9]{6}$/u.test(target.ownDistrictKey) ||
    target.jurisdictionKey !== ALLEGHENY_2026.party ||
    target.jurisdictionKind !== 'party' ||
    target.countyGeoid !== '42003' ||
    target.party?.key !== 'democratic' ||
    target.party.selection !== 'primary_ballot' ||
    entry.district !== null ||
    entry.partisan?.value !== true ||
    entry.key !== 'county-committee-member' ||
    entry.office_type !== 'party-precinct-committee' ||
    entry.schedule !== 'pa_party_county_committee' ||
    entry.track_set !== 'pa_party_county_committee' ||
    entry.seats.count !== null ||
    entry.placeholder !== true ||
    entry.per_precinct !== true ||
    entry.seats.arrangement !== 'at_large' ||
    entry.title !== '{jurisdiction} County Committee Member'
  )
    return null;
  const meta: FieldMetaRow = {
    source_url: ALLEGHENY_2026.rules,
    second_source_url: ALLEGHENY_2026.primary,
    quote:
      'The County Committee shall be composed of two (2) members from each voting precinct in the County',
    checked_at: ALLEGHENY_2026.checkedAt,
    confidence: 'medium',
    rule_citation:
      'Allegheny County Democratic Committee Rule III §1, 2026 primary, one Male Member and one Female Member, ' +
      label,
  };
  const scoped = { ...entry };
  delete scoped.placeholder;
  return { entry: scoped, seats: { seats: 2, templateSeats: 2, meta } };
}
