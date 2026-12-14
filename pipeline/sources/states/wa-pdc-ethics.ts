// Washington Public Disclosure Commission records (PIPE-records-documents, D-942 O-M): enforcement
// cases with a published final disposition (`a4ma-dq6s`) joined to their disposition documents
// (`ub89-7wbv`) as `state_final_order` documents, and the index of financial affairs statements
// (`ehbc-shxw`, F-1) as statement links. A case still open, under investigation or pending is never
// listed (D-942). Only the columns named below are requested: no complainant, description, penalty or
// payment amount, and no candidacy with its address. The respondent's and filer's names are kept in
// memory for matching and never logged or stored here.
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { hasStoredText, readDocument, readPage, urlPathId } from '../house-ethics.ts';
import type {
  EthicsDocument,
  ListingCheck,
  RequestOptions,
  SeenDocument,
} from '../house-ethics.ts';
import { appendAll } from '../../lib/arrays.ts';

export type { EthicsDocument, ListingCheck, SeenDocument } from '../house-ethics.ts';

export const WA_CASES_DATASET = 'a4ma-dq6s';
export const WA_CASE_DOCUMENTS_DATASET = 'ub89-7wbv';
export const WA_F1_DATASET = 'ehbc-shxw';
export const WA_F1_SOURCE_URL = `https://data.wa.gov/d/${WA_F1_DATASET}`;
export const SOCRATA_PAGE_ROWS = 50_000;

const CASE_PAGE_HOST = 'www.pdc.wa.gov';
const DOCUMENT_HOST = 'wapdc-document-images-prod.s3.us-west-2.amazonaws.com';
const STATEMENT_HOST = 'my.pdc.wa.gov';
const DISPOSITION_MAX = 200;

/**
 * The case statuses that are a published final disposition, as the dataset spells them. Any other
 * status (an investigation, an assessment, a scheduled hearing, a referral or action in progress,
 * a pending deferral, none, or a status this list does not know) is skipped.
 */
export const WA_FINAL_STATUSES: ReadonlySet<string> = new Set([
  'Case Closed with No Evidence of Violations',
  'Case Closed with Reminder',
  'Case Closed with Written Warning',
  'Closed',
  'Closed Administratively',
  'Dismissed by Commission',
  'Dismissed by Executive Director',
  'Dismissed with Concurrence of the Chair',
  'No Jurisdiction',
  'Resolved as Remedial Violation',
  'Resolved by Attorney General - No Violation',
  'Resolved by Attorney General - Violation',
  'Resolved by Citizen Under RCW 42.17A.765 - Violation',
  'Resolved through Complaint Publication Process',
  'Resolved through Deferred Enforcement',
  'Resolved through Statement of Understanding (SOU)',
  'Resolved under local law',
  'Resolved with Technical Correction',
  'Violation Found by Commission',
]);

/** The statuses of a case still in progress: skipped and counted as open. */
export const WA_OPEN_STATUSES: ReadonlySet<string> = new Set([
  'Action Commenced by Attorney General',
  'Action Commenced by Citizen under Chapter 42.17A RCW',
  'Assessment of Facts',
  'Investigation of Possible Violation',
  'Pending Deferred Enforcement',
  'Referred to Attorney General by Commission',
  'Scheduled for Brief Hearing',
  'Scheduled for Full Commission Hearing',
]);

/**
 * The document types that record a case's disposition. A complaint, a response, a hearing notice,
 * a referral and an untyped attachment are not read.
 */
export const WA_DISPOSITION_DOCUMENT_TYPES: readonly string[] = [
  'Closed administratively',
  'Closed with no evidence of violation',
  'Commission order',
  'Dismissal',
  'Reminder',
  'Remedial resolution',
  'Resolved under local law',
  'Statement of understanding',
  'Stipulation',
  'Technical correction',
  'Warning',
];

/** A financial affairs statement (F-1) as a link with its index facts (kind `statement_of_economic_interest`). */
export type WaStatementLink = {
  publisher: 'wa-pdc-f1';
  kind: 'statement_of_economic_interest';
  documentId: string; // the PDC's statement id
  filerName: string; // memory only
  year: number | null; // the year the statement's period ends
  filedOn: string | null;
  documentUrl: string;
  sourceUrl: string;
};

export type WaCounts = {
  cases: number;
  /** Cases whose status is still open. */
  open: number;
  /** Cases with no status or a status neither list knows: skipped. */
  unknownStatus: number;
  /** Final cases with no disposition document. */
  noDocument: number;
  fetched: number;
  reused: number;
  scanned: number;
  unreadable: number;
  /** Documents listed without their text, at the caller's choice. */
  textNotRead: number;
  statements: number;
  /** Index rows without an id, a name or an https statement link. */
  statementsSkipped: number;
};

export type WaReadOptions = {
  readonly prior?: readonly ListingCheck[];
  /** Documents read on an earlier run, by document URL. */
  readonly known?: ReadonlyMap<string, SeenDocument>;
  /** Whether a final document's text is read; all are read when absent. */
  readonly readText?: (document: EthicsDocument) => boolean;
};

export type WaRead = {
  documents: EthicsDocument[];
  statements: WaStatementLink[];
  listings: ListingCheck[];
  seen: SeenDocument[];
  changed: boolean;
  counts: WaCounts;
  /** `refused`, `deferred`, `dataset_failed:<dataset>`, `dataset_changed:<dataset>`, `documents_unreadable`. */
  faults: string[];
};

const UrlFieldSchema = z.object({ url: z.string() }).nullish();

const CaseRowSchema = z.object({
  case: z.string().min(1),
  closed: z.string().optional(),
  respondent: z.string().optional(),
  status: z.string().optional(),
  url: UrlFieldSchema,
});
type CaseRow = z.infer<typeof CaseRowSchema>;

const DocumentRowSchema = z.object({
  case: z.string().min(1),
  document_type: z.string().optional(),
  url: UrlFieldSchema,
  case_url: UrlFieldSchema,
});
type DocumentRow = z.infer<typeof DocumentRowSchema>;

const StatementRowSchema = z.object({
  id: z.string().regex(/^\d{1,20}$/u),
  name: z.string().optional(),
  receipt_date: z.string().optional(),
  period_end: z.string().optional(),
  url: UrlFieldSchema,
});

function soqlList(values: readonly string[]): string {
  return values.map((value) => `'${value.replace(/'/g, "''")}'`).join(', ');
}

/** A SoQL query of one page of a data.wa.gov dataset, naming only the columns read. */
export function socrataUrl(
  dataset: string,
  query: { select: readonly string[]; where?: string; order: string; offset: number },
): string {
  const params = [
    `$select=${encodeURIComponent(query.select.join(','))}`,
    ...(query.where === undefined ? [] : [`$where=${encodeURIComponent(query.where)}`]),
    `$order=${encodeURIComponent(query.order)}`,
    `$limit=${String(SOCRATA_PAGE_ROWS)}`,
    `$offset=${String(query.offset)}`,
  ];
  return `https://data.wa.gov/resource/${dataset}.json?${params.join('&')}`;
}

/** The ISO date of a Socrata floating timestamp (`2026-10-22T00:00:00.000`); null otherwise. */
export function socrataDate(value: string | undefined): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})(T|$)/u.exec(value ?? '');
  if (match === null) {
    return null;
  }
  const at = new Date(`${match[1] ?? ''}-${match[2] ?? ''}-${match[3] ?? ''}T00:00:00.000Z`);
  return Number.isNaN(at.getTime()) ? null : at.toISOString().slice(0, 10);
}

/** An https URL on `host`, kept whole (a statement's link carries its id in the fragment); null otherwise. */
function urlOn(value: string | undefined, host: string): string | null {
  if (value === undefined) {
    return null;
  }
  try {
    const url = new URL(value.trim());
    return url.protocol === 'https:' && url.hostname.toLowerCase() === host ? url.href : null;
  } catch {
    return null;
  }
}

const API: RequestOptions = { class: 'api' };
const DOCUMENT: RequestOptions = { class: 'crawl', state: 'WA' };

type DatasetRead =
  | { kind: 'rows'; rows: unknown[]; checks: ListingCheck[]; changed: boolean }
  | { kind: 'refused' }
  | { kind: 'deferred' }
  | { kind: 'failed' }
  | { kind: 'layout_changed' };

/** Every page of a query, each by a conditional request against the prior checks. */
async function readDataset(
  ctx: RunContext,
  dataset: string,
  query: { select: readonly string[]; where?: string; order: string },
  prior: ReadonlyMap<string, ListingCheck>,
): Promise<DatasetRead> {
  const rows: unknown[] = [];
  const checks: ListingCheck[] = [];
  let changed = false;
  for (let offset = 0; ; offset += SOCRATA_PAGE_ROWS) {
    const url = socrataUrl(dataset, { ...query, offset });
    const page = await readPage(ctx, url, prior.get(url), { ...API, format: 'json' });
    if (page.kind !== 'page') {
      return { kind: page.kind };
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(page.body);
    } catch {
      return { kind: 'layout_changed' };
    }
    if (!Array.isArray(parsed)) {
      return { kind: 'layout_changed' };
    }
    checks.push(page.check);
    changed ||= page.changed;
    appendAll(rows, parsed as unknown[]);
    if (parsed.length < SOCRATA_PAGE_ROWS) {
      return { kind: 'rows', rows, checks, changed };
    }
  }
}

function parseRows<T>(rows: readonly unknown[], schema: z.ZodType<T>): T[] | null {
  const out: T[] = [];
  for (const row of rows) {
    const parsed = schema.safeParse(row);
    if (!parsed.success) {
      return null;
    }
    out.push(parsed.data);
  }
  return out;
}

export function emptyWaCounts(): WaCounts {
  return {
    cases: 0,
    open: 0,
    unknownStatus: 0,
    noDocument: 0,
    fetched: 0,
    reused: 0,
    scanned: 0,
    unreadable: 0,
    textNotRead: 0,
    statements: 0,
    statementsSkipped: 0,
  };
}

/** The listed documents of the final cases, before any text is read. */
export function finalOrderDocuments(
  cases: readonly CaseRow[],
  documents: readonly DocumentRow[],
  counts: WaCounts,
): EthicsDocument[] {
  const byCase = new Map<string, DocumentRow[]>();
  for (const row of documents) {
    const list = byCase.get(row.case) ?? [];
    list.push(row);
    byCase.set(row.case, list);
  }
  const out: EthicsDocument[] = [];
  const seen = new Set<string>();
  for (const row of cases) {
    counts.cases += 1;
    const status = (row.status ?? '').trim();
    if (WA_OPEN_STATUSES.has(status)) {
      counts.open += 1;
      continue;
    }
    if (!WA_FINAL_STATUSES.has(status)) {
      counts.unknownStatus += 1;
      continue;
    }
    const listed = (byCase.get(row.case) ?? []).filter((doc) =>
      WA_DISPOSITION_DOCUMENT_TYPES.includes((doc.document_type ?? '').trim()),
    );
    const respondent = (row.respondent ?? '').replace(/\s+/g, ' ').trim();
    let found = 0;
    for (const doc of listed) {
      const documentUrl = urlOn(doc.url?.url, DOCUMENT_HOST);
      const sourceUrl = urlOn(doc.case_url?.url ?? row.url?.url, CASE_PAGE_HOST);
      if (documentUrl === null || sourceUrl === null || seen.has(documentUrl)) {
        continue;
      }
      seen.add(documentUrl);
      found += 1;
      out.push({
        publisher: 'wa-pdc-enforcement',
        documentId: urlPathId(documentUrl),
        kind: 'state_final_order',
        title: (doc.document_type ?? '').trim(),
        publishedOn: socrataDate(row.closed),
        documentUrl,
        sourceUrl,
        textSha256: null,
        disposition: status.slice(0, DISPOSITION_MAX),
        namedPersons: respondent === '' ? [] : [respondent],
      });
    }
    if (found === 0) {
      counts.noDocument += 1;
    }
  }
  return out;
}

const CASE_COLUMNS = ['case', 'closed', 'respondent', 'status', 'url'] as const;
const DOCUMENT_COLUMNS = ['case', 'document_type', 'url', 'case_url'] as const;
const STATEMENT_COLUMNS = ['id', 'name', 'receipt_date', 'period_end', 'url'] as const;

/** The final orders with their texts read (a scan or an unreadable document is skipped). */
export async function readWaPdcEnforcement(
  ctx: RunContext,
  opts: WaReadOptions = {},
): Promise<Omit<WaRead, 'statements'>> {
  const prior = new Map((opts.prior ?? []).map((check) => [check.url, check]));
  const counts = emptyWaCounts();
  const listings: ListingCheck[] = [];
  const nothing = (fault: string, changed = false) => ({
    documents: [],
    listings,
    seen: [],
    changed,
    counts,
    faults: [fault],
  });
  const cases = await readDataset(
    ctx,
    WA_CASES_DATASET,
    { select: CASE_COLUMNS, order: ':id' },
    prior,
  );
  if (cases.kind !== 'rows') {
    return nothing(datasetFault(cases.kind, WA_CASES_DATASET));
  }
  appendAll(listings, cases.checks);
  const attachments = await readDataset(
    ctx,
    WA_CASE_DOCUMENTS_DATASET,
    {
      select: DOCUMENT_COLUMNS,
      where: `document_type in (${soqlList(WA_DISPOSITION_DOCUMENT_TYPES)})`,
      order: ':id',
    },
    prior,
  );
  if (attachments.kind !== 'rows') {
    return nothing(datasetFault(attachments.kind, WA_CASE_DOCUMENTS_DATASET), cases.changed);
  }
  appendAll(listings, attachments.checks);
  const changed = cases.changed || attachments.changed;
  const caseRows = parseRows(cases.rows, CaseRowSchema);
  const documentRows = parseRows(attachments.rows, DocumentRowSchema);
  if (caseRows === null) {
    return nothing(`dataset_changed:${WA_CASES_DATASET}`, changed);
  }
  if (documentRows === null) {
    return nothing(`dataset_changed:${WA_CASE_DOCUMENTS_DATASET}`, changed);
  }
  const listed = finalOrderDocuments(caseRows, documentRows, counts);
  const documents: EthicsDocument[] = [];
  const seen: SeenDocument[] = [];
  for (const document of listed) {
    if (opts.readText !== undefined && !opts.readText(document)) {
      counts.textNotRead += 1;
      documents.push(document);
      continue;
    }
    const known = opts.known?.get(document.documentUrl);
    if (known !== undefined && (await hasStoredText(ctx, known.textSha256))) {
      counts.reused += 1;
      seen.push(known);
      documents.push({ ...document, textSha256: known.textSha256 });
      continue;
    }
    const read = await readDocument(ctx, document.documentUrl, DOCUMENT);
    if (read.kind === 'refused' || read.kind === 'deferred') {
      return nothing(read.kind, changed);
    }
    if (read.kind === 'scan') {
      counts.scanned += 1;
      continue;
    }
    if (read.kind === 'unreadable') {
      counts.unreadable += 1;
      continue;
    }
    counts.fetched += 1;
    seen.push({
      entryUrl: document.documentUrl,
      documentUrl: document.documentUrl,
      textSha256: read.textSha256,
    });
    documents.push({ ...document, textSha256: read.textSha256 });
  }
  return {
    documents,
    listings,
    seen,
    changed,
    counts,
    faults: counts.unreadable > 0 ? ['documents_unreadable'] : [],
  };
}

function datasetFault(
  kind: 'refused' | 'deferred' | 'failed' | 'layout_changed',
  dataset: string,
): string {
  switch (kind) {
    case 'refused':
    case 'deferred':
      return kind;
    case 'failed':
      return `dataset_failed:${dataset}`;
    case 'layout_changed':
      return `dataset_changed:${dataset}`;
  }
}

/** The F-1 index as statement links: id, filer's name (memory), year, receipt date and the link. */
export async function readWaPdcStatements(
  ctx: RunContext,
  opts: Pick<WaReadOptions, 'prior'> = {},
): Promise<{
  statements: WaStatementLink[];
  listings: ListingCheck[];
  changed: boolean;
  counts: Pick<WaCounts, 'statements' | 'statementsSkipped'>;
  faults: string[];
}> {
  const prior = new Map((opts.prior ?? []).map((check) => [check.url, check]));
  const counts = { statements: 0, statementsSkipped: 0 };
  const read = await readDataset(
    ctx,
    WA_F1_DATASET,
    { select: STATEMENT_COLUMNS, order: ':id' },
    prior,
  );
  if (read.kind !== 'rows') {
    return {
      statements: [],
      listings: [],
      changed: false,
      counts,
      faults: [datasetFault(read.kind, WA_F1_DATASET)],
    };
  }
  const statements: WaStatementLink[] = [];
  for (const raw of read.rows) {
    const parsed = StatementRowSchema.safeParse(raw);
    const row = parsed.success ? parsed.data : null;
    const name = (row?.name ?? '').replace(/\s+/g, ' ').trim();
    const documentUrl = urlOn(row?.url?.url, STATEMENT_HOST);
    if (row === null || name === '' || documentUrl === null) {
      counts.statementsSkipped += 1;
      continue;
    }
    const periodEnd = socrataDate(row.period_end);
    counts.statements += 1;
    statements.push({
      publisher: 'wa-pdc-f1',
      kind: 'statement_of_economic_interest',
      documentId: row.id,
      filerName: name,
      year: periodEnd === null ? null : Number(periodEnd.slice(0, 4)),
      filedOn: socrataDate(row.receipt_date),
      documentUrl,
      sourceUrl: WA_F1_SOURCE_URL,
    });
  }
  return { statements, listings: read.checks, changed: read.changed, counts, faults: [] };
}

/** Both Washington readers: the final orders and the statement links. */
export async function readWaPdcEthics(ctx: RunContext, opts: WaReadOptions = {}): Promise<WaRead> {
  const enforcement = await readWaPdcEnforcement(ctx, opts);
  const statements = await readWaPdcStatements(
    ctx,
    opts.prior === undefined ? {} : { prior: opts.prior },
  );
  return {
    documents: enforcement.documents,
    statements: statements.statements,
    listings: [...enforcement.listings, ...statements.listings],
    seen: enforcement.seen,
    changed: enforcement.changed || statements.changed,
    counts: { ...enforcement.counts, ...statements.counts },
    faults: [...enforcement.faults, ...statements.faults],
  };
}
