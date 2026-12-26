import { isRosterReadKept, resolveDirectoryCheckOnDay } from './roster-retention.ts';
import { nameKey } from '@citizenrun/shared';
import {
  ALLEGHENY_COMMITTEE,
  alleghenyMember,
} from '../../sources/state-local-rosters/pa-allegheny.ts';
import {
  ALLEGHENY_2026,
  alleghenyReviewActive,
  reviewedAlleghenyPairs,
} from '../expand/pa-allegheny.ts';
import type { philadelphiaSeats } from './pa-committee.ts';
import type { DirectoryHolder } from './state.ts';

const { party: unit, unit: unitName } = ALLEGHENY_2026;
const directory = ALLEGHENY_COMMITTEE.key;

function confirmed(row: DirectoryHolder, day: string) {
  if (
    row.read_on !== day ||
    !row.as_of ||
    !row.name ||
    !row.seat ||
    row.unit_name !== unitName ||
    row.unit_kind !== null ||
    row.roster_party !== 'democratic' ||
    row.source_url !== ALLEGHENY_COMMITTEE.url ||
    row.body_page !== null ||
    row.unit_site !== null ||
    row.term_start !== null ||
    row.term_end !== null ||
    row.term_years !== null ||
    row.body_name !== null ||
    row.body_size !== null ||
    row.meeting_schedule !== null ||
    row.role !== null ||
    row.saved_at ||
    row.council_term
  )
    return null;
  const parts = row.quote.split(' … ');
  const [, , , , committee, ward, district] = parts;
  if (!committee || !ward || !district || !/^\d{1,2}$/u.test(ward) || !/^\d{1,2}$/u.test(district))
    return null;
  const proof = alleghenyMember(
    committee,
    Number(ward),
    Number(district),
    row.name,
    day,
    row.as_of,
  );
  if (
    !proof?.holder ||
    row.quote !== proof.quote ||
    row.seat !== proof.seat ||
    row.office_title !== proof.officeTitle ||
    row.first !== proof.holder.first ||
    row.middle !== proof.holder.middle ||
    row.last !== proof.holder.last ||
    row.suffix !== proof.holder.suffix
  )
    return null;
  return nameKey(row.first, row.last);
}

export function alleghenySeats(input: Parameters<typeof philadelphiaSeats>[0]) {
  const placed = new Map<DirectoryHolder, { unit: string; slug: string }>();
  const resolved = resolveDirectoryCheckOnDay(
    {
      read_at: input.checkedAt,
      payload: {
        outcomes: input.outcomes ?? {},
        ...(input.attemptedAt === undefined ? {} : { attempted_at: input.attemptedAt }),
        ...(input.retainedChecks === undefined ? {} : { retained_checks: input.retainedChecks }),
      },
    },
    directory,
    input.today,
  );
  const units = input.units.filter((u) => u.source_key === unit),
    party = units[0];
  if (
    !input.refs ||
    !input.records ||
    !party ||
    units.length !== 1 ||
    party.name !== unitName ||
    party.kind !== 'party' ||
    party.state !== 'PA' ||
    resolved === null ||
    !alleghenyReviewActive(input.today, new Date(resolved.at)) ||
    !isRosterReadKept(resolved.day, input.today)
  )
    return placed;
  const { day } = resolved;

  // Recheck the complete reviewed key-to-label relation on staged offices.
  // A partial refresh cannot move an observation to a renamed precinct.
  const targets = new Map<string, string>(),
    pairs: [string, string][] = [];
  const prefix = unitName + ' County Committee Member, Precinct ';
  for (const ref of input.refs) {
    if (
      ref.jurisdiction_key !== unit ||
      ref.office_type_id !== 'party-precinct-committee' ||
      ref.ramp !== 'precinct'
    )
      continue;
    const record = input.records.get(ref.slug);
    if (!record || record.placeholder) continue;
    if (
      !record.title.startsWith(prefix) ||
      !record.partisan ||
      record.district_key !== ref.district_key ||
      ref.jurisdiction_kind !== 'party' ||
      ref.county_geoid !== '42003' ||
      ref.origin !== 's04-expand' ||
      ref.party !== 'democratic' ||
      ref.party_selection !== 'primary_ballot' ||
      ref.partisan !== true ||
      ref.template_key !== 'county-committee-member' ||
      ref.schedule !== 'pa_party_county_committee' ||
      ref.track_set !== 'pa_party_county_committee' ||
      ref.seats !== 2 ||
      ref.template_seats !== 2 ||
      ref.identity !== unit + '|county-committee-member|' + ref.district_key
    )
      return placed;
    const label = record.title.slice(prefix.length);
    if (targets.has(label)) return placed;
    pairs.push([ref.district_key, label]);
    targets.set(label, ref.slug);
  }
  if (!reviewedAlleghenyPairs(pairs) || new Set(targets.values()).size !== targets.size)
    return placed;

  const rows = input.rows.filter((row) => row.directory === directory);
  if (new Set(rows.map((row) => row.as_of)).size !== 1) return placed;
  const groups = new Map<string, DirectoryHolder[]>(),
    names = new Map<string, number>();
  for (const row of rows) {
    const key = nameKey(row.first, row.last);
    if (key) names.set(key, (names.get(key) ?? 0) + 1);
    if (!row.seat) continue;
    const group = groups.get(row.seat) ?? [];
    group.push(row);
    groups.set(row.seat, group);
  }
  for (const [label, group] of groups) {
    const slug = targets.get(label);
    if (
      !slug ||
      group.length > 2 ||
      group.some((r) => {
        const key = confirmed(r, day);
        return !key || names.get(key) !== 1;
      })
    )
      continue;
    for (const row of group) placed.set(row, { unit, slug });
  }
  return placed;
}
