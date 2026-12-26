import { evaluateRosterTurnover, isRosterReadKept } from './roster-retention.ts';
import type { BJurisdiction, BOffice } from '@citizenrun/shared';
import {
  KY_COUNTY_TERM_END,
  kyFact,
  kyPeriod,
  kySources,
} from '../../sources/state-local-rosters/ky.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import type { DirectoryHolder } from './state.ts';

const sources = new Map<string, (typeof kySources)[number]>(kySources.map((s) => [s.key, s]));
export function kentuckySeats(input: {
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
  if (!input.refs || !input.records || !kyPeriod(input.today)) return result;
  const units = new Map<string, string | null>();
  for (const unit of input.units) {
    if (unit.state === 'KY' && unit.kind === 'county' && unit.census_active === true) {
      const key = unit.name.toLowerCase();
      units.set(key, units.has(key) ? null : unit.source_key);
    }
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
    if (
      evaluateRosterTurnover({
        termEnd: KY_COUNTY_TERM_END,
        today: input.today,
        asOf: row.as_of ?? null,
      }).status === 'expired'
    )
      continue;
    const fact = kyFact(source, row.quote.split(' … '), row.source_url, row.read_on);
    if (
      !fact ||
      row.unit_kind !== 'county' ||
      row.unit_name !== fact.county ||
      row.office_title !== source.title ||
      row.as_of !== (fact.asOf ?? undefined) ||
      row.role !== null ||
      row.body_name !== null ||
      row.term_start !== null ||
      row.term_end !== null ||
      row.saved_at !== undefined ||
      row.seat !== null ||
      !kyPeriod(row.read_on) ||
      row.read_on > input.today ||
      !isRosterReadKept(row.read_on, input.today)
    )
      continue;
    const h = fact.person;
    if (
      h.full !== row.name ||
      h.first !== row.first ||
      h.last !== row.last ||
      h.middle !== row.middle ||
      h.suffix !== row.suffix
    )
      continue;
    const unit = units.get(fact.county.toLowerCase());
    if (!unit) continue;
    const ref = refs.get(unit + '|' + source.template);
    const boundary = 'tiger:county:' + fact.fips;
    if (
      !ref ||
      ref.origin !== 's04-expand' ||
      ref.office_type_id !== source.type ||
      ref.county_geoid !== fact.fips ||
      ref.district_key !== boundary ||
      ref.seats !== 1
    )
      continue;
    const office = input.records.get(ref.slug);
    if (
      office &&
      !office.placeholder &&
      office.title.toLowerCase() === fact.county.replace(/County$/u, source.title).toLowerCase() &&
      office.district_key === boundary
    )
      result.set(row, { unit, slug: ref.slug });
  }
  return result;
}
