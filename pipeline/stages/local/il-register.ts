import { isRosterReadKept } from './roster-retention.ts';
import { nameKey, type BJurisdiction, type BOffice } from '@citizenrun/shared';
import { parseSlashDate } from '../../sources/state-local-rosters/types.ts';
import {
  registerOfficer,
  registerRole,
  rockIsland,
} from '../../sources/state-local-rosters/il-register.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import type { DirectoryHolder } from './state.ts';

type Target = { slug: string; unit: string; seats: number };
type Input = {
  rows: readonly DirectoryHolder[];
  units: readonly BJurisdiction[];
  refs?: readonly OfficeRefRow[];
  records?: ReadonlyMap<
    string,
    Pick<BOffice, 'title' | 'placeholder'> & Partial<Pick<BOffice, 'district_key'>>
  >;
  today: string;
};

// A single report includes several kinds of government. Do not let a
// village, township or city with the same stem stand in for another.
export function registerSeats(input: Input) {
  const placed = new Map<DirectoryHolder, Target>();
  if (!input.refs || !input.records) return placed;
  const book = rockIsland;
  const units = new Map(
    input.units
      .filter((u) => u.state === 'IL' && u.census_active === true)
      .map((u) => [u.source_key, u]),
  );
  const candidates = input.refs.filter((r) => r.county_geoid === book.fips);
  const groups = new Map<string, { target: Target; rows: DirectoryHolder[] }>();
  const invalid = new Set<string>(),
    names = new Map<string, string>();
  for (const row of input.rows) {
    if (row.directory !== book.key || !row.office_title) continue;
    const rule = registerRole(row.unit_name, row.office_title);
    if (!rule) continue;
    const matches = candidates.filter((r) => {
      const u = units.get(r.jurisdiction_key);
      return r.template_key === rule.template && u?.kind === rule.kind && u.name === rule.unit;
    });
    const ref = matches[0];
    if (!ref || matches.length !== 1) continue;
    const { slug, district_key: district, jurisdiction_key: unit } = ref;
    const office = input.records.get(slug);
    const town = rule.kind === 'township';
    const quoteParts = row.quote.split(' … ');
    const date = quoteParts[4];
    const printedDate = quoteParts[7] ?? '';
    const parsedAsOf = parseSlashDate(printedDate);
    const proof =
      row.as_of !== undefined &&
      parsedAsOf === row.as_of &&
      row.as_of >= book.asOf &&
      row.as_of <= row.read_on
        ? registerOfficer(
            book,
            row.unit_name,
            row.office_title,
            row.name ?? '',
            date ?? '',
            row.term_end ?? '',
            row.read_on,
            { date: printedDate, asOf: row.as_of },
          )
        : null;
    if (
      !office ||
      office.placeholder ||
      office.title !== rule.unit + ' ' + rule.office ||
      office.district_key !== district ||
      !(town
        ? /^tiger:cousub:17\d{8}$/.test(district) &&
          district.startsWith('tiger:cousub:' + book.fips)
        : /^tiger:place:17\d{5}$/.test(district)) ||
      ref.origin !== 's04-expand' ||
      ref.jurisdiction_kind !== rule.kind ||
      ref.office_type_id !== rule.officeType ||
      ref.schedule !== (town ? 'il_township' : 'il_consolidated') ||
      ref.term_years !== 4 ||
      ref.seats !== rule.size ||
      ref.template_seats !== rule.size ||
      ref.elected_in_part ||
      ref.stagger_group !== null ||
      ref.stagger.length > (rule.size === 1 ? 1 : 0) ||
      (ref.body_size !== null && ref.body_size !== rule.size) ||
      !proof?.holder ||
      row.as_of !== proof.asOf ||
      row.source_url !== proof.sourceUrl ||
      row.quote !== proof.quote ||
      row.unit_kind !== rule.kind ||
      row.seat !== null ||
      row.body_name !== null ||
      row.role !== null ||
      row.term_start !== null ||
      row.council_term !== undefined ||
      row.term_years !== null ||
      row.body_size !== null ||
      row.meeting_schedule !== null ||
      row.unit_site !== null ||
      row.body_page !== null ||
      row.first !== proof.holder.first ||
      row.middle !== proof.holder.middle ||
      row.last !== proof.holder.last ||
      row.suffix !== proof.holder.suffix ||
      row.read_on > input.today ||
      input.today >= book.until ||
      !isRosterReadKept(row.read_on, input.today)
    ) {
      invalid.add(slug);
      continue;
    }
    const name = nameKey(row.first, row.last);
    if (!name) {
      invalid.add(slug);
      continue;
    }
    const id = unit + '|' + name,
      prior = names.get(id);
    if (prior) {
      invalid.add(slug);
      invalid.add(prior);
    }
    names.set(id, slug);
    const group: { target: Target; rows: DirectoryHolder[] } = groups.get(slug) ?? {
      target: { slug, unit, seats: rule.size },
      rows: [],
    };
    group.rows.push(row);
    groups.set(slug, group);
  }
  for (const { target, rows } of groups.values()) {
    if (
      invalid.has(target.slug) ||
      rows.length !== target.seats ||
      new Set(rows.map((r) => r.read_on)).size !== 1 ||
      (target.seats === 6 && rows.filter((r) => r.term_end === '2027').length !== 3)
    )
      continue;
    for (const row of rows) placed.set(row, target);
  }
  return placed;
}
