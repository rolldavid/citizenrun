import type { BJurisdiction, BOffice } from '@citizenrun/shared';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import type { DirectoryHolder } from './state.ts';
import {
  countyDay,
  isTxTax,
  taxDay,
  taxFact,
  taxPeriod,
  txTaxDays,
  TX_TAX_ROLE,
} from '../../sources/state-local-rosters/tx-tax.ts';

// Preserve the previous batch and its original attempted_at for other
// weekdays. A refusal on either shared host stops the whole rotation.
export function txTaxRotation(today: string, outcomes: Readonly<Record<string, string>> = {}) {
  const key = taxDay(today);
  const held = txTaxDays.some((k) =>
    ['refused', 'terms_refused', 'ok_partly_refused'].includes(outcomes[k] ?? ''),
  );
  const due = held ? undefined : key;
  return {
    due,
    missing: due !== undefined && outcomes[due] === undefined,
    skip: txTaxDays.filter((k) => k !== due),
  };
}
export function retainTaxCheck(today: string, row: Pick<DirectoryHolder, 'directory' | 'read_on'>) {
  return (
    taxPeriod(today) &&
    taxDay(row.read_on) === row.directory &&
    row.read_on <= today &&
    Date.parse(today) - Date.parse(row.read_on) <= 7 * 86400000
  );
}
type Input = {
  readonly units: readonly BJurisdiction[];
  readonly refs?: readonly OfficeRefRow[];
  readonly records?: ReadonlyMap<
    string,
    Pick<BOffice, 'title' | 'placeholder'> & Partial<Pick<BOffice, 'district_key'>>
  >;
};
export function txTaxTargets(input: Input) {
  const units = new Map<string, string>(),
    names = new Set<string>(),
    duplicates = new Set<string>();
  for (const u of input.units) {
    if (u.state !== 'TX' || !u.census_active || u.kind !== 'county') continue;
    if (names.has(u.name)) duplicates.add(u.name);
    names.add(u.name);
    units.set(u.source_key, u.name);
  }
  const seen = new Set<string>(),
    geoids = new Set<string>();
  const targets: { unit: string; county: string; fips: string; slug: string }[] = [];
  for (const ref of input.refs ?? []) {
    const county = units.get(ref.jurisdiction_key);
    if (
      !county ||
      ref.jurisdiction_kind !== 'county' ||
      ref.template_key !== 'tax-assessor-collector'
    )
      continue;
    if (seen.has(county)) duplicates.add(county);
    seen.add(county);
    const fips = ref.county_geoid;
    const office = input.records?.get(ref.slug);
    if (
      !fips ||
      !countyDay(fips) ||
      !office ||
      office.placeholder ||
      ref.origin !== 's04-expand' ||
      ref.office_type_id !== 'county-assessor' ||
      ref.seats !== 1 ||
      ref.district_key !== 'tiger:county:' + fips ||
      office.district_key !== ref.district_key ||
      office.title !== county + ' ' + TX_TAX_ROLE
    )
      continue;
    if (geoids.has(fips)) return [];
    geoids.add(fips);
    targets.push({ unit: ref.jurisdiction_key, county, fips, slug: ref.slug });
  }
  return targets.filter((t) => !duplicates.has(t.county));
}
export function txTaxSeats(
  input: Input & { readonly today: string; readonly rows: readonly DirectoryHolder[] },
) {
  const result = new Map<DirectoryHolder, { unit: string; slug: string }>();
  if (!taxPeriod(input.today)) return result;
  const targets = new Map(txTaxTargets(input).map((t) => [t.county, t]));
  const unique = new Map<string, DirectoryHolder | null>();
  for (const row of input.rows) {
    if (!isTxTax(row.directory)) continue;
    unique.set(row.unit_name, unique.has(row.unit_name) ? null : row);
  }
  for (const row of unique.values()) {
    if (!row) continue;
    const target = targets.get(row.unit_name);
    if (
      !target ||
      countyDay(target.fips) !== row.directory ||
      !retainTaxCheck(input.today, row) ||
      row.unit_kind !== 'county' ||
      row.office_title !== TX_TAX_ROLE ||
      row.role !== null ||
      row.seat !== null ||
      row.body_name !== null ||
      row.term_start !== null ||
      row.term_end !== null ||
      row.saved_at !== undefined
    )
      continue;
    const fact = taxFact(row.quote.split(' … '), target.county, row.source_url, row.read_on);
    if (
      !fact ||
      fact.asOf !== row.as_of ||
      fact.holder.full !== row.name ||
      fact.holder.first !== row.first ||
      fact.holder.last !== row.last ||
      fact.holder.middle !== row.middle ||
      fact.holder.suffix !== row.suffix
    )
      continue;
    result.set(row, { unit: target.unit, slug: target.slug });
  }
  return result;
}
