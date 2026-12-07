// Fixtures of the owner-saves tests: items of the data file's form and a run context over a bucket.
import { createLogger } from '@citizenrun/shared';
import type { Logger } from '@citizenrun/shared';
import type { PipelineEnv } from '../../env.ts';
import type { DataBucket } from '../../lib/bucket.ts';
import { OwnerSaveItemSchema } from '../../lib/data-files-owner-saves.ts';
import type { OwnerSaveItem } from '../../lib/data-files-owner-saves.ts';
import { NO_FETCHER, createRunContext } from '../../lib/runner.ts';
import type { RunContext } from '../../lib/runner.ts';

export const FIXTURE_ENV: PipelineEnv = Object.freeze({
  DATA_BUCKET: 'fixture',
  DATA_ENDPOINT: 'http://localhost:8333',
  DATA_REGION: 'us-east-1',
  DATA_ACCESS_KEY_ID: 'fixture',
  DATA_SECRET_ACCESS_KEY: 'fixture',
  S3_FORCE_PATH_STYLE: true,
  LOG_LEVEL: 'error',
  PIPELINE_RUN_ID: null,
  FEC_API_KEY: null,
  PIPELINE_SCRATCH_URL: null,
  ANTHROPIC_API_KEY: null,
  AI_BUDGET_USD: null,
  AI_LABELS_BUDGET_USD: null,
  isCi: false,
});

export const FIXTURE_NOW = new Date('2026-12-07T10:43:00.000Z');

/** A run context over `bucket` at FIXTURE_NOW, with a quiet logger unless one is given. */
export function fixtureContext(
  bucket: DataBucket,
  opts: { now?: Date; log?: Logger } = {},
): RunContext {
  return createRunContext({
    env: FIXTURE_ENV,
    now: opts.now ?? FIXTURE_NOW,
    bucket,
    fetcher: NO_FETCHER,
    log: opts.log ?? createLogger({ service: 'pipeline', level: 'error', sink: () => undefined }),
  });
}

/** An item of the data file's form; every field not given is the plainest value. */
export function fixtureItem(
  fields: Partial<Record<keyof OwnerSaveItem, unknown>> & { id: string; state: string },
): OwnerSaveItem {
  return OwnerSaveItemSchema.parse({
    title: 'Fixture item',
    url: 'https://www.example.gov/fixture',
    folder: fields.state.toLowerCase(),
    save_as: `${fields.id}.pdf`,
    also_named: [],
    name_pattern: null,
    seed: { kind: 'none' },
    consumer: null,
    closed: false,
    ...fields,
  });
}
