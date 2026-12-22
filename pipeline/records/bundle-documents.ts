// PIPE-records-bundle's person documents: every scope's newest complete `s13-records-documents`
// output (so a scope the run did not rebuild carries its last good output), the manifest's
// `document_publishers` block from data/sources.yaml's hosts, the texts the ethics quotes ground in
// (`document_texts`, each a UTF-8 file of the bundle), the pipeline side of `records_gate_11`, the
// personal-data scan of titles and quotes, and the scopes' person-match queues. The bundle carries
// `person_documents` every time, empty when no scope has an output.
import { createHash } from 'node:crypto';
import { looksPersonal } from '@citizenrun/shared';
import { BPersonDocumentSchema, hostMatchesPattern } from '@citizenrun/shared/kinds';
import type { BPersonDocument, KindManifest } from '@citizenrun/shared/kinds';
import { z } from 'zod';
import type { SourcesFile } from '../bundle/attribution.ts';
import { encodeFile } from '../bundle/files.ts';
import { bucketKeys, recordsReportKey } from '../lib/bucket.ts';
import {
  StageOutputMismatchError,
  StageOutputMissingError,
  readStageMeta,
  readStageRows,
  stageFileObjectName,
} from '../lib/runner.ts';
import type { RunContext, StageMeta } from '../lib/runner.ts';
import {
  DOCUMENTS_QUEUE_FILE,
  DOCUMENTS_STAGE,
  DOCUMENT_TEXTS_FILE,
  DocumentTextRowSchema,
  PERSON_DOCUMENTS_FILE,
} from './documents.ts';
import type { DocumentTextRow } from './documents.ts';

/** The folder of the bundle the document texts are written in. */
export const DOCUMENT_TEXTS_DIR = 'document-texts';

export type DocumentsOutput = {
  readonly scope: string;
  readonly rows: readonly BPersonDocument[];
  readonly texts: readonly DocumentTextRow[];
  readonly meta: StageMeta;
  /** The SHA-256 of each file the bundle reads, by file name, for the nothing-new rule. */
  readonly fileSha: Readonly<Record<string, string>>;
};

const LooseRowSchema = z.record(z.string(), z.unknown());
const SCOPE_META = /^([A-Z]{2})\/_meta\.json$/;

/** The scopes with a `_meta.json` under the documents stage, sorted. */
async function documentScopes(ctx: RunContext): Promise<string[]> {
  const sample = bucketKeys.stageMeta(DOCUMENTS_STAGE, 'US');
  const prefix = sample.slice(0, sample.length - 'US/_meta.json'.length);
  const scopes: string[] = [];
  for await (const info of ctx.bucket.list(prefix)) {
    const scope = SCOPE_META.exec(info.key.slice(prefix.length))?.[1];
    if (scope !== undefined) scopes.push(scope);
  }
  return scopes.sort();
}

/**
 * Each scope's newest complete documents output. A scope whose files do not match its
 * `_meta.json` is left out and logged by its code; its rows are not in this bundle.
 */
export async function readDocumentsOutputs(ctx: RunContext): Promise<DocumentsOutput[]> {
  const out: DocumentsOutput[] = [];
  for (const scope of await documentScopes(ctx)) {
    const meta = await readStageMeta(ctx.bucket, DOCUMENTS_STAGE, scope);
    const rowsEntry = meta?.files.find((file) => file.name === PERSON_DOCUMENTS_FILE);
    const textsEntry = meta?.files.find((file) => file.name === DOCUMENT_TEXTS_FILE);
    if (meta === null || rowsEntry === undefined || textsEntry === undefined) {
      ctx.log.warn('records.documents_output_incomplete', { scope });
      continue;
    }
    try {
      const rows: BPersonDocument[] = [];
      for await (const row of readStageRows(
        ctx.bucket,
        DOCUMENTS_STAGE,
        scope,
        PERSON_DOCUMENTS_FILE,
        LooseRowSchema,
      )) {
        rows.push(row as unknown as BPersonDocument);
      }
      const texts: DocumentTextRow[] = [];
      for await (const row of readStageRows(
        ctx.bucket,
        DOCUMENTS_STAGE,
        scope,
        DOCUMENT_TEXTS_FILE,
        DocumentTextRowSchema,
      )) {
        texts.push(row);
      }
      out.push({
        scope,
        rows,
        texts,
        meta,
        fileSha: {
          [PERSON_DOCUMENTS_FILE]: rowsEntry.sha256,
          [DOCUMENT_TEXTS_FILE]: textsEntry.sha256,
        },
      });
    } catch (error) {
      if (error instanceof StageOutputMismatchError || error instanceof StageOutputMissingError) {
        ctx.log.warn('records.documents_output_mismatch', { scope });
        continue;
      }
      throw error;
    }
  }
  return out;
}

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

/** Every scope's rows and texts as one set, rows sorted by `source_key`, texts by hash, each once. */
export function mergeDocuments(outputs: readonly DocumentsOutput[]): {
  rows: BPersonDocument[];
  texts: Map<string, string>;
  duplicate: string | null;
} {
  const rows = new Map<string, BPersonDocument>();
  const texts = new Map<string, string>();
  let duplicate: string | null = null;
  for (const output of outputs) {
    for (const row of output.rows) {
      if (rows.has(row.source_key)) {
        duplicate ??= `person_documents ${row.source_key}`;
        continue;
      }
      rows.set(row.source_key, row);
    }
    for (const text of output.texts) texts.set(text.sha256, text.text);
  }
  return {
    rows: [...rows.values()].sort((a, b) => byteOrder(a.source_key, b.source_key)),
    texts,
    duplicate,
  };
}

/**
 * The `document_publishers` block: each publisher of the rows with its hosts from
 * data/sources.yaml. A publisher with no entry or no hosts is named in `missing`.
 */
export function documentPublishers(
  rows: readonly Pick<BPersonDocument, 'publisher'>[],
  sources: SourcesFile,
): { block: Record<string, string[]>; missing: string[] } {
  const byId = new Map(sources.map((entry) => [entry.id, entry]));
  const block: Record<string, string[]> = {};
  const missing: string[] = [];
  for (const publisher of [...new Set(rows.map((row) => row.publisher))].sort(byteOrder)) {
    const hosts = byId.get(publisher)?.hosts ?? [];
    if (hosts.length === 0 || byId.get(publisher)?.forbidden === true) {
      missing.push(publisher);
      continue;
    }
    block[publisher] = [...new Set(hosts.map((host) => host.toLowerCase()))].sort(byteOrder);
  }
  return { block, missing };
}

function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname;
  } catch {
    return null;
  }
}

type GateResult = { name: string; passed: boolean; detail: string };

function gateResult(name: string, checked: number, failures: readonly string[]): GateResult {
  const unique = [...new Set(failures)];
  const detail =
    unique.length === 0
      ? `checked ${String(checked)}; failed 0`
      : `checked ${String(checked)}; failed ${String(unique.length)}: ${unique.slice(0, 20).join(', ')}`;
  return { name, passed: unique.length === 0, detail: detail.slice(0, 2000) };
}

/**
 * The pipeline side of `records_gate_11 person_documents` (blocking): every row parses, its
 * `source_key` is unique, its `person_key` resolves (a person of the `full` bundle or a `filing:`
 * key, F9), both URLs' hosts are on its publisher's hosts in `document_publishers`, and an ethics
 * row's quote is a substring of the text its `quote_text_sha256` names, whose bytes hash to it.
 */
export function documentsGate(
  rows: readonly BPersonDocument[],
  i: {
    readonly publishers: Readonly<Record<string, readonly string[]>>;
    readonly texts: ReadonlyMap<string, string>;
    readonly knownPerson: (personKey: string) => boolean;
    readonly onFailure?: (reason: 'schema' | 'person_missing' | 'host' | 'quote') => void;
  },
): GateResult {
  const failures: string[] = [];
  const seen = new Set<string>();
  const textOk = new Map<string, boolean>();
  for (const row of rows) {
    const key = typeof row.source_key === 'string' ? row.source_key : '(no key)';
    if (!BPersonDocumentSchema.safeParse(row).success || seen.has(key)) {
      failures.push(key);
      i.onFailure?.('schema');
      seen.add(key);
      continue;
    }
    seen.add(key);
    if (!row.person_key.startsWith('filing:') && !i.knownPerson(row.person_key)) {
      failures.push(key);
      i.onFailure?.('person_missing');
      continue;
    }
    const hosts = Object.hasOwn(i.publishers, row.publisher)
      ? (i.publishers[row.publisher] ?? [])
      : [];
    const onHosts = (url: string): boolean => {
      const host = hostOf(url);
      return host !== null && hosts.some((pattern) => hostMatchesPattern(pattern, host));
    };
    if (!onHosts(row.document_url) || !onHosts(row.source_url)) {
      failures.push(key);
      i.onFailure?.('host');
      continue;
    }
    if (row.quote !== null) {
      const sha = row.quote_text_sha256 ?? '';
      const text = i.texts.get(sha);
      let hashes = textOk.get(sha);
      if (hashes === undefined) {
        hashes = text !== undefined && sha256Hex(Buffer.from(text, 'utf8')) === sha;
        textOk.set(sha, hashes);
      }
      if (text === undefined || !hashes || !text.includes(row.quote)) {
        failures.push(key);
        i.onFailure?.('quote');
      }
    }
  }
  return gateResult('records_gate_11', rows.length, failures);
}

/** `personal_data` over the documents' titles and quotes (the loader scans the same two fields). */
export function documentsPersonalData(rows: readonly BPersonDocument[]): string[] {
  const failures: string[] = [];
  for (const row of rows) {
    if (looksPersonal(row.title)) failures.push(`person_documents ${row.source_key} title`);
    if (row.quote !== null && looksPersonal(row.quote)) {
      failures.push(`person_documents ${row.source_key} quote`);
    }
  }
  return failures;
}

/** One text file of the bundle: its listing in `document_texts` and its bytes. */
export type EncodedText = {
  readonly entry: NonNullable<KindManifest['document_texts']>[number];
  readonly bytes: Uint8Array;
};

/** The texts the rows' quotes name, each a UTF-8 file `document-texts/<sha>.txt`, in hash order. */
export function encodeDocumentTexts(
  rows: readonly BPersonDocument[],
  texts: ReadonlyMap<string, string>,
): EncodedText[] {
  const wanted = [
    ...new Set(
      rows.flatMap((row) => (row.quote_text_sha256 === null ? [] : [row.quote_text_sha256])),
    ),
  ].sort(byteOrder);
  const out: EncodedText[] = [];
  for (const sha of wanted) {
    const text = texts.get(sha);
    if (text === undefined) continue;
    const bytes = new Uint8Array(Buffer.from(text, 'utf8'));
    out.push({
      entry: {
        sha256: sha256Hex(bytes),
        path: `${DOCUMENT_TEXTS_DIR}/${sha}.txt`,
        bytes: bytes.length,
      },
      bytes,
    });
  }
  return out;
}

/** The `person_documents` file: every row, sorted by `source_key`, keys in schema order. */
export function encodePersonDocuments(rows: readonly BPersonDocument[]): {
  bytes: Uint8Array;
  sha256: string;
  rows: number;
} {
  return encodeFile(rows, BPersonDocumentSchema, PERSON_DOCUMENTS_FILE);
}

/** Each scope's person-match queue, copied to `reports/records/<version>/queues/documents-<scope>.json`. */
export async function copyDocumentQueues(
  ctx: RunContext,
  version: string,
  outputs: readonly DocumentsOutput[],
): Promise<number> {
  let copied = 0;
  for (const output of outputs) {
    if (!output.meta.files.some((file) => file.name === DOCUMENTS_QUEUE_FILE)) continue;
    const bytes = await ctx.bucket.getBytes(
      bucketKeys.stageOut(DOCUMENTS_STAGE, output.scope, stageFileObjectName(DOCUMENTS_QUEUE_FILE)),
    );
    if (bytes === null) continue;
    await ctx.bucket.putBytes(
      recordsReportKey(version, `queues/documents-${output.scope}.json`),
      bytes,
      'application/json',
    );
    copied += 1;
  }
  return copied;
}
