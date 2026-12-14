// Claims by the shared rule (PIPE-records-claims): `votes` claims with their evidence lists, and
// `prior_office_votes` claims for an earlier office's member row (step 8; PIPE-prior-office),
// counted only through notCountedReason and countClaim of the shared record logic (INV-71), only for
// a body at `directed`, and only once every family of the O-43 issues is signed (PC12B-62). The same
// functions serve the records build, the bundle's recompute after corrections and the audit's
// preview claims, so there is one counting path. Pure: no clock, environment or network.
import {
  BPositionClaimSchema,
  type BIssueFamily,
  type BMeasure,
  type BMeasureLabel,
  type BMeasureSponsor,
  type BMeasureVersion,
  type BMemberVote,
  type BPositionClaim,
  type BRecordBody,
  type BRecordBodyMember,
  type BRollCall,
} from '@citizenrun/shared/kinds';
import {
  CLAIM_RULE_VERSION,
  claimKey,
  countClaim,
  memberVoteKey,
  notCountedReason,
  type ClaimCounts,
  type CountedVote,
} from '@citizenrun/shared/record';

type BodyRow = BRecordBody;
type FamilyRow = BIssueFamily;
type MeasureRow = BMeasure;
type VersionRow = BMeasureVersion;
type LabelRow = BMeasureLabel;
type SponsorRow = BMeasureSponsor;
type RollCallRow = BRollCall;
type MemberVoteRow = BMemberVote;
type MemberRow = BRecordBodyMember;
type ClaimRow = BPositionClaim;

export type ClaimRows = {
  readonly families: readonly FamilyRow[];
  readonly versions: readonly VersionRow[];
  readonly labels: readonly LabelRow[];
  readonly rollCalls: readonly RollCallRow[];
  readonly memberVotes: readonly MemberVoteRow[];
  readonly members: readonly MemberRow[];
  readonly measures: readonly MeasureRow[];
  readonly sponsors: readonly SponsorRow[];
};

export type ClaimMode = 'publish' | 'preview';

/** The issues whose every family needs a signed reading first (O-43, PC12B-62). */
export const FAIRNESS_ISSUE_IDS = ['defund-israel', 'medicare-for-all'] as const;

/** Compares two strings by their UTF-8 bytes. */
export function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

/** True when each fairness issue has at least one family and every family of those issues has a signed_on entry. */
export function fairnessSigned(
  families: readonly FamilyRow[],
  fairness: readonly { family: string; signed_on: string }[],
): boolean {
  const issues: ReadonlySet<string> = new Set(FAIRNESS_ISSUE_IDS);
  const named = families.filter((family) => issues.has(family.issue_id));
  for (const issue of FAIRNESS_ISSUE_IDS) {
    if (!named.some((family) => family.issue_id === issue)) {
      return false;
    }
  }
  const signed = new Set(
    fairness.filter((row) => row.signed_on.length > 0).map((row) => row.family),
  );
  return named.every((family) => signed.has(family.source_key));
}

export type VoteClaimsResult = {
  claims: ClaimRow[];
  held: 'not_directed' | 'local_body' | 'fairness_unsigned' | null;
  /** Complete members are the only ones counted (records_gate_05). */
  incompleteMembers: number;
  /** A member with two countable roll calls on one measure: the later kept. */
  duplicateMeasureVotes: number;
};

/** A passage or fast-track roll call of the body whose stored reason is null (checks 1 to 6 passed). */
export function isCountableRollCall(rollCall: RollCallRow, bodyKey: string): boolean {
  return (
    rollCall.body_key === bodyKey &&
    rollCall.not_counted_reason === null &&
    rollCall.version_key !== null &&
    (rollCall.kind === 'passage' || rollCall.kind === 'fast_track')
  );
}

/** A deciding motion never passes the measure through the body; only a passage roll call does. */
function bodyPassedBy(rollCall: RollCallRow): boolean {
  return rollCall.kind === 'passage' && rollCall.passed === true;
}

/** A roll call that counts toward a label's family, with the label it counts under. */
type Counting = { readonly rollCall: RollCallRow; readonly label: LabelRow };

/** Checks 7 to 11 of L-claim-rule for one label on one countable roll call: true when it counts. */
function labelCounts(
  rollCall: RollCallRow,
  label: LabelRow,
  textBasis: VersionRow['text_basis'],
  body: BodyRow,
  mode: ClaimMode,
): boolean {
  const winning = Math.max(rollCall.yes_count, rollCall.no_count);
  const losing = Math.min(rollCall.yes_count, rollCall.no_count);
  const reason = notCountedReason(
    {
      rollCall: {
        storedReason: null,
        kind: rollCall.kind,
        isDecidingVote: true,
        twoDecidingKinds: false,
        yesShare: { winning, losing },
        binding: label.binding === true,
        versionTied: true,
        textChangedAfter: false,
      },
      label: {
        status: mode === 'preview' ? 'audited' : label.status,
        yesMeans: label.yes_means,
        clean: label.clean ?? 'mixed',
        textBasis,
      },
      body: { auditStatus: mode === 'preview' ? 'passed' : body.audit_status },
    },
    true,
  );
  return reason === null;
}

/** The counting roll calls of a body, grouped by the family of the label each counts under. */
function countingByFamily(
  body: BodyRow,
  rows: ClaimRows,
  mode: ClaimMode,
): Map<string, Counting[]> {
  const textBasisOf = new Map(rows.versions.map((v) => [v.source_key, v.text_basis] as const));
  const labelsOf = new Map<string, LabelRow[]>();
  for (const label of rows.labels) {
    if (label.method !== 'two_pass' || label.family_id === null || label.status === 'withdrawn') {
      continue;
    }
    const list = labelsOf.get(label.version_key) ?? [];
    list.push(label);
    labelsOf.set(label.version_key, list);
  }
  const byFamily = new Map<string, Counting[]>();
  for (const rollCall of rows.rollCalls) {
    if (!isCountableRollCall(rollCall, body.source_key) || rollCall.version_key === null) {
      continue;
    }
    const textBasis = textBasisOf.get(rollCall.version_key);
    if (textBasis === undefined) {
      continue; // no version row: nothing to read the text basis from, so nothing counts
    }
    for (const label of labelsOf.get(rollCall.version_key) ?? []) {
      if (label.family_id === null || !labelCounts(rollCall, label, textBasis, body, mode)) {
        continue;
      }
      const list = byFamily.get(label.family_id) ?? [];
      list.push({ rollCall, label });
      byFamily.set(label.family_id, list);
    }
  }
  return byFamily;
}

/** One evidence item of a member's claim before it is written. */
type Item = {
  readonly rollCall: RollCallRow;
  readonly label: LabelRow;
  readonly option: MemberVoteRow['option'];
};

/** True when `a` is the later roll call: later date, then the greater key in byte order. */
function isLater(a: RollCallRow, b: RollCallRow): boolean {
  if (a.vote_date !== b.vote_date) {
    return a.vote_date > b.vote_date;
  }
  return byteOrder(a.source_key, b.source_key) > 0;
}

function byDateThenKey(a: Item, b: Item): number {
  if (a.rollCall.vote_date !== b.rollCall.vote_date) {
    return a.rollCall.vote_date < b.rollCall.vote_date ? -1 : 1;
  }
  return byteOrder(a.rollCall.source_key, b.rollCall.source_key);
}

function parseClaim(row: ClaimRow): ClaimRow {
  const parsed = BPositionClaimSchema.safeParse(row);
  if (!parsed.success) {
    throw new RangeError(
      `claim builder produced an invalid row: ${parsed.error.issues.map((i) => i.message).join(', ')}`,
    );
  }
  return parsed.data;
}

/** A claim row from the shared rule's counts; every number is copied from `counts`. */
export function claimRow(p: {
  member: MemberRow;
  family: FamilyRow;
  kind: ClaimRow['kind'];
  counts: ClaimCounts;
  notVoting: number;
  window: { from: string; to: string };
  evidence: ClaimRow['evidence'];
}): ClaimRow {
  const { member, family, counts } = p;
  return parseClaim({
    source_key: claimKey({
      personKey: member.person_key,
      bodyKey: member.body_key,
      familyId: family.source_key,
      kind: p.kind,
    }),
    person_key: member.person_key,
    body_key: member.body_key,
    office_key: member.office_key,
    issue_id: family.issue_id,
    family_id: family.source_key,
    kind: p.kind,
    advances: {
      for: counts.advances.for,
      of: counts.advances.of,
      passed: counts.bodyPassed.advances,
    },
    reverses: {
      for: counts.reverses.for,
      of: counts.reverses.of,
      passed: counts.bodyPassed.reverses,
    },
    k_side: counts.kSide,
    m_counted: counts.mCounted,
    not_voting: p.notVoting,
    fast_track: counts.fastTrack.advances + counts.fastTrack.reverses,
    category: counts.category,
    window: p.window,
    rule_version: CLAIM_RULE_VERSION,
    rubric_version: family.version,
    evidence: p.evidence,
  });
}

/** One member's claim in one family, or null when the member has no row on any counting roll call. */
function memberClaim(
  member: MemberRow,
  family: FamilyRow,
  counting: readonly Counting[],
  votesByKey: ReadonlyMap<string, MemberVoteRow>,
): { claim: ClaimRow | null; duplicates: number } {
  const byMeasure = new Map<string, Item>();
  let duplicates = 0;
  for (const { rollCall, label } of counting) {
    const row = votesByKey.get(
      memberVoteKey({ rollCallKey: rollCall.source_key, personKey: member.person_key }),
    );
    if (row === undefined) {
      continue;
    }
    const item: Item = { rollCall, label, option: row.option };
    const kept = byMeasure.get(rollCall.measure_key);
    if (kept === undefined) {
      byMeasure.set(rollCall.measure_key, item);
      continue;
    }
    duplicates += 1;
    if (isLater(rollCall, kept.rollCall)) {
      byMeasure.set(rollCall.measure_key, item);
    }
  }
  const items = [...byMeasure.values()].sort(byDateThenKey);
  if (items.length === 0) {
    return { claim: null, duplicates };
  }
  const counted: CountedVote[] = [];
  const evidence: ClaimRow['evidence'] = [];
  let absences = 0;
  for (const { rollCall, label, option } of items) {
    const yesMeans = label.yes_means;
    if (yesMeans === null) {
      throw new RangeError('a counting label has a direction');
    }
    const isCounted = option === 'yes' || option === 'no';
    if (isCounted) {
      counted.push({
        rollCallKey: rollCall.source_key,
        measureKey: rollCall.measure_key,
        date: rollCall.vote_date,
        vote: option,
        yesMeans,
        fastTrack: rollCall.kind === 'fast_track',
        bodyPassed: bodyPassedBy(rollCall),
      });
    } else {
      absences += 1;
    }
    evidence.push({
      type: 'roll_call',
      key: rollCall.source_key,
      label: label.source_key,
      vote: option,
      yes_means: yesMeans,
      counted: isCounted,
    });
  }
  const dated =
    counted.length > 0
      ? counted.map((vote) => vote.date)
      : items.map((item) => item.rollCall.vote_date);
  const window = { from: dated.reduce(minDate), to: dated.reduce(maxDate) };
  // The kind comes from the member row alone: a row with is_current false exists only for a
  // reviewed earlier-office link (DATA-records-prior-office), so its claims are an earlier office's.
  const kind: ClaimRow['kind'] = member.is_current ? 'votes' : 'prior_office_votes';
  const counts = countClaim(counted, kind);
  return {
    claim: claimRow({
      member,
      family,
      kind,
      counts,
      notVoting: absences,
      window,
      evidence,
    }),
    duplicates,
  };
}

export function minDate(a: string, b: string): string {
  return a <= b ? a : b;
}

export function maxDate(a: string, b: string): string {
  return a >= b ? a : b;
}

export function buildVoteClaims(
  body: BodyRow,
  rows: ClaimRows,
  opts: { mode: ClaimMode; fairnessSigned: boolean },
): VoteClaimsResult {
  const none = (held: VoteClaimsResult['held']): VoteClaimsResult => ({
    claims: [],
    held,
    incompleteMembers: 0,
    duplicateMeasureVotes: 0,
  });
  if (body.tier === 'local') {
    return none('local_body');
  }
  if (opts.mode === 'publish') {
    if (body.stage !== 'directed') {
      return none('not_directed');
    }
    if (!opts.fairnessSigned) {
      return none('fairness_unsigned');
    }
  }
  const counting = countingByFamily(body, rows, opts.mode);
  const familiesByKey = new Map(
    rows.families.map((family) => [family.source_key, family] as const),
  );
  const votesByKey = new Map(rows.memberVotes.map((vote) => [vote.source_key, vote] as const));
  const familyKeys = [...counting.keys()].sort(byteOrder);
  const claims: ClaimRow[] = [];
  let incompleteMembers = 0;
  let duplicateMeasureVotes = 0;
  for (const member of rows.members) {
    if (member.body_key !== body.source_key) {
      continue;
    }
    if (!member.complete) {
      incompleteMembers += 1;
      continue;
    }
    for (const familyKey of familyKeys) {
      const family = familiesByKey.get(familyKey);
      if (family === undefined) {
        continue; // a label whose family is not in the rubric is refused by records_gate_09
      }
      const made = memberClaim(member, family, counting.get(familyKey) ?? [], votesByKey);
      duplicateMeasureVotes += made.duplicates;
      if (made.claim !== null) {
        claims.push(made.claim);
      }
    }
  }
  claims.sort((a, b) => byteOrder(a.source_key, b.source_key));
  return { claims, held: null, incompleteMembers, duplicateMeasureVotes };
}

/** The counts of one claim recomputed from its evidence and the roll calls it cites (the rendered lines and records_gate_02). */
export function claimCounts(
  claim: ClaimRow,
  rollCallsByKey: ReadonlyMap<string, RollCallRow>,
): ClaimCounts {
  const votes: CountedVote[] = [];
  for (const entry of claim.evidence) {
    if (!entry.counted) {
      continue;
    }
    if (entry.type === 'roll_call') {
      const rollCall = rollCallsByKey.get(entry.key);
      if (rollCall === undefined) {
        throw new RangeError('a counted evidence entry cites a roll call that is not given');
      }
      if ((entry.vote !== 'yes' && entry.vote !== 'no') || entry.yes_means === null) {
        throw new RangeError('a counted roll-call entry is a yes or no with a direction');
      }
      votes.push({
        rollCallKey: rollCall.source_key,
        measureKey: rollCall.measure_key,
        date: rollCall.vote_date,
        vote: entry.vote,
        yesMeans: entry.yes_means,
        fastTrack: rollCall.kind === 'fast_track',
        bodyPassed: bodyPassedBy(rollCall),
      });
    } else {
      // A sponsorship entry is a measure with no roll call: it takes the claim's first date
      // (records_gate_02) and passed the body when the body has a passed passage roll call on it.
      let passed = false;
      for (const rollCall of rollCallsByKey.values()) {
        if (
          rollCall.measure_key === entry.key &&
          rollCall.body_key === claim.body_key &&
          bodyPassedBy(rollCall)
        ) {
          passed = true;
          break;
        }
      }
      votes.push({
        rollCallKey: entry.key,
        measureKey: entry.key,
        date: claim.window.from,
        vote: 'yes',
        yesMeans: entry.yes_means,
        fastTrack: false,
        bodyPassed: passed,
      });
    }
  }
  return countClaim(votes, claim.kind);
}
