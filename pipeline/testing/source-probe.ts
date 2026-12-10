// Opens a source once to record what it answers, run by hand:
//   pnpm --filter @citizenrun/pipeline exec tsx testing/source-probe.ts <mode> --url <https url> \
//     --class <dataset|adapter|api|crawl> [--header-of a,b] [--entries n] [--example-of a,b]
//     [--all-of a,b]
// Every request goes through the pipeline's fetcher (robots.txt read and recorded, two seconds per
// host, the project's user agent, https only). The tool prints one JSON object of names, counts and
// headers, never a data value: no row, record or element text leaves it but an id element's example.
// Nothing is written to the bucket, the cache or the disk: it runs over a bucket held in memory.
import { realpathSync } from 'node:fs';
import type { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { createLogger } from '@citizenrun/shared';
import { defaultCliDeps } from '../cli.ts';
import { extractLinks } from '../crawlers/discover.ts';
import { extractHtmlText } from '../crawlers/text-html.ts';
import { loadEnv } from '../env.ts';
import { FetchRequestError, ForbiddenHostError } from '../lib/fetch/errors.ts';
import type { PipelineFetcher } from '../lib/fetch/fetcher.ts';
import type { FetchClass, StreamMeta, StreamResult } from '../lib/fetch/types.ts';
import { createRunContext } from '../lib/runner.ts';
import type { RunContext } from '../lib/runner.ts';
import { readZipSequential } from '../lib/zip-stream.ts';
import { createMemoryBucket } from './memory-bucket.ts';

export type ProbeMode = 'head' | 'header' | 'json-keys' | 'zip' | 'xml-elements' | 'page';

export type ProbeResult = {
  url: string;
  finalUrl: string | null;
  status: number | null;
  contentType: string | null;
  contentLength: number | null;
  etag: boolean;
  lastModified: string | null;
  robots: 'allowed' | 'disallowed' | 'absent' | 'unavailable';
  /** Every host the request touched, redirects included. */
  hostsSeen: string[];
  /** 'header': CSV column names (absent for a pipe-delimited line). */
  header?: string[];
  /** 'header': the field count of a pipe-delimited line. */
  fieldCount?: number;
  /** 'page' on a Socrata metadata URL only. */
  licence?: { license: unknown; attribution: string | null };
  /** 'json-keys': key paths of the first record (depth 3), never values. */
  keys?: string[];
  /** 'zip': entry names; header of the entries named by --header-of. */
  entries?: { name: string; header: string[] | null }[];
  /**
   * 'xml-elements': element paths of the first --entries files of a zip, with one value of each
   * --example-of element; 'json-keys' and 'header': one value of each --example-of key or column.
   */
  elements?: { path: string; example: string | null }[];
  /** 'json-keys' on a file list: every record's value of each --all-of key, in order. */
  values?: { path: string; values: (string | null)[] }[];
  /** 'page': extracted text of an HTML page, at most PAGE_TEXT_MAX characters. */
  text?: string;
  /** 'page': the page's links on its own site (to follow its terms or data-download link), at most PAGE_LINKS_MAX. */
  links?: { url: string; anchor: string }[];
  refused?: string;
};

export type ProbeRequest = {
  url: string;
  fetchClass: FetchClass;
  headerOf?: string[];
  entries?: number;
  exampleOf?: string[];
  /** 'json-keys': keys whose value is listed for every record (a file list's file names). */
  allOf?: string[];
};

export const PROBE_MODES: readonly ProbeMode[] = [
  'head',
  'header',
  'json-keys',
  'zip',
  'xml-elements',
  'page',
];
const FETCH_CLASSES: readonly FetchClass[] = ['dataset', 'adapter', 'crawl', 'api'];

export const PAGE_TEXT_MAX = 20_000;
export const PAGE_LINKS_MAX = 300;
/** The most a first line may take before it is given up on. */
const LINE_MAX_BYTES = 1_000_000;
const JSON_MAX_BYTES = 20_000_000;
const PAGE_MAX_BYTES = 5_000_000;
const XML_ENTRY_MAX_BYTES = 20_000_000;
const ZIP_MAX_BYTES = 4_000_000_000;
const DEFAULT_XML_ENTRIES = 3;
const KEY_DEPTH = 3;
const EXAMPLE_MAX = 2000;

/** The parts of an element or key name that mark it as personal: never given an example. */
const PERSONAL_PARTS = [
  'name',
  'address',
  'street',
  'city',
  'zip',
  'phone',
  'email',
  'contact',
  'lobbyist',
  'employer',
  'occupation',
];

/** True when `name` holds, in any case, a part that marks a personal element. */
export function isPersonalElement(name: string): boolean {
  const lower = name.toLowerCase();
  return PERSONAL_PARTS.some((part) => lower.includes(part));
}

/** The column names of one CSV line: a byte order mark dropped, quoted fields unquoted. */
export function csvHeader(line: string): string[] {
  const text = line.replace(/^\uFEFF/, '').replace(/\r$/, '');
  const fields: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text.charAt(i);
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"';
        i += 1;
      } else if (ch === '"') {
        quoted = false;
      } else {
        field += ch;
      }
    } else if (ch === '"' && field.length === 0) {
      quoted = true;
    } else if (ch === ',') {
      fields.push(field.trim());
      field = '';
    } else {
      field += ch;
    }
  }
  fields.push(field.trim());
  return fields;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * The key paths of `value` to `depth` levels, in order of first appearance and never a value: an
 * object's keys as `a`, `a.b`, an array's members through its first element as `a[]`, `a[].b`.
 */
export function jsonKeyPaths(value: unknown, depth: number): string[] {
  const paths: string[] = [];
  const seen = new Set<string>();
  const add = (path: string): void => {
    if (!seen.has(path)) {
      seen.add(path);
      paths.push(path);
    }
  };
  const walk = (node: unknown, prefix: string, level: number): void => {
    if (level > depth) {
      return;
    }
    if (Array.isArray(node)) {
      const first: unknown = node[0];
      if (first !== undefined && (isRecord(first) || Array.isArray(first))) {
        walk(first, `${prefix}[]`, level);
      }
      return;
    }
    if (!isRecord(node)) {
      return;
    }
    for (const [key, child] of Object.entries(node)) {
      const path = prefix === '' ? key : `${prefix}.${key}`;
      add(Array.isArray(child) ? `${path}[]` : path);
      if (isRecord(child)) {
        walk(child, path, level + 1);
      } else if (Array.isArray(child)) {
        const first: unknown = child[0];
        if (isRecord(first)) {
          walk(first, `${path}[]`, level + 1);
        }
      }
    }
  };
  walk(value, '', 1);
  return paths;
}

/** The value at a key path of `jsonKeyPaths`' form, when it is a string, number or boolean. */
function valueAt(record: unknown, path: string): string | null {
  let node: unknown = record;
  for (const part of path.split('.')) {
    const isArray = part.endsWith('[]');
    const key = isArray ? part.slice(0, -2) : part;
    if (!isRecord(node)) {
      return null;
    }
    node = node[key];
    if (isArray) {
      node = Array.isArray(node) ? (node[0] as unknown) : undefined;
    }
  }
  return typeof node === 'string' || typeof node === 'number' || typeof node === 'boolean'
    ? String(node).slice(0, EXAMPLE_MAX)
    : null;
}

/**
 * The element paths of an XML text in order of first appearance (`a/b/c`), and the first text of
 * each element whose name is in `exampleOf`. Declarations, comments and CDATA open no element.
 */
export function xmlElementPaths(
  xml: string,
  exampleOf: ReadonlySet<string>,
): { paths: string[]; examples: Map<string, string> } {
  const paths: string[] = [];
  const seen = new Set<string>();
  const examples = new Map<string, string>();
  const stack: string[] = [];
  const tag =
    /<(\/?)([A-Za-z_][\w.:-]*)([^>]*?)(\/?)>|<!\[CDATA\[[\s\S]*?\]\]>|<!--[\s\S]*?-->|<[?!][^>]*>/g;
  let last = 0;
  let open: string | null = null;
  for (const match of xml.matchAll(tag)) {
    const text = xml.slice(last, match.index).trim();
    if (open !== null && text.length > 0 && exampleOf.has(open) && !examples.has(open)) {
      examples.set(open, decodeEntities(text).slice(0, EXAMPLE_MAX));
    }
    last = match.index + match[0].length;
    const name = match[2];
    if (name === undefined) {
      continue;
    }
    if (match[1] === '/') {
      stack.pop();
      open = null;
      continue;
    }
    stack.push(name);
    const path = stack.join('/');
    if (!seen.has(path)) {
      seen.add(path);
      paths.push(path);
    }
    if (match[4] === '/') {
      stack.pop();
      open = null;
    } else {
      open = name;
    }
  }
  return { paths, examples };
}

function decodeEntities(text: string): string {
  return text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

/** A Socrata dataset's metadata URL: `/api/views/<dataset id>.json`. */
const SOCRATA_METADATA = /^\/api\/views\/[a-z0-9]{4}-[a-z0-9]{4}\.json$/;

/** Why `page` will not read `url`, or null: a data endpoint is never read as a page. */
export function pageRefusal(url: URL): string | null {
  if (SOCRATA_METADATA.test(url.pathname)) {
    return null;
  }
  const path = url.pathname;
  const lower = path.toLowerCase();
  if (
    path.includes('/resource/') ||
    path.includes('/api/') ||
    path.includes('Export') ||
    path.includes('DataDownload') ||
    lower.endsWith('.csv') ||
    lower.endsWith('.zip') ||
    lower.endsWith('.json')
  ) {
    return 'data_endpoint';
  }
  return null;
}

/** Reads a stream to its end, refusing more than `max` bytes. */
async function readAll(body: Readable, max: number): Promise<Buffer> {
  const parts: Buffer[] = [];
  let have = 0;
  for await (const chunk of body) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
    have += bytes.length;
    if (have > max) {
      throw new ProbeStop('too_large');
    }
    parts.push(bytes);
  }
  return Buffer.concat(parts);
}

/** The first `count` lines of a stream, read no further than the last one's end. */
async function firstLines(body: Readable, count: number): Promise<string[]> {
  const lines: string[] = [];
  let parts: Buffer[] = [];
  let have = 0;
  const close = (bytes: Buffer): void => {
    parts.push(bytes);
    lines.push(Buffer.concat(parts).toString('utf8').replace(/\r$/, ''));
    parts = [];
    have = 0;
  };
  for await (const chunk of body) {
    let bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
    let end = bytes.indexOf(0x0a);
    while (end !== -1 && lines.length < count) {
      close(bytes.subarray(0, end));
      bytes = bytes.subarray(end + 1);
      end = bytes.indexOf(0x0a);
    }
    if (lines.length >= count) {
      break;
    }
    parts.push(bytes);
    have += bytes.length;
    if (have > LINE_MAX_BYTES) {
      break;
    }
  }
  if (lines.length < count && parts.length > 0) {
    close(Buffer.alloc(0));
  }
  return lines;
}

/**
 * The first line of a zip entry, read without ending the entry's stream: the zip reader drains the
 * rest itself, or stops the whole read.
 */
function entryFirstLine(stream: Readable): Promise<string> {
  return new Promise((resolve, reject) => {
    const parts: Buffer[] = [];
    let have = 0;
    const finish = (): void => {
      stream.off('data', onData);
      stream.off('end', finish);
      stream.off('error', onError);
      stream.pause();
      resolve(Buffer.concat(parts).toString('utf8').replace(/\r$/, ''));
    };
    const onError = (error: unknown): void => {
      stream.off('data', onData);
      stream.off('end', finish);
      reject(error instanceof Error ? error : new Error('zip entry failed'));
    };
    const onData = (chunk: Buffer | Uint8Array): void => {
      const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      const end = bytes.indexOf(0x0a);
      if (end !== -1) {
        parts.push(bytes.subarray(0, end));
        finish();
        return;
      }
      parts.push(bytes);
      have += bytes.length;
      if (have > LINE_MAX_BYTES) {
        finish();
      }
    };
    stream.on('data', onData);
    stream.on('end', finish);
    stream.on('error', onError);
  });
}

/** A probe that ended early for a reason it reports, never a value. */
class ProbeStop extends Error {
  override readonly name = 'ProbeStop';
}

function hasRobotsFor(fetcher: RunContext['fetcher']): fetcher is PipelineFetcher {
  return typeof (fetcher as Partial<PipelineFetcher>).robotsFor === 'function';
}

function blank(url: string): ProbeResult {
  return {
    url,
    finalUrl: null,
    status: null,
    contentType: null,
    contentLength: null,
    etag: false,
    lastModified: null,
    robots: 'unavailable',
    hostsSeen: [],
  };
}

/** Opens `req.url` once in `mode` through the run's fetcher and reports what it answered. */
export async function probe(
  ctx: RunContext,
  mode: ProbeMode,
  req: ProbeRequest,
): Promise<ProbeResult> {
  const result = blank(req.url);
  let url: URL;
  try {
    url = new URL(req.url);
  } catch {
    return { ...result, refused: 'bad_url' };
  }
  if (url.protocol !== 'https:') {
    return { ...result, refused: 'not_https' };
  }
  if (mode === 'page') {
    const refusal = pageRefusal(url);
    if (refusal !== null) {
      return { ...result, refused: refusal };
    }
  }
  const exampleOf = [...(req.exampleOf ?? []), ...(req.allOf ?? [])];
  if (exampleOf.some((name) => isPersonalElement(name.split(/[./]/).pop() ?? name))) {
    return { ...result, refused: 'personal_element' };
  }

  const hosts: string[] = [url.hostname.toLowerCase()];
  try {
    if (hasRobotsFor(ctx.fetcher)) {
      const robots = await ctx.fetcher.robotsFor(url.href);
      result.robots =
        robots.verdict.kind === 'rules'
          ? robots.decision
          : robots.verdict.kind === 'absent'
            ? 'absent'
            : 'unavailable';
    }
    let meta: StreamMeta | null = null;
    const streamed: StreamResult = await ctx.fetcher.stream(
      {
        url: url.href,
        class: req.fetchClass,
        ...(mode === 'zip' || mode === 'xml-elements' ? { maxBytes: ZIP_MAX_BYTES } : {}),
        followRedirect: (next) => {
          const host = new URL(next).hostname.toLowerCase();
          if (!hosts.includes(host)) {
            hosts.push(host);
          }
          return true;
        },
      },
      async (body, answer) => {
        meta = answer;
        return consume(mode, body, req, result);
      },
    );
    result.hostsSeen = hosts;
    if (streamed.kind !== 'streamed') {
      result.status = 'status' in streamed ? streamed.status : null;
      result.refused =
        streamed.kind === 'challenge'
          ? 'challenge'
          : streamed.kind === 'error'
            ? `error:${streamed.reason}`
            : streamed.kind === 'disallowed'
              ? `disallowed:${streamed.reason}`
              : 'not_modified';
      return result;
    }
    result.finalUrl = streamed.finalUrl;
    result.status = streamed.status;
    const answered = meta as StreamMeta | null;
    if (answered !== null) {
      result.contentType = answered.contentType;
      result.contentLength = answered.contentLength;
      result.etag = answered.etag !== null;
      result.lastModified = answered.lastModified;
    }
    return result;
  } catch (error) {
    result.hostsSeen = hosts;
    if (error instanceof ForbiddenHostError) {
      return { ...result, refused: 'forbidden_host' };
    }
    if (error instanceof FetchRequestError) {
      return { ...result, refused: `request:${error.message}` };
    }
    if (error instanceof ProbeStop) {
      return { ...result, refused: error.message };
    }
    if (error instanceof SyntaxError) {
      return { ...result, refused: 'not_json' };
    }
    throw error;
  }
}

/** Reads what `mode` needs of the body into `out`, and says whether the rest is left unread. */
async function consume(
  mode: ProbeMode,
  body: Readable,
  req: ProbeRequest,
  out: ProbeResult,
): Promise<'done' | 'abort'> {
  switch (mode) {
    case 'head':
      return 'abort';
    case 'header': {
      const wanted = req.exampleOf ?? [];
      const [line = '', record = ''] = await firstLines(body, wanted.length > 0 ? 2 : 1);
      const text = line.replace(/^\uFEFF/, '');
      if (text.includes('|') && !text.includes(',')) {
        out.fieldCount = text.split('|').length;
        return 'abort';
      }
      out.header = csvHeader(text);
      if (wanted.length > 0) {
        // One value of each named column of the first record, never of a personal one.
        const values = csvHeader(record);
        out.elements = wanted.map((column) => {
          const at = out.header?.indexOf(column) ?? -1;
          const value = at === -1 ? undefined : values[at];
          return {
            path: column,
            example: value === undefined || value === '' ? null : value.slice(0, EXAMPLE_MAX),
          };
        });
      }
      return 'abort';
    }
    case 'json-keys': {
      const parsed: unknown = JSON.parse((await readAll(body, JSON_MAX_BYTES)).toString('utf8'));
      const record: unknown = Array.isArray(parsed) ? parsed[0] : parsed;
      out.keys = record === undefined ? [] : jsonKeyPaths(record, KEY_DEPTH);
      if (req.allOf !== undefined && req.allOf.length > 0) {
        const records: unknown[] = Array.isArray(parsed) ? parsed : [parsed];
        out.values = req.allOf.map((path) => ({
          path,
          values: records.map((item) => valueAt(item, path)),
        }));
      }
      if (req.exampleOf !== undefined && req.exampleOf.length > 0) {
        out.elements = req.exampleOf.map((path) => ({
          path,
          example: record === undefined ? null : valueAt(record, path),
        }));
      }
      return 'done';
    }
    case 'zip': {
      const wanted = new Set(req.headerOf ?? []);
      const entries: { name: string; header: string[] | null }[] = [];
      let headersRead = 0;
      const limit = req.entries ?? null;
      const read = await readZipSequential(body, async (name, open) => {
        if (wanted.has(name)) {
          entries.push({ name, header: csvHeader(await entryFirstLine(open())) });
          headersRead += 1;
        } else {
          entries.push({ name, header: null });
        }
        if (wanted.size > 0 && headersRead === wanted.size) {
          return 'stop';
        }
        if (limit !== null && entries.length >= limit) {
          return 'stop';
        }
        return wanted.has(name) ? 'consume' : 'skip';
      });
      out.entries = entries;
      return read.stopped ? 'abort' : 'done';
    }
    case 'xml-elements': {
      const want = req.entries ?? DEFAULT_XML_ENTRIES;
      const exampleOf = new Set(req.exampleOf ?? []);
      const paths: string[] = [];
      const seen = new Set<string>();
      const examples = new Map<string, string>();
      let files = 0;
      const read = await readZipSequential(body, async (name, open) => {
        if (!name.toLowerCase().endsWith('.xml')) {
          return 'skip';
        }
        const xml = (await readAll(open(), XML_ENTRY_MAX_BYTES)).toString('utf8');
        const found = xmlElementPaths(xml, exampleOf);
        for (const path of found.paths) {
          if (!seen.has(path)) {
            seen.add(path);
            paths.push(path);
          }
        }
        for (const [element, value] of found.examples) {
          if (!examples.has(element)) {
            examples.set(element, value);
          }
        }
        files += 1;
        return files >= want ? 'stop' : 'consume';
      });
      out.elements = paths.map((path) => {
        const element = path.split('/').pop() ?? path;
        return { path, example: exampleOf.has(element) ? (examples.get(element) ?? null) : null };
      });
      return read.stopped ? 'abort' : 'done';
    }
    case 'page': {
      const text = (await readAll(body, PAGE_MAX_BYTES)).toString('utf8');
      if (SOCRATA_METADATA.test(new URL(req.url).pathname)) {
        const parsed: unknown = JSON.parse(text);
        const metadata = isRecord(parsed) ? parsed : {};
        const attribution = metadata['attribution'];
        out.licence = {
          license: metadata['license'] ?? null,
          attribution: typeof attribution === 'string' ? attribution : null,
        };
      } else {
        out.text = extractHtmlText(text).slice(0, PAGE_TEXT_MAX);
        out.links = extractLinks(text, req.url)
          .slice(0, PAGE_LINKS_MAX)
          .map((link) => ({ url: link.url, anchor: link.anchor }));
      }
      return 'done';
    }
  }
}

/** A command line the tool cannot run. */
export class ProbeUsageError extends Error {
  override readonly name = 'ProbeUsageError';
}

export type ProbeArgs = { mode: ProbeMode; req: ProbeRequest };

const LIST_FLAGS = new Set(['header-of', 'example-of', 'all-of']);

/** `<mode> --url <url> --class <class> [--header-of a,b] [--entries n] [--example-of a,b]`. */
export function parseProbeArgs(argv: readonly string[]): ProbeArgs {
  const [mode, ...rest] = argv;
  if (mode === undefined || !(PROBE_MODES as readonly string[]).includes(mode)) {
    throw new ProbeUsageError(
      `usage: source-probe.ts <${PROBE_MODES.join('|')}> --url <https url> --class <${FETCH_CLASSES.join('|')}>`,
    );
  }
  const flags = new Map<string, string>();
  for (let i = 0; i < rest.length; i += 2) {
    const name = rest[i] ?? '';
    const value = rest[i + 1];
    if (!name.startsWith('--') || value === undefined) {
      throw new ProbeUsageError(`a flag needs a value: ${name}`);
    }
    flags.set(name.slice(2), value);
  }
  for (const name of flags.keys()) {
    if (!['url', 'class', 'entries', ...LIST_FLAGS].includes(name)) {
      throw new ProbeUsageError(`unknown flag --${name}`);
    }
  }
  const url = flags.get('url');
  const cls = flags.get('class');
  if (url === undefined || cls === undefined) {
    throw new ProbeUsageError('--url and --class are required');
  }
  if (!(FETCH_CLASSES as readonly string[]).includes(cls)) {
    throw new ProbeUsageError(`--class is one of ${FETCH_CLASSES.join(', ')}`);
  }
  const list = (name: string): string[] | undefined =>
    flags
      .get(name)
      ?.split(',')
      .map((item) => item.trim())
      .filter((item) => item.length > 0);
  const entries = flags.get('entries');
  if (entries !== undefined && !/^[1-9]\d{0,3}$/.test(entries)) {
    throw new ProbeUsageError('--entries is a positive integer');
  }
  const req: ProbeRequest = { url, fetchClass: cls as FetchClass };
  const headerOf = list('header-of');
  const exampleOf = list('example-of');
  const allOf = list('all-of');
  return {
    mode: mode as ProbeMode,
    req: {
      ...req,
      ...(headerOf === undefined ? {} : { headerOf }),
      ...(exampleOf === undefined ? {} : { exampleOf }),
      ...(allOf === undefined ? {} : { allOf }),
      ...(entries === undefined ? {} : { entries: Number(entries) }),
    },
  };
}

/** Runs one probe and prints its result; 2 on a usage error or when the fetcher will not start. */
export async function runProbe(argv: readonly string[]): Promise<number> {
  let args: ProbeArgs;
  try {
    args = parseProbeArgs(argv);
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : 'bad arguments'}\n`);
    return 2;
  }
  const env = loadEnv();
  const log = createLogger({
    service: 'pipeline',
    level: env.LOG_LEVEL,
    sink: (line) => process.stderr.write(`${line}\n`),
  });
  const bucket = createMemoryBucket();
  const fetcher = await defaultCliDeps().makeFetcher(env, bucket, log);
  if (fetcher === null) {
    process.stderr.write('the fetcher refused to start\n');
    return 2;
  }
  try {
    const ctx = createRunContext({ env, now: new Date(), bucket, fetcher, log });
    const result = await probe(ctx, args.mode, args.req);
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  } finally {
    await fetcher.close();
  }
  return 0;
}

const entryPoint = process.argv[1];
if (entryPoint !== undefined && realpathSync(entryPoint) === fileURLToPath(import.meta.url)) {
  process.exitCode = await runProbe(process.argv.slice(2));
}
