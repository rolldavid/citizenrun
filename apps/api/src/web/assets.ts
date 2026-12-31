import { readFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { PROTECTED_CORE_URL_BASE } from '@citizenrun/shared';
import { buildShellCsp, cspInputs, shellCspHeaderName } from '../config/csp.ts';
import type { Deps } from '../deps.ts';
import type { ApiEnv } from '../env.ts';
import { compressBytes, exportPaths, isCompressedPath, readPackedExport } from './packed-export.ts';
import type { Copies, PackProblem } from './packed-export.ts';
import { joinedListOf, joinedPageAt, scriptPreloads, withJoinedScript } from './joined-scripts.ts';
import { parseShellTemplate } from './shell.ts';
import type { ShellTemplate } from './shell.ts';

/** One file of the export held compressed in memory (E-WEB-04). */
export type CompressedFile = {
  contentType: string;
  cacheControl: string;
  gzip: Uint8Array<ArrayBuffer>;
  br: Uint8Array<ArrayBuffer>;
};

/** The web export as the API serves it, read once per dependencies object (D-163). */
export type WebAssets = {
  shell: ShellTemplate;
  /** The shell of a page: with the joined file of its own code, where the export has one. */
  shellAt: (path: string, query?: URLSearchParams) => ShellTemplate;
  /** The links that fetch a page's own code beside the app's; '' where it has no joined file. */
  preloadsAt: (path: string, query?: URLSearchParams) => string;
  /** How many ways to sign in the build offers beside email: the form keeps their place. */
  otherWaysIn: 0 | 1 | 2;
  csp: { header: string; value: string };
  root: string;
  compressed: ReadonlyMap<string, CompressedFile>;
  /** Null when the export is whole and its copies are the image's; else why they were made here. */
  packProblem: PackProblem | null;
};

/** The cache header of an immutable file: one under `_expo/static/`, `fonts/` or the folder of the protected core, or a hashed name. */
export const IMMUTABLE_CACHE_CONTROL = 'public, max-age=31536000, immutable'; // E-WEB-04
/** The cache header of every other file of the export. */
export const HOUR_CACHE_CONTROL = 'public, max-age=3600'; // E-WEB-04

const IMMUTABLE_PREFIXES: readonly string[] = [
  '/_expo/static/',
  '/fonts/',
  `${PROTECTED_CORE_URL_BASE}/`,
];
// A content hash: 8 or more hex characters between `.` or `-` and the extension (E-WEB-04).
const CONTENT_HASH_NAME = /[.-][0-9a-fA-F]{8,}\.[A-Za-z0-9]+$/;
const INDEX_FILE = 'index.html';
// The extensions held compressed in memory, with the Content-Type each is served with.
const COMPRESSED_TYPES: Readonly<Record<string, string>> = {
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml; charset=utf-8',
  '.wasm': 'application/wasm',
};

/** The `Cache-Control` of a file of the export, by its URL path (E-WEB-04). */
export function cacheControlFor(urlPath: string): string {
  if (IMMUTABLE_PREFIXES.some((prefix) => urlPath.startsWith(prefix))) {
    return IMMUTABLE_CACHE_CONTROL;
  }
  const name = urlPath.slice(urlPath.lastIndexOf('/') + 1);
  return CONTENT_HASH_NAME.test(name) ? IMMUTABLE_CACHE_CONTROL : HOUR_CACHE_CONTROL;
}

function isMissing(error: unknown): boolean {
  return (
    error instanceof Error &&
    'code' in error &&
    (error.code === 'ENOENT' || error.code === 'ENOTDIR')
  );
}

function served(urlPath: string, copies: Copies): CompressedFile {
  return {
    contentType: COMPRESSED_TYPES[extname(urlPath).toLowerCase()] ?? 'application/octet-stream',
    cacheControl: cacheControlFor(urlPath),
    ...copies,
  };
}

// Every regular .js, .css, .json, .svg and .wasm file under the export, compressed here and now.
async function compressExport(root: string): Promise<ReadonlyMap<string, Copies>> {
  const compressed = new Map<string, Copies>();
  for (const urlPath of await exportPaths(root)) {
    if (isCompressedPath(urlPath)) {
      compressed.set(urlPath, await compressBytes(await readFile(join(root, `.${urlPath}`))));
    }
  }
  return compressed;
}

async function loadWebAssets(
  deps: Pick<Deps, 'env' | 'logger'>,
  packDir: string | null,
): Promise<WebAssets | null> {
  const root = deps.env.WEB_DIST_DIR;
  let indexHtml: string;
  try {
    indexHtml = await readFile(join(root, INDEX_FILE), 'utf8');
  } catch (error) {
    if (isMissing(error)) {
      // Local development serves the web from the Expo dev server, so the API runs without it.
      deps.logger.warn('web.export_missing');
      return null;
    }
    throw error;
  }
  const shell = parseShellTemplate(indexHtml);
  const list = await joinedListOf(root, deps.logger);
  const pages = list.pages.map((page) => ({
    ...page,
    shell: parseShellTemplate(withJoinedScript(indexHtml, page.script, page.preload)),
    links: scriptPreloads(indexHtml, page.script),
  }));
  const shellAt = (path: string, query = new URLSearchParams()): ShellTemplate =>
    joinedPageAt(pages, path, query)?.shell ?? shell;
  const preloadsAt = (path: string, query = new URLSearchParams()): string =>
    joinedPageAt(pages, path, query)?.links ?? '';
  const csp = { header: shellCspHeaderName(), value: buildShellCsp(cspInputs(deps.env, shell)) };
  const packed =
    packDir === null
      ? { ok: false as const, problem: 'pack_missing' as const, file: null }
      : await readPackedExport(root, packDir);
  if (!packed.ok && packDir !== null) {
    // The names of the export are public.
    deps.logger.warn('web.pack_refused', { reason: packed.problem, file: packed.file });
  }
  const copies = packed.ok ? packed.copies : await compressExport(root);
  return {
    shell,
    shellAt,
    preloadsAt,
    otherWaysIn: list.otherWaysIn,
    csp,
    root,
    compressed: new Map([...copies].map(([path, both]) => [path, served(path, both)])),
    packProblem: packed.ok ? null : packed.problem,
  };
}

// One read of the export per environment (each app, each replica), made on first use. The start and the
// app hold different dependencies objects, and both have the environment of the process.
const assetsByEnv = new WeakMap<object, Promise<WebAssets | null>>();

/**
 * The web export of these dependencies, read once (D-163): the parsed shell and its policy, and a
 * gzip and a Brotli copy of every compressible file. Resolves null, after one `web.export_missing`
 * line, when `<WEB_DIST_DIR>/index.html` does not exist; rejects with `WebShellInvalidError` when
 * the template is invalid. The first read says where the image keeps the copies it was built with;
 * without them, or when they are not this export's, the copies are made here.
 */
export function webAssetsFor(
  deps: Pick<Deps, 'env' | 'logger'>,
  packDir: string | null = null,
): Promise<WebAssets | null> {
  let assets = assetsByEnv.get(deps.env);
  if (assets === undefined) {
    assets = loadWebAssets(deps, packDir);
    assetsByEnv.set(deps.env, assets);
  }
  return assets;
}

/**
 * Why these assets may not be served by a hosted service, or null when they may: a deployed API
 * without the whole web export its image was built with never answers its health check.
 */
export function hostedExportProblem(
  appEnv: ApiEnv['APP_ENV'],
  assets: WebAssets | null,
): 'export_missing' | PackProblem | null {
  if (appEnv !== 'staging' && appEnv !== 'production') {
    return null;
  }
  return assets === null ? 'export_missing' : assets.packProblem;
}
