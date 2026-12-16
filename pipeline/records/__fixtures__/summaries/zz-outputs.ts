// Made-up records build outputs for the position summary tests. Every person, measure and quote is
// a fixture. The rows carry party tallies, counts, a party composition and (beside them) a party and
// a money value under marker strings, which no summary request may ever hold.
import type { BExecutiveAction, BExecutiveActionLabel } from '@citizenrun/shared';
import type {
  BMeasure,
  BMeasureLabel,
  BMeasureSponsor,
  BMeasureVersion,
  BMemberVote,
  BPersonQuote,
  BRecordBody,
  BRollCall,
} from '@citizenrun/shared/kinds';
import type { RecordsBuildOutputs } from '../../summary-inputs.ts';

/** Strings and numbers that only the fixture's party, tally and money fields hold. */
export const MARKERS = {
  partyKey: 'zzmarkerparty',
  partyName: 'MARKERPARTY',
  yesCount: 98761,
  noCount: 12347,
  moneyCents: 7777777,
  composition: 987123,
} as const;

const CHECKED_AT = '2026-11-16T03:00:00.000Z';

export function fixtureBody(
  key: string,
  overrides: Partial<BRecordBody> = {},
): BRecordBody {
  return {
    source_key: key,
    name: `Fixture ${key}`,
    tier: 'congress',
    scope: 'US',
    state: null,
    office_type_ids: ['us-house'],
    jurisdiction_key: null,
    legistar_client: null,
    coverage: 'votes',
    coverage_reason: null,
    stage: 'listed',
    audit_status: 'none',
    audited_on: null,
    listed_on: '2026-10-01',
    directed_on: null,
    window_from: '2025-01-03',
    as_of: '2026-11-15',
    composition: {
      since_year: 2025,
      measures_counted: MARKERS.composition,
      r_for_d_against: MARKERS.composition,
      d_for_r_against: MARKERS.composition,
      both_majorities: MARKERS.composition,
      procedural_only: MARKERS.composition,
      signed_on: null,
    },
    asymmetry: null,
    motion_rules: null,
    motion_rules_version: null,
    minutes_url: null,
    source_url: null,
    official_hosts: ['example.test'],
    sort: 1,
    ...overrides,
  };
}

export function fixtureMeasure(n: number, title: string, body = 'us-house'): BMeasure {
  return {
    source_key: `congress:119:hr:${String(n)}`,
    slug: `hr-${String(n)}-119`,
    scope: 'US',
    body_key: body,
    session: '119',
    identifier: `H.R. ${String(n)}`,
    measure_type: 'bill',
    title,
    source_url: `https://example.test/bill/${String(n)}`,
    field_meta: {},
  };
}

export function fixtureVersion(n: number, date: string): BMeasureVersion {
  const measure = `congress:119:hr:${String(n)}`;
  return {
    source_key: `${measure}@ih`,
    measure_key: measure,
    version_code: 'ih',
    version_date: date,
    text_basis: 'title',
    text_sha256: null,
    text_chars: null,
    source_url: null,
  };
}

export function fixtureLabel(
  n: number,
  issue: string,
  status: BMeasureLabel['status'] = 'tagged',
): BMeasureLabel {
  const measure = `congress:119:hr:${String(n)}`;
  return {
    source_key: `${measure}@ih|${issue}|`,
    version_key: `${measure}@ih`,
    measure_key: measure,
    issue_id: issue,
    family_id: null,
    country: null,
    yes_means: null,
    clean: null,
    clean_quote: null,
    binding: null,
    quote: 'Fixture quote of the measure text',
    quote_source: 'title',
    method: 'title_only',
    status,
    rubric_version: null,
    model: null,
    audited_on: null,
    checked_at: CHECKED_AT,
  };
}

export function fixtureRollCall(n: number, roll: number, date: string, body = 'us-house'): BRollCall {
  return {
    source_key: `${body}:119:${String(roll)}`,
    body_key: body,
    measure_key: `congress:119:hr:${String(n)}`,
    version_key: `congress:119:hr:${String(n)}@ih`,
    vote_date: date,
    session: '119',
    roll_number: String(roll),
    motion_text: 'On passage',
    kind: 'passage',
    yes_relation: 'for_measure',
    fast_track_statute: null,
    contest: 'contested',
    yes_count: MARKERS.yesCount,
    no_count: MARKERS.noCount,
    present_count: null,
    not_voting_count: null,
    party_tallies: [
      { party: MARKERS.partyKey, yes: MARKERS.yesCount, no: MARKERS.noCount, other: 0 },
    ],
    result: 'Passed',
    passed: true,
    not_counted_reason: null,
    source_url: `https://example.test/roll/${String(roll)}`,
    checked_at: CHECKED_AT,
  };
}

export function fixtureVote(
  rollCallKey: string,
  person: string,
  option: BMemberVote['option'],
): BMemberVote {
  return { source_key: `${rollCallKey}|${person}`, roll_call_key: rollCallKey, person_key: person, option };
}

export function fixtureSponsor(n: number, person: string): BMeasureSponsor {
  const measure = `congress:119:hr:${String(n)}`;
  return { source_key: `${measure}|${person}`, measure_key: measure, person_key: person, role: 'primary' };
}

export function fixtureQuote(
  person: string,
  issue: string,
  quote: string,
  pageDate: string,
  tail = '0123456789abcdef',
): BPersonQuote {
  return {
    source_key: `${person}|${issue}|${tail}`,
    person_key: person,
    issue_id: issue,
    roll_call_key: null,
    quote,
    source_kind: 'official_site',
    source_url: 'https://example.test/statement',
    page_date: pageDate,
    checked_at: CHECKED_AT,
    replaced_by_key: null,
  };
}

export function fixtureAction(person: string, ref: string, date: string): BExecutiveAction {
  return {
    key: `exec:US:executive_order:${ref}`,
    kind: 'executive_order',
    scope: 'US',
    office_key: 'us-president',
    person_key: person,
    holder_basis: 'term_dates',
    holder_conflict: false,
    measure_key: null,
    identifier: `EO ${ref}`,
    title: `Fixture order ${ref}`,
    action_date: date,
    action_text: 'Signed',
    number: ref,
    agreement_model: null,
    source_url: `https://example.test/eo/${ref}`,
    document_url: null,
    checked_at: CHECKED_AT,
  };
}

export function fixtureActionLabel(actionKey: string, issue: string): BExecutiveActionLabel {
  return {
    source_key: `${actionKey}|${issue}|`,
    action_key: actionKey,
    issue_id: issue,
    family_id: null,
    quote: null,
    quote_source: null,
    method: 'rule',
    rule_basis: null,
    rubric_version: null,
    model: null,
    checked_at: CHECKED_AT,
  };
}

/** The fixture's people: `P_A` (tier 1) has a full record on rent-housing; `P_B` (tier 2) one item. */
export const P_A = 'bioguide:Z000001';
export const P_B = 'bioguide:Z000002';
export const P_EXEC = 'bioguide:Z000003';

/** A records build output: three votes, a sponsorship and a quote of P_A on one issue. */
export function fixtureOutputs(): RecordsBuildOutputs {
  const rollA = fixtureRollCall(101, 11, '2026-03-04');
  const rollB = fixtureRollCall(102, 12, '2026-04-10');
  const rollC = fixtureRollCall(103, 13, '2026-05-20');
  const exec = fixtureAction(P_EXEC, '14001', '2026-01-20');
  return {
    recordBodies: [fixtureBody('us-house')],
    measures: [
      fixtureMeasure(101, 'Fixture Housing Act'),
      fixtureMeasure(102, 'Fixture Rent Relief Act'),
      fixtureMeasure(103, 'Fixture Transit Act'),
      fixtureMeasure(104, 'Fixture Tenant Act'),
    ],
    measureVersions: [fixtureVersion(104, '2026-02-02'), fixtureVersion(101, '2026-01-15')],
    measureLabels: [
      fixtureLabel(101, 'rent-housing'),
      fixtureLabel(102, 'rent-housing'),
      fixtureLabel(103, 'transit'),
      fixtureLabel(104, 'rent-housing'),
    ],
    measureSponsors: [fixtureSponsor(104, P_A)],
    rollCalls: [rollA, rollB, rollC],
    memberVotes: [
      fixtureVote(rollA.source_key, P_A, 'yes'),
      fixtureVote(rollB.source_key, P_A, 'no'),
      fixtureVote(rollC.source_key, P_A, 'yes'),
      fixtureVote(rollA.source_key, P_B, 'no'),
    ],
    executiveActions: [exec],
    executiveLabels: [fixtureActionLabel(exec.key, 'rent-housing')],
    personQuotes: [
      fixtureQuote(P_A, 'rent-housing', 'Fixture homes should cost less for every family.', '2026-02-01'),
    ],
  };
}

/** The fixture's tiers: P_A and P_EXEC hold tier 1 offices, P_B a state legislative seat. */
export function fixtureTierOf(personKey: string): 1 | 2 | 3 | 4 | null {
  if (personKey === P_A || personKey === P_EXEC) return 1;
  if (personKey === P_B) return 2;
  return null;
}
