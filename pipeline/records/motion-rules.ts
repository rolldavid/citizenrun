// What each roll call decided (PIPE-motion-rules): a chamber's rule table classifies a roll call
// by its motion text, its measure's type and title and its procedure values; the deciding vote of
// each measure follows from the kinds. Pure: no clock, network or bucket.
import { congressMeasureTypeOf, parseMeasureKey } from '@citizenrun/shared/record';
import type {
  FastTrackStatute,
  MeasureType,
  RollCallKind,
  YesRelation,
} from '@citizenrun/shared/record';
import type { MotionRulesFile } from '../lib/data-files-records.ts';
import type { BillStatus } from '../sources/govinfo.ts';
import { parseTextArray } from '../sources/openstates-dump/tables.ts';
import type { DumpRow } from '../sources/openstates-dump/tables.ts';
import type { VoteviewRollCall } from '../sources/voteview.ts';

export type MotionInput = {
  readonly question: string;
  readonly measureType: MeasureType | null;
  readonly measureTitle: string | null;
  readonly procedure: readonly string[];
};

type CompiledRule = {
  readonly id: string;
  readonly kind: RollCallKind;
  readonly fastTrackStatute: FastTrackStatute | null;
  readonly question: string | null;
  readonly questionPattern: RegExp | null;
  readonly procedure: RegExp | null;
  readonly measureTypes: ReadonlySet<MeasureType> | null;
  readonly statute: FastTrackStatute | null;
};

export type CompiledMotionRules = {
  readonly body: string;
  readonly version: string;
  readonly rules: readonly CompiledRule[];
  readonly statutes: ReadonlyMap<FastTrackStatute, readonly RegExp[]>;
};

export type Classified = {
  readonly kind: RollCallKind;
  readonly fastTrackStatute: FastTrackStatute | null;
  readonly ruleId: string | null;
};

/** Every pattern of a rule file is matched without regard to case (DATA-records-motion-rules). */
const FLAGS = 'iu';

/** Runs of whitespace to one space, trimmed: the form a question and a title are matched in. */
function normalise(text: string): string {
  return text.replace(/\s+/gu, ' ').trim();
}

export function compileMotionRules(file: MotionRulesFile): CompiledMotionRules {
  const statutes = new Map<FastTrackStatute, readonly RegExp[]>();
  for (const [code, patterns] of Object.entries(file.statutes ?? {}) as [
    FastTrackStatute,
    readonly string[] | undefined,
  ][]) {
    if (patterns !== undefined) {
      statutes.set(
        code,
        patterns.map((pattern) => new RegExp(pattern, FLAGS)),
      );
    }
  }
  return {
    body: file.body,
    version: file.version,
    statutes,
    rules: file.rules.map((rule) => ({
      id: rule.id,
      kind: rule.kind,
      fastTrackStatute: rule.fast_track_statute ?? null,
      question: rule.match.question === undefined ? null : normalise(rule.match.question),
      questionPattern:
        rule.match.question_pattern === undefined
          ? null
          : new RegExp(rule.match.question_pattern, FLAGS),
      procedure:
        rule.match.procedure === undefined ? null : new RegExp(rule.match.procedure, FLAGS),
      measureTypes:
        rule.match.measure_types === undefined ? null : new Set(rule.match.measure_types),
      statute: rule.match.statute ?? null,
    })),
  };
}

function holds(
  rules: CompiledMotionRules,
  rule: CompiledRule,
  input: MotionInput,
  question: string,
) {
  if (rule.question !== null && rule.question !== question) {
    return false;
  }
  if (rule.questionPattern !== null && !rule.questionPattern.test(question)) {
    return false;
  }
  if (
    rule.measureTypes !== null &&
    (input.measureType === null || !rule.measureTypes.has(input.measureType))
  ) {
    return false;
  }
  if (rule.statute !== null) {
    const title = input.measureTitle === null ? null : normalise(input.measureTitle);
    const patterns = rules.statutes.get(rule.statute) ?? [];
    if (title === null || !patterns.some((pattern) => pattern.test(title))) {
      return false;
    }
  }
  if (rule.procedure !== null) {
    const pattern = rule.procedure;
    if (!input.procedure.some((value) => pattern.test(value))) {
      return false;
    }
  }
  return true;
}

/** The first rule whose every `match` key holds; none gives `unknown` (listed, never counted). */
export function classifyRollCall(rules: CompiledMotionRules, input: MotionInput): Classified {
  const question = normalise(input.question);
  for (const rule of rules.rules) {
    if (holds(rules, rule, input, question)) {
      return { kind: rule.kind, fastTrackStatute: rule.fastTrackStatute, ruleId: rule.id };
    }
  }
  return { kind: 'unknown', fastTrackStatute: null, ruleId: null };
}

/** How a yes relates to the measure, from the kind alone (PIPE-motion-rules' table). */
export function yesRelationOf(kind: RollCallKind): YesRelation {
  switch (kind) {
    case 'passage':
    case 'fast_track':
      return 'for_measure';
    case 'killing':
      return 'stopped_measure';
    case 'special_rule':
    case 'procedure':
    case 'amendment':
    case 'nomination':
    case 'committee':
    case 'unknown':
      return 'none';
  }
}

export type DecidingInput = {
  readonly key: string;
  readonly date: string;
  readonly order: number;
  readonly kind: RollCallKind;
};

/**
 * The deciding vote of one measure in one chamber: its last `passage` roll call; with none, its
 * last `fast_track` roll call, and then, when a `killing` roll call also decided it, every roll
 * call of the measure has `twoDecidingKinds`. A `killing` roll call is never the deciding vote.
 */
export function decideMeasure(
  rollCalls: readonly DecidingInput[],
): ReadonlyMap<string, { readonly isDecidingVote: boolean; readonly twoDecidingKinds: boolean }> {
  const ordered = [...rollCalls].sort((a, b) =>
    a.date < b.date ? -1 : a.date > b.date ? 1 : a.order - b.order,
  );
  const lastOf = (kind: RollCallKind) => ordered.filter((rc) => rc.kind === kind).at(-1) ?? null;
  const passage = lastOf('passage');
  const fastTrack = passage === null ? lastOf('fast_track') : null;
  const deciding = passage ?? fastTrack;
  const twoDecidingKinds = fastTrack !== null && ordered.some((rc) => rc.kind === 'killing');
  return new Map(
    ordered.map((rc) => [rc.key, { isDecidingVote: rc === deciding, twoDecidingKinds }]),
  );
}

/**
 * A Voteview roll call's motion input: its `vote_question`; the type of its measure; the bill
 * status's official title, else its title; and `[vote_desc]`, or none when `vote_desc` is empty.
 */
export function motionInputFromVoteview(
  rc: VoteviewRollCall,
  bill: BillStatus | null,
): MotionInput {
  const measure = rc.measureKey === null ? null : parseMeasureKey(rc.measureKey);
  return {
    question: rc.voteQuestion,
    measureType: measure?.source === 'congress' ? congressMeasureTypeOf(measure.type) : null,
    measureTitle: bill === null ? null : (bill.officialTitle ?? bill.title),
    procedure: rc.voteDesc === '' ? [] : [rc.voteDesc],
  };
}

/** Open States bill classifications and the measure type of each. */
const OPEN_STATES_TYPES: Readonly<Record<string, MeasureType>> = {
  bill: 'bill',
  resolution: 'resolution',
  'joint resolution': 'joint_resolution',
  'concurrent resolution': 'concurrent_resolution',
};

function textArray(value: string | null | undefined): readonly string[] {
  if (value === null || value === undefined) {
    return [];
  }
  try {
    return parseTextArray(value);
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    return [];
  }
}

/** The measure type of an Open States bill: the first classification that maps, else `other`. */
export function openStatesMeasureType(bill: DumpRow | null): MeasureType | null {
  const classes = textArray(bill?.['classification']);
  if (classes.length === 0) {
    return null;
  }
  for (const value of classes) {
    const type = OPEN_STATES_TYPES[value];
    if (type !== undefined) {
      return type;
    }
  }
  return 'other';
}

/** An Open States vote event's motion input; its procedure values are its `motion_classification`. */
export function motionInputFromOpenStates(vote: DumpRow, bill: DumpRow | null): MotionInput {
  return {
    question: vote['motion_text'] ?? '',
    measureType: openStatesMeasureType(bill),
    measureTitle: bill?.['title'] ?? null,
    procedure: textArray(vote['motion_classification']),
  };
}
