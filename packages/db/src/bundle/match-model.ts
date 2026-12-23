import { MATCHER_MODEL_NAME, parseFilingMatcher } from '@citizenrun/shared';
import type { LinearModelFile } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { Db, Tx } from '../client.ts';

// L-matcher-model: the registered filing matcher the filings match decides with. Only the active
// row is read, and nothing is kept between calls.

export type ActiveMatcher =
  | { readonly status: 'none' }
  | { readonly status: 'active'; readonly version: string; readonly model: LinearModelFile }
  | {
      readonly status: 'unusable';
      readonly version: string;
      readonly reason: 'model_missing' | 'bad_model';
    };

/** The active filing_matcher row parsed as linear-v1; none when no row is active (L-matcher-model). */
export async function readActiveMatcher(db: Db | Tx): Promise<ActiveMatcher> {
  // index: model_versions_one_active
  const [row] = await db.execute<{ version: string; model: unknown }>(
    sql`select version, model from model_versions
        where name = ${MATCHER_MODEL_NAME} and status = 'active'`,
    'objects',
  );
  if (row === undefined) {
    return { status: 'none' };
  }
  if (row.model === null) {
    return { status: 'unusable', version: row.version, reason: 'model_missing' };
  }
  const model = parseFilingMatcher(row.model);
  return model === null
    ? { status: 'unusable', version: row.version, reason: 'bad_model' }
    : { status: 'active', version: row.version, model };
}
