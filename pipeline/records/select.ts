// Contested, lopsided or unanimous, the measures selected for labelling and the stored roll-call
// reason (PIPE-records-select rules 1 to 5), the sponsored-only and executive-action measures
// joined after them (rules 6 and 7) with where each goes, and the facts PIPE-spike-labels reads
// for each roll call of a measure. Pure: no clock, network or bucket.
import { openStatesMeasureKey, parseMeasureKey, rollCallKey } from '@citizenrun/shared/record';
import type {
  Contest,
  CountabilityInput,
  FastTrackStatute,
  RollCallKind,
  RollCallNotCountedReason,
  YesRelation,
} from '@citizenrun/shared/record';
import type { BillStatus } from '../sources/govinfo.ts';
import type { DumpRow } from '../sources/openstates-dump/tables.ts';
import type { VoteviewRollCall } from '../sources/voteview.ts';
import {
  classifyRollCall,
  contestOf,
  decideMeasure,
  motionInputFromOpenStates,
  motionInputFromVoteview,
  yesRelationOf,
} from './motion-rules.ts';
import type { CompiledMotionRules, DecidingInput } from './motion-rules.ts';
import type { LocalSalienceFile, RecordsBodyEntry } from '../lib/data-files.ts';
import type {
  ExecutiveMeasureSelection,
  SponsoredSelection,
  VersionHint,
} from './select-sponsored.ts';
import type { BodyTier, ClassifiedRollCall, SelectionRow } from './types.ts';
import { tieCongressVersion, tieStateVersion } from './versions.ts';

export { contestOf };

/** The kinds whose non-unanimous roll call selects a Congress measure (rule 2). */
const CONGRESS_SELECTING: ReadonlySet<RollCallKind> = new Set(['passage', 'fast_track', 'killing']);

/**
 * Steps 3 and 4: one selection row per measure with a roll call in the body (a roll call with no
 * measure has none). Congress (rule 2): selected `non_unanimous_deciding` with a non-unanimous
 * `passage`, `fast_track` or `killing` roll call, `procedural_only` when every roll call is
 * `procedure` and one is non-unanimous; `lopsided_only` when every non-unanimous roll call that
 * selected it is lopsided (listed and marked, L-10). States (rule 3): selected `contested_floor`
 * with a contested roll call of any kind but `committee`; lopsided floor votes alone give
 * `selected: false, lopsided_only: true`. The screen is left for records-build.
 */
export function selectMeasures(
  tier: BodyTier,
  bodyKey: string,
  rollCalls: readonly ClassifiedRollCall[],
): SelectionRow[] {
  if (tier === 'local') {
    throw new RangeError('a local body is selected by selectLocalMeasures');
  }
  const byMeasure = new Map<string, ClassifiedRollCall[]>();
  for (const row of rollCalls) {
    if (row.body_key !== bodyKey || row.measure_key === null) continue;
    const list = byMeasure.get(row.measure_key) ?? [];
    list.push(row);
    byMeasure.set(row.measure_key, list);
  }
  const out: SelectionRow[] = [];
  for (const measureKey of [...byMeasure.keys()].sort()) {
    const list = byMeasure.get(measureKey) ?? [];
    const base = { body_key: bodyKey, measure_key: measureKey, screen: null };
    if (tier === 'congress') {
      const deciding = list.filter(
        (row) => CONGRESS_SELECTING.has(row.kind) && row.contest !== 'unanimous',
      );
      const procedural = list.every((row) => row.kind === 'procedure')
        ? list.filter((row) => row.contest !== 'unanimous')
        : [];
      const selecting = deciding.length > 0 ? deciding : procedural;
      out.push({
        ...base,
        selected: selecting.length > 0,
        basis:
          deciding.length > 0
            ? 'non_unanimous_deciding'
            : procedural.length > 0
              ? 'procedural_only'
              : null,
        lopsided_only: selecting.length > 0 && selecting.every((row) => row.contest === 'lopsided'),
      });
    } else {
      const floor = list.filter((row) => row.kind !== 'committee');
      const contested = floor.some((row) => row.contest === 'contested');
      out.push({
        ...base,
        selected: contested,
        basis: contested ? 'contested_floor' : null,
        lopsided_only: !contested && floor.some((row) => row.contest === 'lopsided'),
      });
    }
  }
  return out;
}

const salienceCache = new WeakMap<LocalSalienceFile, readonly RegExp[]>();

/** Every pattern of every family of the salience list, compiled with flags `iu`. */
function saliencePatterns(salience: LocalSalienceFile): readonly RegExp[] {
  const found = salienceCache.get(salience);
  if (found !== undefined) return found;
  const compiled = salience.flatMap((entry) =>
    entry.patterns.map((pattern) => new RegExp(pattern, 'iu')),
  );
  salienceCache.set(salience, compiled);
  return compiled;
}

/**
 * Rule 4 (local bodies): one selection row per measure with a roll call in the body, selected
 * `local_dissent` when any of its roll calls is not unanimous (a recorded dissent), else
 * `local_salience` when its whole title (`titles`, by measure key) matches a pattern of any family
 * of the salience list; otherwise not selected. A local body has no screen and no lopsided mark.
 */
export function selectLocalMeasures(
  bodyKey: string,
  rollCalls: readonly ClassifiedRollCall[],
  titles: ReadonlyMap<string, string>,
  salience: LocalSalienceFile,
): SelectionRow[] {
  const patterns = saliencePatterns(salience);
  const dissent = new Map<string, boolean>();
  for (const row of rollCalls) {
    if (row.body_key !== bodyKey || row.measure_key === null) continue;
    dissent.set(
      row.measure_key,
      (dissent.get(row.measure_key) ?? false) || row.contest !== 'unanimous',
    );
  }
  return [...dissent.keys()].sort().map((measureKey): SelectionRow => {
    const title = titles.get(measureKey) ?? '';
    const basis: SelectionRow['basis'] = dissent.get(measureKey)
      ? 'local_dissent'
      : patterns.some((pattern) => pattern.test(title))
        ? 'local_salience'
        : null;
    return {
      body_key: bodyKey,
      measure_key: measureKey,
      selected: basis !== null,
      basis,
      lopsided_only: false,
      screen: null,
    };
  });
}

/** Rule 5: the first roll-call reason that applies, in L-claim-rule's order; null when none. */
export function rollCallStoredReason(f: {
  kind: RollCallKind;
  isDecidingVote: boolean;
  twoDecidingKinds: boolean;
  yes: number;
  no: number;
  versionTied: boolean;
}): RollCallNotCountedReason | null {
  if (f.kind !== 'passage' && f.kind !== 'fast_track') return 'motion_kind';
  if (!f.isDecidingVote) return 'not_deciding';
  if (f.twoDecidingKinds) return 'two_deciding_kinds';
  if (contestOf(f.yes, f.no) !== 'contested') return 'not_contested';
  if (!f.versionTied) return 'no_version';
  return null;
}

export type RollCallFacts = {
  readonly key: string;
  readonly measureKey: string | null;
  readonly body: string;
  readonly date: string;
  readonly question: string;
  readonly kind: RollCallKind;
  readonly yesRelation: YesRelation;
  readonly fastTrackStatute: FastTrackStatute | null;
  readonly ruleId: string | null;
  readonly yes: number;
  readonly no: number;
  readonly contest: Contest;
  readonly isDecidingVote: boolean;
  readonly twoDecidingKinds: boolean;
  readonly versionCode: string | null;
  readonly storedReason: RollCallNotCountedReason | null;
  readonly bodyPassed: boolean;
};

export function toCountabilityRollCall(
  f: RollCallFacts,
  binding: boolean,
): CountabilityInput['rollCall'] {
  return {
    storedReason: f.storedReason,
    kind: f.kind,
    isDecidingVote: f.isDecidingVote,
    twoDecidingKinds: f.twoDecidingKinds,
    yesShare: { winning: Math.max(f.yes, f.no), losing: Math.min(f.yes, f.no) },
    binding,
    versionTied: f.versionCode !== null,
    textChangedAfter: false,
  };
}

/** Voteview results that say the measure passed or was agreed to. */
const VOTEVIEW_PASSED =
  /^(?:Passed|Agreed to|Resolution Agreed to|Concurred|Joint Resolution Passed)/u;

type Draft = Omit<RollCallFacts, 'isDecidingVote' | 'twoDecidingKinds' | 'storedReason'>;

/** Decides each measure's roll calls (`order` the source's order within a day), then stores each roll call's reason. */
function finish(
  drafts: readonly Draft[],
  order: (draft: Draft, i: number) => number,
): RollCallFacts[] {
  const groups = new Map<string, DecidingInput[]>();
  drafts.forEach((draft, i) => {
    const group = draft.measureKey ?? `roll-call:${draft.key}`;
    const list = groups.get(group) ?? [];
    list.push({ key: draft.key, date: draft.date, order: order(draft, i), kind: draft.kind });
    groups.set(group, list);
  });
  const decided = new Map<string, { isDecidingVote: boolean; twoDecidingKinds: boolean }>();
  for (const list of groups.values()) {
    for (const [key, value] of decideMeasure(list)) {
      decided.set(key, value);
    }
  }
  return drafts.map((draft) => {
    const deciding = decided.get(draft.key) ?? { isDecidingVote: false, twoDecidingKinds: false };
    return {
      ...draft,
      ...deciding,
      storedReason: rollCallStoredReason({
        kind: draft.kind,
        isDecidingVote: deciding.isDecidingVote,
        twoDecidingKinds: deciding.twoDecidingKinds,
        yes: draft.yes,
        no: draft.no,
        versionTied: draft.versionCode !== null,
      }),
    };
  });
}

/**
 * The facts of a measure's Voteview roll calls in the rules' chamber (roll calls of another body
 * are left out): kind, deciding vote, contest, tied version and stored reason. `bill` is the bill
 * status of the roll calls' measure, or null.
 */
export function congressRollCallFacts(p: {
  rules: CompiledMotionRules;
  rollCalls: readonly VoteviewRollCall[];
  bill: BillStatus | null;
}): RollCallFacts[] {
  const drafts: Draft[] = [];
  const orders: number[] = [];
  for (const rc of p.rollCalls) {
    const body = rc.chamber === 'House' ? 'us-house' : 'us-senate';
    if (body !== p.rules.body) continue;
    const bill = p.bill !== null && p.bill.measureKey === rc.measureKey ? p.bill : null;
    const classified = classifyRollCall(p.rules, motionInputFromVoteview(rc, bill));
    const measure = rc.measureKey === null ? null : parseMeasureKey(rc.measureKey);
    let versionCode: string | null = null;
    if (measure?.source === 'congress' && bill !== null) {
      const tie = tieCongressVersion({
        congress: measure.congress,
        type: measure.type,
        rollCallChamber: rc.chamber === 'House' ? 'house' : 'senate',
        kind: classified.kind,
        question: rc.voteQuestion,
        date: rc.date,
        versions: bill.versions,
      });
      versionCode = 'code' in tie ? tie.code : null;
    }
    drafts.push({
      key: rc.rollCallKey,
      measureKey: rc.measureKey,
      body,
      date: rc.date,
      question: rc.voteQuestion,
      kind: classified.kind,
      yesRelation: yesRelationOf(classified.kind),
      fastTrackStatute: classified.fastTrackStatute,
      ruleId: classified.ruleId,
      yes: rc.yea,
      no: rc.nay,
      contest: contestOf(rc.yea, rc.nay),
      versionCode,
      bodyPassed: VOTEVIEW_PASSED.test(rc.voteResult),
    });
    orders.push(rc.rollnumber);
  }
  return finish(drafts, (_draft, i) => orders[i] ?? 0);
}

function tally(counts: readonly DumpRow[], voteId: string, option: 'yes' | 'no'): number {
  let total = 0;
  for (const row of counts) {
    if (row['vote_event_id'] !== voteId || row['option'] !== option) continue;
    const value = row['value'] ?? '';
    if (!/^\d+$/.test(value)) {
      throw new RangeError('a vote count that is not a whole number');
    }
    total += Number(value);
  }
  return total;
}

/**
 * The facts of one Open States bill's vote events in the rules' body (the caller passes that
 * body's votes): tallies from `votecount`, kind, deciding vote, contest, tied version and stored
 * reason. `textSha256` and `hasAbstract` are as `tieStateVersion` reads them.
 */
export function stateRollCallFacts(p: {
  rules: CompiledMotionRules;
  votes: readonly DumpRow[];
  voteCounts: readonly DumpRow[];
  bill: DumpRow;
  billVersions: readonly DumpRow[];
  textSha256: string | null;
  hasAbstract: boolean;
}): RollCallFacts[] {
  const billId = p.bill['id'] ?? '';
  const measureKey = openStatesMeasureKey(billId);
  const tie = tieStateVersion({
    billVersions: p.billVersions.filter((row) => row['bill_id'] === billId),
    textSha256: p.textSha256,
    hasAbstract: p.hasAbstract,
  });
  const votes = p.votes
    .filter((vote) => vote['bill_id'] === billId)
    .sort((a, b) => {
      const x = `${a['start_date'] ?? ''}\u0000${a['id'] ?? ''}`;
      const y = `${b['start_date'] ?? ''}\u0000${b['id'] ?? ''}`;
      return x < y ? -1 : x > y ? 1 : 0;
    });
  const drafts = votes.map((vote): Draft => {
    const voteId = vote['id'] ?? '';
    const classified = classifyRollCall(p.rules, motionInputFromOpenStates(vote, p.bill));
    const yes = tally(p.voteCounts, voteId, 'yes');
    const no = tally(p.voteCounts, voteId, 'no');
    return {
      key: rollCallKey({ source: 'openstates', voteId }),
      measureKey,
      body: p.rules.body,
      date: (vote['start_date'] ?? '').slice(0, 10),
      question: vote['motion_text'] ?? '',
      kind: classified.kind,
      yesRelation: yesRelationOf(classified.kind),
      fastTrackStatute: classified.fastTrackStatute,
      ruleId: classified.ruleId,
      yes,
      no,
      contest: contestOf(yes, no),
      versionCode: 'code' in tie ? tie.code : null,
      bodyPassed: vote['result'] === 'pass',
    };
  });
  return finish(drafts, (_draft, i) => i);
}

// --- Rules 6 and 7 after rules 1 to 5 ---

/** Why a measure is selected: rules 1 to 5 (`vote`), 6 (`sponsorship`), 7 (`executive`). */
export const SELECTION_REASONS = ['vote', 'sponsorship', 'executive'] as const;
export type SelectionReason = (typeof SELECTION_REASONS)[number];

/** Where a selected measure goes: the label call, the issue screen first, or a local tag. */
export type SelectionRoute = 'label_a' | 'issue_screen' | 'tag_only';

/** The reason a selection row holds; a row written before rules 6 and 7 has none and reads `vote`. */
export function selectionReasonOf(row: Pick<SelectionRow, 'reason'>): SelectionReason {
  return row.reason ?? 'vote';
}

/**
 * Rules 2, 3, 4, 6 and 7: Congress goes straight to the label call; a state body through
 * PIPE-issue-screen unless its `screen` is `off`; a local body to `tag_only`
 * (PIPE-records-legistar).
 */
export function selectionRoute(body: Pick<RecordsBodyEntry, 'tier' | 'screen'>): SelectionRoute {
  if (body.tier === 'congress') return 'label_a';
  if (body.tier === 'local') return 'tag_only';
  return body.screen === 'off' ? 'label_a' : 'issue_screen';
}

/** One selected measure of a body, with its reason, its route and the text its rule labels. */
export type RuleSelection = {
  readonly bodyKey: string;
  readonly measureKey: string;
  readonly reason: SelectionReason;
  readonly route: SelectionRoute;
  /** `voted`: the roll calls' versions (PIPE-version-match); else rule 6's or rule 7's text. */
  readonly versionHint: 'voted' | VersionHint;
};

export type RuleSelectionResult = {
  /** Every body's selection rows: rules 1 to 5's, then the rows rules 6 and 7 add or select. */
  readonly rows: SelectionRow[];
  /** Every selected measure once, by body then measure key. */
  readonly selected: RuleSelection[];
  /** Rule 6 and 7 measures whose body is not one of `bodies` (counted, never placed). */
  readonly unplaced: number;
};

function keyOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

/**
 * Joins rules 6 and 7 to the rows of rules 1 to 5. A measure keeps the first rule that selected it
 * (`vote`, then `sponsorship`, then `executive`), so a measure selected twice is fetched and
 * labelled once. A rule 7 measure with an unselected roll-call row (a lopsided state bill) has that
 * row selected with basis and reason `executive`, its lopsided mark kept; a measure with no row
 * gains one. A sponsored measure's body is its sponsor's; an executive measure's is
 * `bodyOfMeasure`'s. Rows are sorted by body then measure key; a selected row carries its reason.
 */
export function selectByRules(i: {
  readonly bodies: readonly Pick<RecordsBodyEntry, 'key' | 'tier' | 'screen'>[];
  readonly voted: readonly SelectionRow[];
  readonly sponsored: readonly SponsoredSelection[];
  readonly executive: readonly ExecutiveMeasureSelection[];
  readonly bodyOfMeasure: (measureKey: string) => string | null;
}): RuleSelectionResult {
  const bodies = new Map(i.bodies.map((body) => [body.key, body]));
  const rows = new Map<string, SelectionRow>();
  const hints = new Map<string, RuleSelection['versionHint']>();
  const rowKey = (body: string, measure: string): string => `${body}\u0000${measure}`;
  const measureBody = new Map<string, string>();
  for (const row of i.voted) {
    if (!bodies.has(row.body_key)) continue;
    rows.set(
      rowKey(row.body_key, row.measure_key),
      row.selected ? { ...row, reason: selectionReasonOf(row) } : row,
    );
    if (row.selected) {
      measureBody.set(row.measure_key, row.body_key);
      hints.set(row.measure_key, 'voted');
    }
  }
  let unplaced = 0;
  const add = (
    bodyKey: string | null,
    measureKey: string,
    reason: 'sponsorship' | 'executive',
    hint: VersionHint,
  ): void => {
    if (measureBody.has(measureKey)) return;
    if (bodyKey === null || !bodies.has(bodyKey)) {
      unplaced += 1;
      return;
    }
    const key = rowKey(bodyKey, measureKey);
    const before = rows.get(key);
    rows.set(key, {
      body_key: bodyKey,
      measure_key: measureKey,
      selected: true,
      basis: reason,
      reason,
      lopsided_only: before?.lopsided_only ?? false,
      screen: before?.screen ?? null,
    });
    measureBody.set(measureKey, bodyKey);
    hints.set(measureKey, hint);
  };
  for (const entry of i.sponsored) add(entry.bodyKey, entry.measureKey, 'sponsorship', 'newest');
  for (const entry of i.executive) {
    add(i.bodyOfMeasure(entry.measureKey), entry.measureKey, 'executive', entry.versionHint);
  }
  const sorted = [...rows.values()].sort(
    (a, b) => keyOrder(a.body_key, b.body_key) || keyOrder(a.measure_key, b.measure_key),
  );
  const selected: RuleSelection[] = [];
  for (const row of sorted) {
    const body = bodies.get(row.body_key);
    if (!row.selected || body === undefined) continue;
    selected.push({
      bodyKey: row.body_key,
      measureKey: row.measure_key,
      reason: selectionReasonOf(row),
      route: selectionRoute(body),
      versionHint: hints.get(row.measure_key) ?? 'voted',
    });
  }
  return { rows: sorted, selected, unplaced };
}

/** A version of a measure as the text choice reads it. */
export type LabelVersionInput = {
  readonly source_key: string;
  readonly measure_key: string;
  readonly version_code: string;
  readonly version_date: string | null;
};

/** Congress's enrolled text code (GovInfo `enr`), which GovInfo often leaves undated. */
const ENROLLED_CODE = 'enr';

/**
 * The version rules 6 and 7 label (PIPE-version-match rule 4's choice for an untied text): with
 * `enrolled`, the enrolled text when the measure lists one; otherwise the newest: the enrolled
 * text (the last a measure has, whatever its date), then the latest `version_date`, an undated
 * version after every dated one, ties by key. A state measure has one version, the dump's text.
 * Null when the measure has none.
 */
export function labelVersionOf(
  versions: readonly LabelVersionInput[],
  measureKey: string,
  hint: VersionHint,
): string | null {
  const own = versions.filter((row) => row.measure_key === measureKey);
  if (hint === 'enrolled') {
    const enrolled = own.find((row) => row.version_code === ENROLLED_CODE);
    if (enrolled !== undefined) return enrolled.source_key;
  }
  const rank = (row: LabelVersionInput): string =>
    row.version_code === ENROLLED_CODE ? '9999-99-99' : (row.version_date ?? '');
  const newest = [...own].sort(
    (a, b) => keyOrder(rank(b), rank(a)) || keyOrder(b.source_key, a.source_key),
  )[0];
  return newest?.source_key ?? null;
}
