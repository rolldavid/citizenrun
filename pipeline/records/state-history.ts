// Factual state records only. Never feeds a vote direction, a label or an issue claim.
// Keep every eligible floor receipt in the private scope. Limit what is materialized
// in the national edition by actual member rows, since chamber sizes vary sharply.
import type { BMemberVote, BRecordBodyMember } from '@citizenrun/shared/kinds';
import { byteOrder } from './build-rows.ts';
import type { RecordsRollCallRow } from './rows.ts';

export const STATE_HISTORY_FILE = 'state_floor_history';
export const STATE_HISTORY_EXTRA = { votes: 4800, calls: 150 } as const;
type Option = BMemberVote['option'];
type Call = {
  source_key: string;
  body_key: string;
  vote_date: string;
  measure_key: string;
  version_key: string | null;
  motion_text: string;
  source_url: string;
  in_edition: boolean;
  // Exactly the positions supplied for matched, in-service current members.
  // No entry means unknown, never absence. Person keys join record_body_members.
  positions: Partial<Record<Option, string[]>>;
};

export type StateHistory = {
  calls: Call[];
  counts: {
    eligible_state_member_votes: number;
    eligible_state_member_slots: number;
    eligible_state_calls_without_version: number;
    eligible_state_calls_in_edition: number;
    eligible_state_votes_in_edition: number;
    state_holders_eligible_choice: number;
    state_holders_in_edition_choice: number;
    state_additional_calls: number;
    state_additional_member_votes: number;
    state_older_choice_calls: number;
    state_holders_recovered_older_choice: number;
  };
};

type Input = {
  // Pre-screened by stateRecessPlan, most recent first with a stable key tiebreaker.
  calls: readonly RecordsRollCallRow[];
  receipts: ReadonlyMap<string, string>;
  members: ReadonlyMap<string, BRecordBodyMember>;
  memberVotes: readonly BMemberVote[];
  retained: Set<string>;
  existing: ReadonlySet<string>;
  budget?: { votes: number; calls: number };
  archive?: { from: string; starts: ReadonlyMap<string, string> };
};

export function keepStateHistory(i: Input): StateHistory {
  const budget = i.budget ?? STATE_HISTORY_EXTRA;
  const calls = i.calls.map((row) => ({
    row,
    older: i.archive !== undefined && row.vote_date < i.archive.from,
    votes: 0,
    matched: new Map<string, Option>(),
  }));
  const inService = (member: BRecordBodyMember, call: (typeof calls)[number]) => {
    const first = call.older ? i.archive?.starts.get(member.person_key) : member.first_day;
    return (
      member.body_key === call.row.body_key && first !== undefined && first <= call.row.vote_date
    );
  };
  const byKey = new Map(calls.map((c) => [c.row.source_key, c]));
  for (const vote of i.memberVotes) {
    const call = byKey.get(vote.roll_call_key);
    if (!call) continue;
    // Account for the full cost of sending this roll, including former members.
    call.votes++;
    const member = i.members.get(vote.person_key);
    if (!member || !inService(member, call)) continue;
    if (call.matched.has(vote.person_key)) throw new Error('duplicate state member position');
    call.matched.set(vote.person_key, vote.option);
  }

  const eligible = new Set<string>();
  const covered = new Set<string>();
  const sent = (key: string) => i.retained.has(key) || i.existing.has(key);
  const isChoice = (option: Option) => option === 'yes' || option === 'no';
  for (const call of calls) {
    for (const [person, option] of call.matched) {
      if (!isChoice(option)) continue;
      eligible.add(person);
      if (sent(call.row.source_key)) covered.add(person);
    }
  }
  let extraCalls = 0;
  let extraVotes = 0;
  let olderCalls = 0;
  let recovered = 0;
  // First serve members who otherwise have no recorded choice. Then take whole
  // calls in date order. Existing labelled, recent and guaranteed rows cost zero here.
  for (const firstChoice of [true, false]) {
    for (const call of calls) {
      if (extraCalls >= budget.calls || extraVotes >= budget.votes) break;
      if (sent(call.row.source_key) || call.votes + extraVotes > budget.votes) continue;
      // Never backfill spare capacity from the archive. Current passage
      // choices have priority and the entire older roll must fit.
      if (call.older && !firstChoice) continue;
      if (firstChoice) {
        if (covered.size === eligible.size) break;
        let addsMember = false;
        for (const [person, option] of call.matched) {
          if (isChoice(option) && !covered.has(person)) {
            addsMember = true;
            break;
          }
        }
        if (!addsMember) continue;
      }
      i.retained.add(call.row.source_key);
      const before = covered.size;
      for (const [person, option] of call.matched) if (isChoice(option)) covered.add(person);
      if (call.older) {
        olderCalls++;
        recovered += covered.size - before;
      }
      extraCalls++;
      extraVotes += call.votes;
    }
  }

  let slots = 0;
  let observed = 0;
  let published = 0;
  let publishedCalls = 0;
  let unversioned = 0;
  const rows: Call[] = [];
  for (const call of calls) {
    const { row, matched } = call;
    if (call.older && !sent(row.source_key)) continue;
    if (row.measure_key === null) throw new Error('state floor history requires a measure');
    const inEdition = sent(row.source_key);
    for (const member of i.members.values()) {
      if (inService(member, call)) slots++;
    }
    observed += matched.size;
    if (row.version_key === null) unversioned++;
    if (inEdition) {
      published += matched.size;
      publishedCalls++;
    }
    const positions: Call['positions'] = {};
    for (const person of [...matched.keys()].sort(byteOrder)) {
      const option = matched.get(person);
      if (option !== undefined) (positions[option] ??= []).push(person);
    }
    rows.push({
      source_key: row.source_key,
      body_key: row.body_key,
      vote_date: row.vote_date,
      measure_key: row.measure_key,
      version_key: row.version_key,
      motion_text: row.motion_text,
      source_url: i.receipts.get(row.source_key) ?? row.source_url,
      in_edition: inEdition,
      positions,
    });
  }
  return {
    calls: rows,
    counts: {
      eligible_state_member_votes: observed,
      eligible_state_member_slots: slots,
      eligible_state_calls_without_version: unversioned,
      eligible_state_calls_in_edition: publishedCalls,
      eligible_state_votes_in_edition: published,
      state_holders_eligible_choice: eligible.size,
      state_holders_in_edition_choice: covered.size,
      state_additional_calls: extraCalls,
      state_additional_member_votes: extraVotes,
      state_older_choice_calls: olderCalls,
      state_holders_recovered_older_choice: recovered,
    },
  };
}
