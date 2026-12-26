import { isRosterReadKept } from './roster-retention.ts';
import type { BJurisdiction, BOffice } from '@citizenrun/shared';
import {
  TX_COURTS,
  txCitation,
  txCourtHoldPeriod,
  txCourtName,
  txCourtPeriod,
  txCourtQuote,
} from '../../sources/state-local-rosters/tx-courts.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import type { DirectoryHolder } from './state.ts';
const roles = new Map([
  ['County Judge', { suffix: 'Judge', template: 'county-judge', type: 'county-executive' }],
  ['County Clerk', { suffix: 'Clerk', template: 'county-clerk', type: 'county-clerk' }],
  [
    'District Clerk',
    { suffix: 'District Clerk', template: 'district-clerk', type: 'county-row-other' },
  ],
]);
type Target = { unit: string; slug: string };
export function texasCourtSeats(input: {
  readonly rows: readonly DirectoryHolder[];
  readonly units: readonly BJurisdiction[];
  readonly refs?: readonly OfficeRefRow[];
  readonly records?: ReadonlyMap<
    string,
    Pick<BOffice, 'title' | 'placeholder'> & Partial<Pick<BOffice, 'district_key'>>
  >;
  readonly today: string;
}) {
  const result = new Map<DirectoryHolder, Target>();
  if (!input.refs || !input.records || !txCourtHoldPeriod(input.today)) return result;
  const units = new Map<string, string | null>();
  for (const u of input.units) {
    if (
      u.state !== 'TX' ||
      u.kind !== 'county' ||
      u.census_active !== true ||
      !u.name.endsWith(' County')
    )
      continue;
    units.set(u.name, units.has(u.name) ? null : u.source_key);
  }
  const offices = new Map<string, OfficeRefRow | null>();
  const geoids = new Map<string, string | null>();
  for (const r of input.refs) {
    const o = input.records.get(r.slug);
    if (!o || r.jurisdiction_kind !== 'county' || r.origin !== 's04-expand' || !r.county_geoid)
      continue;
    const id = r.jurisdiction_key + '|' + o.title;
    offices.set(id, offices.has(id) ? null : r);
    const before = geoids.get(r.jurisdiction_key);
    geoids.set(
      r.jurisdiction_key,
      before === undefined || before === r.county_geoid ? r.county_geoid : null,
    );
  }
  const unique = new Map<string, DirectoryHolder | null>();
  for (const row of input.rows) {
    if (row.directory !== TX_COURTS || !row.office_title) continue;
    const key = row.unit_name + '|' + row.office_title;
    unique.set(key, unique.has(key) ? null : row);
  }
  for (const r of unique.values()) {
    if (
      !r?.name ||
      !r.office_title ||
      r.unit_kind !== 'county' ||
      r.term_start !== null ||
      r.term_end !== null ||
      r.seat !== null ||
      !txCourtPeriod(r.read_on) ||
      r.read_on > input.today ||
      !isRosterReadKept(r.read_on, input.today) ||
      r.saved_at !== undefined ||
      r.as_of !== undefined ||
      !txCitation(r.office_title, r.source_url) ||
      r.quote !== txCourtQuote(r.unit_name, r.office_title, r.name)
    )
      continue;
    const unit = units.get(r.unit_name),
      role = roles.get(r.office_title),
      holder = txCourtName(r.name);
    if (
      !role ||
      !unit ||
      !holder ||
      holder.first !== r.first ||
      holder.last !== r.last ||
      holder.middle !== r.middle ||
      holder.suffix !== r.suffix
    )
      continue;
    const ref = offices.get(unit + '|' + r.unit_name + ' ' + role.suffix),
      fips = geoids.get(unit);
    if (
      !ref ||
      !fips ||
      !/^48\d{3}$/u.test(fips) ||
      ref.county_geoid !== fips ||
      ref.district_key !== 'tiger:county:' + fips ||
      ref.template_key !== role.template ||
      ref.office_type_id !== role.type ||
      ref.seats !== 1
    )
      continue;
    const office = input.records.get(ref.slug);
    if (office && !office.placeholder && office.district_key === ref.district_key)
      result.set(r, { unit, slug: ref.slug });
  }
  return result;
}
