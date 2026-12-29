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
  isTxDistrictCanvassUrl,
  txDistrictCanvassQuote,
  txDistrictId,
  txDistrictOfficeSpec,
  txDistrictQuote,
  txDistrictUrl,
} from '../../sources/state-local-rosters/tx-district.ts';
import { holderName } from '../../sources/state-local-rosters/types.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import type { DirectoryHolder } from './state.ts';
import type { texasCourtSeats } from './texas-courts.ts';

function isValidDistrictQuoteAndUrl(r: DirectoryHolder): boolean {
  if (!r.seat || !r.name) return false;
  if (r.source_url === txDistrictUrl) {
    return r.quote === txDistrictQuote(r.seat, r.unit_name, r.name);
  }
  if (isTxDistrictCanvassUrl(r.source_url)) {
    const m = / … canvass (\d{4}-\d{2}-\d{2})$/u.exec(r.quote);
    const electionDate = m?.[1];
    return (
      electionDate !== undefined &&
      r.quote === txDistrictCanvassQuote(r.seat, r.unit_name, r.name, electionDate)
    );
  }
  return false;
}

// The directory gives a location. Numbered judicial districts can cover several
// counties. Statutory courts place name by name within one county without failing
// the whole bench when another seat is vacant or awaiting a second daily read.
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
    mode: 'district' | 'statutory',
    period: (day: string) => boolean,
  ) {
    if (
      !r.name ||
      !r.seat ||
      r.unit_kind !== 'county' ||
      !counties.has(r.unit_name + ' County') ||
      r.office_title !== 'Judge' ||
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
    if (mode === 'statutory') {
      if (
        r.source_url !== txDistrictUrl ||
        r.quote !== txStatutoryQuote(r.seat, r.unit_name, r.name)
      ) {
        return false;
      }
    } else if (!isValidDistrictQuoteAndUrl(r)) {
      return false;
    }
    const holder = txCourtName(r.name) ?? (mode === 'district' ? holderName(r.name) : null);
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

  // Statutory county courts: place name by name within each county's (or multicounty's) verified trial office.
  const law = new Map<string, DirectoryHolder[]>();
  for (const row of input.rows) {
    if (row.directory !== TX_STATUTORY || !row.seat) continue;
    const kind = txStatutorySeat(row.seat, row.unit_name);
    if (!kind) continue;
    const template =
      kind.templateKey ?? kind.key + '-' + row.unit_name.toLowerCase().replaceAll(' ', '-');
    const part = law.get(template) ?? [];
    part.push(row);
    law.set(template, part);
  }
  for (const [template, entries] of law) {
    const first = entries[0];
    const kind = first?.seat ? txStatutorySeat(first.seat, first.unit_name) : null;
    const ref = refs.get(template);
    if (
      !first ||
      !kind ||
      !ref ||
      ref.origin !== 's04-expand' ||
      ref.jurisdiction_kind !== 'state' ||
      ref.office_type_id !== 'trial-judge' ||
      ref.seats < 1 ||
      ref.county_geoid !== null
    )
      continue;
    const county = first.unit_name;
    const office = input.records.get(ref.slug);
    const title =
      kind.officeTitle ??
      county + (kind.type === 'Probate Court' ? ' County ' : ' ') + kind.type + ' Judge';
    const expectedDistrictKey =
      kind.districtKey ??
      'county_union:TX:' + county.toLowerCase().replaceAll(' ', '-') + '-county';
    if (
      !office ||
      office.placeholder ||
      office.title !== title ||
      office.district_key !== ref.district_key ||
      ref.district_key !== expectedDistrictKey
    )
      continue;

    // Count seat labels and person keys so any duplicate seat or duplicate person is excluded
    // without blocking valid distinct seats on the same bench. Non-contiguous court numbers
    // (e.g. Hidalgo No. 10, Montgomery No. 6) and bare first courts alongside numbered seats
    // (e.g. Ector County Court at Law, Dallas Probate Court) are accepted within `ref.seats`.
    const seatCounts = new Map<string, number>();
    const personCounts = new Map<string, number>();
    const candidates: DirectoryHolder[] = [];
    for (const r of entries) {
      if (
        !r.first ||
        !r.last ||
        !r.seat ||
        (!kind.multicounty && r.unit_name !== county) ||
        !valid(r, 'statutory', txStatutoryCourtPeriod)
      )
        continue;
      const seatSpec = txStatutorySeat(r.seat, r.unit_name);
      const seatTemplate =
        seatSpec?.templateKey ??
        (seatSpec ? seatSpec.key + '-' + r.unit_name.toLowerCase().replaceAll(' ', '-') : null);
      if (!seatSpec || seatTemplate !== template) continue;
      const key = nameKey(r.first, r.last);
      if (!key) continue;
      seatCounts.set(r.seat, (seatCounts.get(r.seat) ?? 0) + 1);
      personCounts.set(key, (personCounts.get(key) ?? 0) + 1);
      candidates.push(r);
    }
    const accepted = candidates.filter((r) => {
      if (!r.seat || !r.first || !r.last) return false;
      const key = nameKey(r.first, r.last);
      return seatCounts.get(r.seat) === 1 && key !== null && personCounts.get(key) === 1;
    });
    if (accepted.length > 0 && accepted.length <= ref.seats) {
      for (const row of accepted) result.set(row, { unit, slug: ref.slug });
    }
  }

  // Numbered and special-named district courts.
  const unique = new Map<string, DirectoryHolder | null>();
  for (const row of input.rows) {
    if (row.directory !== TX_DISTRICT || !row.seat) continue;
    const id = txDistrictId(row.seat, row.unit_name);
    if (id) unique.set(id, unique.has(id) ? null : row);
  }
  for (const [id, r] of unique) {
    if (!r?.seat || !valid(r, 'district', txDistrictCourtPeriod)) continue;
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
    const spec = txDistrictOfficeSpec(id, r.seat);
    const county = 'county_union:TX:' + r.unit_name.toLowerCase().replaceAll(' ', '-') + '-county';
    if (ref.district_key !== county && ref.district_key !== spec.districtKey) continue;
    const office = input.records.get(ref.slug);
    if (
      office &&
      !office.placeholder &&
      office.district_key === ref.district_key &&
      office.title === spec.title
    )
      result.set(r, { unit, slug: ref.slug });
  }
  return result;
}
