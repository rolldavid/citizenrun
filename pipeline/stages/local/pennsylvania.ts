import { isRosterReadKept } from './roster-retention.ts';
import type { BJurisdiction, BOffice } from '@citizenrun/shared';
import { PA_DCED_OFFICIALS, PA_REPORT_PAGE } from '../../sources/state-local-rosters/pa.ts';
import {
  buildPaCountyCorroborationIndex,
  paRosterEvidence,
  completePaGroup,
} from '../../sources/state-local-rosters/pa-statewide.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import type { DirectoryHolder } from './state.ts';

type Target = { unit: string; slug: string; size: number };
type Candidate = Target & { district: string; county: string };

function paUnitKey(name: string) {
  return name
    .toUpperCase()
    .replace(/['’]/gu, '')
    .replace(/[.-]/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
    .replace(/\bST\b/gu, 'SAINT')
    .replace(/\bMT\b/gu, 'MOUNT');
}
export function pennsylvaniaSeats(input: {
  readonly rows: readonly DirectoryHolder[];
  readonly units: readonly BJurisdiction[];
  readonly refs?: readonly OfficeRefRow[];
  readonly records?: ReadonlyMap<
    string,
    Pick<BOffice, 'title' | 'placeholder'> & Partial<Pick<BOffice, 'district_key'>>
  >;
  readonly today: string;
}) {
  const placed = new Map<DirectoryHolder, Target>();
  if (!input.refs || !input.records) return placed;
  const units = new Map(
    input.units
      .filter((u) => u.state === 'PA' && u.census_active === true)
      .map((u) => [u.source_key, u]),
  );
  const counties = new Map<string, string | null>();
  for (const ref of input.refs) {
    const u = units.get(ref.jurisdiction_key),
      fips = ref.county_geoid;
    if (
      !u ||
      u.kind !== 'county' ||
      ref.jurisdiction_kind !== 'county' ||
      !fips ||
      !/^42\d{3}$/.test(fips) ||
      ref.district_key !== 'tiger:county:' + fips ||
      !u.name.endsWith(' County')
    )
      continue;
    const name = u.name.slice(0, -7).toUpperCase();
    counties.set(fips, counties.has(fips) && counties.get(fips) !== name ? null : name);
  }
  const targets = new Map<string, Candidate | null>();
  for (const ref of input.refs) {
    const u = units.get(ref.jurisdiction_key),
      fips = ref.county_geoid,
      record = input.records.get(ref.slug);
    if (
      !u ||
      !fips ||
      !record ||
      record.placeholder ||
      ref.origin !== 's04-expand' ||
      ref.jurisdiction_kind !== u.kind ||
      record.district_key !== ref.district_key
    )
      continue;
    const county = counties.get(fips);
    if (!county) continue;
    const town = u.kind === 'township' && u.name.endsWith(' township');
    const borough =
      u.kind === 'city' && (u.name.endsWith(' borough') || u.name === 'South New Castle CDP');
    if (
      town
        ? !/^tiger:cousub:42\d{8}$/.test(ref.district_key) ||
          !ref.district_key.startsWith('tiger:cousub:' + fips)
        : !borough || !/^tiger:place:42\d{5}$/.test(ref.district_key)
    )
      continue;
    const expected = record.title.slice(u.name.length + 1);
    const type =
      expected === 'Auditor' || expected === 'Tax Collector'
        ? town
          ? 'township-officer'
          : 'city-officer'
        : expected === 'Mayor' && borough
          ? 'mayor'
          : expected === 'Council' &&
              borough &&
              ref.template_key === 'borough-council' &&
              ref.body_size === 7 &&
              ref.term_years === 4
            ? 'city-council'
            : expected === 'Board of Supervisors' && town
              ? 'township-board'
              : null;
    if (record.title !== u.name + ' ' + expected || ref.office_type_id !== type) continue;
    const unitName = u.name === 'South New Castle CDP' ? 'South New Castle borough' : u.name;
    const key = county + '|' + paUnitKey(unitName) + '|' + expected.toUpperCase();
    targets.set(
      key,
      targets.has(key)
        ? null
        : {
            unit: u.source_key,
            slug: ref.slug,
            size: ref.seats,
            county: fips,
            district: ref.district_key,
          },
    );
  }
  const countyCorroboration = buildPaCountyCorroborationIndex(
    input.rows
      .filter(
        (row) =>
          (row.directory === 'pa-lycoming-local-directory' ||
            row.directory === 'pa-indiana-tax-collectors') &&
          row.name !== null &&
          row.read_on <= input.today &&
          isRosterReadKept(row.read_on, input.today),
      )
      .map((row) => ({
        county:
          row.directory === 'pa-lycoming-local-directory'
            ? 'LYCOMING'
            : row.directory === 'pa-indiana-tax-collectors'
              ? 'INDIANA'
              : null,
        unitName: row.unit_name,
        unitKind: row.unit_kind,
        officeTitle: row.office_title,
        first: row.first,
        last: row.last,
        termEnd: row.term_end,
        sourceUrl: row.source_url,
      })),
  );
  const groups = new Map<
    Target,
    { row: DirectoryHolder; e: NonNullable<ReturnType<typeof paRosterEvidence>> }[]
  >();
  for (const row of input.rows) {
    if (
      row.directory !== PA_DCED_OFFICIALS.key ||
      row.source_url !== PA_REPORT_PAGE ||
      !row.name ||
      row.term_start !== null ||
      row.seat !== null ||
      row.read_on > input.today ||
      !isRosterReadKept(row.read_on, input.today)
    )
      continue;
    const e = paRosterEvidence(row.quote, input.today, countyCorroboration);
    if (
      !e ||
      e.row.asOf === null ||
      e.row.asOf > row.read_on ||
      e.row.asOf !== row.as_of ||
      e.row.officeTitle !== row.office_title ||
      (!e.corroborated && e.row.termEnd !== row.term_end) ||
      e.row.unit.kind !== row.unit_kind ||
      e.row.unit.name !== row.unit_name ||
      e.row.holder?.full !== row.name ||
      e.row.holder.first !== row.first ||
      e.row.holder.last !== row.last ||
      e.row.holder.middle !== row.middle ||
      e.row.holder.suffix !== row.suffix
    )
      continue;
    const target = targets.get(
      e.county +
        '|' +
        paUnitKey([row.unit_name, row.unit_kind].join(' ')) +
        '|' +
        e.role.toUpperCase(),
    );
    if (!target || target.size !== e.seats) continue;
    if (
      e.role === 'Council' &&
      e.council !== null &&
      (e.council.unit !== target.unit ||
        e.council.district !== target.district ||
        e.council.county !== target.county)
    )
      continue;
    const group = groups.get(target) ?? [];
    group.push({ row, e });
    groups.set(target, group);
  }
  for (const [target, group] of groups) {
    // Never reconstruct a group by joining fragments of different reports.
    if (
      new Set(group.map((g) => g.row.read_on)).size !== 1 ||
      group.length > target.size ||
      !completePaGroup(group.map((g) => g.e))
    )
      continue;
    const { unit, slug, size } = target;
    const office = { unit, slug, size };
    for (const { row, e } of group) if (e.current) placed.set(row, office);
  }
  return placed;
}
