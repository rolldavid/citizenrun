import { isRosterReadKept } from './roster-retention.ts';
import { nameKey, type BOffice, type BJurisdiction } from '@citizenrun/shared';
import {
  ndOfficer,
  ndPeriod,
  ndTownships,
} from '../../sources/state-local-rosters/nd-townships.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import type { DirectoryHolder } from './state.ts';

type Target = { slug: string; unit: string };
const countyKey = (fips: string, title: string) =>
  fips +
  '|' +
  title
    .toLowerCase()
    .replace(/[’']/gu, '')
    .replace(/\bst\.?\s+/gu, 'saint ')
    .replace(/\bmt\.?\s+/gu, 'mount ')
    .replace(/[-.]/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();

// A name can recur in several counties. Bind only the published county's
// own subdivision and the one exact active township template for that title.
export function ndSeats(input: {
  readonly rows: readonly DirectoryHolder[];
  readonly units: readonly BJurisdiction[];
  readonly refs?: readonly OfficeRefRow[];
  readonly records?: ReadonlyMap<
    string,
    Pick<BOffice, 'title' | 'placeholder'> & Partial<Pick<BOffice, 'district_key'>>
  >;
  readonly today: string;
}) {
  const out = new Map<DirectoryHolder, Target>();
  if (!input.refs || !input.records || !ndPeriod(input.today)) return out;
  const units = new Map(
    input.units
      .filter((u) => u.kind === 'township' && u.state === 'ND' && u.census_active === true)
      .map((u) => [u.source_key, u]),
  );
  const targets = new Map<string, Target | null>();
  for (const ref of input.refs) {
    const unit = units.get(ref.jurisdiction_key),
      office = input.records.get(ref.slug),
      county = ref.county_geoid;
    if (
      !unit ||
      !office ||
      office.placeholder ||
      ref.origin !== 's04-expand' ||
      ref.jurisdiction_kind !== 'township' ||
      !county ||
      !/^38\d{3}$/.test(county) ||
      office.district_key !== ref.district_key ||
      !/^tiger:cousub:38\d{8}$/.test(ref.district_key) ||
      !ref.district_key.startsWith('tiger:cousub:' + county)
    )
      continue;
    const board = ref.template_key === 'township-supervisors';
    const title = board
      ? 'Board of Supervisors'
      : ref.template_key === 'township-clerk'
        ? 'Clerk'
        : ref.template_key === 'township-treasurer'
          ? 'Treasurer'
          : null;
    if (
      !title ||
      ref.office_type_id !== (board ? 'township-board' : 'township-officer') ||
      ref.seats !== (board ? 3 : 1) ||
      office.title !== unit.name + ' ' + title
    )
      continue;
    const key = countyKey(county, office.title);
    targets.set(key, targets.has(key) ? null : { unit: unit.source_key, slug: ref.slug });
  }
  const groups = new Map<Target, DirectoryHolder[]>();
  for (const row of input.rows) {
    const source = ndTownships.find((s) => s.key === row.directory);
    if (
      !source ||
      source.url !== row.source_url ||
      row.unit_kind !== 'township' ||
      !row.name ||
      !row.office_title ||
      row.seat !== null ||
      row.as_of !== undefined ||
      row.role !== null ||
      row.body_name !== null ||
      row.roster_party !== undefined ||
      row.council_term !== undefined ||
      row.term_years !== null ||
      row.body_size !== null ||
      row.meeting_schedule !== null ||
      row.unit_site !== null ||
      row.body_page !== null ||
      !ndPeriod(row.read_on) ||
      row.read_on > input.today ||
      !isRosterReadKept(row.read_on, input.today)
    )
      continue;
    const title = row.office_title;
    const years = source.county === 'Stutsman' ? (row.quote.split(' … ')[3] ?? '') : '';
    const evidence = ndOfficer(
      source,
      { town: row.unit_name, title, name: row.name, years },
      row.read_on,
    );
    if (
      !evidence?.holder ||
      evidence.quote !== row.quote ||
      evidence.termStart !== row.term_start ||
      evidence.termEnd !== row.term_end ||
      evidence.holder.first !== row.first ||
      evidence.holder.last !== row.last ||
      evidence.holder.middle !== row.middle ||
      evidence.holder.suffix !== row.suffix
    )
      continue;
    const office = title === 'Chairman' || title === 'Supervisor' ? 'Board of Supervisors' : title;
    const target = targets.get(countyKey(source.fips, row.unit_name + ' township ' + office));
    if (!target) continue;
    const list = groups.get(target) ?? [];
    list.push(row);
    groups.set(target, list);
  }
  for (const [target, rows] of groups) {
    const names = new Set(rows.map((r) => nameKey(r.first, r.last)));
    if (names.size !== rows.length || names.has(null)) continue;
    const single = rows.every((r) => r.office_title === 'Clerk' || r.office_title === 'Treasurer');
    if (single) {
      if (rows.length !== 1) continue;
    } else {
      const chairCount = rows.filter((r) => r.office_title === 'Chairman').length;
      const supervisorCount = rows.filter((r) => r.office_title === 'Supervisor').length;
      const titles = rows
        .map((r) => r.office_title)
        .sort()
        .join('|');
      if (rows[0]?.directory === ndTownships[0].key) {
        if (
          rows.length < 1 ||
          rows.length > 3 ||
          chairCount > 1 ||
          chairCount + supervisorCount !== rows.length
        )
          continue;
      } else if (
        titles !== 'Chairman' &&
        titles !== 'Chairman|Supervisor' &&
        titles !== 'Supervisor|Supervisor' &&
        titles !== 'Chairman|Supervisor|Supervisor'
      )
        continue;
    }
    for (const row of rows) out.set(row, target);
  }
  return out;
}
