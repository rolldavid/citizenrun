// The records method composed from its rules (PIPE-motion-rules, PIPE-version-match,
// PIPE-records-select) and the two ingest stages built on it (PIPE-records-congress,
// PIPE-records-openstates), with the `--state` value of `records-openstates`.
import { labelFixedBlock } from '@citizenrun/ai';
import type { RecordsBodyEntry, RecordsFiles, RubricFile } from '../lib/data-files-records.ts';
import type { StageModule } from '../lib/runner.ts';
import { createRecordsCongressStage } from './congress.ts';
import { classifyRollCalls, decideRollCalls } from './motion-rules.ts';
import { createRecordsOpenstatesStage } from './openstates.ts';
import type { OpenstatesStageOptions } from './openstates.ts';
import { rubricFamilies, rubricForPrompt } from './rubric.ts';
import { selectMeasures } from './select.ts';
import type { RecordsMethod } from './types.ts';
import { textToLabel, tieVersions } from './versions.ts';

/** A `--state` value that names a state with no Open States body in `bodies.yaml`. */
export class BadStateError extends Error {
  override readonly name = 'BadStateError';
  readonly code = 'cli.bad_state';

  constructor() {
    super('cli.bad_state');
  }
}

const PILOTS = 'pilots';
const STATE_CODE = /^[A-Z]{2}$/;

/**
 * The characters of the label fixed block (the rules and the rubric) the rubric files give, for
 * the 55,000-token estimate of PIPE-version-match rule 5. The order of issues changes the block's
 * order, never its length, so the files' own order is used.
 */
function labelBlockLength(rubric: ReadonlyMap<string, RubricFile>): number {
  return labelFixedBlock(rubricForPrompt(rubricFamilies(rubric, [...rubric.keys()]))).length;
}

/**
 * The records method: each body classified with its own motion-rule file (none for a state
 * chamber before its table exists, so every roll call is `unknown`), then selection, the version
 * tie, the deciding vote and the text to label.
 */
export function createRecordsMethod(
  files: RecordsFiles,
  rubric: ReadonlyMap<string, RubricFile>,
): RecordsMethod {
  let blockChars: number | null = null;
  return {
    classify: ({ bodyKey, rollCalls }) =>
      classifyRollCalls(files.motionRules.get(bodyKey) ?? null, rollCalls),
    select: ({ bodyKey, tier, rollCalls }) => selectMeasures(tier, bodyKey, rollCalls),
    tieVersions: ({ tier, rollCalls, versions, today }) =>
      tieVersions(tier, rollCalls, versions, today),
    decide: ({ rollCalls, versionMap }) => decideRollCalls(rollCalls, versionMap),
    textToLabel: (input) => textToLabel(input),
    labelBlockChars() {
      blockChars ??= labelBlockLength(rubric);
      return blockChars;
    },
  };
}

/** Both ingest stages over one composed method; `openstates` carries the command's states and restore. */
export function recordsIngestStages(
  files: RecordsFiles,
  rubric: ReadonlyMap<string, RubricFile>,
  openstates: OpenstatesStageOptions = {},
): { congress: StageModule; openstates: StageModule } {
  const method = createRecordsMethod(files, rubric);
  return {
    congress: createRecordsCongressStage(method),
    openstates: createRecordsOpenstatesStage(method, openstates),
  };
}

/**
 * The states of a `--state` value: `pilots` is every state with a `tier: state`, `source:
 * openstates` body, in `sort` order; otherwise a comma list of such states, kept in its order.
 * Throws BadStateError for any other state.
 */
export function parseStateArg(arg: string, bodies: readonly RecordsBodyEntry[]): readonly string[] {
  const covered: string[] = [];
  for (const body of [...bodies].sort((a, b) => a.sort - b.sort)) {
    if (body.tier !== 'state' || body.source !== 'openstates' || body.state === null) continue;
    if (!covered.includes(body.state)) covered.push(body.state);
  }
  if (arg === PILOTS) {
    return covered;
  }
  const states = arg.split(',');
  if (states.some((state) => !STATE_CODE.test(state) || !covered.includes(state))) {
    throw new BadStateError();
  }
  return [...new Set(states)];
}
