// The shapes `records-intake` reads and writes: the extract's own record (`extract.json`), the
// intake report (`intake.json`) and a proposed alias file (DATA-records-aliases plus the evidence
// line a reviewer checks). Strict, so a written file always parses back.
import { IsoDateSchema, IsoInstantSchema, StateCodeSchema } from '@citizenrun/shared';
import { z } from 'zod';
import { RecordsAliasesFileSchema } from '../lib/data-files-records.ts';
import { BodyKeySchema, MotionKindSchema } from './rows.ts';

/** The first vote date an extract keeps and the census counts (organising sessions of December 2022 included). */
export const INTAKE_FROM = '2022-11-01';

/** A failure of the intake command with its log code (`intake.*`). */
export class IntakeError extends Error {
  override readonly name = 'IntakeError';
  readonly code: string;

  constructor(code: string) {
    super(code);
    this.code = code;
  }
}

export const ExtractMetaSchema = z.strictObject({
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
  /** The dump URL of the month. */
  url: z.string().startsWith('https://'),
  last_modified: z.string().max(64).nullable(),
  fetched_at: IsoInstantSchema.nullable(),
  source: z.enum(['fetch', 'restore']),
  from: z.literal(INTAKE_FROM),
  with_text: z.boolean(),
  states: z.array(StateCodeSchema).min(1),
  person_columns: z.array(z.string()).min(1),
  tables: z.record(
    z.string(),
    z.strictObject({
      rows_kept: z.int().min(0),
      original_sha256: z.string().regex(/^[0-9a-f]{64}$/),
    }),
  ),
});
export type ExtractMeta = z.infer<typeof ExtractMetaSchema>;

const Count = z.int().min(0);
const Share = z.number().min(0).max(1).nullable();

export const IntakeChamberSchema = z.strictObject({
  body: BodyKeySchema,
  registered: z.boolean(),
  rule_file: z.boolean(),
  rule_file_version: z.string().nullable(),
  /** The entry's, or 2023-01-01 for an unregistered chamber. */
  window_from: IsoDateSchema,
  newest_vote_date: IsoDateSchema.nullable(),
  vote_events: z.strictObject({
    total: Count,
    before_window: Count,
    in_window: Count,
    with_member_votes: Count,
    tally_only: Count,
    no_counts: Count,
  }),
  /** In the window, kind not committee, with yes and no counts. */
  contest: z.strictObject({ contested: Count, lopsided: Count, unanimous: Count }),
  kinds: z.record(MotionKindSchema, Count),
  contested_unknown: Count,
  unknown_share: Share,
  member_votes: z.strictObject({
    rows: Count,
    linked_ids: Count,
    linked_aliases: Count,
    artefact_rows: Count,
    unlinked_rows: Count,
    link_rate: Share,
    link_rate_with_aliases: Share,
    artefacts_by_word: z.record(z.string(), Count),
  }),
  members: z.strictObject({
    count: Count,
    serving: Count,
    complete_serving: Count,
    more_than_half: z.boolean(),
    with_aliases: z
      .strictObject({
        count: Count,
        serving: Count,
        complete_serving: Count,
        more_than_half: z.boolean(),
      })
      .nullable(),
  }),
  bills: z.strictObject({
    with_contested_floor_vote: Count,
    with_abstract: Count,
    with_dated_version: Count,
  }),
});
export type IntakeChamber = z.infer<typeof IntakeChamberSchema>;

export const IntakeSessionSchema = z.strictObject({
  identifier: z.string(),
  name: z.string().nullable(),
  start_date: IsoDateSchema.nullable(),
  end_date: IsoDateSchema.nullable(),
  bills: Count,
  vote_events: z.record(z.string(), Count),
  with_member_votes: z.record(z.string(), Count),
  gap: z.boolean(),
});
export type IntakeSession = z.infer<typeof IntakeSessionSchema>;

export const IntakeStateSchema = z.strictObject({
  state: StateCodeSchema,
  jurisdiction: z.string(),
  other_org_vote_events: Count,
  first_2023_session_start: IsoDateSchema.nullable(),
  /** A session identifier. */
  session_begun_in_2022_with_2023_votes: z.string().nullable(),
  sessions: z.array(IntakeSessionSchema),
  chambers: z.array(IntakeChamberSchema),
});
export type IntakeState = z.infer<typeof IntakeStateSchema>;

export const IntakeReportSchema = z.strictObject({
  source: z.strictObject({
    transport: z.enum(['fetch', 'restore']),
    month: z.string(),
    url: z.string(),
    last_modified: z.string().nullable(),
    fetched_at: IsoInstantSchema.nullable(),
  }),
  ran_at: IsoInstantSchema,
  from: z.literal(INTAKE_FROM),
  aliases_file: z.boolean(),
  states: z.array(IntakeStateSchema),
});
export type IntakeReport = z.infer<typeof IntakeReportSchema>;

export const ProposedAliasesFileSchema = z.array(
  z.strictObject({
    source_name: z.string().min(1).max(200),
    person: RecordsAliasesFileSchema.element.shape.person,
    evidence: z.string().min(1).max(1000),
  }),
);
export type ProposedAliasesFile = z.infer<typeof ProposedAliasesFileSchema>;
