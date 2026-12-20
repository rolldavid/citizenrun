// A bounded record of individual state roll calls between legislative sessions.
// This selects existing rows only. It never changes motion kinds, label eligibility or claims.
import type { BMemberVote, BRecordBodyMember } from '@citizenrun/shared/kinds';
import { byteOrder } from './build-rows.ts';
import type { RecordsRollCallRow } from './rows.ts';

export const STATE_RECESS_CALLS = 30;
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
  for (const vote of i.memberVotes) {
    if (vote.option !== 'yes' && vote.option !== 'no') continue;
    const member = members.get(vote.person_key);
    const call = dates.get(vote.roll_call_key);
    if (call && member && member.body_key === call.body_key && member.first_day <= call.vote_date)
      recorded.add(vote.roll_call_key);
  }
  const calls = i.rollCalls.filter(
    (r) =>
      r.vote_date >= from &&
      r.vote_date <= i.today &&
      r.cross_check === 'openstates' &&
      !r.tally_only &&
      recorded.has(r.source_key) &&
      (r.kind === 'passage' ||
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
