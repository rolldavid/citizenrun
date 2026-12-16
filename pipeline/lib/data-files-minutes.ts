// The records files of the local votes beyond Legistar (D-942 O-Q): `data/records/socrata-vote-
// sets.yaml` (DATA-records-socrata-vote-sets), the council and board vote sets read as local bodies
// `legistar:socrata-<slug>`; and `data/records/audits/minutes-<ST>.yaml` (DATA-records-minutes-
// audits), each state's monthly agent draws of member-vote rows read from minutes. Strict schemas
// and their loaders; problems are reported by file and path, never by value.
import { join } from 'node:path';
import { IsoDateSchema } from '@citizenrun/shared';
import { z } from 'zod';
import { SocrataVoteSetEntrySchema } from '../sources/socrata-vote-set.ts';
import {
  collectProblems,
  dataFileLabel,
  deepFreeze,
  parseDataFile,
  readIfPresentSync,
  yamlFilesSync,
} from './data-files-yaml.ts';
import { DataFileError } from './yaml.ts';

/** `data/records/socrata-vote-sets.yaml`, relative to the data folder. */
export const SOCRATA_VOTE_SETS_FILE = join('records', 'socrata-vote-sets.yaml');

const UuidSchema = z
  .string()
  .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/, 'not a lower-case uuid');

function issue(ctx: z.RefinementCtx, path: (string | number)[], message: string): void {
  ctx.addIssue({ code: 'custom', path, message });
}

/** The listed vote sets: one entry a slug and one a dataset. */
export const SocrataVoteSetsFileSchema = z
  .array(SocrataVoteSetEntrySchema)
  .max(500)
  .superRefine((entries, ctx) => {
    const slugs = new Set<string>();
    const datasets = new Set<string>();
    entries.forEach((entry, i) => {
      if (slugs.has(entry.slug)) issue(ctx, [i, 'slug'], 'one entry per slug');
      slugs.add(entry.slug);
      const dataset = `${entry.host}/${entry.dataset_id}`;
      if (datasets.has(dataset)) issue(ctx, [i, 'dataset_id'], 'one entry per dataset');
      datasets.add(dataset);
    });
  });
export type SocrataVoteSetsFile = z.infer<typeof SocrataVoteSetsFileSchema>;

/** The listed vote sets under `<dataDir>/records/`; null when the file is absent. */
export function loadSocrataVoteSets(dir: string): SocrataVoteSetsFile | null {
  const path = join(dir, SOCRATA_VOTE_SETS_FILE);
  const text = readIfPresentSync(path);
  return text === null ? null : deepFreeze(parseDataFile(text, path, SocrataVoteSetsFileSchema));
}

// --- data/records/audits/minutes-<ST>.yaml (DATA-records-minutes-audits) ---

const MINUTES_AUDIT_STEM = /^minutes-([A-Z]{2})$/;

/** `minutes-<ST>.yaml`: the file name of a state's minutes audit draws. */
export function minutesAuditFileName(state: string): string {
  if (!/^[A-Z]{2}$/.test(state)) throw new RangeError('not a state code');
  return `minutes-${state}.yaml`;
}

/** The state a minutes audit file's name gives, or null for any other audit file. */
export function minutesAuditStateOf(fileName: string): string | null {
  const stem = fileName.endsWith('.yaml') ? fileName.slice(0, -'.yaml'.length) : fileName;
  return MINUTES_AUDIT_STEM.exec(stem)?.[1] ?? null;
}

const MemberVoteKeySchema = z
  .string()
  .max(1200)
  .regex(
    /^legistar:minutes-[a-z0-9]+(-[a-z0-9]+)*:[0-9]{1,15}\|.+$/,
    'not a minutes member-vote key',
  );

const MINUTES_OPTIONS = [
  'yes',
  'no',
  'abstain',
  'present',
  'absent',
  'excused',
  'not_voting',
] as const;

/** One drawn row: what the agent reads on the cited page beside what the row says. */
const MinutesAuditRowSchema = z.strictObject({
  member_vote: MemberVoteKeySchema,
  /** The name as printed on the cited page; null when the agent could not find it. */
  read_name: z.string().min(1).max(200).nullable(),
  read_option: z.enum(MINUTES_OPTIONS).nullable(),
  verdict: z.enum(['correct', 'wrong']),
});

const MinutesAuditRunSchema = z
  .strictObject({
    run_id: UuidSchema,
    drawn_on: IsoDateSchema,
    recall_by: z.literal('agent'),
    rows: z.array(MinutesAuditRowSchema).max(20),
    result: z.enum(['passed', 'failed', 'in_progress']),
  })
  .superRefine((run, ctx) => {
    const wrong = run.rows.some((row) => row.verdict === 'wrong');
    // PIPE-records-audit, draw `minutes`: passed only with every row read and none wrong.
    if (run.result === 'passed' && wrong) issue(ctx, ['result'], 'a run with a wrong row fails');
    if (run.result === 'failed' && !wrong) issue(ctx, ['result'], 'a failed run has a wrong row');
  });

export const MinutesAuditsFileSchema = z
  .strictObject({
    draw: z.literal('minutes'),
    state: z.string().regex(/^[A-Z]{2}$/),
    runs: z.array(MinutesAuditRunSchema).max(1000),
  })
  .superRefine((file, ctx) => {
    const ids = new Set<string>();
    file.runs.forEach((run, i) => {
      if (ids.has(run.run_id)) issue(ctx, ['runs', i, 'run_id'], 'duplicate run_id');
      ids.add(run.run_id);
    });
  });
export type MinutesAuditsFile = z.infer<typeof MinutesAuditsFileSchema>;

/** Every `<dataDir>/records/audits/minutes-<ST>.yaml` by state; an absent folder is an empty map. */
export function loadMinutesAudits(dir: string): ReadonlyMap<string, MinutesAuditsFile> {
  const folder = join(dir, 'records', 'audits');
  const out = new Map<string, MinutesAuditsFile>();
  const names = yamlFilesSync(folder).filter((name) => minutesAuditStateOf(name) !== null);
  collectProblems(names, (name) => {
    const path = join(folder, name);
    const text = readIfPresentSync(path) ?? '';
    const file = parseDataFile(text, path, MinutesAuditsFileSchema);
    if (minutesAuditStateOf(name) !== file.state) {
      throw new DataFileError([
        `${dataFileLabel(path)}: state: the file is not named after its state`,
      ]);
    }
    out.set(file.state, deepFreeze(file));
  });
  return out;
}
