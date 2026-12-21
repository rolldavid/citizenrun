// What each roll call decided (PIPE-motion-rules): a chamber's rule table classifies a roll call
// by its question, its motion text, its measure's type and title and its procedure values; the
// deciding vote of each measure follows from the kinds, and each roll call's stored reason from
// the deciding vote, the contest and the version map (PIPE-records-select rule 5). Pure: no
// clock, network or bucket.
import {
  CONTESTED_MIN_SHARE_BP,
  FAST_TRACK_STATUTES,
  ROLL_CALL_KINDS,
  congressMeasureTypeOf,
  parseMeasureKey,
} from '@citizenrun/shared/record';
import type {
  Contest,
  FastTrackStatute,
  MeasureType,
  RollCallKind,
  RollCallNotCountedReason,
  YesRelation,
} from '@citizenrun/shared/record';
import { MotionRuleRowSchema } from '@citizenrun/shared/kinds';
import type { z } from 'zod';
import type { MotionRulesFile } from '../lib/data-files-records.ts';
import type { BillStatus } from '../sources/govinfo.ts';
import { parseTextArray } from '../sources/openstates-dump/tables.ts';
import type { DumpRow } from '../sources/openstates-dump/tables.ts';
import type { VoteviewRollCall } from '../sources/voteview.ts';
import type { ClassifiedRollCall, IngestRollCall, RollCallRow, VersionMapRow } from './types.ts';

export type MotionInput = {
  /** The question alone; `match.question` compares it exactly. */
  readonly question: string;
  /** The question, then `: ` and the source's description when it gives one; `match.question_pattern` reads it. */
  readonly motionText: string;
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
  readonly measureTitlePattern: RegExp | null;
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
      measureTitlePattern:
        rule.match.measure_title_pattern === undefined
          ? null
          : new RegExp(rule.match.measure_title_pattern, FLAGS),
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
  motionText: string,
) {
  if (rule.question !== null && rule.question !== question) {
    return false;
  }
  if (rule.questionPattern !== null && !rule.questionPattern.test(motionText)) {
    return false;
  }
  if (
    rule.measureTypes !== null &&
    (input.measureType === null || !rule.measureTypes.has(input.measureType))
  ) {
    return false;
  }
  if (rule.measureTitlePattern !== null) {
    const title = normalise(input.measureTitle ?? '');
    if (!title || !rule.measureTitlePattern.test(title)) return false;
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
  const motionText = normalise(input.motionText);
  for (const rule of rules.rules) {
    if (holds(rules, rule, input, question, motionText)) {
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
 * A Voteview roll call's motion input: its `vote_question`, and as its motion text the question
 * then `: ` and `vote_desc` as the ingest writes it; the type of its measure; the bill status's
 * official title, else its title; and `[vote_desc]`, or none when `vote_desc` is empty.
 */
export function motionInputFromVoteview(
  rc: VoteviewRollCall,
  bill: BillStatus | null,
): MotionInput {
  const measure = rc.measureKey === null ? null : parseMeasureKey(rc.measureKey);
  return {
    question: rc.voteQuestion,
    motionText: rc.voteDesc.trim() === '' ? rc.voteQuestion : `${rc.voteQuestion}: ${rc.voteDesc}`,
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
    motionText: vote['motion_text'] ?? '',
    measureType: openStatesMeasureType(bill),
    measureTitle: bill?.['title'] ?? null,
    procedure: textArray(vote['motion_classification']),
  };
}

// --- The RecordsMethod steps over ingest rows ---

/** Rule 1 of PIPE-records-select: unanimous with no one on the smaller side; contested at 10% or more. */
export function contestOf(yes: number, no: number): Contest {
  const smaller = Math.min(yes, no);
  if (smaller === 0) {
    return 'unanimous';
  }
  return smaller * 10_000 >= CONTESTED_MIN_SHARE_BP * (yes + no) ? 'contested' : 'lopsided';
}

const compiledFiles = new WeakMap<MotionRulesFile, CompiledMotionRules>();

function compiledOf(file: MotionRulesFile): CompiledMotionRules {
  const found = compiledFiles.get(file);
  if (found !== undefined) return found;
  const compiled = compileMotionRules(file);
  compiledFiles.set(file, compiled);
  return compiled;
}

/**
 * Step 2 and the contest of step 3: the first rule of the body's file whose every `match` key
 * holds gives each roll call its kind and statute; with no rule file (a state chamber before its
 * table exists) every roll call is `unknown` with no rule. `yes_relation` follows from the kind.
 */
export function classifyRollCalls(
  rules: MotionRulesFile | null,
  rollCalls: readonly IngestRollCall[],
): ClassifiedRollCall[] {
  const compiled = rules === null ? null : compiledOf(rules);
  return rollCalls.map((row) => {
    const classified: Classified =
      compiled === null
        ? { kind: 'unknown', fastTrackStatute: null, ruleId: null }
        : classifyRollCall(compiled, {
            question: row.question,
            motionText: row.motion_text,
            measureType: row.measure_type,
            measureTitle: row.measure_title,
            procedure: row.procedure,
          });
    return {
      ...row,
      kind: classified.kind,
      yes_relation: yesRelationOf(classified.kind),
      fast_track_statute: classified.fastTrackStatute,
      rule_id: classified.ruleId,
      contest: contestOf(row.yes_count, row.no_count),
    };
  });
}

/** Roll numbers compare as numbers when both are whole numbers, otherwise as text. */
function compareRollNumbers(a: string, b: string): number {
  if (/^\d+$/.test(a) && /^\d+$/.test(b)) {
    return Number(a) - Number(b);
  }
  return a < b ? -1 : a > b ? 1 : 0;
}

function isCountedKind(kind: RollCallKind): boolean {
  return kind === 'passage' || kind === 'fast_track';
}

/**
 * The deciding vote of each measure in each body and each roll call's stored reason, the first
 * that applies in L-claim-rule's order: `motion_kind`, `not_deciding`, `two_deciding_kinds`,
 * `not_contested`, `no_version` (no version tied; `awaiting_text` is stored as `no_version`),
 * `text_changed`; null when none applies. A roll call with no measure gets `motion_kind`, or
 * `no_version` when its kind is a passage kind.
 */
export function decideRollCalls(
  rollCalls: readonly ClassifiedRollCall[],
  versionMap: readonly VersionMapRow[],
): RollCallRow[] {
  const mapRows = new Map(versionMap.map((row) => [row.roll_call_key, row]));
  const groups = new Map<string, ClassifiedRollCall[]>();
  for (const row of rollCalls) {
    if (row.measure_key === null) continue;
    const group = `${row.body_key}\u0000${row.measure_key}`;
    const list = groups.get(group) ?? [];
    list.push(row);
    groups.set(group, list);
  }
  const decided = new Map<string, { isDecidingVote: boolean; twoDecidingKinds: boolean }>();
  for (const list of groups.values()) {
    const ordered = [...list].sort((a, b) =>
      a.vote_date < b.vote_date
        ? -1
        : a.vote_date > b.vote_date
          ? 1
          : compareRollNumbers(a.roll_number, b.roll_number),
    );
    const outcome = decideMeasure(
      ordered.map((row, order) => ({
        key: row.source_key,
        date: row.vote_date,
        order,
        kind: row.kind,
      })),
    );
    for (const [key, value] of outcome) decided.set(key, value);
  }
  return rollCalls.map((row): RollCallRow => {
    const map = mapRows.get(row.source_key) ?? null;
    const versionKey = row.measure_key === null ? null : (map?.version_key ?? null);
    let reason: RollCallNotCountedReason | null;
    if (row.measure_key === null) {
      reason = isCountedKind(row.kind) ? 'no_version' : 'motion_kind';
    } else {
      const deciding = decided.get(row.source_key) ?? {
        isDecidingVote: false,
        twoDecidingKinds: false,
      };
      if (!isCountedKind(row.kind)) reason = 'motion_kind';
      else if (!deciding.isDecidingVote) reason = 'not_deciding';
      else if (deciding.twoDecidingKinds) reason = 'two_deciding_kinds';
      else if (row.contest !== 'contested') reason = 'not_contested';
      else if (versionKey === null) reason = 'no_version';
      else if (map?.reason === 'text_changed') reason = 'text_changed';
      else reason = null;
    }
    return { ...row, version_key: versionKey, not_counted_reason: reason };
  });
}

export type MotionRuleRow = z.infer<typeof MotionRuleRowSchema>;

/** The longest example a row keeps (MotionRuleRowSchema). */
const EXAMPLE_MAX = 300;
const EXAMPLES_PER_ROW = 10;
/** A pattern that is a plain anchored phrase, read back as the question it matches. */
const PLAIN_PATTERN = /^\^([A-Za-z][A-Za-z ,.'’-]*)$/u;

function exampleOf(match: MotionRulesFile['rules'][number]['match']): string | null {
  // The question alone would be a misleading example when the title distinguishes the kind.
  if (match.measure_title_pattern !== undefined) return null;
  if (match.question !== undefined) return match.question;
  const plain =
    match.question_pattern === undefined ? null : PLAIN_PATTERN.exec(match.question_pattern);
  return plain?.[1]?.trim() ?? null;
}

/**
 * The published rule table of a body (`record_bodies.motion_rules`): one row per kind the file
 * names, a fast-track kind once per statute, and `unknown` for the file's default; `examples` are
 * the questions the rules name as written (a rule given only by a pattern names one when the
 * pattern is a plain anchored phrase), at most ten per row.
 */
export function motionRuleSummary(rules: MotionRulesFile): {
  rows: MotionRuleRow[];
  version: string;
} {
  const rows = new Map<
    string,
    { kind: RollCallKind; statute: FastTrackStatute | null; examples: string[] }
  >();
  const keyOf = (kind: RollCallKind, statute: FastTrackStatute | null) =>
    `${kind}|${statute ?? ''}`;
  for (const rule of rules.rules) {
    const statute = rule.kind === 'fast_track' ? (rule.fast_track_statute ?? null) : null;
    const key = keyOf(rule.kind, statute);
    const row = rows.get(key) ?? { kind: rule.kind, statute, examples: [] };
    const example = exampleOf(rule.match);
    if (
      example !== null &&
      !row.examples.includes(example) &&
      row.examples.length < EXAMPLES_PER_ROW
    ) {
      row.examples.push(example.slice(0, EXAMPLE_MAX));
    }
    rows.set(key, row);
  }
  if (!rows.has(keyOf(rules.default, null))) {
    rows.set(keyOf(rules.default, null), { kind: rules.default, statute: null, examples: [] });
  }
  const kindOrder = (kind: RollCallKind) => ROLL_CALL_KINDS.indexOf(kind);
  const statuteOrder = (statute: FastTrackStatute | null) =>
    statute === null ? -1 : FAST_TRACK_STATUTES.indexOf(statute);
  const ordered = [...rows.values()].sort(
    (a, b) =>
      kindOrder(a.kind) - kindOrder(b.kind) || statuteOrder(a.statute) - statuteOrder(b.statute),
  );
  return {
    rows: ordered.map((row) =>
      MotionRuleRowSchema.parse({
        kind: row.kind,
        yes_relation: yesRelationOf(row.kind),
        counted: isCountedKind(row.kind),
        fast_track_statute: row.statute,
        examples: row.examples,
      }),
    ),
    version: rules.version,
  };
}
