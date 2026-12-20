// A bounded record of individual state roll calls between legislative sessions.
// This selects existing rows only. It never changes motion kinds, label eligibility or claims.
import type { BMemberVote, BRecordBodyMember } from '@citizenrun/shared/kinds';
import { byteOrder } from './build-rows.ts';
import type { RecordsRollCallRow } from './rows.ts';

export const STATE_RECESS_CALLS = 30;
// Some feeds omit the procedure entirely. Keep the supplied motion as-is. A
// matching chamber, host, exact wording and full reconciliation of both totals
// are required before such a row is eligible for the factual history.
function unclassifiedFloorVote(r: RecordsRollCallRow): boolean {
  if (r.kind !== 'unknown' || r.procedure.length !== 0 || r.measure_type !== 'bill') return false;
  if (r.body_key === 'mt-senate')
    return r.source_url.startsWith('https://bills.legmt.gov/') && r.motion_text === 'Do Pass';
  if (r.body_key !== 'wy-house' && r.body_key !== 'wy-senate') return false;
  if (!r.source_url.startsWith('https://lso.wyoleg.gov/')) return false;
  const match = /^([HS]) 3rd Reading:Passed (\d+)-(\d+)-\d+-\d+-\d+$/.exec(r.motion_text);
  return (
    match !== null &&
    match[1] === (r.body_key === 'wy-house' ? 'H' : 'S') &&
    Number(match[2]) === r.yes_count &&
    Number(match[3]) === r.no_count
  );
}

// The Maryland feed can attach a multi-bill calendar to just its first bill.
// Restrict retention to single-bill motions and regular-session receipts.
function singleMeasure(r: RecordsRollCallRow): boolean {
  if (!r.body_key.startsWith('md-')) return true;
  const chamber = r.body_key.slice(3);
  return (
    (chamber === 'house' || chamber === 'senate') &&
    /^(2024|2025|2026)$/.test(r.session) &&
    r.source_url.startsWith(
      'https://mgaleg.maryland.gov/' + r.session + 'RS/votes/' + chamber + '/',
    ) &&
    r.measure_type === 'bill' &&
    (r.motion_text === 'On Third Reading' ||
      r.motion_text === 'Bill is on Third Reading for Final Passage.')
  );
}

export function stateRecessKeys(i: {
  today: string;
  rollCalls: readonly RecordsRollCallRow[];
  members: readonly BRecordBodyMember[];
  memberVotes: readonly BMemberVote[];
  measureSent: (key: string) => boolean;
  versionKnown: (key: string) => boolean;
}): Set<string> {
  const from = new Date(Date.parse(i.today) - 730 * 86_400_000).toISOString().slice(0, 10);
  const members = new Map(
    i.members
      .filter(
        (m) =>
          m.is_current &&
          m.office_key !== null &&
          m.first_day <= i.today &&
          (m.last_day === null || m.last_day >= i.today),
      )
      .map((m) => [m.person_key, m]),
  );
  const dates = new Map(i.rollCalls.map((r) => [r.source_key, r]));
  const recorded = new Set<string>();
  const tally = new Map<string, { yes: number; no: number; people: Set<string> }>();
  for (const r of i.rollCalls)
    if (unclassifiedFloorVote(r)) tally.set(r.source_key, { yes: 0, no: 0, people: new Set() });
  for (const vote of i.memberVotes) {
    if (vote.option !== 'yes' && vote.option !== 'no') continue;
    const member = members.get(vote.person_key);
    const call = dates.get(vote.roll_call_key);
    if (call && member && member.body_key === call.body_key && member.first_day <= call.vote_date) {
      recorded.add(vote.roll_call_key);
      const n = tally.get(vote.roll_call_key);
      if (n && !n.people.has(vote.person_key)) {
        n.people.add(vote.person_key);
        n[vote.option]++;
      }
    }
  }
  const reconciled = (row: RecordsRollCallRow) => {
    const n = tally.get(row.source_key);
    return (
      n !== undefined &&
      members.size >= 10 &&
      n.people.size * 100 >= 85 * members.size &&
      n.yes === row.yes_count &&
      n.no === row.no_count
    );
  };
  const calls = i.rollCalls.filter(
    (r) =>
      r.vote_date >= from &&
      r.vote_date <= i.today &&
      r.cross_check === 'openstates' &&
      !r.tally_only &&
      recorded.has(r.source_key) &&
      singleMeasure(r) &&
      (r.kind === 'passage' ||
        reconciled(r) ||
        (r.kind === 'unknown' && r.procedure.length === 1 && r.procedure[0] === 'passage')) &&
      !r.procedure.some((p) => /committee|nomination/i.test(p)) &&
      r.source_url.startsWith('https://') &&
      r.measure_key !== null &&
      i.measureSent(r.measure_key) &&
      (r.version_key === null || i.versionKnown(r.version_key)),
  );
  calls.sort(
    (a, b) => byteOrder(b.vote_date, a.vote_date) || byteOrder(a.source_key, b.source_key),
  );
  return new Set(calls.slice(0, STATE_RECESS_CALLS).map((r) => r.source_key));
}
