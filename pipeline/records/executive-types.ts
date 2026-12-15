// PIPE-records-executive's shared shapes (DL-S17): the draft a source module builds before the
// holder rule (R1), the two queues and the run report, which holds counts only. Nothing here reads
// or writes.
import {
  EXECUTIVE_ACTION_KINDS,
  IsoDateSchema,
  SourceKeySchema,
  StateCodeSchema,
  text,
} from '@citizenrun/shared';
import type { Agreement287gModel, BExecutiveAction, ExecutiveActionKind } from '@citizenrun/shared';
import { z } from 'zod';

/** The ten acts of T-executive_actions `kind`. */
export type ExecutiveKind = ExecutiveActionKind;
export const EXECUTIVE_KINDS = EXECUTIVE_ACTION_KINDS;

/** One output row: B-executive_actions. */
export type ExecutiveRow = BExecutiveAction;

/** `US` or a state code: the scope part an output belongs to. */
export const ExecutiveScopeSchema = z.union([z.literal('US'), StateCodeSchema]);

/**
 * One executive act as its source states it, before the holder on its date is resolved. Every
 * field is the source's own; `ref` is the reference of L-record-keys for the kind, and `namedActor`
 * is the actor's name where the source names one (the Federal Register's `president`), else null.
 */
export type ExecutiveDraft = {
  readonly scope: string;
  readonly kind: ExecutiveKind;
  readonly ref: string;
  /** The acting office's key (its slug) in the newest published full bundle. */
  readonly officeKey: string;
  readonly namedActor: string | null;
  readonly measureKey: string | null;
  readonly identifier: string | null;
  readonly title: string;
  /** YYYY-MM-DD, as the source dates the act. */
  readonly date: string;
  readonly actionText: string;
  readonly number: string | null;
  readonly agreementModel: Agreement287gModel | null;
  readonly sourceUrl: string;
  readonly documentUrl: string | null;
};

/** Why the holder rule gave the person it gave, or none (R1). */
export const HOLDER_REASONS = [
  'resolved',
  'no_row',
  'several_rows',
  'since_unknown',
  'named_differs',
] as const;
export type HolderReason = (typeof HOLDER_REASONS)[number];

/** A counter of the report: a thing counted and not written (`unknown_president_action`). */
export const ExecutiveCounterSchema = z
  .string()
  .regex(/^[a-z0-9_]+(:[a-z0-9_-]+)?$/)
  .max(80);

/** One entry of `holder-conflicts.json`: the source names someone the officeholder dates do not place. */
export const HolderConflictEntrySchema = z.strictObject({
  key: z.string().min(1).max(300),
  kind: z.enum(EXECUTIVE_ACTION_KINDS),
  office_key: z.string().min(1).max(120),
  action_date: IsoDateSchema,
  /** The name as the source writes it. */
  named: text(200),
  /** The name of the one person the officeholder dates place on the date; null when they place none. */
  by_dates: text(200).nullable(),
  by_dates_person_key: SourceKeySchema.nullable(),
});
export type HolderConflictEntry = z.infer<typeof HolderConflictEntrySchema>;

/** One entry of `agencies-unmatched.json`: an agency that matches no office, or more than one. */
export const AgencyUnmatchedEntrySchema = z.strictObject({
  state: StateCodeSchema,
  /** The agency's name as the source writes it. */
  agency: text(300),
  reason: z.string().regex(/^[a-z][a-z_]{0,39}$/),
});
export type AgencyUnmatchedEntry = z.infer<typeof AgencyUnmatchedEntrySchema>;

export const HolderConflictsFileSchema = z.strictObject({
  scope: ExecutiveScopeSchema,
  entries: z.array(HolderConflictEntrySchema),
});
export type HolderConflictsFile = z.infer<typeof HolderConflictsFileSchema>;

export const AgenciesUnmatchedFileSchema = z.strictObject({
  scope: ExecutiveScopeSchema,
  entries: z.array(AgencyUnmatchedEntrySchema),
});
export type AgenciesUnmatchedFile = z.infer<typeof AgenciesUnmatchedFileSchema>;

/** The two review queues of one scope's run. */
export type ExecutiveQueues = {
  readonly holderConflicts: readonly HolderConflictEntry[];
  readonly agenciesUnmatched: readonly AgencyUnmatchedEntry[];
};

const Count = z.int().min(0);

/** `report-executive.json`: counts only, never a name or a row's words. */
export const ExecutiveReportSchema = z.strictObject({
  scope: ExecutiveScopeSchema,
  rows: Count,
  by_kind: z.record(z.enum(EXECUTIVE_ACTION_KINDS), Count),
  /** Each row's holder reason (R1). */
  holder: z.record(z.enum(HOLDER_REASONS), Count),
  /** Rows whose act and holder rest on one source (R3). */
  single_source: Count,
  /** Rows where a second source names the same holder (`term_dates_and_source`). */
  source_agreed: Count,
  /** Rows whose source names someone the dates do not place (D-944). */
  holder_conflicts: Count,
  agencies_unmatched: Count,
  /** Things counted and not written, by counter name. */
  dropped: z.record(ExecutiveCounterSchema, Count),
});
export type ExecutiveReport = z.infer<typeof ExecutiveReportSchema>;

/** What a source module returns and the writer writes: plain rows, the queues and the report. */
export type ExecutiveOutput = {
  readonly rows: readonly ExecutiveRow[];
  readonly queues: ExecutiveQueues;
  readonly report: ExecutiveReport;
};
