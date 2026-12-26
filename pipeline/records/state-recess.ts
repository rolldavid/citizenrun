// A bounded record of individual state roll calls between legislative sessions.
// This selects existing rows only. It never changes motion kinds, label eligibility or claims.
import type { BMemberVote, BRecordBodyMember } from '@citizenrun/shared/kinds';
import { byteOrder } from './build-rows.ts';
import { confirmedStart } from './state-service.ts';
import type { StateService } from './state-service.ts';
import { keepStateHistory } from './state-history.ts';
import { floorReceipt } from './floor-receipts.ts';
import type { RecordsMeasureRow, RecordsRollCallRow } from './rows.ts';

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

// Floor-vote safeguard for the sessions allowed in floor-receipts. Use the
// chamber's capacity, never the subset of people matched to today's roster.
const CHAMBER_SEATS = new Map([
  ['va-house', 100],
  ['va-senate', 40],
  ['mt-house', 100],
  ['wa-senate', 49],
  ['dc-legislature', 13],
]);

type RecessInput = {
  // Supplying keys already going to the edition enables the private history and
  // the extra, bounded publication pass without paying again for the same votes.
  existing?: ReadonlySet<string>;
  service?: StateService;
  windowFrom?: string | null;
  measures?: ReadonlyMap<string, RecordsMeasureRow>;
  // Before person resolution. These corroborate totals only, never assignments.
  sourceVotes?: readonly BMemberVote[];
  today: string;
  rollCalls: readonly RecordsRollCallRow[];
  members: readonly BRecordBodyMember[];
  memberVotes: readonly BMemberVote[];
  measureSent: (key: string) => boolean;
  versionKnown: (key: string) => boolean;
};
export function stateRecessKeys(i: RecessInput): Set<string> {
  return stateRecessPlan(i).retained;
}

export function stateRecessPlan(i: RecessInput) {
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
  // The two-year selection is unchanged. Only a recorded choice with the
  // exact office and a dated start can bring an older classified passage
  // into the separate, bounded history selection.
  const starts = new Map<string, string>();
  if (i.existing && i.service && i.windowFrom) {
    for (const member of members.values()) {
      const first = confirmedStart(i.service, member);
      if (first && first < from) starts.set(member.person_key, first);
    }
  }
  const dates = new Map(i.rollCalls.map((r) => [r.source_key, r]));
  const recorded = new Set<string>();
  const tally = new Map<string, { yes: number; no: number; people: Set<string> }>();
  const receipts = new Map<string, string>();
  for (const r of i.rollCalls) {
    if (r.vote_date < from || r.vote_date > i.today) continue;
    const source = floorReceipt(r, r.measure_key ? i.measures?.get(r.measure_key) : undefined);
    if (source !== null) receipts.set(r.source_key, source);
    if (source !== null || unclassifiedFloorVote(r))
      tally.set(r.source_key, { yes: 0, no: 0, people: new Set() });
  }
  // Validate the whole roll before filtering by who still serves today. A
  // retiring member must neither break the source tally nor get a new office.
  const disputed = new Set<string>();
  if (i.sourceVotes && receipts.size) {
    for (const vote of i.sourceVotes) {
      const key = vote.roll_call_key;
      if (!receipts.has(key)) continue;
      const n = tally.get(key);
      if (!n) continue;
      if (n.people.has(vote.person_key)) disputed.add(key);
      n.people.add(vote.person_key);
      if (vote.option === 'yes' || vote.option === 'no') n[vote.option]++;
    }
  }
  for (const vote of i.memberVotes) {
    if (vote.option !== 'yes' && vote.option !== 'no') continue;
    const member = members.get(vote.person_key);
    const call = dates.get(vote.roll_call_key);
    if (call && member && member.body_key === call.body_key && member.first_day <= call.vote_date) {
      if (call.vote_date < from) {
        const start = starts.get(vote.person_key);
        if (!start || start > call.vote_date) continue;
      }
      recorded.add(vote.roll_call_key);
      if (receipts.has(vote.roll_call_key)) continue;
      const n = tally.get(vote.roll_call_key);
      if (n && !n.people.has(vote.person_key)) {
        n.people.add(vote.person_key);
        n[vote.option]++;
      }
    }
  }
  const reconciled = (row: RecordsRollCallRow) => {
    const n = tally.get(row.source_key);
    if (!n || n.yes !== row.yes_count || n.no !== row.no_count || disputed.has(row.source_key))
      return false;
    if (receipts.has(row.source_key)) {
      const seats = CHAMBER_SEATS.get(row.body_key);
      return seats !== undefined && n.people.size <= seats && (n.yes + n.no) * 100 >= 85 * seats;
    }
    return members.size >= 10 && n.people.size * 100 >= 85 * members.size;
  };
  const calls = i.rollCalls.filter(
    (r) =>
      r.held_back !== true &&
      (r.vote_date >= from ||
        (i.windowFrom && r.vote_date >= i.windowFrom && r.kind === 'passage')) &&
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
  const recent = calls.filter((r) => r.vote_date >= from);
  const retained = new Set(recent.slice(0, STATE_RECESS_CALLS).map((r) => r.source_key));
  const history =
    i.existing === undefined
      ? undefined
      : keepStateHistory({
          calls,
          archive: { from, starts },
          receipts,
          members,
          memberVotes: i.memberVotes,
          retained,
          existing: i.existing,
        });
  const publishable = new Set(
    calls
      .filter((r) => retained.has(r.source_key) || i.existing?.has(r.source_key))
      .map((r) => r.source_key),
  );
  for (const key of receipts.keys()) if (!publishable.has(key)) receipts.delete(key);
  return { retained, receipts, eligible: recent.length, history };
}
