import { isRosterReadKept, resolveDirectoryCheckOnDay } from './roster-retention.ts';
import { nameKey } from '@citizenrun/shared';
import {
  MULTNOMAH,
  multnomahCount,
  multnomahCode,
  LANE,
  MARION,
  marionCode,
  marionCount,
  laneCount,
  laneCode,
} from '../../sources/or-precincts.ts';
import {
  MULTNOMAH_PCP,
  multnomahMember,
  multnomahPeriod,
  multnomahReports,
} from '../../sources/state-local-rosters/or-multnomah.ts';
import {
  LANE_PCP,
  lanePeriod,
  laneMember,
  laneReports,
} from '../../sources/state-local-rosters/or-lane.ts';
import {
  MARION_PCP,
  marionReports,
  marionMember,
  marionPeriod,
} from '../../sources/state-local-rosters/or-marion.ts';
import type { philadelphiaSeats } from './pa-committee.ts';
import type { DirectoryHolder } from './state.ts';

const counties = [
  {
    map: MULTNOMAH,
    directory: MULTNOMAH_PCP.key,
    reports: multnomahReports,
    period: multnomahPeriod,
    count: multnomahCount,
    code: multnomahCode,
  },
  {
    map: MARION,
    directory: MARION_PCP.key,
    reports: marionReports,
    period: marionPeriod,
    count: marionCount,
    code: marionCode,
  },
  {
    map: LANE,
    directory: LANE_PCP.key,
    reports: laneReports,
    period: lanePeriod,
    count: laneCount,
    code: laneCode,
  },
] as const;
type County = (typeof counties)[number];
export function oregonCommittee(directory: string) {
  return counties.some((c) => c.directory === directory);
}
function confirmed(row: DirectoryHolder, day: string, county: County) {
  const p = row.roster_party;
  if (
    (p !== 'democratic' && p !== 'republican') ||
    !row.seat ||
    !row.name ||
    row.read_on !== day ||
    row.source_url !== county.map.directory ||
    row.body_page !== county.reports[p].url ||
    row.unit_name !== county.reports[p].unit ||
    row.unit_kind !== null ||
    row.term_start !== null ||
    row.term_end !== null ||
    row.role !== null ||
    row.term_years !== null ||
    row.saved_at ||
    row.council_term ||
    row.unit_site ||
    row.body_name ||
    row.body_size ||
    row.meeting_schedule
  )
    return null;
  const parts = row.quote.split(' … ');
  const lane = county.directory === LANE_PCP.key;
  const marion = county.directory === MARION_PCP.key;
  const [raw, status, date] = parts.slice(marion ? 4 : lane ? 5 : 6);
  if (!raw || !status) return null;
  const proof = marion
    ? marionMember(p, row.seat, raw, status, day, parts[3]?.split(' ')[1] ?? '')
    : lane
      ? laneMember(p, row.seat, raw, status, day, date)
      : multnomahMember(p, row.seat, raw, status, day);
  if (
    !proof?.holder ||
    proof.asOf !== row.as_of ||
    proof.quote !== row.quote ||
    proof.officeTitle !== row.office_title ||
    proof.holder.full !== row.name ||
    proof.holder.first !== row.first ||
    proof.holder.last !== row.last ||
    proof.holder.middle !== row.middle ||
    proof.holder.suffix !== row.suffix
  )
    return null;
  return nameKey(row.first, row.last);
}

type Input = Parameters<typeof philadelphiaSeats>[0];
export function oregonCommitteeSeats(input: Input) {
  const placed = new Map<DirectoryHolder, { slug: string; unit: string; seats: number }>();
  for (const county of counties) {
    const rows = input.rows.filter((row) => row.directory === county.directory);
    if (!rows.length) continue;
    for (const [row, target] of countySeats({ ...input, rows }, county)) placed.set(row, target);
  }
  return placed;
}
function countySeats(input: Input, county: County) {
  const { directory } = county;
  type Target = { slug: string; unit: string; seats: number };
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
  if (
    !input.records ||
    !input.refs ||
    resolved === null ||
    !county.period(resolved.day) ||
    !county.period(input.today) ||
    !isRosterReadKept(resolved.day, input.today)
  )
    return placed;
  const { day } = resolved;
  const targets = new Map<string, Target | null>();
  for (const p of ['democratic', 'republican'] as const) {
    const unit = 'party:OR:' + county.map.county + ':' + p;
    const units = input.units.filter((u) => u.source_key === unit),
      match = units[0];
    const name = county.reports[p].unit;
    if (
      units.length !== 1 ||
      match?.name !== name ||
      match.kind !== 'party' ||
      match.state !== 'OR'
    )
      continue;
    for (const ref of input.refs) {
      if (ref.jurisdiction_key !== unit || ref.office_type_id !== 'party-precinct-committee')
        continue;
      const code = county.code(ref.district_key),
        record = input.records.get(ref.slug);
      if (!code) continue;
      const seats = county.count(code);
      if (!seats) continue;
      const key = p + '|' + code;
      if (
        !record ||
        record.title !== name + ' Precinct Committeeperson, Precinct ' + code ||
        record.placeholder ||
        !record.partisan ||
        record.district_key !== ref.district_key ||
        ref.ramp !== 'precinct' ||
        ref.origin !== 's04-expand' ||
        ref.party !== p ||
        ref.party_selection !== 'primary_ballot' ||
        ref.partisan !== true ||
        ref.county_geoid !== county.map.county ||
        ref.jurisdiction_kind !== 'party' ||
        ref.template_key !== 'precinct-committeeperson' ||
        ref.schedule !== 'or_party_primary' ||
        ref.track_set !== 'or_party_precinct_committee' ||
        ref.identity !== unit + '|precinct-committeeperson|' + ref.district_key ||
        ref.seats !== seats ||
        ref.template_seats !== seats ||
        targets.has(key)
      )
        targets.set(key, null);
      else targets.set(key, { unit, slug: ref.slug, seats });
    }
  }
  const groups = new Map<string, DirectoryHolder[]>(),
    names = new Map<string, number>();
  for (const row of input.rows) {
    if (row.directory !== directory || !row.roster_party || !row.seat) continue;
    const key = row.roster_party + '|' + row.seat;
    const name = nameKey(row.first, row.last);
    if (name) names.set(name, (names.get(name) ?? 0) + 1);
    const group = groups.get(key) ?? [];
    group.push(row);
    groups.set(key, group);
  }
  for (const [key, group] of groups) {
    const target = targets.get(key);
    if (
      !target ||
      group.length > target.seats ||
      group.some((row) => {
        const name = confirmed(row, day, county);
        return !name || names.get(name) !== 1;
      })
    )
      continue;
    for (const row of group) placed.set(row, target);
  }
  return placed;
}
