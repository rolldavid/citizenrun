// The template re-checks of the daily crawl (PIPE-templates, re-grounding on change):
// `pipeline-state/templates/checked/<ST>.json`, written by `templates-reground` and read by stage 3,
// which refreshes a grounded value's `checked_at` from it and lowers a value whose source page
// changed and no longer holds its quote.
import { createHash } from 'node:crypto';
import { Hex64Schema, IsoInstantSchema, SafeUrlSchema, StateCodeSchema } from '@citizenrun/shared';
import { z } from 'zod';
import { BucketKeyError } from '../lib/bucket.ts';
import type { RunContext } from '../lib/runner.ts';
import type { CitedNode } from './cited.ts';
import type { GroundedMark } from './ground.ts';

const STATE = /^[A-Z]{2}$/;

/** `pipeline-state/templates/checked/<ST>.json` (PIPE-bucket-layout). */
export function templateChecksKey(state: string): string {
  if (!STATE.test(state)) {
    throw new BucketKeyError('not a valid state code');
  }
  return `pipeline-state/templates/checked/${state}.json`;
}

/** Lower-case hex SHA-256 of a quote: an entry belongs to the quote it checked, and no other. */
export function quoteSha256(quote: string): string {
  return createHash('sha256').update(quote, 'utf8').digest('hex');
}

/** One cited value's last re-check against the daily crawl's text of its page. */
export const TemplateNodeCheckSchema = z.strictObject({
  source_url: SafeUrlSchema,
  quote_sha256: Hex64Schema,
  checked_at: IsoInstantSchema, // the change's observation, or the unchanged re-check after it
  source_changed: z.boolean(), // the page changed and the quote, grounded before, is not on it
  text_sha256: Hex64Schema.nullable(), // the text checked (cache/text/); null when the page is gone
});
export type TemplateNodeCheck = z.infer<typeof TemplateNodeCheckSchema>;

/** One template page's last re-check by the daily crawl. */
export const TemplatePageCheckSchema = z.strictObject({
  checked_at: IsoInstantSchema,
  unchanged: z.boolean(), // no change event since the run's `--since`
});
export type TemplatePageCheck = z.infer<typeof TemplatePageCheckSchema>;

export const TemplateChecksFileSchema = z.strictObject({
  schema_version: z.literal(1),
  state: StateCodeSchema,
  written_at: IsoInstantSchema,
  pages: z.record(SafeUrlSchema, TemplatePageCheckSchema), // keyed by the source or calendar URL
  nodes: z.record(z.string().min(1).max(300), TemplateNodeCheckSchema), // keyed by the cited node's path
});
export type TemplateChecksFile = z.infer<typeof TemplateChecksFileSchema>;

/** The state's re-check file, or null when there is none or it cannot be read. */
export async function readTemplateChecks(
  ctx: Pick<RunContext, 'bucket'>,
  state: string,
): Promise<TemplateChecksFile | null> {
  const file = await ctx.bucket.readIndexFile(templateChecksKey(state), TemplateChecksFileSchema);
  return file !== null && file.state === state ? file : null;
}

/** The entry of `checks` that belongs to the node at `path`: same page and same quote. */
export function checkOf(
  checks: TemplateChecksFile | null,
  path: string,
  node: CitedNode,
): TemplateNodeCheck | null {
  const entry = checks?.nodes[path];
  if (entry === undefined) {
    return null;
  }
  return entry.source_url === node.source_url && entry.quote_sha256 === quoteSha256(node.quote)
    ? entry
    : null;
}

/**
 * Stage 3's marks with the recorded re-checks applied. A re-check counts only when it is later
 * than the mark's own check (the later of the two times wins): a grounded value takes the re-check
 * time and the text it was checked against; a value whose page changed and no longer holds the
 * quote becomes ungrounded (`not_found`), so its confidence is low (PIPE-confidence). A value
 * itself never changes, and an ungrounded mark is never raised.
 */
export function applyTemplateChecks(
  nodes: readonly { readonly path: string; readonly node: CitedNode }[],
  marks: Readonly<Record<string, GroundedMark>>,
  checks: TemplateChecksFile | null,
): { marks: Record<string, GroundedMark>; refreshed: number; sourceChanged: number } {
  const out: Record<string, GroundedMark> = { ...marks };
  let refreshed = 0;
  let sourceChanged = 0;
  if (checks === null) {
    return { marks: out, refreshed, sourceChanged };
  }
  for (const { path, node } of nodes) {
    const mark = marks[path];
    const entry = checkOf(checks, path, node);
    if (mark === undefined || entry === null) {
      continue;
    }
    if (mark.checked_at !== null && entry.checked_at <= mark.checked_at) {
      continue;
    }
    if (entry.source_changed) {
      out[path] = {
        grounded: false,
        checked_at: entry.checked_at,
        text_sha256: entry.text_sha256,
        reason: 'not_found',
      };
      sourceChanged += 1;
    } else if (mark.grounded) {
      out[path] = {
        ...mark,
        checked_at: entry.checked_at,
        text_sha256: entry.text_sha256 ?? mark.text_sha256,
      };
      refreshed += 1;
    }
  }
  return { marks: out, refreshed, sourceChanged };
}
