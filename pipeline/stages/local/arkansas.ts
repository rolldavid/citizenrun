import {
  evaluateRosterTurnover,
  isDirectoryListRefreshedAfter,
  isRosterReadKept,
  matchCertifiedWinnerForTermEnd,
  type CertifiedWinnersByOffice,
} from './roster-retention.ts';
import type { BJurisdiction, BOffice } from '@citizenrun/shared';
import {
  AR_COUNTY_TERM_END,
  arCounties,
  arOfficer,
  arPeriod,
  arQuote,
} from '../../sources/state-local-rosters/ar.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import type { DirectoryHolder } from './state.ts';

const sources = new Map(arCounties.map((s) => [s.key, s]));
const roles = new Map([
  ['County Judge', { suffix: 'Judge', template: 'county-judge', type: 'county-executive' }],
  [
    'County Circuit Clerk',
    { suffix: 'Circuit Clerk', template: 'circuit-clerk', type: 'county-row-other' },
  ],
]);
export function arkansasSeats(input: {
  readonly today: string;
  readonly rows: readonly DirectoryHolder[];
  readonly units: readonly BJurisdiction[];
  readonly refs?: readonly OfficeRefRow[];
  readonly records?: ReadonlyMap<
    string,
    Pick<BOffice, 'title' | 'placeholder'> & Partial<Pick<BOffice, 'district_key'>>
  >;
  readonly certifiedWinners?: CertifiedWinnersByOffice;
  readonly editionChangedOn?: Readonly<Record<string, string>>;
}) {
  const result = new Map<DirectoryHolder, { unit: string; slug: string }>();
  if (!input.refs || !input.records || !arPeriod(input.today)) return result;
  const units = new Map<string, string | null>();
  for (const unit of input.units) {
    if (unit.state === 'AR' && unit.kind === 'county' && unit.census_active === true)
      units.set(unit.name, units.has(unit.name) ? null : unit.source_key);
  }
  const refs = new Map<string, OfficeRefRow | null>();
  for (const ref of input.refs) {
    if (!ref.template_key || ref.jurisdiction_kind !== 'county') continue;
    const id = ref.jurisdiction_key + '|' + ref.template_key;
    refs.set(id, refs.has(id) ? null : ref);
  }
  const unique = new Map<string, DirectoryHolder | null>();
  const arRows: DirectoryHolder[] = [];
  for (const r of input.rows) {
    if (!sources.has(r.directory) || !r.office_title) continue;
    arRows.push(r);
    const id = r.directory + '|' + r.office_title;
    unique.set(id, unique.has(id) ? null : r);
  }
  let latestEditionChanged: string | undefined;
  if (input.editionChangedOn !== undefined) {
    for (const [key, day] of Object.entries(input.editionChangedOn)) {
      if (sources.has(key) && (latestEditionChanged === undefined || day > latestEditionChanged)) {
        latestEditionChanged = day;
      }
    }
  }
  const listRefreshedAfterTermEnd = isDirectoryListRefreshedAfter({
    termEnd: AR_COUNTY_TERM_END,
    today: input.today,
    rows: arRows,
    editionChangedOn: latestEditionChanged,
  });
  for (const row of unique.values()) {
    if (!row?.name || !row.office_title) continue;
    const source = sources.get(row.directory);
    const title = row.office_title;
    if (
      !source ||
      row.unit_kind !== 'county' ||
      row.unit_name !== source.county ||
      row.source_url !== source.url ||
      row.quote !== arQuote(row.unit_name, title, row.name) ||
      row.term_start !== null ||
      row.term_end !== null ||
      row.saved_at !== undefined ||
      row.as_of !== undefined ||
      row.seat !== null ||
      !arPeriod(row.read_on) ||
      row.read_on > input.today ||
      !isRosterReadKept(row.read_on, input.today)
    )
      continue;
    const h = arOfficer(row.name);
    if (
      !h ||
      h.first !== row.first ||
      h.last !== row.last ||
      h.middle !== row.middle ||
      h.suffix !== row.suffix
    )
      continue;
    const unit = units.get(source.county),
      role = roles.get(title);
    if (!unit || !role) continue;
    const ref = refs.get(unit + '|' + role.template);
    const boundary = 'tiger:county:' + source.fips;
    if (
      !ref ||
      ref.origin !== 's04-expand' ||
      ref.office_type_id !== role.type ||
      ref.county_geoid !== source.fips ||
      ref.district_key !== boundary ||
      ref.seats !== 1
    )
      continue;
    const office = input.records.get(ref.slug);
    if (
      !office ||
      office.placeholder ||
      office.title !== source.county + ' ' + role.suffix ||
      office.district_key !== boundary
    )
      continue;
    const certMatch = matchCertifiedWinnerForTermEnd({
      officeKey: ref.slug,
      termEnd: AR_COUNTY_TERM_END,
      holder: { first: row.first, middle: row.middle, last: row.last, suffix: row.suffix },
      certifiedWinners: input.certifiedWinners,
    });
    if (
      evaluateRosterTurnover({
        termEnd: AR_COUNTY_TERM_END,
        today: input.today,
        firstSeenOn: row.first_seen_on ?? null,
        readOn: row.read_on,
        confirmedByResult: certMatch === 'confirmed',
        contradictedByResult: certMatch === 'contradicted',
        listRefreshedAfterTermEnd,
      }).status === 'expired'
    )
      continue;
    result.set(row, { unit, slug: ref.slug });
  }
  return result;
}
