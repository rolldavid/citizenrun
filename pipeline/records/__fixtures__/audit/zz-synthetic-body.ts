// A synthetic `us-house` for the audit draws: 12 families (two `audit_full`, three with at most
// ten counted labels), 200 labels each on its own fixture measure, and preview claims of fixture
// members whose counted evidence gives each label a weight from 1 to 150. Every person, measure
// and roll call here is made up.
import { countClaim } from '@citizenrun/shared/record';
import type { ClaimCounts, CountedVote } from '@citizenrun/shared/record';
import type {
  BIssueFamily,
  BMeasureLabel,
  BPositionClaim,
  BRollCall,
} from '@citizenrun/shared/kinds';

export type FixtureFamily = { id: string; size: number; auditFull: boolean };

export const FIXTURE_FAMILIES: readonly FixtureFamily[] = [
  { id: 'defund-israel.fixture-full-a', size: 20, auditFull: true },
  { id: 'medicare-for-all.fixture-full-b', size: 15, auditFull: true },
  { id: 'climate.fixture-small-a', size: 3, auditFull: false },
  { id: 'healthcare.fixture-small-b', size: 6, auditFull: false },
  { id: 'schools.fixture-small-c', size: 10, auditFull: false },
  { id: 'rent-housing.fixture-a', size: 21, auditFull: false },
  { id: 'transit.fixture-b', size: 21, auditFull: false },
  { id: 'utility-bills.fixture-c', size: 21, auditFull: false },
  { id: 'wages-workers.fixture-d', size: 21, auditFull: false },
  { id: 'water-land.fixture-e', size: 21, auditFull: false },
  { id: 'foreign-wars.fixture-f', size: 21, auditFull: false },
  { id: 'public-money.fixture-g', size: 20, auditFull: false },
];

export const CHECKED_AT = '2026-12-01T00:00:00.000Z';

/** `bioguide:Z9000<nn>` for 1 to 99, then `bioguide:Z9<nnnnn>` above. */
export function fixturePerson(n: number): string {
  return n < 100 ? `bioguide:Z9000${String(n).padStart(2, '0')}` : `bioguide:Z9${String(n).padStart(5, '0')}`;
}

function issueOf(familyId: string): string {
  return familyId.slice(0, familyId.indexOf('.'));
}

export function fixtureFamilyRow(familyId: string, sort: number): BIssueFamily {
  return {
    source_key: familyId,
    issue_id: issueOf(familyId),
    topic_name: 'Fixture topic',
    issue_topic_name: 'Fixture issue',
    effect_phrase: 'fixture effect phrase',
    reverse_phrase: 'fixture reverse phrase',
    outcome_name: 'fixture outcome',
    exclusions: [],
    country: null,
    sort,
    version: '2027.1',
    topic_name_es: null,
    issue_topic_name_es: null,
    effect_phrase_es: null,
    reverse_phrase_es: null,
    outcome_name_es: null,
  };
}

export function fixtureLabel(p: {
  measure: number;
  familyId: string;
  yesMeans: 'advances' | 'reverses';
  quote?: string;
}): BMeasureLabel {
  const measureKey = `congress:119:hr:${String(p.measure)}`;
  const versionKey = `${measureKey}@eh`;
  const issueId = issueOf(p.familyId);
  return {
    source_key: `${versionKey}|${issueId}|${p.familyId}`,
    version_key: versionKey,
    measure_key: measureKey,
    issue_id: issueId,
    family_id: p.familyId,
    country: null,
    yes_means: p.yesMeans,
    clean: 'clean',
    clean_quote: null,
    binding: true,
    quote: p.quote ?? `Fixture quote of measure ${String(p.measure)}.`,
    quote_source: 'text',
    method: 'two_pass',
    status: 'tagged',
    rubric_version: '2027.1',
    model: 'fixture-model',
    audited_on: null,
    checked_at: CHECKED_AT,
  };
}

export function fixtureRollCall(p: {
  bodyKey: 'us-house' | 'us-senate';
  measure: number;
  date: string;
  passed?: boolean;
}): BRollCall {
  const measureKey = `congress:119:hr:${String(p.measure)}`;
  const chamber = p.bodyKey === 'us-house' ? 'house' : 'senate';
  return {
    source_key: `${chamber}:119:1:${String(p.measure)}`,
    body_key: p.bodyKey,
    measure_key: measureKey,
    version_key: `${measureKey}@eh`,
    vote_date: p.date,
    session: '119-1',
    roll_number: String(p.measure),
    motion_text: 'On Passage',
    kind: 'passage',
    yes_relation: 'for_measure',
    fast_track_statute: null,
    contest: 'contested',
    yes_count: 220,
    no_count: 200,
    present_count: null,
    not_voting_count: null,
    party_tallies: null,
    result: 'Passed',
    passed: p.passed ?? true,
    not_counted_reason: null,
    source_url: `https://example.test/roll-call/${String(p.measure)}`,
    checked_at: CHECKED_AT,
  };
}

export type ClaimVote = {
  label: BMeasureLabel;
  rollCall: BRollCall;
  vote: 'yes' | 'no';
};

/** The counted votes of a claim, for `countClaim`. */
export function countedVotes(votes: readonly ClaimVote[]): CountedVote[] {
  return votes.map((v) => {
    if (v.label.yes_means === null) {
      throw new RangeError('a counted vote has a direction');
    }
    return {
      rollCallKey: v.rollCall.source_key,
      measureKey: v.rollCall.measure_key,
      date: v.rollCall.vote_date,
      vote: v.vote,
      yesMeans: v.label.yes_means,
      fastTrack: v.rollCall.kind === 'fast_track',
      bodyPassed: v.rollCall.passed === true,
    };
  });
}

/** A `votes` preview claim of one person and family, its numbers from `countClaim`. */
export function fixtureClaim(p: {
  person: string;
  bodyKey: 'us-house' | 'us-senate';
  familyId: string;
  votes: readonly ClaimVote[];
  notVoting?: readonly ClaimVote[];
}): BPositionClaim {
  const counts = countClaim(countedVotes(p.votes), 'votes');
  const absences = p.notVoting ?? [];
  const passed = (direction: 'advances' | 'reverses'): number =>
    p.votes.filter((v) => v.label.yes_means === direction && v.rollCall.passed === true).length;
  const dates = [...p.votes, ...absences].map((v) => v.rollCall.vote_date).sort();
  return {
    source_key: [p.person, p.bodyKey, p.familyId, 'votes'].join('|'),
    person_key: p.person,
    body_key: p.bodyKey,
    office_key: null,
    issue_id: issueOf(p.familyId),
    family_id: p.familyId,
    kind: 'votes',
    advances: { ...counts.advances, passed: passed('advances') },
    reverses: { ...counts.reverses, passed: passed('reverses') },
    k_side: counts.kSide,
    m_counted: counts.mCounted,
    not_voting: absences.length,
    fast_track: counts.fastTrack.advances + counts.fastTrack.reverses,
    category: counts.category,
    window: { from: dates[0] ?? '2025-01-01', to: dates.at(-1) ?? '2025-01-01' },
    rule_version: 'r1',
    rubric_version: '2027.1',
    evidence: [
      ...p.votes.map((v) => ({
        type: 'roll_call' as const,
        key: v.rollCall.source_key,
        label: v.label.source_key,
        vote: v.vote,
        yes_means: v.label.yes_means,
        counted: true,
      })),
      ...absences.map((v) => ({
        type: 'roll_call' as const,
        key: v.rollCall.source_key,
        label: v.label.source_key,
        vote: 'not_voting' as const,
        yes_means: v.label.yes_means,
        counted: false,
      })),
    ],
  };
}

/** `countsOf` for the line renderer: the claim's counted evidence through `countClaim`. */
export function countsFrom(
  rollCalls: readonly BRollCall[],
): (claim: BPositionClaim) => ClaimCounts {
  const byKey = new Map(rollCalls.map((rollCall) => [rollCall.source_key, rollCall]));
  return (claim) => {
    const votes: CountedVote[] = [];
    for (const entry of claim.evidence) {
      if (entry.type !== 'roll_call' || !entry.counted) continue;
      const rollCall = byKey.get(entry.key);
      if (rollCall === undefined || entry.yes_means === null) {
        throw new RangeError('fixture evidence names an unknown roll call');
      }
      if (entry.vote !== 'yes' && entry.vote !== 'no') {
        throw new RangeError('a counted vote is yes or no');
      }
      votes.push({
        rollCallKey: rollCall.source_key,
        measureKey: rollCall.measure_key,
        date: rollCall.vote_date,
        vote: entry.vote,
        yesMeans: entry.yes_means,
        fastTrack: rollCall.kind === 'fast_track',
        bodyPassed: rollCall.passed === true,
      });
    }
    return countClaim(votes, claim.kind);
  };
}

export type SyntheticBody = {
  families: BIssueFamily[];
  labels: BMeasureLabel[];
  rollCalls: BRollCall[];
  claims: BPositionClaim[];
  auditFull: ReadonlySet<string>;
  /** Label key to its intended weight. */
  weights: ReadonlyMap<string, number>;
};

const MEMBERS = 150;

/**
 * The synthetic body. Label i (from 0) has weight 1 + (37 i mod 150); member p votes on every
 * label of weight at least p, so each label is cited by exactly its weight in counted entries.
 */
export function syntheticBody(): SyntheticBody {
  const families: BIssueFamily[] = [];
  const labels: BMeasureLabel[] = [];
  const rollCalls: BRollCall[] = [];
  const weights = new Map<string, number>();
  const byFamily = new Map<string, { label: BMeasureLabel; rollCall: BRollCall; weight: number }[]>();
  let index = 0;
  FIXTURE_FAMILIES.forEach((family, f) => {
    families.push(fixtureFamilyRow(family.id, f + 1));
    const list: { label: BMeasureLabel; rollCall: BRollCall; weight: number }[] = [];
    for (let k = 0; k < family.size; k += 1) {
      const measure = 1000 + index;
      const label = fixtureLabel({
        measure,
        familyId: family.id,
        yesMeans: index % 2 === 0 ? 'advances' : 'reverses',
      });
      const rollCall = fixtureRollCall({ bodyKey: 'us-house', measure, date: '2025-06-01' });
      const weight = 1 + ((37 * index) % MEMBERS);
      labels.push(label);
      rollCalls.push(rollCall);
      weights.set(label.source_key, weight);
      list.push({ label, rollCall, weight });
      index += 1;
    }
    byFamily.set(family.id, list);
  });
  const claims: BPositionClaim[] = [];
  for (let p = 1; p <= MEMBERS; p += 1) {
    for (const family of FIXTURE_FAMILIES) {
      const votes: ClaimVote[] = (byFamily.get(family.id) ?? [])
        .filter((entry) => entry.weight >= p)
        .map((entry) => ({ label: entry.label, rollCall: entry.rollCall, vote: p % 3 === 0 ? 'no' : 'yes' }));
      if (votes.length > 0) {
        claims.push(fixtureClaim({ person: fixturePerson(p), bodyKey: 'us-house', familyId: family.id, votes }));
      }
    }
  }
  return {
    families,
    labels,
    rollCalls,
    claims,
    auditFull: new Set(FIXTURE_FAMILIES.filter((f) => f.auditFull).map((f) => f.id)),
    weights,
  };
}
