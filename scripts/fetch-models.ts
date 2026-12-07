// Fetches the image classifier files that apps/worker/models/models.json pins and checks each by
// byte count and SHA-256 (D-279):
//   node scripts/fetch-models.ts [--dest <dir>] [--check]
// It imports only node:* modules and uses erasable syntax only, so plain `node` runs it before any
// dependency is installed (the worker image's models stage and the end-to-end image).
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { open, readFile, rename, rm, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const MODEL_HOST = 'huggingface.co';

export type ModelEntry = {
  id: 'primary' | 'second';
  repository: string;
  revision: string;
  path: string;
  file: string;
  bytes: number;
  sha256: string;
  licence: string;
  input: unknown;
  output: unknown;
  facts: unknown;
};

export type ModelManifest = { version: 1; models: readonly ModelEntry[] };

/** A downloaded file whose byte count or SHA-256 differs from the manifest's. */
export class ModelHashMismatchError extends Error {
  override name = 'ModelHashMismatchError';
  readonly file: string;

  constructor(file: string, expected: string, actual: string) {
    super(`model file ${file}: expected SHA-256 ${expected}, got ${actual}`);
    this.file = file;
  }
}

const REPOSITORY = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const REVISION = /^[0-9a-f]{40}$/;
const SHA256 = /^[0-9a-f]{64}$/;
const FILE = /^[a-z0-9][a-z0-9.-]*\.onnx$/;
const LICENCES: Readonly<Record<ModelEntry['id'], string>> = {
  primary: 'MIT',
  second: 'Apache-2.0',
};
const IDS = ['primary', 'second'] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function bad(field: string, index?: number): Error {
  const where = index === undefined ? '' : ` of model ${String(index)}`;
  return new Error(`models.json: ${field}${where} is not valid`);
}

function isPathSafe(path: string): boolean {
  return (
    path.length > 0 &&
    !path.startsWith('/') &&
    !path.includes('..') &&
    !path.includes('\\') &&
    path.endsWith('.onnx')
  );
}

function parseEntry(value: unknown, index: number): ModelEntry {
  if (!isRecord(value)) {
    throw bad('models', index);
  }
  const { id, repository, revision, path, file, bytes, sha256, licence } = value;
  if (id !== 'primary' && id !== 'second') {
    throw bad('id', index);
  }
  if (typeof repository !== 'string' || !REPOSITORY.test(repository) || repository.includes('..')) {
    throw bad('repository', index);
  }
  if (typeof revision !== 'string' || !REVISION.test(revision)) {
    throw bad('revision', index);
  }
  if (typeof path !== 'string' || !isPathSafe(path)) {
    throw bad('path', index);
  }
  if (typeof file !== 'string' || !FILE.test(file)) {
    throw bad('file', index);
  }
  if (typeof bytes !== 'number' || !Number.isSafeInteger(bytes) || bytes <= 0) {
    throw bad('bytes', index);
  }
  if (typeof sha256 !== 'string' || !SHA256.test(sha256)) {
    throw bad('sha256', index);
  }
  if (licence !== LICENCES[id]) {
    throw bad('licence', index);
  }
  return {
    id,
    repository,
    revision,
    path,
    file,
    bytes,
    sha256,
    licence,
    input: value.input,
    output: value.output,
    facts: value.facts,
  };
}

/** Checks shape and patterns; throws Error naming the first bad field. */
export function parseModelManifest(json: unknown): ModelManifest {
  if (!isRecord(json)) {
    throw bad('manifest');
  }
  if (json.version !== 1) {
    throw bad('version');
  }
  const models = json.models;
  if (!Array.isArray(models) || models.length !== IDS.length) {
    throw bad('models');
  }
  const entries = models.map((entry: unknown, index) => parseEntry(entry, index));
  const ids = new Set(entries.map((entry) => entry.id));
  if (!IDS.every((id) => ids.has(id))) {
    throw bad('id');
  }
  const files = new Set(entries.map((entry) => entry.file));
  if (files.size !== entries.length) {
    throw bad('file');
  }
  return { version: 1, models: entries };
}

/** https://huggingface.co/<repository>/resolve/<revision>/<path>, each path segment URI-encoded. */
export function modelUrl(entry: ModelEntry): string {
  const encode = (value: string): string => value.split('/').map(encodeURIComponent).join('/');
  return `https://${MODEL_HOST}/${encode(entry.repository)}/resolve/${entry.revision}/${encode(entry.path)}`;
}

/** The lower-case hex SHA-256 of a file's bytes. */
export async function sha256OfFile(path: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) {
    hash.update(chunk as Buffer);
  }
  return hash.digest('hex');
}

export type FetchModelsOptions = {
  dest: string;
  fetchImpl?: typeof fetch;
  checkOnly?: boolean;
  attempts?: number;
  retryDelayMs?: number;
  log?: (line: string) => void;
};

export type FetchModelsResult = { present: string[]; fetched: string[]; missing: string[] };

const DOWNLOAD_TIMEOUT_MS = 600_000;
const DEFAULT_ATTEMPTS = 3;
const DEFAULT_RETRY_DELAY_MS = 2_000;

/** True when the file exists with the pinned byte count and SHA-256. */
async function isPinned(path: string, entry: ModelEntry): Promise<boolean> {
  try {
    const info = await stat(path);
    if (!info.isFile() || info.size !== entry.bytes) {
      return false;
    }
  } catch {
    return false;
  }
  return (await sha256OfFile(path)) === entry.sha256;
}

function retryable(status: number): boolean {
  return status === 429 || status >= 500;
}

async function wait(ms: number): Promise<void> {
  if (ms > 0) {
    await new Promise((resolveWait) => setTimeout(resolveWait, ms));
  }
}

/** Requests the file, retrying a network error, a 429 or a 5xx; resolves with an ok response. */
async function request(
  entry: ModelEntry,
  fetchImpl: typeof fetch,
  attempts: number,
  retryDelayMs: number,
  log: (line: string) => void,
): Promise<Response> {
  for (let attempt = 1; ; attempt += 1) {
    let response: Response;
    try {
      response = await fetchImpl(modelUrl(entry), {
        redirect: 'follow',
        signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
      });
    } catch (error) {
      if (attempt >= attempts) {
        throw error;
      }
      log(`model ${entry.file} retry ${String(attempt)} after a network error`);
      await wait(retryDelayMs * 2 ** (attempt - 1));
      continue;
    }
    if (response.ok) {
      return response;
    }
    await response.body?.cancel();
    if (!retryable(response.status) || attempt >= attempts) {
      throw new Error(`model download failed: ${entry.file} ${String(response.status)}`);
    }
    log(`model ${entry.file} retry ${String(attempt)} after ${String(response.status)}`);
    await wait(retryDelayMs * 2 ** (attempt - 1));
  }
}

/**
 * Streams one file to `<file>.part` while hashing it, and renames it to `<file>` only when both
 * the byte count and the SHA-256 match. Only these two are trusted, never a response header.
 */
async function download(
  entry: ModelEntry,
  target: string,
  options: Required<Omit<FetchModelsOptions, 'dest' | 'checkOnly'>>,
): Promise<void> {
  const response = await request(
    entry,
    options.fetchImpl,
    options.attempts,
    options.retryDelayMs,
    options.log,
  );
  const part = `${target}.part`;
  const hash = createHash('sha256');
  let written = 0;
  const handle = await open(part, 'w');
  try {
    if (response.body !== null) {
      const chunks: AsyncIterable<Uint8Array> = response.body;
      for await (const chunk of chunks) {
        hash.update(chunk);
        written += chunk.byteLength;
        await handle.write(chunk);
      }
    }
  } catch (error) {
    await handle.close();
    await rm(part, { force: true });
    throw error;
  }
  await handle.close();
  const actual = hash.digest('hex');
  if (written !== entry.bytes || actual !== entry.sha256) {
    await rm(part, { force: true });
    throw new ModelHashMismatchError(entry.file, entry.sha256, actual);
  }
  await rename(part, target);
}

/** Makes sure every file of `<dest>/models.json` is in `dest` with its pinned hash. */
export async function fetchModels(options: FetchModelsOptions): Promise<FetchModelsResult> {
  const manifest = parseModelManifest(
    JSON.parse(await readFile(join(options.dest, 'models.json'), 'utf8')) as unknown,
  );
  const settings = {
    fetchImpl: options.fetchImpl ?? fetch,
    attempts: options.attempts ?? DEFAULT_ATTEMPTS,
    retryDelayMs: options.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS,
    log: options.log ?? ((): void => {}),
  };
  const result: FetchModelsResult = { present: [], fetched: [], missing: [] };
  for (const entry of manifest.models) {
    const target = join(options.dest, entry.file);
    if (await isPinned(target, entry)) {
      result.present.push(entry.file);
      continue;
    }
    if (options.checkOnly === true) {
      result.missing.push(entry.file);
      continue;
    }
    settings.log(`model ${entry.file} downloading ${String(entry.bytes)} bytes`);
    await download(entry, target, settings);
    result.fetched.push(entry.file);
  }
  return result;
}

const USAGE = 'usage: node scripts/fetch-models.ts [--dest <dir>] [--check]';

/** Runs the command line; resolves with the exit code. */
export async function main(argv: readonly string[]): Promise<number> {
  let dest = fileURLToPath(new URL('../apps/worker/models/', import.meta.url));
  let checkOnly = false;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    const next = argv[index + 1];
    if (arg === '--check') {
      checkOnly = true;
    } else if (arg === '--dest' && next !== undefined) {
      dest = resolve(next);
      index += 1;
    } else {
      process.stderr.write(`${USAGE}\n`);
      return 2;
    }
  }
  try {
    const result = await fetchModels({
      dest,
      checkOnly,
      log: (line) => process.stdout.write(`${line}\n`),
    });
    for (const [state, files] of [
      ['present', result.present],
      ['fetched', result.fetched],
      ['missing', result.missing],
    ] as const) {
      for (const file of files) {
        process.stdout.write(`model ${file} ${state}\n`);
      }
    }
    return result.missing.length === 0 ? 0 : 1;
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    return 1;
  }
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
