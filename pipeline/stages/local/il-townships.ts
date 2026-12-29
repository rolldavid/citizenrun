import { isRosterReadKept } from './roster-retention.ts';
import { nameKey, type BJurisdiction, type BOffice } from '@citizenrun/shared';
import {
  illinoisTownships,
  townshipHeading,
  illinoisTownOfficer,
  ilTownPeriod,
} from '../../sources/state-local-rosters/il-townships.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import type { DirectoryHolder } from './state.ts';

type TownRoleSpec = {
  readonly title: string;
  readonly office: string;
  readonly template: string;
  readonly templates?: readonly string[];
  readonly type: string;
  readonly seats: number;
};

const roles: readonly TownRoleSpec[] = [
  {
    title: 'Trustees',
    office: 'Board of Trustees',
    template: 'township-trustees',
    type: 'township-board',
    seats: 4,
  },
  {
    title: 'Supervisors',
    office: 'Supervisor',
    template: 'township-supervisor',
    type: 'township-board',
    seats: 1,
  },
  {
    title: 'Clerks',
    office: 'Clerk',
    template: 'township-clerk',
    type: 'township-officer',
    seats: 1,
  },
  {
    title: 'Highway Commissioners',
    office: 'Highway Commissioner',
    template: 'highway-commissioner',
    type: 'township-officer',
    seats: 1,
  },
  {
    title: 'Assessors',
    office: 'Assessor',
    template: 'township-assessor',
    templates: ['township-assessor', 'township-assessor-small'] as readonly string[],
    type: 'county-assessor',
    seats: 1,
  },
];
type Target = { slug: string; unit: string; seats: number };
const townKey = (name: string) =>
  name
    .toLowerCase()
    .replace(/[’']/gu, '')
    .replace(/\bst\.?\s+/gu, 'saint ')
    .replace(/\bste\.?\s+/gu, 'sainte ')
    .replace(/\bmt\.?\s+/gu, 'mount ')
    .replace(/[-.]/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
export function illinoisTownSeats(input: {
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
  if (!input.refs || !input.records || !ilTownPeriod(input.today)) return placed;
  const units = new Map(
    input.units
      .filter((u) => u.state === 'IL' && u.kind === 'township' && u.census_active === true)
      .map((u) => [u.source_key, u]),
  );
  const targets = new Map<string, Target | null>();
  for (const ref of input.refs) {
    const unit = units.get(ref.jurisdiction_key);
    const role = roles.find((r) =>
      r.templates !== undefined
        ? ref.template_key !== null && r.templates.includes(ref.template_key)
        : r.template === ref.template_key,
    );
    if (
      !unit ||
      !role ||
      !ref.county_geoid ||
      !illinoisTownships.some((s) => s.fips === ref.county_geoid)
    )
      continue;
    const key = ref.county_geoid + '|' + townKey(unit.name) + '|' + role.title;
    const office = input.records.get(ref.slug);
    // A second matching template (including an inactive or split record) is not a tiebreaker.
    if (
      targets.has(key) ||
      !office ||
      office.placeholder ||
      office.title !== unit.name + ' ' + role.office ||
      ref.origin !== 's04-expand' ||
      ref.jurisdiction_kind !== 'township' ||
      ref.schedule !== 'il_township' ||
      ref.office_type_id !== role.type ||
      ref.seats !== role.seats ||
      ref.template_seats !== role.seats ||
      ref.term_years !== 4 ||
      ref.stagger_group !== null ||
      (ref.body_size !== null && ref.body_size !== role.seats) ||
      ref.stagger.length > (role.seats === 1 ? 1 : 0) ||
      ref.elected_in_part ||
      office.district_key !== ref.district_key ||
      !/^tiger:cousub:17\d{8}$/.test(ref.district_key) ||
      !ref.district_key.startsWith('tiger:cousub:' + ref.county_geoid)
    )
      targets.set(key, null);
    else targets.set(key, { slug: ref.slug, unit: unit.source_key, seats: role.seats });
  }
  const groups = new Map<Target, DirectoryHolder[]>();
  const invalid = new Set<Target>();
  const names = new Map<string, Target>();
  for (const row of input.rows) {
    const s = illinoisTownships.find((d) => d.key === row.directory);
    if (!s || !row.office_title) continue;
    const target = targets.get(
      s.fips +
        '|' +
        townKey(row.unit_name + ' township') +
        '|' +
        townshipHeading(s.key, row.office_title),
    );
    if (!target) continue;
    const proof =
      row.name &&
      illinoisTownOfficer(
        s,
        row.unit_name,
        row.office_title,
        row.name,
        row.read_on,
        row.selection === 'appointed' ? 'appointed' : 'elected',
      );
    const name = nameKey(row.first, row.last);
    if (
      !proof ||
      !proof.holder ||
      !name ||
      row.source_url !== proof.sourceUrl ||
      row.quote !== proof.quote ||
      row.unit_kind !== 'township' ||
      row.seat !== null ||
      row.role !== null ||
      row.body_name !== null ||
      row.as_of !== undefined ||
      proof.termStart !== row.term_start ||
      proof.termEnd !== row.term_end ||
      proof.holder.first !== row.first ||
      proof.holder.last !== row.last ||
      proof.holder.middle !== row.middle ||
      proof.holder.suffix !== row.suffix ||
      row.read_on > input.today ||
      !isRosterReadKept(row.read_on, input.today)
    ) {
      invalid.add(target);
      continue;
    }
    const id = target.unit + '|' + name;
    const conflict = names.get(id);
    if (conflict) {
      invalid.add(target);
      invalid.add(conflict);
    }
    names.set(id, target);
    const group = groups.get(target) ?? [];
    group.push(row);
    groups.set(target, group);
  }
  for (const [target, rows] of groups) {
    const isSangamon = rows.length > 0 && rows.every((r) => r.directory === 'il-17167-townships');
    const validCount = isSangamon
      ? rows.length >= 1 && rows.length <= target.seats
      : rows.length === target.seats;
    if (invalid.has(target) || !validCount || new Set(rows.map((r) => r.read_on)).size !== 1)
      continue;
    for (const row of rows) placed.set(row, target);
  }
  return placed;
}
