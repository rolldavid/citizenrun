// What `records-build` reads besides the bucket's texts and findings: the repository files of the
// records method, and one scope's newest complete ingest output (PIPE-records). Nothing here makes
// a request.
import type { BMeasureSponsor, BMemberVote } from '@citizenrun/shared/kinds';
import type { z } from 'zod';
import { loadIssues } from '../lib/data-files.ts';
import { loadMinutesAudits } from '../lib/data-files-minutes.ts';
import type { MinutesAuditsFile } from '../lib/data-files-minutes.ts';
import { loadRecordsFiles, loadRubricFiles } from '../lib/data-files-records.ts';
import type {
  LabelOverrideEntry,
  MotionRulesFile,
  RecordsAuditsFile,
  RecordsBodyEntry,
  RecordsFairnessFile,
  RubricFile,
  ScreenKeywordsFile,
} from '../lib/data-files-records.ts';
import { dataDir, repoRoot } from '../lib/paths.ts';
import { readStageMeta } from '../lib/runner.ts';
import type { RunContext, StageMeta } from '../lib/runner.ts';
import { readRecordsRows } from './io.ts';
import type { RecordsIngestStage } from './io.ts';
import {
  RECORDS_INGEST_FILES,
  RecordsMeasureRowSchema,
  RecordsMemberServiceRowSchema,
  RecordsMemberVoteRowSchema,
  RecordsRollCallRowSchema,
  RecordsSponsorRowSchema,
  RecordsVersionRowSchema,
} from './rows.ts';
import type {
  RecordsIngestFile,
  RecordsMeasureRow,
  RecordsMemberServiceRow,
  RecordsRollCallRow,
} from './rows.ts';
import type { VersionRow } from './types.ts';

/** The repository files `records-build` reads; a test passes its own. */
export type RecordsBuildInputs = {
  readonly bodies: readonly RecordsBodyEntry[];
  readonly motionRules: ReadonlyMap<string, MotionRulesFile>;
  /** The repository root whose `data/records/motion-rules/__fixtures__/` the fixture runner reads. */
  readonly fixtureRoot: string;
  readonly rubric: ReadonlyMap<string, RubricFile>;
  readonly screenKeywords: ScreenKeywordsFile | null;
  readonly audits: ReadonlyMap<string, RecordsAuditsFile>;
  readonly fairness: RecordsFairnessFile;
  readonly labelOverrides: readonly LabelOverrideEntry[];
  /** The issue ids of `data/issues.yaml`, in its `sort` order. */
  readonly issueIds: readonly string[];
  /**
   * The states' minutes audit draws (`data/records/audits/minutes-<ST>.yaml`); read from
   * `fixtureRoot`'s data folder when absent.
   */
  readonly minutesAudits?: ReadonlyMap<string, MinutesAuditsFile>;
  /** The published votes a body needs to show; PUBLISHED_VOTES_MIN when absent. */
  readonly publishedVotesMin?: number | undefined;
};

/** The repository's own files under `data/`. */
export async function loadRecordsBuildInputs(): Promise<RecordsBuildInputs> {
  const files = loadRecordsFiles(repoRoot());
  const issues = await loadIssues(dataDir());
  return {
    bodies: files.bodies ?? [],
    motionRules: files.motionRules,
    fixtureRoot: repoRoot(),
    rubric: await loadRubricFiles(dataDir()),
    screenKeywords: files.screenKeywords,
    audits: files.audits,
    fairness: files.fairness ?? [],
    labelOverrides: files.labelOverrides ?? [],
    issueIds: [...issues].sort((a, b) => a.sort - b.sort).map((issue) => issue.id),
    minutesAudits: loadMinutesAudits(dataDir()),
  };
}

/** One scope's newest complete ingest output, every row parsed with its schema. */
export type IngestOutput = {
  readonly rollCalls: readonly RecordsRollCallRow[];
  readonly memberVotes: readonly BMemberVote[];
  readonly members: readonly RecordsMemberServiceRow[];
  readonly measures: readonly RecordsMeasureRow[];
  readonly versions: readonly VersionRow[];
  readonly sponsors: readonly BMeasureSponsor[];
  readonly datasets: StageMeta['datasets'];
};

/** The ingest stage that writes a scope: Congress for `US`, Open States for a state. */
export function ingestStageOf(scope: string): RecordsIngestStage {
  return scope === 'US' ? 's13-records-congress' : 's13-records-openstates';
}

async function allRows<T>(
  ctx: RunContext,
  stage: RecordsIngestStage,
  scope: string,
  file: RecordsIngestFile,
  schema: z.ZodType<T>,
): Promise<T[]> {
  const out: T[] = [];
  for await (const row of readRecordsRows(ctx, stage, scope, file, schema)) {
    out.push(row);
  }
  return out;
}

/** The scope's newest complete ingest output (PIPE-runner rule 1); null when it has none. */
export async function readIngestOutput(
  ctx: RunContext,
  scope: string,
): Promise<IngestOutput | null> {
  const stage = ingestStageOf(scope);
  const meta = await readStageMeta(ctx.bucket, stage, scope);
  if (meta === null) {
    return null;
  }
  const f = RECORDS_INGEST_FILES;
  return {
    rollCalls: await allRows(ctx, stage, scope, f.rollCalls, RecordsRollCallRowSchema),
    memberVotes: await allRows(ctx, stage, scope, f.memberVotes, RecordsMemberVoteRowSchema),
    members: await allRows(ctx, stage, scope, f.members, RecordsMemberServiceRowSchema),
    measures: await allRows(ctx, stage, scope, f.measures, RecordsMeasureRowSchema),
    versions: await allRows(ctx, stage, scope, f.versions, RecordsVersionRowSchema),
    sponsors: await allRows(ctx, stage, scope, f.sponsors, RecordsSponsorRowSchema),
    datasets: meta.datasets,
  };
}
