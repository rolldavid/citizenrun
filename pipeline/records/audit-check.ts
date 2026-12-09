// The check of PIPE-records-audit: each run's result computed from its verdicts by the sequential
// rule, a file whose stated result disagrees refused (PC12A-27), an agent's run never passed
// (PC12A-47, D-579), and the audit facts of a body.
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { RecordsAuditsFileSchema, auditBodyKeyOfStem, parseDataYaml } from '../lib/data-files.ts';
import type { RecordsAuditsFile } from '../lib/data-files.ts';
import { recallState } from './bodies.ts';

type AuditsFile = RecordsAuditsFile;
export type AuditRun = AuditsFile['runs'][number];
export type RunResult = 'passed' | 'failed' | 'in_progress';
type Verdict = 'correct' | 'error';

/** Labels in a first sheet with no error that pass; one error passes at the second size. */
const LABELS_FIRST = 65;
const LABELS_EXTENDED = 110;
/** Every rendered line of a run is read. */
const LINES_ALL = 30;
/** Two misses among the recall measures fail (D-579). */
const RECALL_MISS_LIMIT = 2;

function errorsIn(verdicts: readonly Verdict[]): number {
  return verdicts.filter((verdict) => verdict === 'error').length;
}

/** Sequential rule: 65 with no error passes; one error passes at 110 with no second; two errors fail. */
export function labelSampleResult(verdicts: readonly Verdict[]): RunResult {
  const n = verdicts.length;
  const e = errorsIn(verdicts);
  if (e >= 2) return 'failed';
  if (e === 0 && n >= LABELS_FIRST) return 'passed';
  if (e === 1 && n >= LABELS_EXTENDED) return 'passed';
  return 'in_progress';
}

/** Any false: failed; 30 true: passed; else in_progress. */
export function linesResult(verdicts: readonly boolean[]): RunResult {
  if (verdicts.some((verdict) => !verdict)) return 'failed';
  return verdicts.length === LINES_ALL ? 'passed' : 'in_progress';
}

/** 2+ set: failed; otherwise passed (an empty list passes). */
export function recallResult(entries: readonly { belongs_under: string | null }[]): RunResult {
  const misses = entries.filter((entry) => entry.belongs_under !== null).length;
  return misses >= RECALL_MISS_LIMIT ? 'failed' : 'passed';
}

/** PC12B-43: no error passes; one error passes only at 110; two fail. */
export function monthlyResult(verdicts: readonly Verdict[]): RunResult {
  const n = verdicts.length;
  const e = errorsIn(verdicts);
  if (e >= 2) return 'failed';
  if (e === 0 && n >= 1) return 'passed';
  if (e === 1 && n >= LABELS_EXTENDED) return 'passed';
  return 'in_progress';
}

/**
 * An agent's run is always `in_progress`. An owner's run fails when its labels, lines or recall
 * fail, and passes when all three pass and the composition report is signed.
 */
export function computeRunResult(run: AuditRun): RunResult {
  if (run.recall_by === 'agent') {
    return 'in_progress';
  }
  const parts = [
    labelSampleResult(run.labels.map((entry) => entry.verdict)),
    linesResult(run.lines.map((entry) => entry.verdict)),
    recallResult(run.recall),
  ];
  if (parts.includes('failed')) return 'failed';
  if (parts.every((part) => part === 'passed') && run.composition_signed_on !== null) {
    return 'passed';
  }
  return 'in_progress';
}

export type AuditFileCheck = {
  body: string;
  runs: { runId: string; recallBy: 'agent' | 'owner'; stated: RunResult; computed: RunResult }[];
  mismatches: number;
  agentPassed: number;
};

/** One entry per run; `mismatches` counts stated results that differ from the computed ones. */
export function checkAuditFile(file: AuditsFile): AuditFileCheck {
  const runs = file.runs.map((run) => ({
    runId: run.run_id,
    recallBy: run.recall_by,
    stated: run.result,
    computed: computeRunResult(run),
  }));
  return {
    body: file.body,
    runs,
    mismatches: runs.filter((run) => run.stated !== run.computed).length,
    agentPassed: runs.filter((run) => run.recallBy === 'agent' && run.stated !== 'in_progress')
      .length,
  };
}

export type BodyAuditFacts = {
  auditStatus: 'none' | 'in_progress' | 'passed' | 'failed';
  auditedOn: string | null;
  compositionSignedOn: string | null;
  ownerRunId: string | null;
  recall: { passed: boolean; runId: string | null; misses: number | null };
};

/** The newest owner run: greatest `drawn_on`, then the later in the file. */
function newestOwnerRun(file: AuditsFile | null): AuditRun | null {
  let newest: AuditRun | null = null;
  for (const run of file?.runs ?? []) {
    if (run.recall_by === 'owner' && (newest === null || run.drawn_on >= newest.drawn_on)) {
      newest = run;
    }
  }
  return newest;
}

/**
 * The newest owner run gives the audit status (its computed result), the audit date (a passed
 * run's `composition_signed_on`) and the signature date; the newest agent run gives the recall
 * check that opens step one.
 */
export function bodyAuditFacts(file: AuditsFile | null): BodyAuditFacts {
  const owner = newestOwnerRun(file);
  const recall = recallState(file);
  const status = owner === null ? 'none' : computeRunResult(owner);
  return {
    auditStatus: status,
    auditedOn: status === 'passed' ? (owner?.composition_signed_on ?? null) : null,
    compositionSignedOn: owner?.composition_signed_on ?? null,
    ownerRunId: owner?.run_id ?? null,
    recall:
      recall.kind === 'none'
        ? { passed: false, runId: null, misses: null }
        : { passed: recall.passed, runId: recall.runId, misses: recall.misses },
  };
}

/** The files of a `data/` folder's `records/audits/`, and every problem found, file names only. */
export function checkAuditFolder(dataDirPath: string): { files: string[]; problems: string[] } {
  const folder = join(dataDirPath, 'records', 'audits');
  const files = existsSync(folder)
    ? readdirSync(folder)
        .filter((name) => !name.startsWith('.'))
        .sort()
    : [];
  const problems: string[] = [];
  for (const name of files) {
    if (!name.endsWith('.yaml')) {
      problems.push(`${name}: not a .yaml file`);
      continue;
    }
    const path = join(folder, name);
    let parsed: AuditsFile;
    try {
      const result = RecordsAuditsFileSchema.safeParse(
        parseDataYaml(readFileSync(path, 'utf8'), path),
      );
      if (!result.success) {
        problems.push(`${name}: does not parse as an audits file`);
        continue;
      }
      parsed = result.data;
    } catch {
      problems.push(`${name}: is not YAML`);
      continue;
    }
    if (auditBodyKeyOfStem(name.slice(0, -'.yaml'.length)) !== parsed.body) {
      problems.push(`${name}: is not named by its body key`);
    }
    const checked = checkAuditFile(parsed);
    if (checked.mismatches > 0) {
      problems.push(
        `${name}: ${String(checked.mismatches)} run(s) state a result the verdicts do not give`,
      );
    }
    if (checked.agentPassed > 0) {
      problems.push(`${name}: ${String(checked.agentPassed)} agent run(s) state passed or failed`);
    }
  }
  return { files, problems };
}
