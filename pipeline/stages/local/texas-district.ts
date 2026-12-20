import { txCourtName, txCourtPeriod } from '../../sources/state-local-rosters/tx-courts.ts';
import {
  TX_DISTRICT,
  txDistrictId,
  txDistrictQuote,
  txDistrictUrl,
} from '../../sources/state-local-rosters/tx-district.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import type { DirectoryHolder } from './state.ts';
import type { texasCourtSeats } from './texas-courts.ts';

// The directory gives a court location. A judicial district can cover
// several counties, so resolve only the statewide numbered office.
export function texasDistrictSeats(input: Parameters<typeof texasCourtSeats>[0]) {
  const result = new Map<DirectoryHolder, { unit: string; slug: string }>();
  const unit = 'state:TX';
  if (
    !input.refs ||
    !input.records ||
    !txCourtPeriod(input.today) ||
    input.units.filter((u) => u.state === 'TX' && u.kind === 'state' && u.source_key === unit)
      .length !== 1
  )
    return result;
  const counties = new Set(
    input.units
      .filter((u) => u.state === 'TX' && u.kind === 'county' && u.census_active === true)
      .map((u) => u.name),
  );
  const refs = new Map<string, OfficeRefRow | null>();
  for (const r of input.refs) {
    if (r.jurisdiction_key !== unit || !r.template_key?.startsWith('district-judge-')) continue;
    refs.set(r.template_key, refs.has(r.template_key) ? null : r);
  }
  const unique = new Map<string, DirectoryHolder | null>();
  for (const row of input.rows) {
    if (row.directory !== TX_DISTRICT || !row.seat) continue;
    const id = txDistrictId(row.seat);
    if (id) unique.set(id, unique.has(id) ? null : row);
  }
  for (const [id, r] of unique) {
    if (
      !r?.name ||
      !r.seat ||
      r.unit_kind !== 'county' ||
      !counties.has(r.unit_name + ' County') ||
      r.office_title !== 'Judge' ||
      r.source_url !== txDistrictUrl ||
      r.quote !== txDistrictQuote(r.seat, r.unit_name, r.name) ||
      r.term_start !== null ||
      r.term_end !== null ||
      r.saved_at !== undefined ||
      r.as_of !== undefined ||
      !txCourtPeriod(r.read_on) ||
      r.read_on > input.today ||
      !(Date.parse(input.today) - Date.parse(r.read_on) <= 7 * 86400000)
    )
      continue;
    const holder = txCourtName(r.name);
    if (
      !holder ||
      holder.first !== r.first ||
      holder.last !== r.last ||
      holder.middle !== r.middle ||
      holder.suffix !== r.suffix
    )
      continue;
    const ref = refs.get('district-judge-' + id);
    if (
      !ref ||
      ref.origin !== 's04-expand' ||
      ref.jurisdiction_kind !== 'state' ||
      ref.office_type_id !== 'trial-judge' ||
      ref.seats !== 1 ||
      ref.county_geoid !== null
    )
      continue;
    const county = 'county_union:TX:' + r.unit_name.toLowerCase().replaceAll(' ', '-') + '-county';
    if (
      ref.district_key !== county &&
      ref.district_key !== 'county_union:TX:judicial-district-' + id
    )
      continue;
    const office = input.records.get(ref.slug);
    if (
      office &&
      !office.placeholder &&
      office.district_key === ref.district_key &&
      office.title === 'District Judge, ' + r.seat.replace(' District Court', ' Judicial District')
    )
      result.set(r, { unit, slug: ref.slug });
  }
  return result;
}
