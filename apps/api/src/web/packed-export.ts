import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { extname, join, relative, resolve, sep } from 'node:path';
import { promisify } from 'node:util';
import { brotliCompress, constants as zlibConstants, gzip } from 'node:zlib';
import { z } from 'zod';

// The compressed copies of the web export, made once when the image is built and read as one file at
// each start (E-WEB-04). They lie beside the server's bundle, outside the export, so no address of the
// site names them. The list says which files the export holds: a server that must have the whole
// export compares the two before it takes requests.

const GZIP_LEVEL = 9; // E-WEB-04
const BROTLI_QUALITY = 9; // E-WEB-04
const COMPRESSED_EXTENSIONS: ReadonlySet<string> = new Set([
  '.js',
  '.css',
  '.json',
  '.svg',
  '.wasm',
]);
const INDEX_PATH = '/index.html';
const LIST_FILE = 'list.json';
const COPIES_FILE = 'copies.bin';
// A chunk's address as the page and the chunks write it.
const CHUNK_REFERENCE = /["'](\/_expo\/static\/[^"'\s\\]+\.(?:js|css))["']/g;

const gzipAsync = promisify(gzip);
const brotliAsync = promisify(brotliCompress);

/** The two compressed copies of one file. */
export type Copies = { gzip: Uint8Array<ArrayBuffer>; br: Uint8Array<ArrayBuffer> };

export type PackProblem =
  | 'pack_missing' // there is no list, or it cannot be read
  | 'pack_damaged' // the copies are not the ones the list was written for
  | 'file_missing' // the export lacks a file of the list
  | 'file_changed'; // a file of the export is another one than the list's

const PlaceSchema = z.tuple([z.int().min(0), z.int().min(1)]);
const ListSchema = z.object({
  version: z.literal(1),
  copies: z.object({ bytes: z.int().min(0), sha256: z.string() }),
  files: z
    .array(
      z.object({
        path: z.string().startsWith('/'),
        bytes: z.int().min(0),
        sha256: z.string(),
        gzip: PlaceSchema.optional(),
        br: PlaceSchema.optional(),
      }),
    )
    .min(1),
});
type List = z.infer<typeof ListSchema>;

/** The export lacks a file that its page or one of its chunks asks for. */
export class ExportIncompleteError extends Error {
  override readonly name = 'ExportIncompleteError';
  readonly missing: readonly string[];

  constructor(missing: readonly string[]) {
    super(`The web export lacks ${missing.join(', ')}`);
    this.missing = missing;
  }
}

function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/** The URL path of every regular file under the export, sorted. */
export async function exportPaths(root: string): Promise<string[]> {
  const entries = await readdir(root, { recursive: true, withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => `/${relative(root, join(entry.parentPath, entry.name)).split(sep).join('/')}`)
    .sort();
}

/** Whether the server holds compressed copies of a file (E-WEB-04): never of the shell template. */
export function isCompressedPath(urlPath: string): boolean {
  return urlPath !== INDEX_PATH && COMPRESSED_EXTENSIONS.has(extname(urlPath).toLowerCase());
}

/** The gzip and Brotli copies of one file's bytes. */
export async function compressBytes(bytes: Uint8Array): Promise<Copies> {
  const [gzipped, brotli] = await Promise.all([
    gzipAsync(bytes, { level: GZIP_LEVEL }),
    brotliAsync(bytes, { params: { [zlibConstants.BROTLI_PARAM_QUALITY]: BROTLI_QUALITY } }),
  ]);
  return { gzip: new Uint8Array(gzipped), br: new Uint8Array(brotli) };
}

/**
 * The same with the smallest Brotli copy there is. It takes many times as long, which the image build
 * has and a start does not. The highest quality is not the smallest for every file, so both are made.
 */
export async function compressSmallest(bytes: Uint8Array): Promise<Copies> {
  const [copies, strongest] = await Promise.all([
    compressBytes(bytes),
    brotliAsync(bytes, {
      params: { [zlibConstants.BROTLI_PARAM_QUALITY]: zlibConstants.BROTLI_MAX_QUALITY },
    }),
  ]);
  return strongest.byteLength < copies.br.byteLength
    ? { gzip: copies.gzip, br: new Uint8Array(strongest) }
    : copies;
}

/**
 * Writes the list and the copies of the export at `root` into `packDir`, replacing what was there.
 * Rejects with `ExportIncompleteError` when the page or a chunk asks for a chunk that is not there.
 */
export async function packExport(root: string, packDir: string): Promise<{ files: number }> {
  const paths = await exportPaths(root);
  const known = new Set(paths);
  const missing = new Set<string>(known.has(INDEX_PATH) ? [] : [INDEX_PATH]);
  const files: List['files'] = [];
  const parts: Uint8Array[] = [];
  let end = 0;
  const place = (part: Uint8Array): [number, number] => {
    const at = end;
    parts.push(part);
    end += part.byteLength;
    return [at, part.byteLength];
  };
  for (const path of paths) {
    const bytes = await readFile(join(root, `.${path}`));
    if (path === INDEX_PATH || path.endsWith('.js')) {
      for (const [, reference = ''] of bytes.toString('utf8').matchAll(CHUNK_REFERENCE)) {
        if (!known.has(reference)) {
          missing.add(reference);
        }
      }
    }
    const copies = isCompressedPath(path) ? await compressSmallest(bytes) : null;
    files.push({
      path,
      bytes: bytes.byteLength,
      sha256: sha256(bytes),
      ...(copies === null ? {} : { gzip: place(copies.gzip), br: place(copies.br) }),
    });
  }
  if (missing.size > 0) {
    throw new ExportIncompleteError([...missing].sort());
  }
  const all = Buffer.concat(parts, end);
  const list: List = { version: 1, copies: { bytes: end, sha256: sha256(all) }, files };
  await rm(packDir, { recursive: true, force: true });
  await mkdir(packDir, { recursive: true });
  await writeFile(join(packDir, COPIES_FILE), all);
  await writeFile(join(packDir, LIST_FILE), `${JSON.stringify(list)}\n`);
  return { files: files.length };
}

async function readList(packDir: string): Promise<List | null> {
  try {
    const parsed = ListSchema.safeParse(
      JSON.parse(await readFile(join(packDir, LIST_FILE), 'utf8')),
    );
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

// Every file of the list must be there with its size; with `everyByte`, and always for the page,
// with its checksum too.
async function fileProblem(
  root: string,
  file: List['files'][number],
  everyByte: boolean,
): Promise<PackProblem | null> {
  const path = resolve(root, `.${file.path}`);
  try {
    const found = await stat(path);
    if (!found.isFile()) {
      return 'file_missing';
    }
    if (found.size !== file.bytes) {
      return 'file_changed';
    }
    return (everyByte || file.path === INDEX_PATH) && sha256(await readFile(path)) !== file.sha256
      ? 'file_changed'
      : null;
  } catch {
    return 'file_missing';
  }
}

/**
 * The copies written for the export at `root`, by URL path, or the first thing that is wrong with
 * them or with the export. The copies are checked by their checksum and every file of the export by
 * its size, or with `everyByte` by its checksum too, as the image build does.
 */
export async function readPackedExport(
  root: string,
  packDir: string,
  options: { everyByte?: boolean } = {},
): Promise<
  | { ok: true; copies: ReadonlyMap<string, Copies> }
  | { ok: false; problem: PackProblem; file: string | null }
> {
  const list = await readList(packDir);
  if (list === null) {
    return { ok: false, problem: 'pack_missing', file: null };
  }
  let all: Buffer<ArrayBuffer>;
  try {
    all = await readFile(join(packDir, COPIES_FILE));
  } catch {
    return { ok: false, problem: 'pack_missing', file: null };
  }
  if (all.byteLength !== list.copies.bytes || sha256(all) !== list.copies.sha256) {
    return { ok: false, problem: 'pack_damaged', file: null };
  }
  const problems = await Promise.all(
    list.files.map(async (file) => ({
      file: file.path,
      problem: await fileProblem(root, file, options.everyByte === true),
    })),
  );
  const wrong = problems.find((entry) => entry.problem !== null);
  if (wrong !== undefined && wrong.problem !== null) {
    return { ok: false, problem: wrong.problem, file: wrong.file };
  }
  const part = ([at, length]: readonly [number, number]): Uint8Array<ArrayBuffer> =>
    new Uint8Array(all.buffer, all.byteOffset + at, length);
  const copies = new Map<string, Copies>();
  for (const { path, gzip: gzipAt, br } of list.files) {
    if (gzipAt !== undefined && br !== undefined) {
      copies.set(path, { gzip: part(gzipAt), br: part(br) });
    }
  }
  return { ok: true, copies };
}
