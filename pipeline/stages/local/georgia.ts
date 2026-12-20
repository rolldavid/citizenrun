import type { BJurisdiction, BOffice } from '@citizenrun/shared';
import {
  GA_SHERIFFS,
  gaCurrent,
  gaSheriff,
} from '../../sources/state-local-rosters/ga-sheriffs.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import type { DirectoryHolder } from './state.ts';

export function georgiaSheriffSeats(input: {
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
  if (!input.refs || !input.records || !gaCurrent(input.today)) return result;
  const units = new Map<string, string | null>();
  for (const unit of input.units) {
    if (unit.state === 'GA' && unit.kind === 'county' && unit.census_active === true)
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
    if (r.directory !== GA_SHERIFFS.key) continue;
    const id = r.directory + '|' + r.unit_name;
    unique.set(id, unique.has(id) ? null : r);
  }
  for (const row of unique.values()) {
    if (!row?.name || !row.office_title) continue;
    const fact = gaSheriff(row.quote.split(' … '), row.read_on);
    if (
      !fact ||
      row.unit_kind !== 'county' ||
      row.unit_name !== fact.row.unit.name ||
      row.office_title !== 'Sheriff' ||
      row.source_url !== GA_SHERIFFS.url ||
      row.body_size !== null ||
      row.meeting_schedule !== null ||
      row.unit_site !== null ||
      row.body_page !== null ||
      row.term_years !== null ||
      row.council_term !== undefined ||
      row.roster_party !== undefined ||
      row.as_of !== (fact.row.asOf ?? undefined) ||
      row.role !== null ||
      row.body_name !== null ||
      row.term_start !== null ||
      row.term_end !== null ||
      row.saved_at !== undefined ||
      row.seat !== null ||
      !gaCurrent(row.read_on) ||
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
    const unit = units.get(fact.row.unit.name);
    if (!unit) continue;
    const ref = refs.get(unit + '|sheriff');
    const boundary = 'tiger:county:' + fact.fips;
    if (
      !ref ||
      ref.origin !== 's04-expand' ||
      ref.office_type_id !== 'sheriff' ||
      ref.county_geoid !== fact.fips ||
      ref.district_key !== boundary ||
      ref.seats !== 1
    )
      continue;
    const office = input.records.get(ref.slug);
    if (
      office &&
      !office.placeholder &&
      office.title === fact.row.unit.name + ' Sheriff' &&
      office.district_key === boundary
    )
      result.set(row, { unit, slug: ref.slug });
  }
  return result;
}
