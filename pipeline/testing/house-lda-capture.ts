// Captures the House Clerk lobbying fixtures, run by hand:
//   pnpm --filter @citizenrun/pipeline exec tsx testing/house-lda-capture.ts <ld203|ld2|lists> \
//     --out <dir> [--filing <id,...>] [--registrant <id>] [--zip <file name>]
// Every request goes through the pipeline's fetcher with the project's user agent and every rule
// of the crawl policy. A report is cut in memory to the elements the parsers read (the paths of
// HOUSE_LDA_FORMAT) and only the cut copy is written; an individual lobbyist's report is refused.
// The two list files hold no personal data and are written unchanged. The tool never uses the
// pipeline's home: it runs with a scratch bucket of its own, `DATA_BUCKET=capture-<name>`.
import { createHash } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { createLogger } from '@citizenrun/shared';
import { createS3Client, ensureBucket } from '@citizenrun/shared/storage';
import { defaultCliDeps } from '../cli.ts';
import { loadEnv } from '../env.ts';
import { createDataBucket, dataBucketConfig } from '../lib/bucket.ts';
import { createRunContext } from '../lib/runner.ts';
import type { RunContext } from '../lib/runner.ts';
import { parseXml } from '../lib/xml.ts';
import { readZipSequential } from '../lib/zip-stream.ts';
import {
  HOUSE_LDA_FORMAT,
  HOUSE_LDA_LISTS,
  HOUSE_LDA_MAX_BYTES,
  latestLd203,
  latestLd2Quarter,
  parseLdList,
  valuesAt,
} from '../sources/house-lda.ts';
import type { HouseLdaFormat, HouseLdaListEntry } from '../sources/house-lda.ts';
import { writeSavedSample } from './saved-sample.ts';

/** The pipeline's home bucket, which this tool never uses. */
const HOME_BUCKET = 'data';
/** At most this many reports are written by one run. */
const MAX_REPORTS = 10;
const SENTENCE_MAX = 200;
const TRANSFORMATIONS_MAX = 10;
const ZIP_FILE = /^[0-9]{4}_[A-Za-z0-9]+_XML\.zip$/;
const LD2_HOUSE_ID = /^([0-9]{1,8})[0-9]{4}$/;

/** The tool's one message channel: a line on standard error. */
function fail(message: string): void {
  process.stderr.write(`${message}\n`);
}

/** A command line the tool cannot run, or a report it refuses to keep. */
export class CaptureUsageError extends Error {
  override readonly name = 'CaptureUsageError';
}

export type LdaKind = 'ld203' | 'ld2';

/** The element paths a cut copy keeps, from the document's root: every path the parsers read. */
export function keptPaths(kind: LdaKind, format: HouseLdaFormat): string[] {
  return kind === 'ld203'
    ? [
        format.ld203.filerType,
        format.ld203.organisationName,
        format.ld203.senateRegId,
        format.ld203.houseRegId,
        format.ld203.pacName,
      ]
    : [
        format.ld2.registrantName,
        format.ld2.senateId,
        format.ld2.houseId,
        format.ld2.filingDate,
        format.ld2.issueCode,
      ];
}

const below = (path: string): string => path.slice(path.indexOf('/') + 1);

function escapeXml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

/** The element paths below the root that a cut removes, each the top of a removed subtree. */
function removedPaths(root: unknown, kept: readonly string[]): string[] {
  const removed: string[] = [];
  const walk = (node: unknown, prefix: string): void => {
    if (typeof node !== 'object' || node === null) {
      return;
    }
    for (const [key, value] of Object.entries(node as Record<string, unknown>)) {
      if (key === '#text') {
        continue;
      }
      const path = prefix === '' ? key : `${prefix}/${key}`;
      if (kept.includes(path)) {
        continue;
      }
      if (!kept.some((k) => k.startsWith(`${path}/`))) {
        if (!removed.includes(path)) {
          removed.push(path);
        }
        continue;
      }
      for (const item of Array.isArray(value) ? (value as unknown[]) : [value]) {
        walk(item, path);
      }
    }
  };
  walk(root, '');
  return removed;
}

type Group = 'lobbyists' | 'contact' | 'addresses' | 'items' | 'other';

const GROUP_LABELS: Readonly<Record<Group, string>> = {
  lobbyists: 'removed the lobbyists',
  contact: 'removed the contact person, telephone and email',
  addresses: 'removed the addresses',
  items: 'removed the contribution and expense items',
  other: 'removed the other elements',
};

function groupOf(path: string): Group {
  const leaf = path.slice(path.lastIndexOf('/') + 1);
  if (/lobbyist/i.test(leaf)) {
    return 'lobbyists';
  }
  if (/contribution|expense|income|honorary/i.test(leaf)) {
    return 'items';
  }
  if (
    /contact|phone|email|fax|firstname|lastname|middlename|prefix|suffix|printedname/i.test(leaf)
  ) {
    return 'contact';
  }
  if (/address|city|state|zip|country/i.test(leaf)) {
    return 'addresses';
  }
  return 'other';
}

/** `label: a, b, c` sentences of at most 200 characters each. */
function sentences(label: string, paths: readonly string[]): string[] {
  const out: string[] = [];
  let current = '';
  for (const path of paths) {
    const head = out.length === 0 ? label : `${label} (continued)`;
    const next = current === '' ? `${head}: ${path}` : `${current}, ${path}`;
    if (next.length <= SENTENCE_MAX) {
      current = next;
      continue;
    }
    if (current === '') {
      throw new CaptureUsageError('an element path too long to name');
    }
    out.push(current);
    current = `${label} (continued): ${path}`;
  }
  if (current !== '') {
    out.push(current);
  }
  return out;
}

/**
 * A report cut to the elements the parsers read, written as a new document, and the sentences
 * that name what was kept and every element removed, by group. Refuses an individual lobbyist's
 * LD-203 report and any document whose root is not the format's.
 */
export function cutLdaXml(
  xml: string,
  kind: LdaKind,
  format: HouseLdaFormat,
  filingId: string,
): { bytes: Uint8Array; transformations: string[] } {
  const kept = keptPaths(kind, format);
  const rootName = kept[0]?.split('/')[0] ?? '';
  const doc = parseXml(xml);
  if (typeof doc !== 'object' || doc === null || !(rootName in doc)) {
    throw new CaptureUsageError(`filing ${filingId} is not a ${kind} report`);
  }
  if (kind === 'ld203' && valuesAt(doc, format.ld203.filerType)[0] === 'L') {
    throw new CaptureUsageError(`filing ${filingId} is an individual lobbyist's report; refused`);
  }
  const lines = ['<?xml version="1.0" encoding="utf-8"?>', `<${rootName}>`];
  const groups = new Map<string, string[]>();
  for (const path of kept) {
    const parts = below(path).split('/');
    const values = valuesAt(doc, path);
    if (parts.length === 1) {
      for (const value of values) {
        lines.push(`  <${parts[0] ?? ''}>${escapeXml(value)}</${parts[0] ?? ''}>`);
      }
    } else if (parts.length === 3) {
      const [outer = '', item = '', leaf = ''] = parts;
      const inner = values.map(
        (value) => `    <${item}>\n      <${leaf}>${escapeXml(value)}</${leaf}>\n    </${item}>`,
      );
      groups.set(outer, [...(groups.get(outer) ?? []), ...inner]);
      if (!lines.includes(`  <${outer}>`) && inner.length > 0) {
        lines.push(`  <${outer}>`, `@@${outer}@@`, `  </${outer}>`);
      }
    } else {
      throw new CaptureUsageError(`the cut cannot write the path ${path}`);
    }
  }
  const body = lines.flatMap((line) => {
    const match = /^@@(.+)@@$/.exec(line);
    return match === null ? [line] : (groups.get(match[1] ?? '') ?? []);
  });
  body.push(`</${rootName}>`, '');
  const keptBelow = kept.map(below);
  const removed = removedPaths((doc as Record<string, unknown>)[rootName], keptBelow);
  const transformations = [`cut to ${keptBelow.join(', ')} of filing ${filingId}`];
  for (const group of ['lobbyists', 'contact', 'addresses', 'items', 'other'] as const) {
    const paths = removed.filter((path) => groupOf(path) === group);
    if (paths.length > 0) {
      transformations.push(...sentences(GROUP_LABELS[group], paths));
    }
  }
  if (transformations.some((t) => t.length > SENTENCE_MAX)) {
    throw new CaptureUsageError('a transformation sentence is longer than 200 characters');
  }
  if (transformations.length > TRANSFORMATIONS_MAX) {
    throw new CaptureUsageError('the removed elements need more than 10 sentences');
  }
  return { bytes: new TextEncoder().encode(body.join('\n')), transformations };
}

export type CaptureArgs = { kind: string; flags: ReadonlyMap<string, string> };

/** `<kind> --name value ...`; every flag takes a value. */
export function parseCaptureArgs(argv: readonly string[]): CaptureArgs {
  const [kind, ...rest] = argv;
  if (kind === undefined) {
    throw new CaptureUsageError('usage: house-lda-capture.ts <ld203|ld2|lists> --out <dir> ...');
  }
  const flags = new Map<string, string>();
  for (let i = 0; i < rest.length; i += 2) {
    const name = rest[i] ?? '';
    const value = rest[i + 1];
    if (!name.startsWith('--') || value === undefined) {
      throw new CaptureUsageError(`a flag needs a value: ${name}`);
    }
    flags.set(name.slice(2), value);
  }
  return { kind, flags };
}

function need(args: CaptureArgs, name: string): string {
  const value = args.flags.get(name);
  if (value === undefined) {
    throw new CaptureUsageError(`missing --${name}`);
  }
  return value;
}

function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

async function readAll(stream: Readable): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array));
  }
  return Buffer.concat(chunks);
}

/** A whole small file through the fetcher, never stored. */
async function fetchWhole(
  ctx: RunContext,
  url: string,
): Promise<{ bytes: Buffer; contentType: string }> {
  let got: { bytes: Buffer; contentType: string } | null = null;
  const result = await ctx.fetcher.stream({ url, class: 'dataset' }, async (body, meta) => {
    got = { bytes: await readAll(body), contentType: meta.contentType ?? 'application/json' };
    return 'done';
  });
  const done = got as { bytes: Buffer; contentType: string } | null;
  if (result.kind !== 'streamed' || done === null) {
    throw new CaptureUsageError(`the download did not complete: ${result.kind}`);
  }
  return done;
}

async function captureLists(ctx: RunContext, args: CaptureArgs): Promise<void> {
  const out = need(args, 'out');
  await mkdir(out, { recursive: true });
  for (const url of [HOUSE_LDA_LISTS.LD, HOUSE_LDA_LISTS.LC]) {
    const { bytes, contentType } = await fetchWhole(ctx, url);
    const path = join(out, url.slice(url.lastIndexOf('/') + 1));
    const meta = { url, fetchedAt: ctx.now.toISOString(), contentType };
    if (!bytes.includes(13)) {
      await writeSavedSample(path, bytes, meta);
      continue;
    }
    // The repository stores text with LF line endings, so a CRLF file is written with LF.
    const lf = Buffer.from(bytes.toString('utf8').replaceAll('\r\n', '\n'), 'utf8');
    await writeSavedSample(path, lf, {
      ...meta,
      originalSha256: sha256Hex(bytes),
      transformations: [
        'line endings CRLF to LF, as the repository stores text; everything else unchanged',
      ],
    });
  }
}

/** The zip a capture reads: `--zip` in its list's folder, else the latest of its kind. */
async function chosenZip(
  ctx: RunContext,
  kind: LdaKind,
  format: HouseLdaFormat,
  args: CaptureArgs,
): Promise<string> {
  const list = kind === 'ld203' ? 'LC' : 'LD';
  const listUrl = HOUSE_LDA_LISTS[list];
  const zip = args.flags.get('zip');
  if (zip !== undefined) {
    if (!ZIP_FILE.test(zip)) {
      throw new CaptureUsageError('--zip is a file name of the list, <yyyy>_<period>_XML.zip');
    }
    return `${listUrl.slice(0, listUrl.lastIndexOf('/') + 1)}${zip}`;
  }
  const { bytes } = await fetchWhole(ctx, listUrl);
  const entries = parseLdList(JSON.parse(bytes.toString('utf8')) as unknown, list, format);
  const entry: HouseLdaListEntry | null =
    kind === 'ld203' ? latestLd203(entries, format) : latestLd2Quarter(entries);
  if (entry === null) {
    throw new CaptureUsageError(`the ${list} list names no zip to read`);
  }
  return entry.url;
}

/** True when a report is one the command line chose. */
function chosen(
  kind: LdaKind,
  format: HouseLdaFormat,
  filingId: string,
  xml: string,
  pick: { filings: ReadonlySet<string> | null; registrant: string | null },
): boolean {
  if (pick.filings !== null) {
    return pick.filings.has(filingId);
  }
  const doc = parseXml(xml);
  if (kind === 'ld203') {
    return (
      valuesAt(doc, format.ld203.filerType)[0] === 'O' &&
      valuesAt(doc, format.ld203.houseRegId)[0] === pick.registrant
    );
  }
  const house = LD2_HOUSE_ID.exec(valuesAt(doc, format.ld2.houseId)[0] ?? '');
  return house !== null && house[1] === pick.registrant;
}

async function captureReports(
  ctx: RunContext,
  kind: LdaKind,
  format: HouseLdaFormat,
  args: CaptureArgs,
): Promise<void> {
  const out = need(args, 'out');
  const filingFlag = args.flags.get('filing');
  const registrant = args.flags.get('registrant') ?? null;
  const filings =
    filingFlag === undefined ? null : new Set(filingFlag.split(',').filter((id) => id !== ''));
  if (filings === null && registrant === null) {
    throw new CaptureUsageError('give --filing <id,...> or --registrant <id>');
  }
  if (registrant !== null && !/^[0-9]{1,12}$/.test(registrant)) {
    throw new CaptureUsageError('--registrant is a House registrant id of digits');
  }
  const url = await chosenZip(ctx, kind, format, args);
  const cut: {
    filingId: string;
    bytes: Uint8Array;
    original: string;
    transformations: string[];
  }[] = [];
  const stop: { refused: Error | null } = { refused: null };
  const result = await ctx.fetcher.stream(
    { url, class: 'dataset', maxBytes: HOUSE_LDA_MAX_BYTES },
    async (body) => {
      await readZipSequential(body, async (name, open) => {
        const match = /^(?:.*\/)?([A-Za-z0-9-]{1,64})\.xml$/i.exec(name);
        if (cut.length >= MAX_REPORTS || stop.refused !== null) {
          return 'stop';
        }
        if (match === null) {
          return 'skip';
        }
        const filingId = match[1] ?? '';
        const original = await readAll(open());
        const xml = original.toString('utf8');
        if (!chosen(kind, format, filingId, xml, { filings, registrant })) {
          return 'consume';
        }
        try {
          cut.push({
            filingId,
            original: sha256Hex(original),
            ...cutLdaXml(xml, kind, format, filingId),
          });
        } catch (error) {
          stop.refused = error instanceof Error ? error : new Error(String(error));
          return 'stop';
        }
        return 'consume';
      });
      return 'done';
    },
  );
  if (stop.refused !== null) {
    throw stop.refused;
  }
  if (result.kind !== 'streamed') {
    throw new CaptureUsageError(`the download did not complete: ${result.kind}`);
  }
  if (cut.length === 0) {
    throw new CaptureUsageError('no chosen report was found in the zip');
  }
  await mkdir(out, { recursive: true });
  for (const report of cut) {
    const file =
      kind === 'ld203' ? `ld203-org-${report.filingId}.xml` : `ld2-${report.filingId}.xml`;
    await writeSavedSample(join(out, file), report.bytes, {
      url,
      fetchedAt: ctx.now.toISOString(),
      contentType: 'application/xml',
      originalSha256: report.original,
      transformations: report.transformations,
    });
  }
}

/** Runs one capture; 2 on a usage error, while the format is unrecorded, or on the pipeline's home. */
export async function runHouseLdaCapture(
  argv: readonly string[],
  format: HouseLdaFormat | null = HOUSE_LDA_FORMAT,
): Promise<number> {
  if (format === null) {
    fail('format_unrecorded');
    return 2;
  }
  let args: CaptureArgs;
  try {
    args = parseCaptureArgs(argv);
    need(args, 'out');
    if (!['ld203', 'ld2', 'lists'].includes(args.kind)) {
      throw new CaptureUsageError(`unknown kind: ${args.kind}`);
    }
  } catch (error) {
    fail(error instanceof Error ? error.message : 'bad arguments');
    return 2;
  }
  const env = loadEnv();
  if (env.DATA_BUCKET === HOME_BUCKET) {
    fail("house-lda-capture never uses the pipeline's home");
    return 2;
  }
  const config = dataBucketConfig(env);
  const client = createS3Client(config);
  try {
    await ensureBucket(client, config.bucket);
  } finally {
    client.destroy();
  }
  const log = createLogger({ service: 'pipeline', level: env.LOG_LEVEL });
  const bucket = createDataBucket(config, { dryRun: false, log });
  const fetcher = await defaultCliDeps().makeFetcher(env, bucket, log);
  if (fetcher === null) {
    fail('the fetcher refused to start');
    return 2;
  }
  const ctx = createRunContext({ env, now: new Date(), bucket, fetcher, log });
  try {
    if (args.kind === 'lists') {
      await captureLists(ctx, args);
    } else {
      await captureReports(ctx, args.kind as LdaKind, format, args);
    }
  } catch (error) {
    if (error instanceof CaptureUsageError) {
      fail(error.message);
      return 2;
    }
    throw error;
  }
  return 0;
}

const entryPoint = process.argv[1];
if (entryPoint !== undefined && realpathSync(entryPoint) === fileURLToPath(import.meta.url)) {
  process.exitCode = await runHouseLdaCapture(process.argv.slice(2));
}
