import { nameKey } from '@citizenrun/shared';
import type { BJurisdiction, BOffice } from '@citizenrun/shared';
import { iowaDirectories, iowaTerm } from '../../sources/state-local-rosters/ia.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import type { DirectoryHolder } from './state.ts';

const bySource = new Map(iowaDirectories.map((source) => [source.key, source]));
type Target = { unit: string; slug: string };

function officeOf(role: string | null) {
  switch (role) {
    case 'Mayor':
      return { kind: 'city', title: 'Mayor', type: 'mayor', seats: 1 };
    case 'City Council':
      return { kind: 'city', title: 'Council', type: 'city-council', seats: 5 };
    case 'Board of Directors':
      return { kind: 'school', title: 'Board of Directors', type: 'school-board', seats: 5 };
    case null:
    default:
      return null;
  }
}

function unique<T>(rows: readonly T[], key: (row: T) => string) {
  const map = new Map<string, T | null>();
  for (const row of rows) {
    const id = key(row);
    map.set(id, map.has(id) ? null : row);
  }
  return map;
}

// The county register sometimes omits the school district suffix. Require the full stem and
// exactly one district in the state, then independently check the office's primary county.
export function iowaSeats(input: {
  readonly rows: readonly DirectoryHolder[];
  readonly units: readonly BJurisdiction[];
  readonly refs?: readonly OfficeRefRow[];
  readonly records?: ReadonlyMap<
    string,
    Pick<BOffice, 'title' | 'placeholder'> & Partial<Pick<BOffice, 'district_key'>>
  >;
  readonly today: string;
}) {
  const placements = new Map<DirectoryHolder, Target>();
  if (!input.refs || !input.records) return placements;
  const units = unique(
    input.units.filter((u) => u.state === 'IA'),
    (u) => u.kind + '|' + u.name,
  );
  const refs = unique(input.refs, (r) => r.jurisdiction_key + '|' + r.office_type_id);
  const groups = new Map<string, { unit: string; size: number; rows: DirectoryHolder[] }>();
  for (const row of input.rows) {
    const source = bySource.get(row.directory);
    const target = officeOf(row.office_title);
    if (
      !source ||
      source.url !== row.source_url ||
      !target ||
      target.kind !== source.kind ||
      row.unit_kind !== (source.kind === 'city' ? 'city' : 'school_district') ||
      !row.name ||
      !row.term_end ||
      (row.seat !== null && (row.seat !== 'At Large' || target.seats !== 5)) ||
      row.term_start !== null ||
      !iowaTerm(row.term_end, input.today) ||
      !iowaTerm(row.term_end, row.read_on) ||
      row.read_on > input.today ||
      !(Date.parse(input.today) - Date.parse(row.read_on) <= 7 * 86400000) ||
      row.quote !==
        [
          row.unit_name,
          row.office_title,
          row.name,
          ...(row.seat ? [row.seat] : []),
          'Term Ends: ' + row.term_end,
        ].join(' … ')
    )
      continue;
    const expected =
      source.kind === 'city'
        ? row.unit_name + ' city'
        : row.unit_name.endsWith(' School District')
          ? row.unit_name
          : row.unit_name + ' Community School District';
    const unit = units.get(row.unit_kind + '|' + expected);
    if (!unit || unit.census_active === false) continue;
    const ref = refs.get(unit.source_key + '|' + target.type);
    if (
      !ref ||
      ref.origin !== 's04-expand' ||
      ref.jurisdiction_kind !== unit.kind ||
      ref.county_geoid !== source.fips ||
      ref.seats !== target.seats ||
      ref.district_key.startsWith('ward:')
    )
      continue;
    const record = input.records.get(ref.slug);
    if (
      !record ||
      record.placeholder ||
      record.title !== unit.name + ' ' + target.title ||
      record.district_key !== ref.district_key
    )
      continue;
    const group = groups.get(ref.slug) ?? { unit: unit.source_key, size: target.seats, rows: [] };
    group.rows.push(row);
    groups.set(ref.slug, group);
  }
  for (const [slug, group] of groups) {
    const names = new Set(group.rows.map((r) => nameKey(r.first, r.last)));
    if (
      new Set(group.rows.map((r) => r.seat)).size !== 1 ||
      group.rows.length !== group.size ||
      names.has(null) ||
      names.size !== group.size
    )
      continue;
    for (const row of group.rows) placements.set(row, { unit: group.unit, slug });
  }
  return placements;
}
