import { isRosterReadKept } from './roster-retention.ts';
import { nameKey, type BJurisdiction, type BOffice } from '@citizenrun/shared';
import { laOfficer, laSources, laPeriod } from '../../sources/state-local-rosters/la-parishes.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import type { DirectoryHolder } from './state.ts';

const sources = new Map<string, (typeof laSources)[number]>(laSources.map((s) => [s.key, s]));
export function louisianaSeats(input: {
  readonly today: string;
  readonly rows: readonly DirectoryHolder[];
  readonly units: readonly BJurisdiction[];
  readonly refs?: readonly OfficeRefRow[];
  readonly records?: ReadonlyMap<
    string,
    Pick<BOffice, 'title' | 'placeholder'> & Partial<Pick<BOffice, 'district_key' | 'partisan'>>
  >;
}) {
  const result = new Map<DirectoryHolder, { unit: string; slug: string; party?: string }>();
  if (!input.refs || !input.records) return result;
  const units = new Map<string, string | null>();
  for (const unit of input.units) {
    if (
      unit.state === 'LA' &&
      ((unit.kind === 'county' && unit.census_active === true) || unit.kind === 'party')
    ) {
      const key = unit.kind + '|' + unit.name;
      units.set(key, units.has(key) ? null : unit.source_key);
    }
  }
  const refs = new Map<string, OfficeRefRow | null>();
  for (const ref of input.refs) {
    if (
      !ref.template_key ||
      (ref.jurisdiction_kind !== 'county' && ref.jurisdiction_kind !== 'party')
    )
      continue;
    const id = ref.jurisdiction_key + '|' + ref.template_key;
    refs.set(id, refs.has(id) ? null : ref);
  }
  const counts = new Map<string, number>();
  const names = new Map<string, number>();
  for (const r of input.rows) {
    const source = sources.get(r.directory);
    if (!source) continue;
    const id = r.directory + '|' + r.unit_name;
    counts.set(id, (counts.get(id) ?? 0) + 1);
    if ('party' in source) {
      const identity = nameKey(r.first, r.last);
      if (identity) names.set(identity, (names.get(identity) ?? 0) + 1);
    }
  }
  for (const row of input.rows) {
    if (!row.name || !row.office_title) continue;
    const source = sources.get(row.directory);
    if (!source) continue;
    const committee = 'party' in source;
    const count = counts.get(row.directory + '|' + row.unit_name) ?? 0;
    if (committee ? count > 5 || names.get(nameKey(row.first, row.last) ?? '') !== 1 : count !== 1)
      continue;
    const fact = laOfficer(source, row.quote.split(' … '), row.read_on);
    if (
      !fact ||
      row.quote !== fact.row.quote ||
      row.unit_kind !== fact.row.unit.kind ||
      row.unit_name !== fact.row.unit.name ||
      row.office_title !== source.title ||
      row.as_of !== undefined ||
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
      !isRosterReadKept(row.read_on, input.today)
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
    const unit = units.get(committee ? 'party|' + row.unit_name : 'county|' + county);
    if (!unit) continue;
    const ref = refs.get(unit + '|' + source.template);
    if (committee && unit !== 'party:LA:' + fact.parish.fips + ':' + source.party) continue;
    const boundary = committee ? 'county_approx:' + unit : 'tiger:county:' + fact.parish.fips;
    if (
      !ref ||
      ref.origin !== 's04-expand' ||
      ref.office_type_id !== source.type ||
      ref.county_geoid !== fact.parish.fips ||
      ref.district_key !== boundary ||
      ref.jurisdiction_kind !== (committee ? 'party' : 'county') ||
      ref.seats !== (committee ? 5 : 1)
    )
      continue;
    const office = input.records.get(ref.slug);
    if (
      office &&
      !office.placeholder &&
      office.title ===
        (committee
          ? row.unit_name + ' Executive Committee, Member at Large'
          : county + ' ' + source.title) &&
      (!committee || office.partisan === true) &&
      office.district_key === boundary
    ) {
      const party = committee
        ? source.party
        : office.partisan !== false
          ? row.roster_party
          : undefined;
      result.set(row, { unit, slug: ref.slug, ...(party ? { party } : {}) });
    }
  }
  return result;
}
