// Publication signals. A person's general profile can follow them to several offices.
// An action, finance window or vote must resolve to the particular current assignment.
import { createHash } from 'node:crypto';
import { IsoDateSchema } from '@citizenrun/shared';
import type { BExecutiveAction, BMemberAttendance, BPerson } from '@citizenrun/shared';
import type {
  BMeasureLabel,
  BMemberVote,
  BMoneyPersonCycleSchema,
  BPersonQuote,
  BPositionClaim,
  BRecordBodyMember,
  BRollCall,
} from '@citizenrun/shared/kinds';
import type { z } from 'zod';
import { voteBatches } from './vote-batches.ts';
import { emptyRouting, issueRoute } from './vote-routing.ts';
import type { VoteRouting } from './vote-routing.ts';
import type { BodyEvidence } from './vote-feedback.ts';

export const signalSource = {
  currentProof: 'full',
  recentSource: 'full',
  startDate: 'full',
  termEnd: 'full',
  seatLabel: 'full',
  seatUpNext: 'full',
  termLimited: 'full',
  notRunning: 'full',
  citedCash: 'full',
  partyIdentity: 'full',
  website: 'full',
  licensedPhoto: 'full',
  memberLink: 'records',
  voteLinked: 'records',
  yesNo: 'records',
  publishedCalls95: 'records',
  issueLinked: 'records',
  reviewedIssue: 'records',
  votePosition: 'records',
  sponsorship: 'records',
  attendance: 'records',
  executiveAction: 'records',
  personQuote: 'records',
  fundingCycle: 'money',
  linkedCommittee: 'money',
  reportedReceipts: 'money',
  financingMix: 'money',
} as const;
export type Signal = keyof typeof signalSource;
export const signals = Object.keys(signalSource) as Signal[];
export function flag(name: Signal) {
  return 1 << signals.indexOf(name);
}

export type HolderInput = {
  office_key: string;
  person_key: string;
  since: string | null;
  until: string | null;
  term_end?: string | null | undefined;
  seat_label?: string | null | undefined;
  seat_up_next?: boolean | null | undefined;
  term_limited?: boolean | null | undefined;
  not_running?: boolean | null | undefined;
  cash_on_hand_cents?: number | null | undefined;
  cash_as_of?: string | null | undefined;
  cash_source_url?: string | null | undefined;
  field_meta?:
    | {
        person?:
          | {
              source_url?: string | null | undefined;
              checked_at?: string | null | undefined;
              derived?: unknown;
            }
          | undefined;
      }
    | undefined;
};
type Pair = {
  office: string;
  id: string;
  starts: Set<string>;
  hits: number;
  bodies: Member[];
};
type Member = {
  pair: Pair;
  first: string;
  body: string;
  seen: Set<string>;
  evidence: BodyEvidence & { routing: VoteRouting };
};
const key = (a: string, b: string) => JSON.stringify([a, b]);
const digest = (value: string) => createHash('sha256').update(value).digest('hex');
const begin = (p: Pair) => (p.starts.size === 1 ? [...p.starts][0] : undefined);
type Cycle = z.infer<typeof BMoneyPersonCycleSchema>;
type Roll = Pick<
  BRollCall,
  | 'source_key'
  | 'body_key'
  | 'measure_key'
  | 'version_key'
  | 'vote_date'
  | 'not_counted_reason'
  | 'kind'
> &
  Partial<Pick<BRollCall, 'motion_text' | 'session'>>;
type Campaign = Pick<
  Cycle,
  | 'office_key'
  | 'person_key'
  | 'role'
  | 'scope'
  | 'cycle'
  | 'window_from'
  | 'window_to'
  | 'coverage'
  | 'linked_committees'
  | 'total_receipts_cents'
  | 'type_breakdown'
  | 'checked_at'
  | 'through'
>;

export function holderSignals(day: string) {
  IsoDateSchema.parse(day);
  const year = Number(day.slice(0, 4));
  const cutoff = new Date(Date.parse(day) - 90 * 86400000).toISOString().slice(0, 10);
  const pairs = new Map<string, Pair>();
  const byPerson = new Map<string, Pair[]>();
  const members = new Map<string, Member>();
  const labels = new Map<string, boolean>();
  const batch = voteBatches();
  const calls = new Map<
    string,
    {
      body: string;
      date: string;
      version: boolean;
      issue: boolean | undefined;
      route: keyof VoteRouting;
      record: (() => void) | undefined;
    }
  >();
  const dates = new Map<string, string[]>();
  const people = new Set<string>();
  const scopes = new Map<string, string>();
  function holder(h: HolderInput, scope: string) {
    if ((h.since && h.since > day) || (h.until && h.until < day)) return;
    const id = key(h.office_key, h.person_key);
    let p = pairs.get(id);
    if (!p) {
      p = { office: h.office_key, id: digest(id), hits: 0, starts: new Set(), bodies: [] };
      pairs.set(id, p);
      const group = byPerson.get(h.person_key) ?? [];
      group.push(p);
      byPerson.set(h.person_key, group);
      scopes.set(h.office_key, scope);
    }
    // Keep expired but open-ended assignments in the denominator. Never use them
    // as evidence of current service or silently turn them into vacancies.
    if (h.term_end && h.term_end < day) return;
    p.starts.add(h.since ?? '');
    if (h.term_end) p.hits |= flag('termEnd');
    if (h.seat_label?.trim()) p.hits |= flag('seatLabel');
    if (h.seat_up_next != null) p.hits |= flag('seatUpNext');
    if (h.term_limited != null) p.hits |= flag('termLimited');
    if (h.not_running != null) p.hits |= flag('notRunning');
    if (h.cash_on_hand_cents != null && h.cash_as_of && h.cash_as_of <= day && h.cash_source_url)
      p.hits |= flag('citedCash');
    const source = h.field_meta?.person;
    const checked = source?.checked_at?.slice(0, 10);
    if (
      !source?.derived &&
      !h.person_key.startsWith('irs990:') &&
      /^https?:\/\/[^/\s]+/u.test(source?.source_url ?? '') &&
      checked &&
      IsoDateSchema.safeParse(checked).success &&
      checked <= day
    ) {
      p.hits |= flag('currentProof');
      if (checked >= cutoff) p.hits |= flag('recentSource');
    }
  }
  function person(row: Pick<BPerson, 'source_key' | 'website' | 'party' | 'photo'>) {
    const current = byPerson.get(row.source_key);
    if (!current) return;
    if (people.has(row.source_key)) throw Error('Duplicate assigned person');
    people.add(row.source_key);
    for (const p of current) {
      if (row.website) p.hits |= flag('website');
      if (row.party) p.hits |= flag('partyIdentity');
      if (row.photo?.asset) p.hits |= flag('licensedPhoto');
    }
  }
  function member(
    m: Pick<
      BRecordBodyMember,
      'is_current' | 'office_key' | 'person_key' | 'first_day' | 'body_key' | 'last_day'
    > &
      Partial<Pick<BRecordBodyMember, 'roll_calls_in_service' | 'roll_calls_linked'>>,
  ) {
    if (!m.is_current || !m.office_key || m.first_day > day || m.last_day !== null) return;
    const pair = pairs.get(key(m.office_key, m.person_key));
    if (!pair || pair.starts.size !== 1) return;
    const k = key(m.body_key, m.person_key);
    if (members.has(k)) throw Error('Ambiguous body membership');
    const start = begin(pair);
    const first = start && start > m.first_day ? start : m.first_day;
    // Earlier service in the same chamber must not be attributed to this office.
    // The source counts cannot be clipped after aggregation. Withhold the entire
    // comparison if its date range could extend before the confirmed term.
    const source =
      start &&
      start <= m.first_day &&
      m.roll_calls_in_service !== undefined &&
      m.roll_calls_linked !== undefined
        ? { expected: m.roll_calls_in_service, linked: m.roll_calls_linked }
        : null;
    const link: Member = {
      pair,
      first,
      body: m.body_key,
      seen: new Set(),
      evidence: {
        body: m.body_key,
        window: !start
          ? 'unknown-start'
          : start > m.first_day
            ? 'prior-service'
            : !source
              ? 'no-counts'
              : 'aligned',
        source,
        publicCalls: 0,
        linked: 0,
        choices: 0,
        routing: emptyRouting(),
        missingVersion: 0,
        missingTopic: 0,
        needsReview: 0,
        reviewed: 0,
      },
    };
    members.set(k, link);
    pair.bodies.push(link);
    pair.hits |= flag('memberLink');
  }
  function label(
    l: Pick<
      BMeasureLabel,
      'issue_id' | 'status' | 'method' | 'measure_key' | 'version_key' | 'audited_on'
    >,
  ) {
    if (!l.issue_id || l.status === 'withdrawn') return;
    const id = key(l.measure_key, l.version_key);
    if (l.method === 'two_pass' && l.status === 'audited' && l.audited_on && l.audited_on <= day)
      labels.set(id, true);
    else if (
      (l.method === 'tag_only' || l.method === 'two_pass') &&
      l.status === 'tagged' &&
      !labels.has(id)
    )
      labels.set(id, false);
  }
  function call(r: Roll) {
    if (r.vote_date > day) return;
    if (calls.has(r.source_key)) throw Error('Duplicate roll call');
    const issue = r.version_key ? labels.get(key(r.measure_key, r.version_key)) : undefined;
    const route = issueRoute(r, issue);
    calls.set(r.source_key, {
      body: r.body_key,
      date: r.vote_date,
      version: r.version_key !== null,
      issue,
      route,
      record: batch.register(r, route),
    });
    const body = dates.get(r.body_key) ?? [];
    body.push(r.vote_date);
    dates.set(r.body_key, body);
  }
  function vote(v: Pick<BMemberVote, 'roll_call_key' | 'person_key' | 'option'>) {
    const r = calls.get(v.roll_call_key);
    if (!r) return;
    const m = members.get(key(r.body, v.person_key));
    if (!m || m.first > r.date) return;
    if (m.seen.has(v.roll_call_key)) throw Error('Duplicate vote for assignment');
    m.seen.add(v.roll_call_key);
    m.pair.hits |= flag('voteLinked');
    if (v.option !== 'yes' && v.option !== 'no') return;
    m.pair.hits |= flag('yesNo');
    m.evidence.choices++;
    const route =
      (r.route === 'needAudit' || r.route === 'reviewed') && !begin(m.pair)
        ? 'needService'
        : r.route;
    m.evidence.routing[route]++;
    if (route === r.route) r.record?.();
    if (!r.version) m.evidence.missingVersion++;
    else if (r.issue === undefined) m.evidence.missingTopic++;
    else if (route !== 'reviewed') m.evidence.needsReview++;
    else m.evidence.reviewed++;
    if (r.issue !== undefined) m.pair.hits |= flag('issueLinked');
    if (route === 'reviewed') m.pair.hits |= flag('reviewedIssue');
  }
  function position(
    c: Pick<
      BPositionClaim,
      'person_key' | 'body_key' | 'office_key' | 'kind' | 'window' | 'm_counted'
    >,
  ) {
    const m = members.get(key(c.body_key, c.person_key));
    if (
      !m ||
      m.pair.office !== c.office_key ||
      c.window.from < m.first ||
      c.window.to > day ||
      !c.m_counted
    )
      return;
    if (c.kind === 'votes') m.pair.hits |= flag('votePosition');
    if (c.kind === 'sponsorship') m.pair.hits |= flag('sponsorship');
  }
  function attendance(
    a: Pick<
      BMemberAttendance,
      'body_key' | 'person_key' | 'period_from' | 'period_to' | 'as_of' | 'recorded'
    >,
  ) {
    const m = members.get(key(a.body_key, a.person_key));
    if (m && m.first <= a.period_from && a.period_to <= day && a.as_of <= day && a.recorded)
      m.pair.hits |= flag('attendance');
  }
  function executive(
    a: Pick<BExecutiveAction, 'holder_conflict' | 'person_key' | 'office_key' | 'action_date'>,
  ) {
    if (!a.person_key || a.holder_conflict || a.action_date > day) return;
    const p = pairs.get(key(a.office_key, a.person_key));
    const start = p && begin(p);
    if (p && start && start <= a.action_date) p.hits |= flag('executiveAction');
  }
  function quote(
    q: Pick<BPersonQuote, 'person_key' | 'page_date' | 'checked_at' | 'replaced_by_key'>,
  ) {
    if (q.replaced_by_key || (q.page_date && q.page_date > day) || q.checked_at.slice(0, 10) > day)
      return;
    for (const p of byPerson.get(q.person_key) ?? []) p.hits |= flag('personQuote');
  }
  function money(m: Campaign) {
    if (
      m.role === 'candidate' ||
      m.coverage !== 'covered' ||
      m.checked_at.slice(0, 10) > day ||
      (m.through && m.through > day)
    )
      return;
    if (
      m.scope === 'federal'
        ? m.cycle !== year + (year % 2)
        : !m.window_from || !m.window_to || m.window_from > day || m.window_to < day
    )
      return;
    let p: Pair | undefined;
    if (m.office_key) {
      if (m.scope !== scopes.get(m.office_key)) return;
      p = pairs.get(key(m.office_key, m.person_key));
    } else {
      // Federal rows for seats not up this cycle carry office_key null; resolve by person within the scope.
      const matched = (byPerson.get(m.person_key) ?? []).filter(
        (candidate) => scopes.get(candidate.office) === m.scope && candidate.starts.size === 1,
      );
      if (matched.length !== 1) return;
      p = matched[0];
    }
    if (!p || p.starts.size !== 1) return;
    p.hits |= flag('fundingCycle');
    if (m.linked_committees.length) p.hits |= flag('linkedCommittee');
    if (m.total_receipts_cents !== null) p.hits |= flag('reportedReceipts');
    if (m.type_breakdown?.length) p.hits |= flag('financingMix');
  }
  function rows() {
    if (people.size !== byPerson.size) throw Error('Unresolved assigned person');
    return [...pairs.values()]
      .map((p) => {
        let hits = p.hits;
        const start = begin(p);
        if (start) hits |= flag('startDate');
        let expected = 0,
          linked = 0;
        // Only comparable service intervals feed the public completeness signal.
        // The private rows preserve date problems separately for collection.
        const votes = p.bodies
          .map((m) => {
            let publicCalls = 0;
            for (const date of dates.get(m.body) ?? []) if (date >= m.first) publicCalls++;
            if (start) {
              expected += publicCalls;
              linked += m.seen.size;
            }
            return { ...m.evidence, publicCalls, linked: m.seen.size };
          })
          .sort((a, b) => a.body.localeCompare(b.body));
        if (expected && linked * 20 >= expected * 19) hits |= flag('publishedCalls95');
        return {
          office: p.office,
          id: p.id,
          hits,
          expected,
          linked,
          ...(votes.length ? { votes } : {}),
        };
      })
      .sort((a, b) => a.id.localeCompare(b.id));
  }
  return {
    holder,
    person,
    member,
    label,
    call,
    vote,
    position,
    attendance,
    executive,
    quote,
    money,
    batches: batch.rows,
    rows,
  };
}
export type HolderSignals = ReturnType<typeof holderSignals>;
