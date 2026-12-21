import { createHash } from 'node:crypto';
import { IsoInstantSchema, SlugSchema } from '@citizenrun/shared';
import { z } from 'zod';

/** Stage-private candidate receipts. A surviving candidate still needs a matching full edition. */
export const ATTEMPTS_FILE = 'collection_attempts';
export const AttemptSchema = z.strictObject({
  office: SlugSchema,
  field: z.enum(['bodyPage', 'contact']).optional(),
  method: z.enum(['state-directory', 'district-roster', 'roster-page', 'body-page']),
  checked: IsoInstantSchema,
  digest: z.string().regex(/^[0-9a-f]{64}$/u),
  rejected: z.boolean(),
});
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
  field: 'bodyPage' | 'contact',
  value: string,
  url: string,
  checkedAt: string,
): string {
  return createHash('sha256')
    .update(JSON.stringify([office, field, value, url, checkedAt]))
    .digest('hex');
}
