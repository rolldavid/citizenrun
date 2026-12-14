// Fixture `s13-records` output of scope `US` for the audit command: the synthetic House of the
// audit draws (200 labels on their own fixture measures, 150 fixture members whose votes give each
// label a weight from 1 to 150) and a small Senate voting on twenty of those measures, both
// `directed`, and a recall pool of forty House measures. Every person and number is made up.
import { createHash } from 'node:crypto';
import type {
  BMeasure,
  BMeasureVersion,
  BMemberVote,
  BRecordBody,
  BRecordBodyMember,
  BRollCall,
} from '@citizenrun/shared/kinds';
import { measureSlug } from '@citizenrun/shared/record';
import type { RecallPoolRow } from '../../audit-draws.ts';
import type { ScopeReports, ScopeRows } from '../../bundle-rows.ts';
import { fixturePerson, fixtureRollCall, syntheticBody } from '../audit/zz-synthetic-body.ts';
import type { SyntheticBody } from '../audit/zz-synthetic-body.ts';

const HOUSE_MEMBERS = 150;
const SENATE_MEASURES = 20;
export const SENATORS = [201, 202, 203].map((n) => fixturePerson(n));
export const RECALL_POOL_SIZE = 40;

function body(key: 'us-house' | 'us-senate', name: string): BRecordBody {
  return {
    source_key: key,
    name,
    tier: 'congress',
    scope: 'US',
    state: null,
    office_type_ids: [key],
    jurisdiction_key: null,
    legistar_client: null,
    coverage: 'votes',
    coverage_reason: null,
    stage: 'directed',
    audit_status: 'passed',
    audited_on: '2027-01-20',
    listed_on: '2027-01-02',
    directed_on: '2027-01-20',
    window_from: '2025-01-03',
    as_of: '2025-06-01',
    composition: null,
    asymmetry: null,
    motion_rules: null,
    motion_rules_version: null,
    minutes_url: null,
    source_url: null,
    official_hosts: ['votes.example.test'],
    sort: key === 'us-house' ? 10 : 20,
  };
}

function measure(key: string): BMeasure {
  const n = key.slice(key.lastIndexOf(':') + 1);
  return {
    source_key: key,
    slug: measureSlug('US', '119', `H.R. ${n}`, key),
    scope: 'US',
    body_key: 'us-house',
    session: '119',
    identifier: `H.R. ${n}`,
    measure_type: 'bill',
    title: `Fixture Act ${n}`,
    source_url: `https://congress.example.test/bill/${n}`,
    field_meta: {},
  };
}

function version(measureKey: string): BMeasureVersion {
  return {
    source_key: `${measureKey}@eh`,
    measure_key: measureKey,
    version_code: 'eh',
    version_date: '2025-06-01',
    text_basis: 'whole',
    text_sha256: createHash('sha256').update(measureKey).digest('hex'),
    text_chars: 120,
    source_url: null,
  };
}

function vote(rollCall: BRollCall, person: string, option: 'yes' | 'no'): BMemberVote {
  return {
    source_key: `${rollCall.source_key}|${person}`,
    roll_call_key: rollCall.source_key,
    person_key: person,
    option,
  };
}

function member(bodyKey: string, person: string, office: string, votes: number): BRecordBodyMember {
  return {
    source_key: `${bodyKey}|${person}`,
    body_key: bodyKey,
    person_key: person,
    office_key: office,
    first_day: '2025-01-03',
    last_day: null,
    is_current: true,
    roll_calls_in_service: votes,
    roll_calls_linked: votes,
    complete: true,
    votes_cast: votes,
  };
}

export type AuditWorld = { synthetic: SyntheticBody; rows: ScopeRows; reports: ScopeReports };

/** The scope output's rows and empty reports. */
export function auditWorld(): AuditWorld {
  const synthetic = syntheticBody();
  const rollCalls: BRollCall[] = [...synthetic.rollCalls];
  const memberVotes: BMemberVote[] = [];
  const houseCounts = new Map<string, number>();
  for (const rollCall of synthetic.rollCalls) {
    const label = synthetic.labels.find((row) => row.measure_key === rollCall.measure_key);
    const weight = label === undefined ? 0 : (synthetic.weights.get(label.source_key) ?? 0);
    for (let p = 1; p <= weight; p += 1) {
      const person = fixturePerson(p);
      memberVotes.push(vote(rollCall, person, p % 3 === 0 ? 'no' : 'yes'));
      houseCounts.set(person, (houseCounts.get(person) ?? 0) + 1);
    }
  }
  const senateRollCalls = synthetic.rollCalls.slice(0, SENATE_MEASURES).map((rollCall) =>
    fixtureRollCall({
      bodyKey: 'us-senate',
      measure: Number(rollCall.measure_key.slice(rollCall.measure_key.lastIndexOf(':') + 1)),
      date: '2025-07-01',
    }),
  );
  rollCalls.push(...senateRollCalls);
  for (const rollCall of senateRollCalls) {
    for (const person of SENATORS) memberVotes.push(vote(rollCall, person, 'yes'));
  }
  const members: BRecordBodyMember[] = [];
  for (let p = 1; p <= HOUSE_MEMBERS; p += 1) {
    const person = fixturePerson(p);
    const votes = houseCounts.get(person) ?? 0;
    if (votes > 0) members.push(member('us-house', person, `us-house-zz-${String(p)}`, votes));
  }
  SENATORS.forEach((person, i) =>
    members.push(member('us-senate', person, `us-senate-zz-${String(i + 1)}`, SENATE_MEASURES)),
  );
  const measureKeys = [...new Set(synthetic.labels.map((label) => label.measure_key))];
  const recallPool: RecallPoolRow[] = [];
  for (let k = 0; k < RECALL_POOL_SIZE; k += 1) {
    const key = `congress:119:hr:${String(3000 + k)}`;
    recallPool.push({
      body_key: 'us-house',
      measure_key: key,
      identifier: `H.R. ${String(3000 + k)}`,
      title: `Fixture Act ${String(3000 + k)}`,
      version_key: `${key}@eh`,
      reason: 'no_label',
      source_url: `https://congress.example.test/bill/${String(3000 + k)}`,
    });
  }
  const rows: ScopeRows = {
    record_bodies: [body('us-house', 'House'), body('us-senate', 'Senate')],
    measures: measureKeys.map(measure),
    measure_versions: measureKeys.map(version),
    measure_labels: synthetic.labels,
    measure_sponsors: [],
    roll_calls: rollCalls,
    member_votes: memberVotes,
    record_body_members: members,
    position_claims: [],
    recallPool,
  };
  const reports: ScopeReports = {
    composition: { bodies: [] },
    unlabelled: { bodies: [] },
    coalition: { pairs: [] },
    motionClasses: { bodies: [] },
    recallPool: { bodies: [] },
    stability: null,
  };
  return { synthetic, rows, reports };
}
