import { nameKey } from '@citizenrun/shared';
import { MULTNOMAH, multnomahCount, multnomahCode } from '../../sources/or-precincts.ts';
import {
  MULTNOMAH_PCP,
  multnomahMember,
  multnomahPeriod,
  multnomahReports,
} from '../../sources/state-local-rosters/or-multnomah.ts';
import type { philadelphiaSeats } from './pa-committee.ts';
import type { DirectoryHolder } from './state.ts';

const directory = MULTNOMAH_PCP.key;
function confirmed(row: DirectoryHolder, day: string) {
  const p = row.roster_party;
  if (
    !p ||
    !row.seat ||
    !row.name ||
    row.read_on !== day ||
    row.source_url !== MULTNOMAH.directory ||
    row.body_page !== multnomahReports[p].url ||
    row.unit_name !== multnomahReports[p].unit ||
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
  const [, , , , , , raw, status] = row.quote.split(' … ');
  if (!raw || !status) return null;
  const proof = multnomahMember(p, row.seat, raw, status, day);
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

export function multnomahSeats(input: Parameters<typeof philadelphiaSeats>[0]) {
  type Target = { slug: string; unit: string; seats: number };
  const placed = new Map<DirectoryHolder, Target>();
  const check = input.attemptedAt?.[directory] ?? input.checkedAt;
  const day = check.slice(0, 10);
  if (
    !input.records ||
    !input.refs ||
    input.outcomes?.[directory] !== 'ok' ||
    !multnomahPeriod(day) ||
    !multnomahPeriod(input.today) ||
    !(Date.parse(check) <= Date.parse(input.checkedAt)) ||
    !(Date.parse(input.today) - Date.parse(day) <= 7 * 86400000) ||
    day > input.today
  )
    return placed;
  const targets = new Map<string, Target | null>();
  for (const p of ['democratic', 'republican'] as const) {
    const unit = 'party:OR:41051:' + p;
    const units = input.units.filter((u) => u.source_key === unit),
      match = units[0];
    const name = multnomahReports[p].unit;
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
      const code = multnomahCode(ref.district_key),
        record = input.records.get(ref.slug);
      if (!code) continue;
      const seats = multnomahCount(code);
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
        ref.county_geoid !== MULTNOMAH.county ||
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
        const name = confirmed(row, day);
        return !name || names.get(name) !== 1;
      })
    )
      continue;
    for (const row of group) placed.set(row, target);
  }
  return placed;
}
