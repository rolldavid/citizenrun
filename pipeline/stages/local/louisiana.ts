import type { BJurisdiction, BOffice } from '@citizenrun/shared';
import { laOfficer, laOffices, laPeriod } from '../../sources/state-local-rosters/la-parishes.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import type { DirectoryHolder } from './state.ts';

const sources = new Map<string, (typeof laOffices)[number]>(laOffices.map((s) => [s.key, s]));
export function louisianaSeats(input: {
  readonly today: string;
  readonly rows: readonly DirectoryHolder[];
  readonly units: readonly BJurisdiction[];
  readonly refs?: readonly OfficeRefRow[];
  readonly records?: ReadonlyMap<
    string,
    Pick<BOffice, 'title' | 'placeholder'> & Partial<Pick<BOffice, 'district_key'>>
  >;
}) {
  const result = new Map<DirectoryHolder, { unit: string; slug: string }>();
  if (!input.refs || !input.records) return result;
  const units = new Map<string, string | null>();
  for (const unit of input.units) {
    if (unit.state === 'LA' && unit.kind === 'county' && unit.census_active === true)
      units.set(unit.name, units.has(unit.name) ? null : unit.source_key);
  }
  const refs = new Map<string, OfficeRefRow | null>();
  for (const ref of input.refs) {
    if (!ref.template_key || ref.jurisdiction_kind !== 'county') continue;
    const id = ref.jurisdiction_key + '|' + ref.template_key;
    refs.set(id, refs.has(id) ? null : ref);
  }
  const unique = new Map<string, DirectoryHolder | null>();
  for (const r of input.rows) {
    if (!sources.has(r.directory)) continue;
    const id = r.directory + '|' + r.unit_name;
    unique.set(id, unique.has(id) ? null : r);
  }
  for (const row of unique.values()) {
    if (!row?.name || !row.office_title) continue;
    const source = sources.get(row.directory);
    if (!source) continue;
    const fact = laOfficer(source, row.quote.split(' … '), row.read_on);
    if (
      !fact ||
      row.quote !== fact.row.quote ||
      row.unit_kind !== 'county' ||
      row.unit_name !== fact.parish.name ||
      row.office_title !== source.title ||
      row.as_of !== undefined ||
      row.roster_party !== undefined ||
      row.council_term !== undefined ||
      row.term_years !== null ||
      row.meeting_schedule !== null ||
      row.unit_site !== null ||
      row.body_page !== null ||
      row.body_size !== null ||
      row.source_url !== source.url ||
      row.role !== null ||
      row.body_name !== null ||
      row.term_start !== null ||
      row.term_end !== fact.row.termEnd ||
      row.saved_at !== undefined ||
      row.seat !== null ||
      !laPeriod(source, input.today) ||
      row.read_on > input.today ||
      !(Date.parse(input.today) - Date.parse(row.read_on) <= 7 * 86400000)
    )
      continue;
    const h = fact.holder;
    if (
      h.full !== row.name ||
      h.first !== row.first ||
      h.last !== row.last ||
      h.middle !== row.middle ||
      h.suffix !== row.suffix
    )
      continue;
    const county = fact.parish.name + ' Parish';
    const unit = units.get(county);
    if (!unit) continue;
    const ref = refs.get(unit + '|' + source.template);
    const boundary = 'tiger:county:' + fact.parish.fips;
    if (
      !ref ||
      ref.origin !== 's04-expand' ||
      ref.office_type_id !== source.type ||
      ref.county_geoid !== fact.parish.fips ||
      ref.district_key !== boundary ||
      ref.seats !== 1
    )
      continue;
    const office = input.records.get(ref.slug);
    if (
      office &&
      !office.placeholder &&
      office.title === county + ' ' + source.title &&
      office.district_key === boundary
    )
      result.set(row, { unit, slug: ref.slug });
  }
  return result;
}
