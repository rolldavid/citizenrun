// Loads the fixture stage outputs (`stage/<ST>/<stage id>/zz-<file>.json`) and the fixture
// given-name aliases into a test bucket, through the runner, so the state run reads them as it
// reads real outputs.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { bucketKeys } from '../../../../lib/bucket.ts';
import { encodeNdjsonGz } from '../../../../lib/ndjson.ts';
import { runStage } from '../../../../lib/runner.ts';
import type { RunContext, StageId, StageModule } from '../../../../lib/runner.ts';
import { FAKE_DIR } from './zz-fake-adapter.ts';

const STAGES: readonly StageId[] = ['s02-known', 's04-expand', 's08-filings', 's09-people'];

/** The published full bundle the fixture aliases sit in. */
export const FAKE_BUNDLE_VERSION = '20260501T000000Z-full';

function rowsOf(path: string): Record<string, unknown>[] {
  return JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>[];
}

/**
 * Writes the fixture outputs of stages 2, 4, 8 and 9 for one state; `skip` leaves stages out. A
 * stage with no fixture folder for the state is not written.
 */
export async function writeFakeStageInputs(
  ctx: RunContext,
  state: 'ZZ' | 'LA' | 'ZX',
  skip: readonly StageId[] = [],
): Promise<void> {
  for (const id of STAGES) {
    if (skip.includes(id)) {
      continue;
    }
    const dir = join(FAKE_DIR, 'stage', state, id);
    if (!existsSync(dir)) {
      continue;
    }
    const files = readdirSync(dir)
      .filter((name) => name.startsWith('zz-') && name.endsWith('.json'))
      .sort()
      .map((name) => ({
        name: name.slice('zz-'.length, -'.json'.length),
        rows: rowsOf(join(dir, name)),
      }));
    const module: StageModule = {
      id,
      milestone: 16,
      blockingChecks: [],
      states: () => Promise.resolve([state]),
      async run(_ctx, _state, opts) {
        const written = [];
        for (const file of files) {
          written.push(await opts.out.writeRows(file.name, file.rows));
        }
        return { files: written, checks: [], datasets: {} };
      },
    };
    const result = await runStage(module, ctx, [state], { dryRun: false });
    if (result.exitCode !== 0) {
      throw new Error(`the fixture stage ${id} of ${state} was not written`);
    }
  }
}

/** Publishes the fixture aliases as a full bundle's `given_name_aliases` file and its pointer. */
export async function writeFakeNicknames(ctx: RunContext): Promise<void> {
  await ctx.bucket.putBytes(
    bucketKeys.bundleFile(FAKE_BUNDLE_VERSION, 'given_name_aliases.ndjson.gz'),
    encodeNdjsonGz(rowsOf(join(FAKE_DIR, 'zz-given-name-aliases.json'))),
    'application/gzip',
  );
  await ctx.bucket.putBytes(
    bucketKeys.pointer('full'),
    Buffer.from(
      JSON.stringify({
        kind: 'full',
        version: FAKE_BUNDLE_VERSION,
        manifest: `bundles/${FAKE_BUNDLE_VERSION}/manifest.json`,
        published_at: '2026-05-01T00:00:00.000Z',
      }),
    ),
    'application/json',
  );
}
