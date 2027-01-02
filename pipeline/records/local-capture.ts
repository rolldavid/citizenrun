// One saved case of a local client's action table (DATA-records-motion-rules; D-584 item 8): the
// source replies of one event item, each fetched through PIPE-fetch as `api` class and stored
// unchanged with its sidecar under `data/records/motion-rules/__fixtures__/legistar_<client>/`,
// named by the roll-call key with `:` as `_`. Nothing here reads, vets or stages what it saves:
// whoever stages a case reads every file of it first (D-411).
import { existsSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { RunContext } from '../lib/runner.ts';
import type { LocalSource } from '../sources/legistar-model.ts';
import { captureRecordFixture } from '../testing/records-capture.ts';
import { sidecarPath } from '../testing/saved-sample.ts';
import { localFixturesFolder } from './local-fixtures.ts';
import { ClientSlugSchema, RollCallKeySchema } from './rows.ts';

export type CaseSuffix = 'items' | 'votes' | 'event' | 'meeting' | 'rows' | 'matter' | 'bill';

/** The replies each source's case is made of. */
const SOURCE_SUFFIXES: Readonly<Record<LocalSource, readonly CaseSuffix[]>> = Object.freeze({
  legistar: ['items', 'votes', 'event'],
  civicclerk: ['meeting'],
  socrata: ['rows'],
  'chicago-elms': ['matter'],
  'montgomery-md-votes': ['bill'],
  // A minutes body has no action table, so no case of its replies is saved.
  minutes: [],
});

export type LocalCaseRequest = {
  readonly repoRoot: string;
  readonly client: string;
  readonly source: LocalSource;
  readonly rollCallKey: string;
  readonly requests: readonly { readonly url: string; readonly suffix: CaseSuffix }[];
};

/** A case request that names no case of the client: nothing is fetched or written. */
export class LocalCaseError extends Error {
  override readonly name = 'LocalCaseError';
}

/** `data/records/motion-rules/__fixtures__/legistar_<client>`, repository-relative with `/`. */
export function localCaseFolder(client: string): string {
  return ['data', 'records', 'motion-rules', '__fixtures__', localFixturesFolder(client)].join('/');
}

function checked(req: LocalCaseRequest): string {
  if (!ClientSlugSchema.safeParse(req.client).success) {
    throw new LocalCaseError('a case needs a client slug');
  }
  if (
    !RollCallKeySchema.safeParse(req.rollCallKey).success ||
    !req.rollCallKey.startsWith(`legistar:${req.client}:`)
  ) {
    throw new LocalCaseError("a case is named by a roll-call key of the client's body");
  }
  const allowed = SOURCE_SUFFIXES[req.source];
  const seen = new Set<CaseSuffix>();
  for (const { suffix } of req.requests) {
    if (!allowed.includes(suffix) || seen.has(suffix)) {
      throw new LocalCaseError(`a ${req.source} case holds each of ${allowed.join(', ')} once`);
    }
    seen.add(suffix);
  }
  return req.rollCallKey.replaceAll(':', '_');
}

/**
 * Saves one case: each request fetched by `captureRecordFixture` (class `api`) into
 * `<repoRoot>/data/records/motion-rules/__fixtures__/legistar_<client>/<name>.<suffix>.json` with
 * its sidecar, `<name>` the roll-call key with `:` as `_`. A file that exists (or whose sidecar
 * does) is never overwritten and is passed over. Returns the paths written, repository-relative,
 * each saved file followed by its sidecar, in request order. When a request is not saved the
 * case's files written by this call are removed and the error is thrown, so a returned list is
 * always exactly what was written.
 */
export async function saveLocalCase(ctx: RunContext, req: LocalCaseRequest): Promise<string[]> {
  const stem = checked(req);
  const folder = localCaseFolder(req.client);
  const absolute = (rel: string): string => join(req.repoRoot, ...rel.split('/'));
  const written: string[] = [];
  let current: string | null = null;
  try {
    for (const { url, suffix } of req.requests) {
      const rel = `${folder}/${stem}.${suffix}.json`;
      const dest = absolute(rel);
      if (existsSync(dest) || existsSync(sidecarPath(dest))) continue;
      current = rel;
      await captureRecordFixture(ctx, { url, class: 'api', dest });
      written.push(rel, `${rel}.meta.json`);
      current = null;
    }
  } catch (error) {
    const partial = current === null ? [] : [current, `${current}.meta.json`];
    await Promise.all([...written, ...partial].map((rel) => rm(absolute(rel), { force: true })));
    throw error;
  }
  return written;
}
