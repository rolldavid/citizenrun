import { isRosterReadKept } from './roster-retention.ts';
import { nameKey } from '@citizenrun/shared';
import {
  TX_STATUTORY,
  txStatutorySeat,
  txStatutoryQuote,
} from '../../sources/state-local-rosters/tx-statutory.ts';
import {
  txCourtName,
  txDistrictCourtPeriod,
  txStatutoryCourtPeriod,
} from '../../sources/state-local-rosters/tx-courts.ts';
import {
  TX_DISTRICT,
  txDistrictId,
  txDistrictQuote,
  txDistrictUrl,
} from '../../sources/state-local-rosters/tx-district.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import type { DirectoryHolder } from './state.ts';
import type { texasCourtSeats } from './texas-courts.ts';

// The directory gives a location. Numbered judicial districts can cover several
// counties. Statutory courts must have a complete group within one county.
export function texasDistrictSeats(input: Parameters<typeof texasCourtSeats>[0]) {
  const result = new Map<DirectoryHolder, { unit: string; slug: string }>();
  const unit = 'state:TX';
  if (
    !input.refs ||
    !input.records ||
    (!txDistrictCourtPeriod(input.today) && !txStatutoryCourtPeriod(input.today)) ||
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
    if (r.jurisdiction_key !== unit || !r.template_key) continue;
    refs.set(r.template_key, refs.has(r.template_key) ? null : r);
  }
  const today = input.today;
  function valid(
    r: DirectoryHolder,
    quote: typeof txDistrictQuote,
    period: (day: string) => boolean,
  ) {
    if (
      !r.name ||
      !r.seat ||
      r.unit_kind !== 'county' ||
      !counties.has(r.unit_name + ' County') ||
      r.office_title !== 'Judge' ||
      r.source_url !== txDistrictUrl ||
      r.quote !== quote(r.seat, r.unit_name, r.name) ||
      r.term_start !== null ||
      r.term_end !== null ||
      r.saved_at !== undefined ||
      r.as_of !== undefined ||
      !period(today) ||
      !period(r.read_on) ||
      r.read_on > today ||
      !isRosterReadKept(r.read_on, today)
    )
      return false;
    const holder = txCourtName(r.name);
    if (
      !holder ||
      holder.first !== r.first ||
      holder.last !== r.last ||
      holder.middle !== r.middle ||
      holder.suffix !== r.suffix
    )
      return false;
    return true;
  }
  const law = new Map<string, DirectoryHolder[]>();
  for (const row of input.rows) {
    if (row.directory !== TX_STATUTORY || !row.seat) continue;
    const kind = txStatutorySeat(row.seat);
    if (!kind) continue;
    const template = kind.key + '-' + row.unit_name.toLowerCase().replaceAll(' ', '-');
    const part = law.get(template) ?? [];
    part.push(row);
    law.set(template, part);
  }
  for (const [template, entries] of law) {
    const first = entries[0];
    const kind = first?.seat ? txStatutorySeat(first.seat) : null;
    const ref = refs.get(template);
    if (
      !first ||
      !kind ||
      !ref ||
      ref.origin !== 's04-expand' ||
      ref.jurisdiction_kind !== 'state' ||
      ref.office_type_id !== 'trial-judge' ||
      ref.seats !== entries.length ||
      ref.county_geoid !== null
    )
      continue;
    const county = first.unit_name;
    const office = input.records.get(ref.slug);
    const title =
      county + (kind.type === 'Probate Court' ? ' County ' : ' ') + kind.type + ' Judge';
    if (
      !office ||
      office.placeholder ||
      office.title !== title ||
      office.district_key !== ref.district_key ||
      ref.district_key !==
        'county_union:TX:' + county.toLowerCase().replaceAll(' ', '-') + '-county'
    )
      continue;
    const labels = new Set<string>(),
      names = new Set<string>();
    for (const r of entries) {
      if (
        !r.first ||
        !r.last ||
        !r.seat ||
        r.unit_name !== county ||
        !valid(r, txStatutoryQuote, txStatutoryCourtPeriod)
      )
        break;
      const n = txStatutorySeat(r.seat)?.n;
      if (n === undefined || (ref.seats === 1 ? n !== null : n === null || n > ref.seats)) break;
      labels.add(r.seat);
      const key = nameKey(r.first, r.last);
      if (!key) break;
      names.add(key);
    }
    if (names.size === ref.seats && labels.size === ref.seats)
      for (const row of entries) result.set(row, { unit, slug: ref.slug });
  }
  const unique = new Map<string, DirectoryHolder | null>();
  for (const row of input.rows) {
    if (row.directory !== TX_DISTRICT || !row.seat) continue;
    const id = txDistrictId(row.seat);
    if (id) unique.set(id, unique.has(id) ? null : row);
  }
  for (const [id, r] of unique) {
    if (!r?.seat || !valid(r, txDistrictQuote, txDistrictCourtPeriod)) continue;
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
