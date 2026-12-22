import { createHash } from 'node:crypto';
import { IsoInstantSchema, SlugSchema } from '@citizenrun/shared';
import { z } from 'zod';

/** Stage-private candidate receipts. A surviving candidate still needs a matching full edition. */
export const ATTEMPTS_FILE = 'collection_attempts';

export const AttemptFieldSchema = z.enum([
  'bodyPage',
  'contact',
  'pay',
  'filing',
  'result',
  'votes',
  'powers',
]);
export type AttemptField = z.infer<typeof AttemptFieldSchema>;

export const AttemptMethodSchema = z.enum([
  'state-directory',
  'district-roster',
  'roster-page',
  'body-page',
  'pay-schedule',
  'statute',
  'candidate-guide',
  'filing-notice',
  'certified-results',
  'roll-call',
  'finance-report',
]);
export type AttemptMethod = z.infer<typeof AttemptMethodSchema>;

export const AttemptOutcomeSchema = z.enum(['verified', 'rejected', 'zero_yield']);
export type AttemptOutcome = z.infer<typeof AttemptOutcomeSchema>;

export const AttemptSchema = z
  .strictObject({
    office: SlugSchema,
    field: AttemptFieldSchema.optional(),
    method: AttemptMethodSchema,
    checked: IsoInstantSchema,
    digest: z.string().regex(/^[0-9a-f]{64}$/u),
    rejected: z.boolean(),
    /** Optional explicit outcome; when omitted, `rejected ? 'rejected' : 'verified'` applies. */
    outcome: AttemptOutcomeSchema.optional(),
    /** Optional measured cost in comparable units across methods; defaults to 0. */
    cost: z.number().min(0).optional(),
  })
  .refine(
    (r) => r.outcome === undefined || (r.outcome === 'rejected') === r.rejected,
    'Attempt outcome must agree with rejected flag',
  );
export type Attempt = z.infer<typeof AttemptSchema>;

/** Keep the exact time and first proof URL in the match, without storing the name key or URL. */
export function evidenceDigest(
  office: string,
  personKey: string,
  url: string,
  checkedAt: string,
): string {
  return createHash('sha256')
    .update(JSON.stringify([office, personKey, url, checkedAt]))
    .digest('hex');
}

/** A link's target can differ from the page that proves it. Bind both to the exact field. */
export function fieldDigest(
  office: string,
  field: AttemptField,
  value: string,
  url: string,
  checkedAt: string,
): string {
  return createHash('sha256')
    .update(JSON.stringify([office, field, value, url, checkedAt]))
    .digest('hex');
}

/** Deterministic digest for a zero-yield attempt so daily learning demotes non-yielding methods. */
export function zeroYieldDigest(
  office: string,
  method: AttemptMethod,
  field: AttemptField | 'sourcedRoster',
  checkedAt: string,
): string {
  return createHash('sha256')
    .update(JSON.stringify(['zero_yield', office, method, field, checkedAt]))
    .digest('hex');
}
