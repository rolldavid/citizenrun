import { isRosterReadKept, LOCAL_TERM_END_HOLD_DAYS } from './roster-retention.ts';
import type { BJurisdiction, BOffice } from '@citizenrun/shared';
import {
  boroughFact,
  NJ_DCA,
  NJ_AS_OF,
  NJ_URL,
  njPeriod,
  reviewedBoroughs,
} from '../../sources/state-local-rosters/nj-mayors.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import type { DirectoryHolder } from './state.ts';

type Input = {
  readonly today: string;
  readonly rows: readonly DirectoryHolder[];
  readonly units: readonly BJurisdiction[];
  readonly refs?: readonly OfficeRefRow[];
  readonly records?: ReadonlyMap<
    string,
    Pick<BOffice, 'title' | 'placeholder'> & Partial<Pick<BOffice, 'district_key'>>
  >;
};
export function njBoroughSeat(row: DirectoryHolder, input: Input) {
  const fact = boroughFact(row.quote.split(' … '), input.today, {
    holdDays: LOCAL_TERM_END_HOLD_DAYS,
  });
  if (
    !fact ||
    row.directory !== NJ_DCA ||
    row.as_of !== NJ_AS_OF ||
    row.source_url !== NJ_URL ||
    row.quote !== fact.quote ||
    row.office_title !== 'Mayor' ||
    row.unit_name !== fact.unit ||
    row.unit_kind !== 'city' ||
    row.name !== fact.holder.full ||
    row.first !== fact.holder.first ||
    row.middle !== fact.holder.middle ||
    row.last !== fact.holder.last ||
    row.suffix !== fact.holder.suffix ||
    row.term_start !== fact.start ||
    row.term_end !== fact.end ||
    row.seat !== null ||
    row.role !== null ||
    row.saved_at !== undefined ||
    !njPeriod(row.read_on) ||
    row.read_on > input.today ||
    !isRosterReadKept(row.read_on, input.today)
  )
    return null;
  const matches = input.units.filter(
    (u) => u.state === 'NJ' && u.kind === 'city' && u.name === fact.unit,
  );
  const unit = matches[0];
  if (!unit?.census_active || matches.length !== 1) return null;
  const refs = input.refs?.filter(
    (r) => r.jurisdiction_key === unit.source_key && r.office_type_id === 'mayor',
  );
  const ref = refs?.[0];
  if (
    !ref ||
    refs.length !== 1 ||
    ref.jurisdiction_kind !== 'city' ||
    ref.origin !== 's04-expand' ||
    ref.template_key !== 'borough-mayor' ||
    ref.seats !== 1 ||
    ref.county_geoid !== fact.geoid ||
    !/^tiger:place:34\d{5}$/u.test(ref.district_key)
  )
    return null;
  const office = input.records?.get(ref.slug);
  if (
    !office ||
    office.placeholder ||
    office.title !== fact.unit + ' Mayor' ||
    office.district_key !== ref.district_key
  )
    return null;
  return { unit: unit.source_key, slug: ref.slug };
}
export function njMayorSeats(input: Input) {
  const result = new Map<DirectoryHolder, { unit: string; slug: string }>();
  const rows = input.rows.filter((r) => r.directory === NJ_DCA);
  if (!reviewedBoroughs(rows.map((r) => r.quote.split(' … ')))) return result;
  for (const row of rows) {
    const match = njBoroughSeat(row, input);
    if (match) result.set(row, match);
  }
  return result;
}
