import { isRosterReadKept } from './roster-retention.ts';
import { nameKey, type BOffice, type BJurisdiction } from '@citizenrun/shared';
import {
  ksHoldPeriod,
  ksOfficer,
  ksTermEnd,
  ksTownships,
} from '../../sources/state-local-rosters/ks-townships.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import type { DirectoryHolder } from './state.ts';

type Target = { slug: string; unit: string; termEnd?: string };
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
export function ksSeats(input: {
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
  if (!input.refs || !input.records || !ksHoldPeriod(input.today)) return out;
  const units = new Map(
    input.units
      .filter((u) => u.kind === 'township' && u.state === 'KS' && u.census_active !== false)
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
      !/^20\d{3}$/.test(county) ||
      office.district_key !== ref.district_key ||
      !/^tiger:cousub:20\d{8}$/.test(ref.district_key) ||
      !ref.district_key.startsWith('tiger:cousub:' + county)
    )
      continue;
    const board = ref.template_key === 'township-trustee';
    const title = board
      ? 'Trustee'
      : ref.template_key === 'township-clerk'
        ? 'Clerk'
        : ref.template_key === 'township-treasurer'
          ? 'Treasurer'
          : null;
    if (
      !title ||
      ref.office_type_id !== (board ? 'township-board' : 'township-officer') ||
      ref.seats !== 1 ||
      office.title !== unit.name + ' ' + title
    )
      continue;
    const key = countyKey(county, office.title);
    targets.set(key, targets.has(key) ? null : { unit: unit.source_key, slug: ref.slug });
  }
  const groups = new Map<Target, DirectoryHolder[]>();
  for (const row of input.rows) {
    const source = ksTownships.find((s) => s.key === row.directory);
    const periodOpts = { termEnd: row.term_end, asOf: row.as_of ?? null };
    if (
      !source ||
      source.url !== row.source_url ||
      row.unit_kind !== 'township' ||
      !row.name ||
      !row.office_title ||
      row.seat !== null ||
      row.role !== null ||
      row.body_name !== null ||
      row.roster_party !== undefined ||
      row.council_term !== undefined ||
      row.term_years !== null ||
      row.body_size !== null ||
      row.meeting_schedule !== null ||
      row.unit_site !== null ||
      row.body_page !== null ||
      !ksHoldPeriod(row.read_on, row.office_title, periodOpts) ||
      !ksHoldPeriod(input.today, row.office_title, periodOpts) ||
      row.read_on > input.today ||
      !isRosterReadKept(row.read_on, input.today)
    )
      continue;
    const title = row.office_title;
    const evidence = ksOfficer(
      source,
      {
        town: row.unit_name,
        title,
        name: row.name,
        end: row.term_end,
        asOf: row.as_of ?? null,
      },
      row.read_on,
    );
    if (
      !evidence?.holder ||
      evidence.quote !== row.quote ||
      evidence.asOf !== (row.as_of ?? null) ||
      evidence.termStart !== row.term_start ||
      evidence.termEnd !== row.term_end ||
      evidence.holder.first !== row.first ||
      evidence.holder.last !== row.last ||
      evidence.holder.middle !== row.middle ||
      evidence.holder.suffix !== row.suffix
    )
      continue;
    const target = targets.get(countyKey(source.fips, row.unit_name + ' township ' + title));
    if (!target) continue;
    const list = groups.get(target) ?? [];
    list.push(row);
    groups.set(target, list);
  }
  const seen = new Set<string>(),
    duplicate = new Set<string>();
  const key = (group: Target, r: DirectoryHolder) =>
    group.unit + '|' + String(nameKey(r.first, r.last));
  for (const [group, rows] of groups)
    for (const row of rows) {
      const k = key(group, row);
      if (seen.has(k)) duplicate.add(k);
      seen.add(k);
    }
  for (const [group, rows] of groups) {
    const [row] = rows;
    if (row && rows.length === 1 && !duplicate.has(key(group, row))) {
      const termEnd = row.office_title
        ? ksTermEnd(row.office_title, { termEnd: row.term_end, asOf: row.as_of ?? null })
        : undefined;
      out.set(row, { ...group, ...(termEnd ? { termEnd } : {}) });
    }
  }
  return out;
}
