import { isRosterReadKept } from './roster-retention.ts';
import { nameKey } from '@citizenrun/shared';
import type { BJurisdiction, BOffice } from '@citizenrun/shared';
import {
  isIowaAppointedTownship,
  normalizeIowaTownshipName,
} from '../../lib/ia-appointed-townships.ts';
import { iowaDirectories, iowaTerm } from '../../sources/state-local-rosters/ia.ts';
import {
  countyBalance,
  countyRule,
  countyQuote,
  iowaTownshipQuote,
  iowaTownshipTerm,
} from '../../sources/state-local-rosters/ia-county.ts';
import {
  extensionDay,
  extensionQuote,
  extensionSource,
} from '../../sources/state-local-rosters/ia-extension.ts';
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
    case 'Township Trustee':
      return { kind: 'township', title: 'Board of Trustees', type: 'township-board', seats: 3 };
    case 'Township Clerk':
      return { kind: 'township', title: 'Clerk', type: 'township-officer', seats: 1 };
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

function iaUnitKey(name: string) {
  return name
    .toLowerCase()
    .replace(/['’]/gu, '')
    .replace(/[.-]/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
    .replace(/\bst\b/gu, 'saint')
    .replace(/\bmt\b/gu, 'mount');
}

function iaSchoolName(name: string) {
  if (/ School District$/iu.test(name))
    return name.replace(/\bComm\.?\s+School District$/iu, 'Community School District');
  if (/\b(?:C\.?S\.?D\.?|Comm\.?\s+Schools?|Community Schools?)$/iu.test(name))
    return name.replace(
      /\b(?:C\.?S\.?D\.?|Comm\.?\s+Schools?|Community Schools?)$/iu,
      'Community School District',
    );
  return name + ' Community School District';
}

export function iowaCountyConflicts(
  current: readonly { office_key: string; until: string | null }[],
  vacancies: readonly { office_key: string }[],
  observations: readonly { officeKey: string }[],
  duplicates: ReadonlySet<string>,
) {
  return new Set([
    ...duplicates,
    ...current.filter((c) => c.until === null).map((c) => c.office_key),
    ...vacancies.map((c) => c.office_key),
    ...observations.map((c) => c.officeKey),
  ]);
}

// The county register sometimes omits the school district suffix. Require the full stem and
// exactly one district in the state, then independently check the office's primary county.
export function iowaSeats(input: {
  readonly iowaBlocked?: ReadonlySet<string>;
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
    input.units.filter((u) => u.state === 'IA' && u.kind !== 'township'),
    (u) => u.kind + '|' + iaUnitKey(u.name),
  );
  const townshipUnits = unique(
    input.units.filter((u) => u.state === 'IA' && u.kind === 'township'),
    (u) => {
      const county = /^tiger:cousub:(19\d{3})\d{5}$/u.exec(u.source_key)?.[1] ?? '';
      return county + '|' + normalizeIowaTownshipName(u.name);
    },
  );
  const refs = unique(input.refs, (r) => r.jurisdiction_key + '|' + r.office_type_id);
  const soilByCounty = unique(
    input.refs.filter((r) => r.office_type_id === 'soil-water-conservation-board'),
    (r) => r.county_geoid ?? '',
  );
  const groups = new Map<
    string,
    { unit: string; size: number; allowPartial: boolean; rows: DirectoryHolder[] }
  >();
  for (const row of input.rows) {
    const source = bySource.get(row.directory) ?? extensionSource(row.directory, row.source_url);
    if (
      !source ||
      source.url !== row.source_url ||
      !row.name ||
      !row.office_title ||
      !row.term_end ||
      row.term_start !== null ||
      row.read_on > input.today ||
      !isRosterReadKept(row.read_on, input.today)
    )
      continue;
    const county =
      source.kind === 'county' || source.kind === 'university'
        ? countyRule(source, row.office_title, row.term_end, input.today)
        : null;
    const soil = county?.type === 'soil-water-conservation-board';
    const target = county ?? officeOf(row.office_title);
    if (!target) continue;
    let unit: BJurisdiction | null | undefined;
    if (source.kind === 'county' || source.kind === 'university') {
      let expected = source.county + ' County';
      if (soil) {
        const matches = input.units.filter(
          (u) =>
            u.kind === 'special_district' &&
            u.state === 'IA' &&
            [
              expected + ' Soil and Water Conservation District',
              expected + ' Soil Conservation District',
            ].includes(u.name),
        );
        if (matches.length !== 1 || !matches[0]) continue;
        expected = matches[0].name;
      }
      if (
        !county ||
        row.unit_kind !== (soil ? 'special_district' : 'county') ||
        row.unit_name !== (soil ? row.office_title : expected) ||
        row.seat !== null ||
        row.body_name !== null ||
        row.role !== null ||
        !countyRule(source, row.office_title, row.term_end, row.read_on) ||
        (source.kind === 'university'
          ? !extensionDay(input.today) ||
            !extensionDay(row.read_on) ||
            row.term_years !== null ||
            row.quote !== extensionQuote(source, row.name, row.term_end)
          : row.term_years !== 4 ||
            row.quote !== countyQuote(source, row.office_title, row.name, row.term_end))
      )
        continue;
      unit = units.get(row.unit_kind + '|' + iaUnitKey(expected));
    } else if (source.kind === 'township') {
      if (
        !('kind' in target) ||
        target.kind !== 'township' ||
        row.unit_kind !== 'township' ||
        (row.office_title !== 'Township Trustee' && row.office_title !== 'Township Clerk') ||
        row.seat !== null ||
        row.body_name !== null ||
        row.role !== null ||
        row.term_years !== 4 ||
        isIowaAppointedTownship(source.fips, row.unit_name) ||
        iowaTownshipTerm(row.term_end, input.today) !== row.term_end ||
        iowaTownshipTerm(row.term_end, row.read_on) !== row.term_end ||
        row.quote !==
          iowaTownshipQuote(source, row.unit_name, row.office_title, row.name, row.term_end)
      )
        continue;
      unit = townshipUnits.get(source.fips + '|' + normalizeIowaTownshipName(row.unit_name));
    } else {
      if (
        !('kind' in target) ||
        target.kind !== source.kind ||
        row.unit_kind !== (source.kind === 'city' ? 'city' : 'school_district') ||
        (row.seat !== null && (row.seat !== 'At Large' || target.seats !== 5)) ||
        !iowaTerm(row.term_end, input.today) ||
        !iowaTerm(row.term_end, row.read_on) ||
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
        source.kind === 'city' ? row.unit_name + ' city' : iaSchoolName(row.unit_name);
      unit = units.get(row.unit_kind + '|' + iaUnitKey(expected));
    }
    if (!unit || unit.census_active === false) continue;
    if (source.kind === 'township' && isIowaAppointedTownship(source.fips, unit.name)) continue;
    const ref = refs.get(unit.source_key + '|' + target.type);
    if (
      !ref ||
      ref.origin !== 's04-expand' ||
      ref.jurisdiction_kind !== unit.kind ||
      ref.county_geoid !== source.fips ||
      ref.seats !== target.seats ||
      (source.kind === 'township' && ref.district_key !== unit.source_key) ||
      (county &&
        (!input.iowaBlocked ||
          input.iowaBlocked.has(ref.slug) ||
          unit.census_active !== true ||
          ref.template_key !== county.template ||
          (soil
            ? soilByCounty.get(source.fips) !== ref ||
              ref.district_key !== 'county_approx:' + unit.source_key ||
              ref.body_size !== 5 ||
              ref.template_seats !== 5 ||
              ref.term_years !== 4 ||
              ref.partisan !== false ||
              ref.track_set !== 'ia_district_swcd' ||
              ref.schedule !== 'ia_district_general'
            : ref.district_key !== 'tiger:county:' + source.fips))) ||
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
    const group = groups.get(ref.slug) ?? {
      unit: unit.source_key,
      size: target.seats,
      allowPartial: source.kind === 'township' && target.seats === 3,
      rows: [],
    };
    group.rows.push(row);
    groups.set(ref.slug, group);
  }
  for (const [slug, group] of groups) {
    const names = new Set(group.rows.map((r) => nameKey(r.first, r.last)));
    const first = group.rows[0];
    const isSchoolBoard =
      first?.unit_kind === 'school_district' && first.office_title === 'Board of Directors';
    const countOk =
      isSchoolBoard || group.allowPartial
        ? group.rows.length >= 1 && group.rows.length <= group.size
        : group.rows.length === group.size;
    if (
      !countOk ||
      names.has(null) ||
      names.size !== group.rows.length ||
      ((group.size === 9 || first?.unit_kind === 'special_district') &&
        (!countyBalance(
          group.rows.map((r) => r.term_end),
          group.size,
        ) ||
          new Set(group.rows.map((r) => r.read_on)).size !== 1 ||
          new Set(group.rows.map((r) => r.office_title)).size !== 1))
    )
      continue;
    for (const row of group.rows) placements.set(row, { unit: group.unit, slug });
  }
  return placements;
}
