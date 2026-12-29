import { nameKey } from '@citizenrun/shared';
import {
  evaluateRosterTurnover,
  isDirectoryListRefreshedAfter,
  isRosterReadKept,
  matchCertifiedWinnerForTermEnd,
  type CertifiedWinnersByOffice,
} from './roster-retention.ts';
import type { BJurisdiction, BOffice } from '@citizenrun/shared';
import { isRosterReadKept } from './roster-retention.ts';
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

export type ArMunicipalCarryoverDecision =
  | {
      readonly action: 'keep';
      readonly reason: 'printed_term_future' | 'unopposed_or_not_on_ballot';
    }
  | {
      readonly action: 'end';
      readonly reason: 'lost_election' | 'printed_term_ended';
      readonly endedOn: string;
    };

/**
 * Evaluates whether an Arkansas municipal council member or mayor carries over across the
 * January 1 turnover:
 * - Keeps any holder whose printed `termEnd` is after `today` (even if they lost an election for
 *   a different office such as mayor).
 * - Ends a holder whose page prints a `2026` term end (`termEnd <= '2026-12-31'`) once `today`
 *   passes `termEnd`.
 * - Ends a holder ONLY if they lost an election for THAT SAME OFFICE (`sameOfficeLosers` keyed to
 *   the same `officeSlug` only, never losers of another city office).
 * - Keeps a holder not on the ballot: unopposed Arkansas council members do not appear on the
 *   ballot, so absence from a ballot never ends their seat.
 */
export function evaluateArMunicipalCarryover(input: {
  readonly officeSlug: string;
  readonly holderFirst: string | null;
  readonly holderLast: string | null;
  readonly printedTermEnd: string | null;
  readonly today: string;
  readonly losersByOfficeSlug: ReadonlyMap<string, ReadonlySet<string>>;
}): ArMunicipalCarryoverDecision {
  if (input.printedTermEnd !== null && input.printedTermEnd > input.today) {
    return { action: 'keep', reason: 'printed_term_future' };
  }
  if (
    input.printedTermEnd !== null &&
    input.printedTermEnd <= AR_COUNTY_TERM_END &&
    input.today > input.printedTermEnd
  ) {
    return { action: 'end', reason: 'printed_term_ended', endedOn: input.printedTermEnd };
  }
  const holderKey = nameKey(input.holderFirst, input.holderLast);
  const sameOfficeLosers = input.losersByOfficeSlug.get(input.officeSlug);
  if (
    input.today > AR_COUNTY_TERM_END &&
    holderKey !== null &&
    sameOfficeLosers?.has(holderKey) === true
  ) {
    return { action: 'end', reason: 'lost_election', endedOn: AR_COUNTY_TERM_END };
  }
  return { action: 'keep', reason: 'unopposed_or_not_on_ballot' };
}
