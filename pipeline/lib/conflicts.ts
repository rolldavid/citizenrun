// reports/conflicts/<stage id>/<ST>.ndjson.gz: the disagreements of a stage's last run, one row per
// field whose sources disagree (PIPE-confidence `keepSources`, D-944).
import {
  IsoDateSchema,
  IsoInstantSchema,
  PartySchema,
  SafeUrlSchema,
  SourceKeySchema,
  text,
} from '@citizenrun/shared';
import { z } from 'zod';
import { bucketKeys } from './bucket.ts';
import { encodeNdjsonGz, readNdjsonGz } from './ndjson.ts';
import type { RunContext, StageId } from './runner.ts';

/** The civic tables a conflict can belong to. */
export const CONFLICT_TABLES = [
  'jurisdictions',
  'districts',
  'offices',
  'office_powers',
  'elections',
  'filing_tracks',
  'results',
  'people',
  'officeholders',
  'elector_contests',
] as const;

/** A person's source key (a local holder, D-944): never a name. */
const PERSON_SOURCE_KEY = /^(legistar:[a-z0-9][a-z0-9-]{0,62}:[0-9]{1,15}|wikidata:Q[0-9]{1,12})$/;

/** A count or an amount in cents: a non-negative integer string, never a name or free text. */
const ConflictCountSchema = z.string().regex(/^(0|[1-9][0-9]{0,14})$/);

/** A holder date, a party key, a count, an amount or a person source key only: never a person's name or free text. */
const ConflictValueSchema = z
  .string()
  .max(500)
  .refine(
    (value) =>
      IsoDateSchema.safeParse(value).success ||
      PartySchema.safeParse(value).success ||
      ConflictCountSchema.safeParse(value).success ||
      PERSON_SOURCE_KEY.test(value),
    'a conflict value is a date, a party key, a count, an amount or a person source key',
  );

export const ConflictRowSchema = z.strictObject({
  table: z.enum(CONFLICT_TABLES),
  row_key: SourceKeySchema,
  field: z.string().max(80),
  chosen: z.strictObject({
    value: ConflictValueSchema,
    source_url: SafeUrlSchema.nullable(),
    checked_at: IsoInstantSchema,
  }),
  others: z
    .array(
      z.strictObject({
        value: ConflictValueSchema,
        source_url: SafeUrlSchema.nullable(),
        quote: text(2000).nullable(),
        checked_at: IsoInstantSchema,
      }),
    )
    .min(1)
    .max(5),
});
export type ConflictRow = z.infer<typeof ConflictRowSchema>;

/** Every stage that can resolve a two-source field, in the order their files are read. */
const CONFLICT_STAGES = [
  's01-base',
  's02-known',
  's02-coops',
  's03-templates',
  's03-pay',
  's04-expand',
  's05-deadlines',
  's06-extract',
  's07-results',
  's07-money',
  's07-registration',
  's08-filings',
  's09-people',
  's09-local',
  's11-lean',
  's10-derive',
] as const satisfies readonly StageId[];

/** A stage whose conflicts file is read: only these may write one, so no file goes uncounted. */
export type ConflictStage = (typeof CONFLICT_STAGES)[number];

function compareRows(a: ConflictRow, b: ConflictRow): number {
  for (const [left, right] of [
    [a.table, b.table],
    [a.row_key, b.row_key],
    [a.field, b.field],
  ] as const) {
    if (left !== right) {
      return left < right ? -1 : 1;
    }
  }
  return 0;
}

/**
 * Replaces the stage's conflicts file for the state with `rows`, each checked against
 * ConflictRowSchema and sorted by table, row key and field; an empty file when there are none.
 */
export async function writeConflicts(
  ctx: Pick<RunContext, 'bucket'>,
  stage: ConflictStage,
  state: string,
  rows: readonly ConflictRow[],
): Promise<{ key: string; rows: number }> {
  const checked = rows.map((row) => ConflictRowSchema.parse(row)).sort(compareRows);
  const key = bucketKeys.conflictsReport(stage, state);
  await ctx.bucket.putBytes(key, encodeNdjsonGz(checked), 'application/gzip');
  return { key, rows: checked.length };
}

/** Every stage's conflicts of the state, in stage order, each file sorted as written. */
export async function readConflicts(
  ctx: Pick<RunContext, 'bucket'>,
  state: string,
  present?: ReadonlySet<string>,
): Promise<readonly (ConflictRow & { readonly stage: ConflictStage })[]> {
  const out: (ConflictRow & { stage: ConflictStage })[] = [];
  for (const stage of CONFLICT_STAGES) {
    const key = bucketKeys.conflictsReport(stage, state);
    if (present && !present.has(key)) continue;
    const found = await ctx.bucket.getStream(key);
    if (found === null) {
      continue;
    }
    for await (const row of readNdjsonGz(found.body, ConflictRowSchema)) {
      out.push({ ...row, stage });
    }
  }
  return out;
}
