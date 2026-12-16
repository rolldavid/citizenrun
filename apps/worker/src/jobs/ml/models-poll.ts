import { MODEL_MAX_BYTES, expectedModel, newId, validateModel } from '@citizenrun/shared';
import type { ModelRejection } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { JobContext } from '../../context.ts';
import { ObjectTooLargeError, getObjectBytes, listKeys, putObject } from '../../lib/bucket-ops.ts';
import { QUEUE_OPTIONS } from '../../queue-options.ts';
import type { JobDefinition } from '../types.ts';

// J-models.poll: registers the model versions the training workflow uploaded under
// models/<name>/<version>/. A valid version becomes a `candidate` row holding the model JSON; a
// refused one gets a rejected.json marker and one throttled `model_rejected` alert, and no row.
// Nothing here activates a model.

/** Every model version lives under this prefix of the `data` bucket. */
export const MODELS_PREFIX = 'models/';

const NAME = /^[a-z][a-z0-9_]{0,39}$/; // J-models.poll
const VERSION = /^[A-Za-z0-9._-]{1,64}$/; // J-models.poll

const MODEL_FILE = 'model.json';
const METRICS_FILE = 'metrics.json';
const PARITY_FILE = 'parity.json';
const REJECTED_FILE = 'rejected.json';

// The metrics and parity files are read with the model's own cap; a parity file of 200 rows is
// far smaller.
const SIDE_FILE_MAX_BYTES = MODEL_MAX_BYTES;

// One model_rejected email a day per version (J-ops.alert's throttle table).
const MODEL_REJECTED_THROTTLE_SECONDS = 86_400;

/** One `models/<name>/<version>/` folder: its files with their listed sizes. */
type VersionFolder = { name: string; version: string; files: Map<string, number> };

type Decision = { code: ModelRejection } | { code: null; modelJson: string; metricsJson: string };

// The folders of the listing, by `<name>/<version>`, and how many keys fit no folder.
async function listFolders(
  ctx: JobContext,
): Promise<{ folders: VersionFolder[]; ignoredKeys: number }> {
  const byPath = new Map<string, VersionFolder>();
  let ignoredKeys = 0;
  for await (const item of listKeys(ctx.storage.data, MODELS_PREFIX, ctx.signal)) {
    const parts = item.key.split('/');
    const [, name, version, file] = parts;
    if (
      parts.length !== 4 ||
      name === undefined ||
      version === undefined ||
      file === undefined ||
      file === '' ||
      !NAME.test(name) ||
      !VERSION.test(version)
    ) {
      ignoredKeys += 1;
      continue;
    }
    const path = `${name}/${version}`;
    let folder = byPath.get(path);
    if (folder === undefined) {
      folder = { name, version, files: new Map() };
      byPath.set(path, folder);
    }
    folder.files.set(file, item.size);
  }
  return { folders: [...byPath.values()], ignoredKeys };
}

// Ready: the three files are listed and no marker is.
function isReady(folder: VersionFolder): boolean {
  return (
    folder.files.has(MODEL_FILE) &&
    folder.files.has(METRICS_FILE) &&
    folder.files.has(PARITY_FILE) &&
    !folder.files.has(REJECTED_FILE)
  );
}

// Code-unit order of the name, then of the version.
function byNameThenVersion(a: VersionFolder, b: VersionFolder): number {
  if (a.name !== b.name) {
    return a.name < b.name ? -1 : 1;
  }
  if (a.version !== b.version) {
    return a.version < b.version ? -1 : 1;
  }
  return 0;
}

// The `<name>/<version>` paths of the folders that already have a model_versions row.
async function registeredPaths(
  ctx: JobContext,
  folders: readonly VersionFolder[],
): Promise<Set<string>> {
  if (folders.length === 0) {
    return new Set();
  }
  const names = folders.map((folder) => folder.name);
  const versions = folders.map((folder) => folder.version);
  // index: model_versions_name_version_key
  const rows = await ctx.db.execute<{ name: string; version: string }>(
    sql`select name, version from model_versions
        where (name, version) in (
          select * from unnest(${sql.param(names)}::text[], ${sql.param(versions)}::text[])
        )`,
    'objects',
  );
  return new Set(rows.map((row) => `${row.name}/${row.version}`));
}

function folderKey(folder: VersionFolder, file: string): string {
  return `${MODELS_PREFIX}${folder.name}/${folder.version}/${file}`;
}

// The object as UTF-8 text; null when it is longer than `maxBytes`. Any other error throws.
async function readText(
  ctx: JobContext,
  key: string,
  maxBytes: number,
): Promise<string | null> {
  try {
    const bytes = await getObjectBytes(ctx.storage.data, key, maxBytes, ctx.signal);
    return new TextDecoder('utf-8').decode(bytes);
  } catch (error) {
    if (error instanceof ObjectTooLargeError) {
      return null;
    }
    throw error;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// True when the model file and the parity file both name the folder's model and version, so a
// file built for one model is never registered under another model's path.
function namesMatchPath(folder: VersionFolder, modelJson: string, parityJson: string): boolean {
  let model: unknown;
  let parity: unknown;
  try {
    model = JSON.parse(modelJson);
    parity = JSON.parse(parityJson);
  } catch {
    return false;
  }
  if (!isRecord(model) || !isRecord(parity) || !isRecord(parity.model)) {
    return false;
  }
  return (
    model.name === folder.name &&
    model.version === folder.version &&
    parity.model.name === folder.name &&
    parity.model.version === folder.version
  );
}

// Step 2: the name first, then the listed size, then validateModel and the path check.
async function decide(ctx: JobContext, folder: VersionFolder): Promise<Decision> {
  const expected = expectedModel(folder.name);
  if (expected === null) {
    return { code: 'feature_mismatch' };
  }
  if ((folder.files.get(MODEL_FILE) ?? 0) > MODEL_MAX_BYTES) {
    return { code: 'too_large' };
  }
  const modelJson = await readText(ctx, folderKey(folder, MODEL_FILE), MODEL_MAX_BYTES);
  if (modelJson === null) {
    // It grew past the cap after the listing.
    return { code: 'too_large' };
  }
  const metricsJson = await readText(ctx, folderKey(folder, METRICS_FILE), SIDE_FILE_MAX_BYTES);
  const parityJson = await readText(ctx, folderKey(folder, PARITY_FILE), SIDE_FILE_MAX_BYTES);
  // An oversized metrics file is no metrics file; an oversized parity file is no parity file,
  // which validateModel answers with parity_failed in its own order of checks.
  const code = validateModel(modelJson, metricsJson, parityJson ?? '', expected);
  if (code !== null) {
    return { code };
  }
  if (metricsJson === null || parityJson === null) {
    // Not reached: validateModel refuses a missing metrics or parity file.
    return { code: metricsJson === null ? 'missing_metrics' : 'parity_failed' };
  }
  if (!namesMatchPath(folder, modelJson, parityJson)) {
    return { code: 'bad_format' };
  }
  return { code: null, modelJson, metricsJson };
}

// Step 3: one candidate row; a concurrent insert of the same version leaves the first.
async function register(
  ctx: JobContext,
  folder: VersionFolder,
  modelJson: string,
  metricsJson: string,
): Promise<void> {
  await ctx.db.execute(
    sql`insert into model_versions (id, name, version, object_key, model, metrics, status)
        values (${newId()}::uuid, ${folder.name}, ${folder.version},
          ${folderKey(folder, MODEL_FILE)}, ${modelJson}::jsonb, ${metricsJson}::jsonb,
          'candidate')
        on conflict (name, version) do nothing`,
  );
  ctx.log.info('models.registered', { name: folder.name, version: folder.version });
}

// Step 4: the marker first, so a retry after a failed send does not validate again; then the
// alert, whose throttle collapses a repeat.
async function refuse(ctx: JobContext, folder: VersionFolder, code: ModelRejection): Promise<void> {
  const marker = { reason: code, detail: null, at: ctx.now().toISOString() };
  await putObject(
    ctx.storage.data,
    folderKey(folder, REJECTED_FILE),
    new TextEncoder().encode(JSON.stringify(marker)),
    { contentType: 'application/json' },
    ctx.signal,
  );
  await ctx.enqueue(
    'ops.alert',
    {
      kind: 'model_rejected',
      values: { name: folder.name, version: folder.version, reason: code },
    },
    {
      throttle: {
        seconds: MODEL_REJECTED_THROTTLE_SECONDS,
        key: `model_rejected:${folder.name}:${folder.version}`,
      },
    },
  );
  ctx.log.warn('models.rejected', { name: folder.name, version: folder.version, reason: code });
}

/** J-models.poll: validates each ready version in the `data` bucket and registers or refuses it. */
export const modelsPollJob: JobDefinition<'models.poll'> = {
  name: 'models.poll',
  queue: QUEUE_OPTIONS['models.poll'].queue,
  work: QUEUE_OPTIONS['models.poll'].work,
  async handle(_payload, ctx) {
    const { folders, ignoredKeys } = await listFolders(ctx);
    const ready = folders.filter(isReady);
    const known = await registeredPaths(ctx, ready);
    const pending = ready
      .filter((folder) => !known.has(`${folder.name}/${folder.version}`))
      .sort(byNameThenVersion);

    let registered = 0;
    let rejected = 0;
    for (const folder of pending) {
      const decision = await decide(ctx, folder);
      if (decision.code === null) {
        await register(ctx, folder, decision.modelJson, decision.metricsJson);
        registered += 1;
      } else {
        await refuse(ctx, folder, decision.code);
        rejected += 1;
      }
    }
    ctx.log.info('models.poll.done', {
      listed: folders.length,
      registered,
      rejected,
      ignoredKeys,
    });
  },
};
