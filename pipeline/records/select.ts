// Contested, lopsided or unanimous, the measures selected for labelling and the stored roll-call
// reason (PIPE-records-select rules 1, 2, 3 and 5), and the facts PIPE-spike-labels reads for
// each roll call of a measure. Pure: no clock, network or bucket.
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
import type { LocalSalienceFile } from '../lib/data-files.ts';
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
