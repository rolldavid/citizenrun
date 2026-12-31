import {
  appendFileSync,
  cpSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  truncateSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { brotliDecompressSync, gunzipSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { hostedExportProblem } from './assets.ts';
import {
  ExportIncompleteError,
  compressBytes,
  exportPaths,
  isCompressedPath,
  packExport,
  readPackedExport,
} from './packed-export.ts';

const FIXTURE_DIR = join(import.meta.dirname, '__fixtures__/dist');
const API_DOCKERFILE = join(import.meta.dirname, '../../../../docker/api.Dockerfile');
const CHUNK = '/_expo/static/js/web/entry-0123456789abcdef.js';

let dir = '';
let root = '';
let pack = '';

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'packed-export-'));
  root = join(dir, 'dist');
  pack = join(dir, 'pack');
  cpSync(FIXTURE_DIR, root, { recursive: true });
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

async function problemOf(options?: { everyByte?: boolean }): Promise<string> {
  const read = await readPackedExport(root, pack, options);
  return read.ok ? 'none' : `${read.problem} ${read.file ?? ''}`.trimEnd();
}

describe('the packed copies of the export', () => {
  it('hold the bytes of every file, and are never larger than those the start would make', async () => {
    await packExport(root, pack);
    const read = await readPackedExport(root, pack);
    if (!read.ok) {
      throw new Error(read.problem);
    }
    const expected = (await exportPaths(root)).filter(isCompressedPath);
    expect([...read.copies.keys()].sort()).toEqual(expected);
    expect(expected).toContain(CHUNK);
    expect(expected).not.toContain('/index.html');
    for (const [path, copies] of read.copies) {
      const bytes = readFileSync(join(root, path));
      expect(gunzipSync(copies.gzip).equals(bytes), path).toBe(true);
      expect(brotliDecompressSync(copies.br).equals(bytes), path).toBe(true);
      const atStart = await compressBytes(bytes);
      expect(copies.gzip, path).toEqual(atStart.gzip);
      expect(copies.br.byteLength, path).toBeLessThanOrEqual(atStart.br.byteLength);
    }
  });

  it('are smaller than those of a start where the file is code', async () => {
    writeFileSync(join(root, CHUNK), readFileSync(join(import.meta.dirname, 'catch-all.ts')));
    await packExport(root, pack);
    const read = await readPackedExport(root, pack);
    const atStart = await compressBytes(readFileSync(join(root, CHUNK)));
    expect(read.ok ? read.copies.get(CHUNK)?.br.byteLength : null).toBeLessThan(
      0.97 * atStart.br.byteLength,
    );
  });

  it('list every file of the export', async () => {
    const { files } = await packExport(root, pack);
    expect(files).toBe((await exportPaths(root)).length);
    expect(await problemOf({ everyByte: true })).toBe('none');
  });

  it('replace the ones written before', async () => {
    await packExport(root, pack);
    writeFileSync(join(root, CHUNK), 'export const other = 1;\n');
    expect(await problemOf()).toBe(`file_changed ${CHUNK}`);
    await packExport(root, pack);
    expect(await problemOf()).toBe('none');
  });

  it('are refused when nothing was packed or the list cannot be read', async () => {
    expect(await problemOf()).toBe('pack_missing');
    await packExport(root, pack);
    writeFileSync(join(pack, 'list.json'), '{"version":1}');
    expect(await problemOf()).toBe('pack_missing');
    writeFileSync(join(pack, 'list.json'), 'not a list');
    expect(await problemOf()).toBe('pack_missing');
  });

  it('are refused when they are not the ones the list was written for', async () => {
    await packExport(root, pack);
    const file = join(pack, 'copies.bin');
    const bytes = readFileSync(file);
    bytes.writeUInt8(bytes.readUInt8(0) ^ 1, 0);
    writeFileSync(file, bytes);
    expect(await problemOf()).toBe('pack_damaged');
    truncateSync(file, 10);
    expect(await problemOf()).toBe('pack_damaged');
    rmSync(file);
    expect(await problemOf()).toBe('pack_missing');
  });

  it('are refused when the export lacks a file, compressed or not', async () => {
    for (const path of [CHUNK, '/favicon.ico', '/index.html']) {
      await packExport(root, pack);
      const bytes = readFileSync(join(root, path));
      rmSync(join(root, path));
      expect(await problemOf()).toBe(`file_missing ${path}`);
      writeFileSync(join(root, path), bytes);
    }
  });

  it('are refused when a file of the export is another one', async () => {
    await packExport(root, pack);
    appendFileSync(join(root, CHUNK), ' ');
    expect(await problemOf()).toBe(`file_changed ${CHUNK}`);
  });

  it('a page of the same length with other text is found at the start, a chunk by the image build', async () => {
    await packExport(root, pack);
    const page = readFileSync(join(root, 'index.html'));
    writeFileSync(join(root, 'index.html'), Buffer.from(page).fill('x', 0, 1));
    expect(await problemOf()).toBe('file_changed /index.html');
    writeFileSync(join(root, 'index.html'), page);
    const chunk = readFileSync(join(root, CHUNK));
    writeFileSync(join(root, CHUNK), Buffer.from(chunk).fill('x', 0, 1));
    expect(await problemOf({ everyByte: true })).toBe(`file_changed ${CHUNK}`);
  });
});

describe('an export that is not whole', () => {
  it('is not packed when a chunk asks for one that is not there', async () => {
    const other = '/_expo/static/js/web/profile-fedcba9876543210.js';
    writeFileSync(join(root, CHUNK), `load(${JSON.stringify([CHUNK, other])});\n`);
    const refused: unknown = await packExport(root, pack).catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(ExportIncompleteError);
    expect(refused instanceof ExportIncompleteError ? refused.missing : null).toEqual([other]);
    expect(await problemOf()).toBe('pack_missing');
    writeFileSync(join(root, other), 'export {};\n');
    await expect(packExport(root, pack)).resolves.toBeDefined();
  });

  it('is not packed when the page asks for a chunk that is not there', async () => {
    rmSync(join(root, CHUNK));
    await expect(packExport(root, pack)).rejects.toThrow(CHUNK);
  });

  it('is not packed without its page', async () => {
    rmSync(join(root, 'index.html'));
    await expect(packExport(root, pack)).rejects.toThrow('/index.html');
  });
});

describe('the image', () => {
  it('the image of the API packs the web export after both builds', () => {
    const text = readFileSync(API_DOCKERFILE, 'utf8');
    const at = ['pnpm build:web', 'pnpm build:api', '@citizenrun/api run pack:web'].map((step) =>
      text.indexOf(step),
    );
    expect(at).not.toContain(-1);
    expect(at).toEqual([...at].sort((a, b) => a - b));
    // The copies lie in the bundle's folder, which the runtime stage takes whole.
    expect(text.indexOf('/app/apps/api/dist ./apps/api/dist')).toBeGreaterThan(at[2] ?? 0);
  });
});

describe('hostedExportProblem', () => {
  const assets = (packProblem: 'pack_missing' | 'file_missing' | null) => ({
    shell: { parts: [], scriptHashes: [] } as never,
    shellAt: undefined as never,
    preloadsAt: undefined as never,
    csp: { header: '', value: '' } as never,
    root: '/none',
    compressed: new Map(),
    packProblem,
    otherWaysIn: 0 as const,
  });

  it('a deployed service needs the whole export', () => {
    for (const appEnv of ['staging', 'production'] as const) {
      expect(hostedExportProblem(appEnv, null)).toBe('export_missing');
      expect(hostedExportProblem(appEnv, assets('pack_missing'))).toBe('pack_missing');
      expect(hostedExportProblem(appEnv, assets('file_missing'))).toBe('file_missing');
      expect(hostedExportProblem(appEnv, assets(null))).toBeNull();
    }
  });

  it('a local API runs without one', () => {
    for (const appEnv of ['local', 'ci'] as const) {
      expect(hostedExportProblem(appEnv, null)).toBeNull();
      expect(hostedExportProblem(appEnv, assets('file_missing'))).toBeNull();
    }
  });
});
