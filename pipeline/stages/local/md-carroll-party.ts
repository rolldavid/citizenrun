import { isRosterReadKept } from './roster-retention.ts';
import { nameKey, type BJurisdiction, type BOffice } from '@citizenrun/shared';
import {
  MD_CARROLL_PARTY,
  carrollPartyMember,
  carrollPartyPeriod,
} from '../../sources/state-local-rosters/md-carroll-party.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import type { DirectoryHolder } from './state.ts';

const directory = MD_CARROLL_PARTY.key;
const unitKey = 'party:MD:24013:republican';
const unitName = 'Carroll County Republican Party';
const officeTitle = 'Carroll County Republican Party Central Committee Member';
const boundary = 'county_approx:' + unitKey;
const templateKey = 'carroll-republican-central-committee';

export function carrollPartySeats(input: {
  readonly today: string;
  readonly rows: readonly DirectoryHolder[];
  readonly units: readonly BJurisdiction[];
  readonly refs?: readonly OfficeRefRow[];
  readonly records?: ReadonlyMap<
    string,
    Pick<BOffice, 'title' | 'placeholder'> & Partial<Pick<BOffice, 'district_key' | 'partisan'>>
  >;
}) {
  const placed = new Map<DirectoryHolder, { unit: string; slug: string; party: 'republican' }>();
  if (!input.refs || !input.records || !carrollPartyPeriod(input.today)) return placed;

  const matchingUnits = input.units.filter(
    (u) =>
      u.source_key === unitKey && u.kind === 'party' && u.state === 'MD' && u.name === unitName,
  );
  if (matchingUnits.length !== 1) return placed;

  const matchingRefs = input.refs.filter(
    (r) =>
      r.jurisdiction_key === unitKey &&
      r.template_key === templateKey &&
      r.origin === 's04-expand' &&
      r.office_type_id === 'party-committee' &&
      r.jurisdiction_kind === 'party' &&
      r.county_geoid === '24013' &&
      r.district_key === boundary &&
      r.seats === 9,
  );
  const ref = matchingRefs[0];
  if (matchingRefs.length !== 1 || !ref) return placed;

  const office = input.records.get(ref.slug);
  if (
    !office ||
    office.placeholder ||
    office.title !== officeTitle ||
    office.partisan !== true ||
    office.district_key !== boundary
  )
    return placed;

  const relevant = input.rows.filter((r) => r.directory === directory);
  if (relevant.length === 0 || relevant.length > 9) return placed;

  const names = new Map<string, number>();
  for (const row of relevant) {
    const id = nameKey(row.first, row.last);
    if (id) names.set(id, (names.get(id) ?? 0) + 1);
  }

  for (const row of relevant) {
    const [, printed, ...rest] = row.quote.split(' … ');
    if (
      rest.length ||
      !printed ||
      !row.name ||
      row.unit_kind !== null ||
      row.unit_name !== unitName ||
      row.office_title !== 'Central Committee Member' ||
      row.source_url !== MD_CARROLL_PARTY.url ||
      row.seat !== null ||
      row.term_start !== null ||
      row.term_end !== null ||
      row.role !== null ||
      row.read_on > input.today ||
      !isRosterReadKept(row.read_on, input.today)
    )
      continue;
    const fact = carrollPartyMember(printed, row.read_on);
    if (
      !fact ||
      names.get(fact.id) !== 1 ||
      row.quote !== fact.row.quote ||
      fact.row.holder?.full !== row.name ||
      fact.row.holder.first !== row.first ||
      fact.row.holder.last !== row.last ||
      fact.row.holder.middle !== row.middle ||
      fact.row.holder.suffix !== row.suffix
    )
      continue;
    placed.set(row, { unit: unitKey, slug: ref.slug, party: 'republican' });
  }
  return placed;
}
