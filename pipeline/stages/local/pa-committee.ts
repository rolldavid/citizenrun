import { isRosterReadKept, resolveDirectoryCheckOnDay } from './roster-retention.ts';
import { nameKey } from '@citizenrun/shared';
import type { BJurisdiction, BOffice } from '@citizenrun/shared';
import {
  PHILADELPHIA_COMMITTEE,
  philadelphiaFiles,
  philadelphiaMember,
} from '../../sources/state-local-rosters/pa-committee.ts';
import { PHILADELPHIA_2026, philadelphiaReviewActive } from '../expand/pa-divisions.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import type { DirectoryHolder } from './state.ts';

const directory = PHILADELPHIA_COMMITTEE.key;
type Target = { unit: string; slug: string };
type Party = keyof typeof philadelphiaFiles;

function confirmed(row: DirectoryHolder, party: Party, day: string) {
  const file = philadelphiaFiles[party];
  if (
    row.read_on !== day ||
    row.as_of !== file.modified ||
    row.source_url !== PHILADELPHIA_COMMITTEE.url ||
    row.body_page !== file.url ||
    row.unit_kind !== null ||
    row.unit_name !== file.unit ||
    !row.name ||
    !row.seat ||
    row.term_start !== null ||
    row.term_end !== null ||
    row.role !== null ||
    row.council_term ||
    row.saved_at
  )
    return null;
  const parsed = philadelphiaMember(party, row.seat, file.link.toUpperCase(), row.name, day);
  if (
    !parsed?.holder ||
    row.office_title !== parsed.officeTitle ||
    row.quote !== parsed.quote ||
    row.first !== parsed.holder.first ||
    row.last !== parsed.holder.last ||
    row.middle !== parsed.holder.middle ||
    row.suffix !== parsed.holder.suffix
  )
    return null;
  return nameKey(row.first, row.last);
}

export function philadelphiaSeats(input: {
  readonly rows: readonly DirectoryHolder[];
  readonly units: readonly BJurisdiction[];
  readonly refs?: readonly OfficeRefRow[];
  readonly records?: ReadonlyMap<
    string,
    Pick<BOffice, 'title' | 'placeholder'> & Partial<Pick<BOffice, 'district_key' | 'partisan'>>
  >;
  readonly checkedAt: string;
  readonly today: string;
  readonly outcomes?: Readonly<Record<string, string>>;
  readonly attemptedAt?: Readonly<Record<string, string>>;
  readonly retainedChecks?: Readonly<Record<string, string>>;
}) {
  const placed = new Map<DirectoryHolder, Target>();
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
  // A new batch timestamp cannot renew an older source; carried rows keep their original check day.
  if (
    !input.refs ||
    !input.records ||
    resolved === null ||
    !philadelphiaReviewActive(input.today, new Date(resolved.at)) ||
    !isRosterReadKept(resolved.day, input.today)
  )
    return placed;
  const { day } = resolved;
  const targets = new Map<string, Target | null>();
  for (const party of ['democratic', 'republican'] as const) {
    const file = philadelphiaFiles[party];
    const unit = 'party:PA:42101:' + party;
    const matches = input.units.filter((u) => u.source_key === unit);
    const u = matches[0];
    if (
      !u ||
      matches.length !== 1 ||
      u.name !== file.unit ||
      u.kind !== 'party' ||
      u.state !== 'PA'
    )
      continue;
    const prefix = file.unit + ' Ward Executive Committee Member, Precinct PHILADELPHIA WARD ';
    for (const ref of input.refs) {
      if (ref.jurisdiction_key !== unit || ref.office_type_id !== 'party-precinct-committee')
        continue;
      const record = input.records.get(ref.slug);
      if (!record?.title.startsWith(prefix)) continue;
      const m = /^(\d\d) PRECINCT (\d\d)$/u.exec(record.title.slice(prefix.length));
      if (!m) continue;
      const label = String(m[1]) + '-' + String(m[2]) + ' ' + file.code;
      const blocked = PHILADELPHIA_2026.totals.conflicts.some(
        (c) => c === file.code + ':' + String(m[1]) + String(m[2]),
      );
      if (
        targets.has(label) ||
        blocked ||
        record.placeholder ||
        !record.partisan ||
        record.district_key !== ref.district_key ||
        !/^tiger:vtd:42101\d{6}$/u.test(ref.district_key) ||
        ref.jurisdiction_kind !== 'party' ||
        ref.county_geoid !== '42101' ||
        ref.origin !== 's04-expand' ||
        ref.party !== party ||
        ref.party_selection !== 'primary_ballot' ||
        ref.template_key !== 'county-committee-member' ||
        ref.schedule !== 'pa_party_county_committee' ||
        ref.track_set !== 'pa_party_county_committee' ||
        ref.partisan !== true ||
        ref.ramp !== 'precinct' ||
        ref.seats !== 2 ||
        ref.template_seats !== 2
      )
        targets.set(label, null);
      else targets.set(label, { unit, slug: ref.slug });
    }
  }
  const byRace = new Map<string, DirectoryHolder[]>();
  for (const row of input.rows) {
    if (row.directory !== directory || !row.seat) continue;
    const group = byRace.get(row.seat) ?? [];
    group.push(row);
    byRace.set(row.seat, group);
  }
  // Reject the entire division-party group on any duplicate or excess. A
  // single name on a two-seat committee proves nothing about the other seat.
  for (const [race, group] of byRace) {
    const target = targets.get(race);
    if (!target || group.length > 2) continue;
    const keys = group.map((r) =>
      r.roster_party === 'democratic' || r.roster_party === 'republican'
        ? confirmed(r, r.roster_party, day)
        : null,
    );
    if (keys.includes(null) || new Set(keys).size !== group.length) continue;
    for (const row of group) placed.set(row, target);
  }
  return placed;
}
