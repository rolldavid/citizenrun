// Philadelphia elects members of the Ward Executive Committee by division.
// The quota is for that position, not the ward leader, a city committee
// delegate or the state committee. The lookup geometry remains the 2020 map.
import { createHash } from 'node:crypto';
import type { BDistrict, FieldMetaRow } from '@citizenrun/shared';
import type { OfficeEntry } from '../../templates/schema.ts';
import type { EntryTarget } from './offices.ts';

const proofs = {
  democratic: {
    source_url: 'https://29thwardphila.org/about/',
    quote: 'Each major party (Democratic and Republican) elects two committee people per division.',
  },
  republican: {
    source_url: 'https://phillygop.org/wards',
    quote: 'Each party elects two committee people in every division.',
  },
};

// Reviewed 2026 primary. Recheck both party statements, the Commissioners'
// office and method, the workbook and the active city index before renewing.
// Take just the Race, PartyCode and Precinct columns in memory. Never use
// Selection, Votes or the number of candidates to infer capacity or service.
export const PHILADELPHIA_2026 = {
  checkedAt: '2026-12-20T18:53:23.000Z',
  // Next gubernatorial-year primary for the 2026-2030 Ward Executive Committee term (25 P.S. § 2753).
  recheckOn: '2030-05-21',
  parties: proofs,
  democraticWard: 'https://48thwardphiladelphia.org/who-are-my-committee-people/',
  office:
    'https://vote.phila.gov/news/2026/03/10/2026-primary-election-unofficial-candidate-lists-for-ward-executive-committee/',
  primary: 'https://vote.phila.gov/media/2026_Primary_Committeepeople_Results.xlsx',
  primaryHash: '66bfb67cbc55a2e688f97d18372bd6f9e554701f69ddba0721c9e63155f67093',
  divisions:
    'https://services.arcgis.com/fLeGjb7u4uXqeF9q/arcgis/rest/services/Political_Divisions/FeatureServer/0',
  totals: {
    rows: 6311,
    divisions: 1703,
    groups: 3406,
    conflicts: ['DEM:0304'],
    exact: 1692,
    democratic: 1691,
    republican: 1692,
    activeHash: '14b476b929ba80cf01ef0ef9aecd5a0ebbf8c5ba0626be9d10af85b209a1a472',
    vtdHash: '83b7ac4c03db06a2a250ca8e899fb17332e88eb4f687b8f6b4afa34eedb5a6b5',
  },
} as const;

type District = Pick<
  BDistrict,
  'source_key' | 'name' | 'jurisdiction_key' | 'geometry_quality' | 'level'
>;
const digest = (rows: unknown) => createHash('sha256').update(JSON.stringify(rows)).digest('hex');

// Never parse the VTD number as a division. Several VTD codes differ from
// their named divisions. The digest pins the entire key-to-label relation.
function exactDivisions(vtds: readonly District[]) {
  const labels = new Map<string, string>(),
    ids = new Set<string>();
  for (const d of vtds) {
    if (
      d.jurisdiction_key !== 'state:PA' ||
      d.level !== 'special' ||
      d.geometry_quality !== 'exact' ||
      !/^tiger:vtd:42101[0-9]{6}$/u.test(d.source_key) ||
      ids.has(d.source_key)
    )
      return null;
    ids.add(d.source_key);
    const match = /^Precinct PHILADELPHIA WARD (\d\d) PRECINCT (\d\d) \(2020 map\)$/u.exec(d.name);
    if (match) labels.set(d.source_key, String(match[1]) + String(match[2]));
  }
  if (new Set(labels.values()).size !== labels.size) return null;
  const sorted = [...labels].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return { labels, vtdHash: digest(sorted) };
}

// Reproduce the manifest totals from a fresh review. Refuse incomplete
// party coverage or changed captions. Quarantine an entire race when a
// PartyCode differs even if the rest of the same race looks valid.
export function reviewPhiladelphia(
  vtds: readonly District[],
  active: readonly string[],
  rows: readonly (readonly [race: string, partyCode: string, precinct: string])[],
) {
  const index = exactDivisions(vtds),
    divisions = new Set(active);
  if (
    !index ||
    !active.length ||
    divisions.size !== active.length ||
    active.some((a) => !/^\d{4}$/u.test(a)) ||
    [...index.labels.values()].some((label) => !divisions.has(label))
  )
    return null;
  const groups = new Set<string>(),
    conflicts = new Set<string>();
  for (const [race, party, precinct] of rows) {
    const m = /^WARD EXECUTIVE COMMITTEE (\d\d-\d\d) (DEM|REP) \(VOTE FOR 2\)$/u.exec(
      race.trim().replace(/\s+/gu, ' '),
    );
    const division = precinct.replace('-', '');
    if (!m || m[1] !== precinct || !divisions.has(division)) return null;
    const key = String(m[2]) + ':' + division;
    groups.add(key);
    if (m[2] !== party) conflicts.add(key);
  }
  if (groups.size !== divisions.size * 2) return null;
  const offices = (party: string) =>
    [...index.labels.values()].filter((code) => !conflicts.has(party + ':' + code)).length;
  return {
    rows: rows.length,
    divisions: divisions.size,
    groups: groups.size,
    conflicts: [...conflicts].sort(),
    exact: index.labels.size,
    democratic: offices('DEM'),
    republican: offices('REP'),
    activeHash: digest([...active].sort()),
    vtdHash: index.vtdHash,
  };
}

export function philadelphiaReviewActive(today: string, now: Date) {
  const { checkedAt, recheckOn } = PHILADELPHIA_2026;
  const instant = now.toISOString();
  return (
    today >= checkedAt.slice(0, 10) &&
    today < recheckOn &&
    instant >= checkedAt &&
    instant.slice(0, 10) < recheckOn
  );
}

export function philadelphiaDivisions(vtds: readonly District[], today: string, now: Date) {
  const { totals } = PHILADELPHIA_2026;
  if (!philadelphiaReviewActive(today, now) || vtds.length !== totals.divisions) return null;
  const index = exactDivisions(vtds);
  return index?.vtdHash === totals.vtdHash && index.labels.size === totals.exact
    ? index.labels
    : null;
}

export function divisionQuota(
  entry: OfficeEntry,
  target: EntryTarget,
  divisions: ReadonlyMap<string, string>,
) {
  const division = divisions.get(target.ownDistrictKey);
  const party = target.party?.key;
  if (
    !division ||
    !/^\d{4}$/u.test(division) ||
    !/^tiger:vtd:42101[0-9]{6}$/u.test(target.ownDistrictKey) ||
    (party !== 'democratic' && party !== 'republican') ||
    target.jurisdictionKey !== 'party:PA:42101:' + party ||
    target.countyGeoid !== '42101' ||
    target.jurisdictionKind !== 'party' ||
    target.party?.selection !== 'primary_ballot' ||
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
  const key = (party === 'democratic' ? 'DEM:' : 'REP:') + division;
  if (PHILADELPHIA_2026.totals.conflicts.some((c) => c === key)) return null;
  const meta: FieldMetaRow = {
    ...proofs[party],
    checked_at: PHILADELPHIA_2026.checkedAt,
    confidence: 'medium',
    rule_citation:
      'Philadelphia Ward Executive Committee, 2026 primary, division ' +
      division.slice(0, 2) +
      '-' +
      division.slice(2),
    second_source_url: proofs[party === 'democratic' ? 'republican' : 'democratic'].source_url,
  };
  const scoped = { ...entry, title: '{jurisdiction} Ward Executive Committee Member' };
  delete scoped.placeholder;
  return { entry: scoped, seats: { seats: 2, templateSeats: 2, meta } };
}
