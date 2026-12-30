// PIPE-records-documents: `records-documents --scope <US|ST[,ST...]|all> [--if-changed]`, stage
// `s13-records-documents`. For one scope: the readers (US: the House Clerk's financial disclosure
// index, House Ethics, Senate Ethics and CourtListener's index of judges' financial disclosure
// reports; WA: the PDC's enforcement records and F-1 statement index; each further state: the
// readers of its row of STATE_READERS, its judicial conduct commission's included),
// the person match (M1 to M4), the grounded quote of each ethics document (Q1), and one
// `person_documents` row per document and linked person, beside the texts the quotes ground in. The
// daily change test (D-945) compares the Clerk's current-year edition and each listing's text hash
// with `pipeline-state/records/documents/<source id>.json`, which is written only after the output
// commits. Nothing of a filing's contents is read; names stay in memory and logs carry counts.
import { createHash } from 'node:crypto';
import { BPersonDocumentSchema } from '@citizenrun/shared/kinds';
import type { BPersonDocument } from '@citizenrun/shared/kinds';
import { Hex64Schema, IsoInstantSchema } from '@citizenrun/shared';
import { z } from 'zod';
import { RECORDS_PREFIXES } from '../lib/bucket.ts';
import type { RunContext, StageModule, StageOptions, StageResult } from '../lib/runner.ts';
import { notePolls } from '../lib/freshness.ts';
import { DatasetRecordMissingError, datasetEntry } from '../sources/dataset.ts';
import { HOUSE_FD_DATASET, houseFdYears, houseFdZipUrl } from '../sources/house-fd.ts';
import type { HouseFdFiling, HouseFdRead } from '../sources/house-fd.ts';
import type {
  EthicsDocument,
  EthicsRead,
  EthicsReadOptions,
  ListingCheck,
  SeenDocument,
} from '../sources/house-ethics.ts';
import type { WaRead, WaReadOptions, WaStatementLink } from '../sources/states/wa-pdc-ethics.ts';
import { NY_READERS } from '../sources/states/ny-ethics.ts';
import type {
  StateEthicsDocument,
  StateReaderRow,
  StateReaders,
  StateStatementLink,
  StateStatementsRead,
} from '../sources/states/ny-ethics.ts';
import { WV_READERS } from '../sources/states/wv-ethics.ts';
import { NJ_READERS } from '../sources/states/nj-fds.ts';
import { ETHICS_BATCH1_READERS } from '../sources/ethics-batch1.ts';
import type { Batch1State } from '../sources/ethics-batch1.ts';
import { KY_READERS, NV_READERS, OK_READERS, SC_READERS } from '../sources/ethics-batch2.ts';
import {
  AR_READERS,
  DC_READERS,
  ND_READERS,
  NH_READERS,
  VT_READERS,
} from '../sources/ethics-batch3.ts';
import {
  CA_FPPC_STATEMENT_READER,
  FL_ETHICS_SEI_STATEMENT_READER,
  MA_SEI_READERS,
  NJ_ELEC_PFDS_STATEMENT_READER,
  OH_SEI_READERS,
  PA_SEI_READERS,
  VA_SEI_READERS,
} from '../sources/ethics-batch4.ts';
import {
  CA_JUDICIAL_READERS,
  CL_FD_SOURCE,
  TX_JUDICIAL_READERS,
  clFdKind,
} from '../sources/judicial-disclosures.ts';
import type { ClFdRead, ClFdReadOptions } from '../sources/judicial-disclosures.ts';
import type { PeopleFacts } from './own-words-people.ts';
import {
  buildMemberIndex,
  buildStatementHolders,
  isLink,
  knownPerson,
  matchCandidateFiling,
  matchEthicsName,
  matchMemberFiling,
  matchStateName,
  matchStateStatement,
  nameTokens,
  sharedTokens,
  statementNameAgreesForId,
  tokensAgree,
} from './documents-match.ts';
import type {
  AliasEntry,
  CandidateFiling,
  KnownPerson,
  MatchBasis,
  MatchResult,
  MemberIndex,
  NicknameIndex,
  StatementHolder,
} from './documents-match.ts';
import type { CongressMember } from '../sources/congress-terms.ts';
import { documentQuote } from './documents-quote.ts';

export const DOCUMENTS_STAGE = 's13-records-documents' as const;
export const PERSON_DOCUMENTS_FILE = 'person_documents';
export const DOCUMENT_TEXTS_FILE = 'document_texts';
export const DOCUMENTS_REPORT_FILE = 'report-documents.json';
export const DOCUMENTS_QUEUE_FILE = 'queue-documents.json';

/** The check whose failure keeps the scope's last good output. */
export const HOUSE_FD_UNKNOWN_CODE = 'house_fd_unknown_code';

/** The scopes with readers: the federal sources, then each state's, in this order. */
export const DOCUMENT_SCOPES = [
  'US',
  'WA',
  'NY',
  'WV',
  'SC',
  'OK',
  'KY',
  'NV',
  'NH',
  'ND',
  'AR',
  'DC',
  'VT',
  'TX',
  'CA',
  'FL',
  'GA',
  'IL',
  'MN',
  'CT',
  'NJ',
  'OH',
  'PA',
  'MA',
  'VA',
] as const;
export type DocumentScope = (typeof DOCUMENT_SCOPES)[number];

export function isDocumentScope(value: string): value is DocumentScope {
  return (DOCUMENT_SCOPES as readonly string[]).includes(value);
}

/** The change-test state files of each scope, one per reader (by its source id). */
export const SCOPE_STATES: Readonly<Record<DocumentScope, readonly string[]>> = {
  US: ['house-fd', 'house-ethics', 'senate-ethics', CL_FD_SOURCE],
  WA: ['wa-pdc-enforcement', 'wa-pdc-f1'],
  NY: ['ny-ethics-enforcement', 'ny-ethics-fds'],
  WV: ['wv-ethics-decisions', 'wv-ethics-fds'],
  SC: ['sc-ethics-orders', 'sc-ethics-sei'],
  OK: ['ok-ethics-settlements'],
  KY: ['ky-klec-fds'],
  NV: ['nv-ethics-opinions'],
  NH: ['nh-ethics-complaints'],
  ND: ['nd-ethics-resolutions', 'nd-sos-soi'],
  AR: ['ar-ethics-decisions'],
  DC: ['dc-ethics-orders'],
  VT: ['vt-ethics-fds'],
  TX: ['tx-ethics-orders', 'tx-scjc-sanctions'],
  CA: ['ca-cjp-decisions', 'ca-fppc-form700'],
  FL: ['fl-ethics-orders', 'fl-ethics-sei'],
  GA: ['ga-ethics-orders'],
  IL: ['il-ethics-decisions'],
  MN: ['mn-ethics-enforcement'],
  CT: ['ct-ethics-enforcement'],
  NJ: ['nj-dca-fds', 'nj-doe-school-ethics', 'nj-elec-pfds'],
  OH: ['oh-ethics-fds'],
  PA: ['pa-ethics-sfi'],
  MA: ['ma-ethics-sfi'],
  VA: ['va-coia-sei'],
};

/** The states whose readers share one shape: an ethics reader, a statement reader, or both. */
export type StateReaderScope = Exclude<DocumentScope, 'US' | 'WA'>;

/** A state of the first ethics batch: its final-order reader; none of them publishes a statements listing. */
function batch1Row(state: Batch1State): StateReaders {
  return { ethics: ETHICS_BATCH1_READERS[state] };
}

/** The state reader table: one row per state, registered by its readers' module. */
export const STATE_READERS: Readonly<Record<StateReaderScope, StateReaderRow>> = Object.freeze({
  NY: NY_READERS,
  WV: WV_READERS,
  SC: SC_READERS,
  OK: OK_READERS,
  KY: KY_READERS,
  NV: NV_READERS,
  NH: NH_READERS,
  ND: ND_READERS,
  AR: AR_READERS,
  DC: DC_READERS,
  VT: VT_READERS,
  TX: { ...TX_JUDICIAL_READERS, ...batch1Row('TX') },
  CA: { ...CA_JUDICIAL_READERS, statements: CA_FPPC_STATEMENT_READER },
  FL: { ...batch1Row('FL'), statements: FL_ETHICS_SEI_STATEMENT_READER },
  GA: batch1Row('GA'),
  IL: batch1Row('IL'),
  MN: batch1Row('MN'),
  CT: batch1Row('CT'),
  NJ: {
    ...NJ_READERS,
    extraStatements: [...(NJ_READERS.extraStatements ?? []), NJ_ELEC_PFDS_STATEMENT_READER],
  },
  OH: OH_SEI_READERS,
  PA: PA_SEI_READERS,
  MA: MA_SEI_READERS,
  VA: VA_SEI_READERS,
});

// ---- Kinds -------------------------------------------------------------------------------------

export type FinancialDisclosureKind = Extract<
  BPersonDocument['kind'],
  | 'annual_report'
  | 'periodic_transaction_report'
  | 'candidate_report'
  | 'new_member_report'
  | 'termination_report'
  | 'amendment'
  | 'extension'
>;

/** One filing type code: its kind (null when no kind is that filing) and its title. */
export type FdCodeEntry = {
  readonly kind: FinancialDisclosureKind | null;
  readonly title: string;
};

/**
 * The Clerk's filing type codes, each with the filing type as the Clerk's search results name it
 * (the "Filing" column of the Financial Disclosure Reports Database, read against the index's
 * DocIDs) and the kind it is, one to one. A periodic transaction report is filed under the Clerk's
 * `ptr-pdfs` path and is headed "Periodic Transaction Report". A code the Clerk names that is no
 * kind of report (a blind trust, a notice, a waiver, an exemption, a withdrawal) has a null kind:
 * it is known, counted and writes no row. A code with no entry fails the scope with
 * `house_fd_unknown_code`.
 */
export const FD_KIND_BY_CODE: Readonly<Record<string, FdCodeEntry>> = Object.freeze({
  A: { kind: 'amendment', title: 'FD Amendment' },
  B: { kind: null, title: 'Blind Trust' },
  C: { kind: 'candidate_report', title: 'Candidate/Misc' },
  D: { kind: null, title: 'FEC Non-Filer' },
  E: { kind: null, title: 'Term. Exemption' },
  G: { kind: null, title: 'Gift Waiver' },
  H: { kind: 'new_member_report', title: 'New Filer' },
  O: { kind: 'annual_report', title: 'FD Original' },
  P: { kind: 'periodic_transaction_report', title: 'Periodic Transaction Report' },
  T: { kind: 'termination_report', title: 'Termination' },
  W: { kind: null, title: 'Withdrawal' },
  X: { kind: 'extension', title: 'Extension' },
});

/** The codes of `filings` that FD_KIND_BY_CODE does not list, sorted, each once. */
export function unknownFdCodes(
  filings: readonly Pick<HouseFdFiling, 'filingType'>[],
  table: typeof FD_KIND_BY_CODE = FD_KIND_BY_CODE,
): string[] {
  return [
    ...new Set(filings.map((f) => f.filingType).filter((code) => !Object.hasOwn(table, code))),
  ].sort();
}

/** The F-1 statement's filing type as the Washington PDC names its form. */
export const WA_F1_TITLE = 'Personal Financial Affairs Statement (F-1)';

/** The publisher a state final order is listed under: the dataset that publishes its document. */
const WA_ORDER_PUBLISHER = 'wa-pdc-enforcement-attachments';

// ---- The change-test state ---------------------------------------------------------------------

const ListingCheckSchema = z.strictObject({
  url: z.string().max(2000),
  etag: z.string().max(400).nullable(),
  lastModified: z.string().max(200).nullable(),
  textSha256: Hex64Schema,
  rawKey: z.string().max(600).nullable(),
  checkedAt: IsoInstantSchema,
});
const SeenDocumentSchema = z.strictObject({
  entryUrl: z.string().max(2000),
  documentUrl: z.string().max(2000),
  textSha256: Hex64Schema,
});

/** `pipeline-state/records/documents/<source id>.json`: validators, hashes and ids; no person's name. */
export const DocumentsStateSchema = z.strictObject({
  source: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/),
  checked_at: IsoInstantSchema,
  /** House FD: the edition (download day) each year was read from. */
  editions: z.record(z.string().regex(/^\d{4}$/), z.string().max(40)),
  listings: z.array(ListingCheckSchema),
  seen: z.array(SeenDocumentSchema),
});
export type DocumentsState = z.infer<typeof DocumentsStateSchema>;

export function documentsStateKey(source: string): string {
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(source)) {
    throw new RangeError('not a source id');
  }
  return `${RECORDS_PREFIXES.state}documents/${source}.json`;
}

async function readState(ctx: RunContext, source: string): Promise<DocumentsState | null> {
  return ctx.bucket.readIndexFile(documentsStateKey(source), DocumentsStateSchema);
}

function emptyState(source: string, now: string): DocumentsState {
  return { source, checked_at: now, editions: {}, listings: [], seen: [] };
}

// ---- Dependencies ------------------------------------------------------------------------------

type ListingTest = { changed: boolean; listings: ListingCheck[]; faults: string[] };
type WaEnforcementRead = Omit<WaRead, 'statements'>;
type WaStatementsRead = {
  statements: WaStatementLink[];
  listings: ListingCheck[];
  changed: boolean;
  counts: Record<string, number>;
  faults: string[];
};

/** What the stage reads, each replaceable in a test; `documents-inputs.ts` gives the real ones. */
export type DocumentsDeps = {
  readonly readHouseFd: (ctx: RunContext, years: readonly number[]) => Promise<HouseFdRead>;
  readonly readHouseEthics: (ctx: RunContext, opts: EthicsReadOptions) => Promise<EthicsRead>;
  readonly checkHouseEthics: (
    ctx: RunContext,
    prior: readonly ListingCheck[],
  ) => Promise<ListingTest>;
  readonly readSenateEthics: (ctx: RunContext, opts: EthicsReadOptions) => Promise<EthicsRead>;
  readonly checkSenateEthics: (
    ctx: RunContext,
    prior: readonly ListingCheck[],
  ) => Promise<ListingTest>;
  readonly readWaEnforcement: (ctx: RunContext, opts: WaReadOptions) => Promise<WaEnforcementRead>;
  readonly readWaStatements: (
    ctx: RunContext,
    opts: Pick<WaReadOptions, 'prior'>,
  ) => Promise<WaStatementsRead>;
  /** CourtListener's index of judges' financial disclosure reports. */
  readonly readCourtListenerFd: (ctx: RunContext, opts: ClFdReadOptions) => Promise<ClFdRead>;
  readonly people: (ctx: RunContext) => Promise<PeopleFacts>;
  readonly congress: (ctx: RunContext) => Promise<ReadonlyMap<string, CongressMember>>;
  readonly candidates: (ctx: RunContext) => Promise<readonly CandidateFiling[]>;
  readonly nicknames: (ctx: RunContext) => Promise<NicknameIndex>;
  readonly aliases: (state: string) => readonly AliasEntry[];
  /** The office type ids of data/office-types.yaml, for the state's officeholders (M4 proposals). */
  readonly officeTypeIds: () => Promise<readonly string[]>;
  /** A stored text by its SHA-256 (PIPE-text-extract's cache); null when it is gone. */
  readonly text: (ctx: RunContext, sha: string) => Promise<string | null>;
  /** The state reader table's rows in place of STATE_READERS' (tests). */
  readonly stateReaders?: Partial<Readonly<Record<StateReaderScope, StateReaderRow>>>;
  /** The filing type table in place of FD_KIND_BY_CODE (tests). */
  readonly fdKinds?: typeof FD_KIND_BY_CODE;
};

// ---- The report and the queue ------------------------------------------------------------------

const count = z.int().min(0);

/** The most DocIDs of each list of the report's `name_disagrees`; the counts carry the rest. */
export const NAME_DISAGREES_MAX = 5000;

export const DocumentsReportSchema = z.strictObject({
  scope: z.string(),
  sources: z.array(
    z.strictObject({
      id: z.string(),
      rows: count,
      faults: z.array(z.string().max(200)).max(500),
      counts: z.record(z.string(), count),
    }),
  ),
  unknown_codes: z.array(z.string().max(10)),
  /**
   * The House filings whose seat named a holder (M1: a Member, M2: a filed candidate) whose name
   * disagreed, by DocID, sorted: each is a conflict kept for review, never linked (D-944).
   */
  name_disagrees: z.strictObject({
    m1: z.array(z.string().max(40)).max(NAME_DISAGREES_MAX),
    m2: z.array(z.string().max(40)).max(NAME_DISAGREES_MAX),
  }),
});
export type DocumentsReport = z.infer<typeof DocumentsReportSchema>;

export const DocumentsQueueSchema = z.strictObject({
  scope: z.string(),
  proposals: z.array(
    z.strictObject({
      name: z.string().max(400),
      publisher: z.string(),
      basis: z.enum(['name_tokens']),
      documents: count,
      candidates: z.array(
        z.strictObject({
          person_key: z.string(),
          name: z.string().max(400),
          shared_tokens: z.array(z.string()),
        }),
      ),
    }),
  ),
});
export type DocumentsQueue = z.infer<typeof DocumentsQueueSchema>;

/** One text an ethics quote grounds in, as the stage output carries it. */
export const DocumentTextRowSchema = z.strictObject({
  sha256: Hex64Schema,
  text: z.string().min(1),
});
export type DocumentTextRow = z.infer<typeof DocumentTextRowSchema>;

// ---- Rows --------------------------------------------------------------------------------------

/** The id part of a key for a document that names two or more people: `<document id>.<person>`. */
export function documentIdFor(documentId: string, personKey: string, shared: boolean): string {
  if (!shared) return documentId;
  const person = personKey.replace(/[^A-Za-z0-9._-]/g, '-');
  const joined = `${documentId}.${person}`;
  if (joined.length <= 120) return joined;
  const hash = createHash('sha256').update(personKey, 'utf8').digest('hex').slice(0, 16);
  return `${documentId}.${hash}`;
}

type Counter = Record<string, number>;
function bump(counter: Counter, key: string, by = 1): void {
  counter[key] = (counter[key] ?? 0) + by;
}

type SourceOutcome = {
  id: string;
  rows: BPersonDocument[];
  faults: string[];
  counts: Counter;
  /** House FD only: the DocIDs whose seat holder's name disagreed, by matching rule. */
  nameDisagrees?: { m1: string[]; m2: string[] };
};

type Proposal = DocumentsQueue['proposals'][number];

/** What one scope's build carries between the sources. */
type Build = {
  readonly ctx: RunContext;
  readonly people: PeopleFacts;
  readonly texts: Map<string, string>;
  readonly proposals: Map<string, Proposal>;
  /** The stored text of a hash, read once per build. */
  readonly readText: (sha: string) => Promise<string | null>;
};

function personOf(people: PeopleFacts, personKey: string): KnownPerson | null {
  if (!people.known.has(personKey)) return null;
  const name = people.nameOf(personKey);
  return name === null ? null : knownPerson(personKey, name, people.lastNameOf(personKey));
}

function propose(
  build: Build,
  name: string,
  publisher: string,
  candidates: readonly KnownPerson[],
): void {
  const key = `${publisher}\u0000${name}`;
  const before = build.proposals.get(key);
  if (before !== undefined) {
    before.documents += 1;
    return;
  }
  build.proposals.set(key, {
    name,
    publisher,
    basis: 'name_tokens',
    documents: 1,
    candidates: candidates.map((person) => ({
      person_key: person.personKey,
      name: person.name,
      shared_tokens: sharedTokens(name, person.tokens),
    })),
  });
}

/** House FD filings: M1 for a Member's filing, M2 for a candidate report; a link, never contents. */
function fdRows(
  build: Build,
  read: HouseFdRead,
  index: MemberIndex,
  candidates: readonly CandidateFiling[],
  nicknames: NicknameIndex,
  kinds: typeof FD_KIND_BY_CODE,
): SourceOutcome {
  const counts: Counter = { filings: read.filings.length };
  const rows: BPersonDocument[] = [];
  const nameDisagrees = { m1: [] as string[], m2: [] as string[] };
  const checkedAt = build.ctx.now.toISOString();
  for (const filing of read.filings) {
    const entry = kinds[filing.filingType];
    if (entry === undefined) {
      bump(counts, 'unknown_code');
      continue;
    }
    if (entry.kind === null) {
      bump(counts, `no_kind_${filing.filingType.toLowerCase()}`);
      continue;
    }
    const kind = entry.kind;
    const match =
      kind === 'candidate_report'
        ? matchCandidateFiling(filing, candidates, nicknames)
        : matchMemberFiling(filing, index, nicknames);
    if (!isLink(match)) {
      bump(counts, `unlinked_${match.miss}`);
      if (match.miss === 'name_disagrees') {
        nameDisagrees[kind === 'candidate_report' ? 'm2' : 'm1'].push(filing.docId);
      }
      continue;
    }
    if (!match.personKey.startsWith('filing:') && !build.people.known.has(match.personKey)) {
      bump(counts, 'person_unknown');
      continue;
    }
    bump(counts, `linked_${match.basis}`);
    rows.push({
      source_key: `doc:house-fd:${filing.docId}`,
      person_key: match.personKey,
      scope: 'US',
      family: 'financial_disclosure',
      kind,
      publisher: 'house-fd',
      title: entry.title,
      quote: null,
      report_year: filing.year,
      filed_on: filing.filedOn,
      published_on: null,
      disposition: null,
      filing_type_code: filing.filingType,
      document_url: filing.documentUrl,
      source_url: houseFdZipUrl(filing.year),
      match_basis: match.basis,
      checked_at: checkedAt,
      quote_text_sha256: null,
    });
  }
  return { id: 'house-fd', rows, faults: [...read.faults], counts, nameDisagrees };
}

/**
 * CourtListener's disclosure reports, links only: a report links the person whose people key is the
 * report's CourtListener person (`courtlistener:<id>`, the judge the people bundle holds from the
 * same database) when the filer's name its file is named by agrees with the person's name (two facts,
 * D-944; basis `filing_name`). A report of an unknown type writes no row.
 */
function courtListenerFdRows(build: Build, read: ClFdRead): SourceOutcome {
  const counts: Counter = { ...read.counts, filings: read.disclosures.length };
  const rows: BPersonDocument[] = [];
  const checkedAt = build.ctx.now.toISOString();
  const sourceUrl = read.listings[0]?.url;
  for (const disclosure of read.disclosures) {
    const entry = clFdKind(disclosure);
    if (entry === null) {
      bump(counts, 'no_kind');
      continue;
    }
    const personKey = `courtlistener:${disclosure.personId}`;
    if (!build.people.known.has(personKey)) {
      bump(counts, 'unlinked_no_person');
      continue;
    }
    const name = build.people.nameOf(personKey);
    if (
      name === null ||
      disclosure.filedName === null ||
      !tokensAgree(nameTokens(disclosure.filedName), nameTokens(name))
    ) {
      bump(counts, 'unlinked_name_disagrees');
      continue;
    }
    if (sourceUrl === undefined) continue;
    bump(counts, 'linked_filing_name');
    rows.push({
      source_key: `doc:${CL_FD_SOURCE}:${disclosure.id}`,
      person_key: personKey,
      scope: 'US',
      family: 'financial_disclosure',
      kind: entry.kind,
      publisher: CL_FD_SOURCE,
      title: entry.title,
      quote: null,
      report_year: disclosure.year,
      filed_on: null,
      published_on: null,
      disposition: null,
      filing_type_code: disclosure.reportType,
      document_url: disclosure.documentUrl,
      source_url: sourceUrl,
      match_basis: 'filing_name',
      checked_at: checkedAt,
      quote_text_sha256: null,
    });
  }
  return { id: CL_FD_SOURCE, rows, faults: [...read.faults], counts };
}

/** M3 over the printed name and its leading words, longest first: the first that any Member agrees with decides. */
function matchPrinted(
  name: string,
  chamber: 'rep' | 'sen',
  date: string | null,
  index: MemberIndex,
): MatchResult {
  const words = name.split(' ').filter((word) => word !== '');
  let last: MatchResult = { miss: 'no_member' };
  for (let size = words.length; size >= 2; size -= 1) {
    last = matchEthicsName(words.slice(0, size).join(' '), chamber, date, index);
    if (isLink(last) || last.miss !== 'no_member') return last;
  }
  return last;
}

/**
 * Ethics documents: each named person linked (M3 for the federal committees, M4 for a state), a
 * grounded quote naming the person (Q1), one row per document and person. A document whose text is
 * gone or that grounds no quote for the person writes no row for the person.
 */
async function ethicsRows(
  build: Build,
  read: {
    readonly documents: readonly (EthicsDocument | StateEthicsDocument)[];
    readonly faults: readonly string[];
  },
  opts: {
    readonly id: string;
    readonly scope: string;
    readonly link: (name: string, document: { readonly publishedOn: string | null }) => MatchResult;
    readonly family: (personKey: string) => string | null;
  },
): Promise<SourceOutcome> {
  const counts: Counter = { documents: read.documents.length };
  const rows: BPersonDocument[] = [];
  const checkedAt = build.ctx.now.toISOString();
  for (const document of read.documents) {
    const linked = new Map<string, MatchBasis>();
    for (const name of document.namedPersons) {
      const match = opts.link(name, document);
      if (isLink(match)) {
        if (!linked.has(match.personKey)) linked.set(match.personKey, match.basis);
        continue;
      }
      bump(counts, `unlinked_${match.miss}`);
      if (match.candidates !== undefined && match.candidates.length > 0) {
        propose(build, name, document.publisher, match.candidates);
      }
    }
    if (linked.size === 0) continue;
    const sha = document.textSha256;
    const text = sha === null ? null : await build.readText(sha);
    if (sha === null || text === null) {
      bump(counts, 'text_missing');
      continue;
    }
    const publisher =
      document.publisher === 'wa-pdc-enforcement' ? WA_ORDER_PUBLISHER : document.publisher;
    const shared = linked.size > 1;
    for (const [personKey, basis] of linked) {
      if (!build.people.known.has(personKey)) {
        bump(counts, 'person_unknown');
        continue;
      }
      const family = opts.family(personKey);
      const quote = family === null ? { drop: 'no_quote' as const } : documentQuote(text, family);
      if ('drop' in quote) {
        bump(counts, 'no_quote');
        continue;
      }
      bump(counts, `linked_${basis}`);
      build.texts.set(sha, text);
      rows.push({
        source_key: `doc:${publisher}:${documentIdFor(document.documentId, personKey, shared)}`,
        person_key: personKey,
        scope: opts.scope,
        family: 'ethics',
        kind: document.kind,
        publisher,
        title: document.title,
        quote: quote.quote,
        report_year: null,
        filed_on: null,
        published_on: document.publishedOn,
        disposition: document.disposition,
        filing_type_code: null,
        document_url: document.documentUrl,
        source_url: document.sourceUrl,
        match_basis: basis,
        checked_at: checkedAt,
        quote_text_sha256: sha,
      });
    }
  }
  return { id: opts.id, rows, faults: [...read.faults], counts };
}

const WA_STATEMENT_URL_ID = /\/public\/statement\/(\d{1,20})(?:$|[/?#])/u;

/**
 * Resolves WA PDC `person_id` values to a single verified `person_key` across all F-1 statements
 * (current and earlier years). Fail-closed: a `person_id` is linked only when every seat-and-name
 * or statement-URL proof for that `person_id` agrees on exactly ONE known person.
 */
export function resolveWaPersonIds(
  statements: readonly WaStatementLink[],
  opts: {
    readonly aliases: readonly AliasEntry[];
    readonly holders: readonly StatementHolder[];
    readonly nicknames: NicknameIndex;
    readonly proposalPool: readonly KnownPerson[];
  },
): ReadonlyMap<string, string> {
  const holderByStatementId = new Map<string, StatementHolder[]>();
  for (const holder of opts.holders) {
    const id = WA_STATEMENT_URL_ID.exec(holder.personSourceUrl ?? '')?.[1];
    if (id === undefined) continue;
    const list = holderByStatementId.get(id) ?? [];
    list.push(holder);
    holderByStatementId.set(id, list);
  }

  const candidateKeysByPid = new Map<string, Set<string>>();
  const record = (pid: string, personKey: string): void => {
    const set = candidateKeysByPid.get(pid) ?? new Set<string>();
    set.add(personKey);
    candidateKeysByPid.set(pid, set);
  };

  for (const statement of statements) {
    const pid = statement.personId ?? null;
    if (pid === null) continue;

    // Proof A: exact statement URL recorded on a known officeholder, confirmed by name agreement.
    const urlHolders = holderByStatementId.get(statement.documentId);
    if (urlHolders !== undefined) {
      const agreeing = [
        ...new Set(
          urlHolders
            .filter((holder) =>
              statementNameAgreesForId(statement.filerName, holder.person, opts.nicknames),
            )
            .map((holder) => holder.person.personKey),
        ),
      ];
      if (agreeing.length === 1 && agreeing[0] !== undefined) {
        record(pid, agreeing[0]);
      }
    }

    // Proof B: strict (state, seat/office, full name) match or reviewed alias on this statement.
    const match = matchStateStatement(statement, opts);
    if (isLink(match)) {
      record(pid, match.personKey);
    }
  }

  // Fail-closed: keep only person_ids that resolve to a single unambiguous person_key.
  const resolved = new Map<string, string>();
  for (const [pid, keys] of candidateKeysByPid) {
    if (keys.size === 1) {
      const [only] = keys;
      if (only !== undefined) resolved.set(pid, only);
    }
  }
  return resolved;
}

/** A state's statements (Washington's F-1 and each further state's): matched by seat + name (or reviewed alias); link only, never contents. */
function statementRows(
  build: Build,
  read: {
    readonly statements: readonly (WaStatementLink | StateStatementLink)[];
    readonly faults: readonly string[];
  },
  link: (statement: WaStatementLink | StateStatementLink) => MatchResult,
  opts: { readonly id: string; readonly scope: string } = { id: 'wa-pdc-f1', scope: 'WA' },
): SourceOutcome {
  const counts: Counter = { statements: read.statements.length };
  const rows: BPersonDocument[] = [];
  const checkedAt = build.ctx.now.toISOString();
  for (const statement of read.statements) {
    const match = link(statement);
    if (!isLink(match)) {
      bump(counts, `unlinked_${match.miss}`);
      if (match.candidates !== undefined && match.candidates.length > 0) {
        propose(build, statement.filerName, statement.publisher, match.candidates);
      }
      continue;
    }
    if (!build.people.known.has(match.personKey)) {
      bump(counts, 'person_unknown');
      continue;
    }
    bump(counts, `linked_${match.basis}`);
    rows.push({
      source_key: `doc:${statement.publisher}:${statement.documentId}`,
      person_key: match.personKey,
      scope: opts.scope,
      family: 'financial_disclosure',
      kind: statement.kind,
      publisher: statement.publisher,
      title: 'title' in statement ? statement.title : WA_F1_TITLE,
      quote: null,
      report_year: statement.year,
      filed_on: statement.filedOn,
      published_on: null,
      disposition: null,
      filing_type_code: null,
      document_url: statement.documentUrl,
      source_url: statement.sourceUrl,
      match_basis: match.basis,
      checked_at: checkedAt,
      quote_text_sha256: null,
    });
  }
  return { id: opts.id, rows, faults: [...read.faults], counts };
}

// ---- The change test ---------------------------------------------------------------------------

/** A read that a refusal or a deferral stopped: its state is not advanced. */
function stopped(faults: readonly string[]): boolean {
  return faults.includes('refused') || faults.includes('deferred');
}

/** What the change test found: whether the scope changed, and the sources it read unchanged. */
export type ChangeTest = {
  readonly changed: boolean;
  /**
   * The source ids whose read answered and found nothing new (a 304 or the same text): each counts
   * as a fetch for freshness although no output is written (PIPE-freshness, D-968).
   */
  readonly polled: readonly string[];
};

/** A listing read that answered: not stopped, and at least one listing checked. */
function answered(read: {
  readonly listings: readonly ListingCheck[];
  readonly faults: readonly string[];
}): boolean {
  return !stopped(read.faults) && read.listings.length > 0;
}

/**
 * D-945: whether the Clerk's current-year edition, a listing page's text hash or a dataset page
 * differs from the scope's committed state, or the scope has no state yet; and, when nothing
 * changed, the sources that were read and found unchanged.
 */
export async function changeTest(
  ctx: RunContext,
  scope: DocumentScope,
  states: ReadonlyMap<string, DocumentsState | null>,
  deps: DocumentsDeps,
): Promise<ChangeTest> {
  const changed: ChangeTest = { changed: true, polled: [] };
  if ([...states.values()].some((state) => state === null)) return changed;
  const prior = (id: string): DocumentsState => states.get(id) ?? emptyState(id, '');
  const polled: string[] = [];
  switch (scope) {
    case 'US': {
      const year = Number(ctx.today.slice(0, 4));
      const fd = await deps.readHouseFd(ctx, [year]);
      const edition = fd.editions[year];
      if (edition !== undefined && edition !== prior('house-fd').editions[String(year)]) {
        return changed;
      }
      if (edition !== undefined) polled.push('house-fd');
      const house = await deps.checkHouseEthics(ctx, prior('house-ethics').listings);
      if (house.changed && !stopped(house.faults)) return changed;
      if (answered(house)) polled.push('house-ethics');
      const senate = await deps.checkSenateEthics(ctx, prior('senate-ethics').listings);
      if (senate.changed && !stopped(senate.faults)) return changed;
      if (answered(senate)) polled.push('senate-ethics');
      const judges = await deps.readCourtListenerFd(ctx, {
        prior: prior(CL_FD_SOURCE).listings,
        changeTest: true,
      });
      if (judges.changed && answered(judges)) return changed;
      if (answered(judges)) polled.push(CL_FD_SOURCE);
      break;
    }
    case 'WA': {
      const enforcement = await deps.readWaEnforcement(ctx, {
        prior: prior('wa-pdc-enforcement').listings,
        readText: () => false,
      });
      if (enforcement.changed && !stopped(enforcement.faults)) return changed;
      if (answered(enforcement)) {
        polled.push('wa-pdc-enforcement');
        if (enforcement.listings.some((check) => check.url.includes('ub89-7wbv'))) {
          polled.push(WA_ORDER_PUBLISHER);
        }
      }
      const statements = await deps.readWaStatements(ctx, {
        prior: prior('wa-pdc-f1').listings,
      });
      if (statements.changed && !stopped(statements.faults)) return changed;
      if (answered(statements)) polled.push('wa-pdc-f1');
      break;
    }
    case 'NY':
    case 'WV':
    case 'SC':
    case 'OK':
    case 'KY':
    case 'NV':
    case 'NH':
    case 'ND':
    case 'AR':
    case 'DC':
    case 'VT':
    case 'TX':
    case 'CA':
    case 'FL':
    case 'GA':
    case 'IL':
    case 'MN':
    case 'CT':
    case 'NJ':
    case 'OH':
    case 'PA':
    case 'MA':
    case 'VA': {
      const readers = readersOf(deps, scope);
      for (const reader of readers.judicial ?? []) {
        const judicial = await reader.read(ctx, {
          prior: prior(reader.id).listings,
          readText: () => false,
          changeTest: true,
        });
        if (judicial.changed && !stopped(judicial.faults)) return changed;
        if (answered(judicial)) polled.push(reader.id);
      }
      if (readers.ethics !== undefined) {
        const ethics = await readers.ethics.read(ctx, {
          prior: prior(readers.ethics.id).listings,
          readText: () => false,
          changeTest: true,
        });
        if (ethics.changed && !stopped(ethics.faults)) return changed;
        if (answered(ethics)) polled.push(readers.ethics.id);
      }
      const statementReaders = [
        ...(readers.statements === undefined ? [] : [readers.statements]),
        ...(readers.extraStatements ?? []),
      ];
      for (const reader of statementReaders) {
        const statements = await reader.read(ctx, {
          prior: prior(reader.id).listings,
          changeTest: true,
        });
        if (statements.changed && !stopped(statements.faults)) return changed;
        if (answered(statements)) polled.push(reader.id);
      }
      break;
    }
    default:
      return assertNever(scope);
  }
  return { changed: false, polled };
}

/** D-945: true when one of the scope's sources changed since its last output (see changeTest). */
export async function scopeChanged(
  ctx: RunContext,
  scope: DocumentScope,
  states: ReadonlyMap<string, DocumentsState | null>,
  deps: DocumentsDeps,
): Promise<boolean> {
  return (await changeTest(ctx, scope, states, deps)).changed;
}

function readersOf(deps: DocumentsDeps, scope: StateReaderScope): StateReaderRow {
  return deps.stateReaders?.[scope] ?? STATE_READERS[scope];
}

function assertNever(value: never): never {
  throw new RangeError(`not a documents scope: ${String(value)}`);
}

// ---- One scope ---------------------------------------------------------------------------------

type DatasetEntry = StageResult['datasets'][string];
type Datasets = Record<string, DatasetEntry>;

type ScopeBuild = {
  outcomes: SourceOutcome[];
  states: DocumentsState[];
  unknownCodes: string[];
  datasets: Datasets;
};

function seenMap(state: DocumentsState, by: 'entryUrl' | 'documentUrl'): Map<string, SeenDocument> {
  return new Map(state.seen.map((seen) => [seen[by], seen]));
}

function crawlDataset(ctx: RunContext, url: string): DatasetEntry {
  return { edition: ctx.today, downloaded_on: ctx.today, source_url: url };
}

/**
 * The House FD dataset entry of the newest year: its edition record's, which carries the day a
 * conditional request found the edition unchanged (`confirmed_on`, D-968), so a 304 keeps the
 * source fresh; the edition alone when the run read no record for it.
 */
function houseFdDataset(ctx: RunContext, year: number, edition: string): DatasetEntry {
  try {
    return datasetEntry(ctx, HOUSE_FD_DATASET, edition);
  } catch (error) {
    if (!(error instanceof DatasetRecordMissingError)) throw error;
    return { edition, downloaded_on: edition, source_url: houseFdZipUrl(year) };
  }
}

async function buildUs(
  build: Build,
  deps: DocumentsDeps,
  prior: (id: string) => DocumentsState,
): Promise<ScopeBuild> {
  const { ctx } = build;
  const now = ctx.now.toISOString();
  const fd = await deps.readHouseFd(ctx, houseFdYears(ctx.today));
  const kinds = deps.fdKinds ?? FD_KIND_BY_CODE;
  const unknownCodes = unknownFdCodes(fd.filings, kinds);
  const person = (key: string) => personOf(build.people, key);
  const index = buildMemberIndex(await deps.congress(ctx), person);
  const outcomes: SourceOutcome[] = [];
  const states: DocumentsState[] = [];
  const datasets: Datasets = {};
  if (unknownCodes.length === 0) {
    const fdNeedsFilings = fd.filings.some(
      (filing) => kinds[filing.filingType]?.kind === 'candidate_report',
    );
    const candidates = fdNeedsFilings ? await deps.candidates(ctx) : [];
    outcomes.push(fdRows(build, fd, index, candidates, await deps.nicknames(ctx), kinds));
  }
  const years = Object.keys(fd.editions).map(Number);
  states.push({
    ...emptyState('house-fd', now),
    editions: Object.fromEntries(Object.entries(fd.editions)),
  });
  const newest = Math.max(...years);
  const newestEdition = fd.editions[newest];
  if (years.length > 0 && newestEdition !== undefined) {
    datasets['house-fd'] = houseFdDataset(ctx, newest, newestEdition);
  }
  const family = (key: string) => index.people.get(key)?.family ?? person(key)?.family ?? null;
  for (const [id, chamber, read] of [
    ['house-ethics', 'rep', deps.readHouseEthics],
    ['senate-ethics', 'sen', deps.readSenateEthics],
  ] as const) {
    const before = prior(id);
    const result = await read(ctx, {
      prior: before.listings,
      known: seenMap(before, 'entryUrl'),
    });
    outcomes.push(
      await ethicsRows(build, result, {
        id,
        scope: 'US',
        link: (name, document) => matchPrinted(name, chamber, document.publishedOn, index),
        family,
      }),
    );
    if (stopped(result.faults)) {
      states.push({ ...before, source: id });
    } else {
      states.push({
        source: id,
        checked_at: now,
        editions: {},
        listings: result.listings,
        seen: result.seen,
      });
      const first = result.listings[0];
      if (first !== undefined) datasets[id] = crawlDataset(ctx, first.url);
    }
  }
  const judgesBefore = prior(CL_FD_SOURCE);
  const judges = await deps.readCourtListenerFd(ctx, { prior: judgesBefore.listings });
  outcomes.push(courtListenerFdRows(build, judges));
  const judgesNext = nextState(ctx, CL_FD_SOURCE, judgesBefore, judges);
  states.push(judgesNext ?? { ...judgesBefore, source: CL_FD_SOURCE });
  if (judgesNext !== null && judges.edition !== null) {
    datasets[CL_FD_SOURCE] = courtListenerFdDataset(ctx, judges.edition, judges.listings);
  }
  return { outcomes, states, unknownCodes, datasets };
}

/** The disclosure index's dataset entry: its edition record's, or the edition alone. */
function courtListenerFdDataset(
  ctx: RunContext,
  edition: string,
  listings: readonly ListingCheck[],
): DatasetEntry {
  try {
    return datasetEntry(ctx, CL_FD_SOURCE, edition);
  } catch (error) {
    if (!(error instanceof DatasetRecordMissingError)) throw error;
    return { edition, downloaded_on: edition, source_url: listings[0]?.url ?? '' };
  }
}

/** The current officeholders of the state and its House candidates: the people an M4 name is proposed against. */
async function statePool(build: Build, deps: DocumentsDeps, state: string): Promise<KnownPerson[]> {
  const holders = build.people.currentOffices({
    officeTypeIds: await deps.officeTypeIds(),
    state,
  });
  const pool: KnownPerson[] = [];
  for (const personKey of holders.keys()) {
    const known = personOf(build.people, personKey);
    if (known !== null) pool.push(known);
  }
  for (const candidate of await deps.candidates(build.ctx)) {
    if (candidate.state !== state) continue;
    const known = knownPerson(
      candidate.personKey,
      `${candidate.firstName} ${candidate.lastName}`,
      candidate.lastName,
    );
    if (known !== null) pool.push(known);
  }
  return pool;
}

async function buildState(
  build: Build,
  deps: DocumentsDeps,
  state: 'WA',
  prior: (id: string) => DocumentsState,
): Promise<ScopeBuild> {
  const { ctx } = build;
  const now = ctx.now.toISOString();
  const aliases = deps.aliases(state);
  const pool = await statePool(build, deps, state);
  const link = (name: string) => matchStateName(name, aliases, pool);
  const family = (key: string) => personOf(build.people, key)?.family ?? null;
  const outcomes: SourceOutcome[] = [];
  const states: DocumentsState[] = [];
  const datasets: Datasets = {};
  const enforcementBefore = prior('wa-pdc-enforcement');
  const enforcement = await deps.readWaEnforcement(ctx, {
    prior: enforcementBefore.listings,
    known: seenMap(enforcementBefore, 'documentUrl'),
    readText: (document) => document.namedPersons.some((name) => isLink(link(name))),
  });
  outcomes.push(
    await ethicsRows(build, enforcement, {
      id: 'wa-pdc-enforcement',
      scope: state,
      link: (name) => link(name),
      family,
    }),
  );
  if (stopped(enforcement.faults) || enforcement.listings.length === 0) {
    states.push({ ...enforcementBefore, source: 'wa-pdc-enforcement' });
  } else {
    states.push({
      source: 'wa-pdc-enforcement',
      checked_at: now,
      editions: {},
      listings: enforcement.listings,
      seen: enforcement.seen,
    });
    for (const id of ['wa-pdc-enforcement', WA_ORDER_PUBLISHER]) {
      const url = enforcement.listings.find((check) =>
        check.url.includes(id === 'wa-pdc-enforcement' ? 'a4ma-dq6s' : 'ub89-7wbv'),
      )?.url;
      if (url !== undefined) datasets[id] = crawlDataset(ctx, url);
    }
  }
  const statementsBefore = prior('wa-pdc-f1');
  const statements = await deps.readWaStatements(ctx, { prior: statementsBefore.listings });
  const statementHolders = buildStatementHolders(state, build.people);
  const nicknames = await deps.nicknames(ctx);
  const matchOpts = { aliases, holders: statementHolders, nicknames, proposalPool: pool };
  const resolvedByPid = resolveWaPersonIds(statements.statements, matchOpts);
  outcomes.push(
    statementRows(build, statements, (statement) => {
      const pid = 'personId' in statement ? (statement.personId ?? null) : null;
      const knownPersonKey = pid === null ? null : (resolvedByPid.get(pid) ?? null);
      return matchStateStatement({ ...statement, knownPersonKey }, matchOpts);
    }),
  );
  if (stopped(statements.faults) || statements.listings.length === 0) {
    states.push({ ...statementsBefore, source: 'wa-pdc-f1' });
  } else {
    states.push({
      source: 'wa-pdc-f1',
      checked_at: now,
      editions: {},
      listings: statements.listings,
      seen: [],
    });
    const first = statements.listings[0];
    if (first !== undefined) datasets['wa-pdc-f1'] = crawlDataset(ctx, first.url);
  }
  return { outcomes, states, unknownCodes: [], datasets };
}

/** The state a read leaves for the next run: the prior one when it was stopped or read nothing. */
function nextState(
  ctx: RunContext,
  id: string,
  before: DocumentsState,
  read: {
    readonly listings: ListingCheck[];
    readonly seen?: SeenDocument[];
    readonly faults: readonly string[];
  },
): DocumentsState | null {
  if (stopped(read.faults) || read.listings.length === 0) return null;
  return {
    source: id,
    checked_at: ctx.now.toISOString(),
    editions: {},
    listings: read.listings,
    seen: read.seen ?? [],
  };
}

/**
 * A state of the reader table: its ethics documents (a document's text is read only when one of its
 * names links, since M4 links nothing else), its judicial conduct commission's orders read the same
 * way, and its statement links, all matched by M4; a state whose row has one reader reads that one.
 */
async function buildRegisteredState(
  build: Build,
  deps: DocumentsDeps,
  state: StateReaderScope,
  prior: (id: string) => DocumentsState,
): Promise<ScopeBuild> {
  const { ctx } = build;
  const readers = readersOf(deps, state);
  const aliases = deps.aliases(state);
  const pool = await statePool(build, deps, state);
  const link = (name: string) => matchStateName(name, aliases, pool);
  const family = (key: string) => personOf(build.people, key)?.family ?? null;
  const outcomes: SourceOutcome[] = [];
  const states: DocumentsState[] = [];
  const datasets: Datasets = {};
  const orderReaders = [
    ...(readers.ethics === undefined ? [] : [readers.ethics]),
    ...(readers.judicial ?? []),
  ];
  for (const reader of orderReaders) {
    const ethicsId = reader.id;
    const ethicsBefore = prior(ethicsId);
    const ethics = await reader.read(ctx, {
      prior: ethicsBefore.listings,
      known: seenMap(ethicsBefore, 'documentUrl'),
      readText: (document) => document.namedPersons.some((name) => isLink(link(name))),
    });
    outcomes.push(await ethicsRows(build, ethics, { id: ethicsId, scope: state, link, family }));
    const ethicsNext = nextState(ctx, ethicsId, ethicsBefore, ethics);
    states.push(ethicsNext ?? { ...ethicsBefore, source: ethicsId });
    const ethicsFirst = ethics.listings[0];
    if (ethicsNext !== null && ethicsFirst !== undefined) {
      datasets[ethicsId] = crawlDataset(ctx, ethicsFirst.url);
    }
  }
  const statementReaders = [
    ...(readers.statements === undefined ? [] : [readers.statements]),
    ...(readers.extraStatements ?? []),
  ];
  if (statementReaders.length > 0) {
    const statementHolders = buildStatementHolders(state, build.people);
    const nicknames = await deps.nicknames(ctx);
    const matchOpts = { aliases, holders: statementHolders, nicknames, proposalPool: pool };
    for (const reader of statementReaders) {
      const statementsId = reader.id;
      const statementsBefore = prior(statementsId);
      const statements: StateStatementsRead = await reader.read(ctx, {
        prior: statementsBefore.listings,
      });
      outcomes.push(
        statementRows(build, statements, (statement) => matchStateStatement(statement, matchOpts), {
          id: statementsId,
          scope: state,
        }),
      );
      const statementsNext = nextState(ctx, statementsId, statementsBefore, statements);
      states.push(statementsNext ?? { ...statementsBefore, source: statementsId });
      const statementsFirst = statements.listings[0];
      if (statementsNext !== null && statementsFirst !== undefined) {
        datasets[statementsId] = crawlDataset(ctx, statementsFirst.url);
      }
    }
  }
  return { outcomes, states, unknownCodes: [], datasets };
}

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

/** The rows of every source, each key once (the first wins and the repeat is counted), sorted. */
export function finalRows(outcomes: readonly SourceOutcome[]): {
  rows: BPersonDocument[];
  invalid: string[];
  repeated: number;
} {
  const byKey = new Map<string, BPersonDocument>();
  const invalid: string[] = [];
  let repeated = 0;
  for (const outcome of outcomes) {
    for (const row of outcome.rows) {
      if (byKey.has(row.source_key)) {
        repeated += 1;
        continue;
      }
      if (!BPersonDocumentSchema.safeParse(row).success) {
        invalid.push(row.source_key);
        continue;
      }
      byKey.set(row.source_key, row);
    }
  }
  return {
    rows: [...byKey.values()].sort((a, b) => byteOrder(a.source_key, b.source_key)),
    invalid,
    repeated,
  };
}

/** Every source's DocIDs of `name_disagrees`, each list sorted and capped. */
function disagreements(outcomes: readonly SourceOutcome[]): DocumentsReport['name_disagrees'] {
  const list = (pick: 'm1' | 'm2') =>
    [...new Set(outcomes.flatMap((outcome) => outcome.nameDisagrees?.[pick] ?? []))]
      .sort(byteOrder)
      .slice(0, NAME_DISAGREES_MAX);
  return { m1: list('m1'), m2: list('m2') };
}

// ---- The stage ---------------------------------------------------------------------------------

export type DocumentsStageOptions = {
  /** `--if-changed`: a scope whose sources are unchanged since its last output is skipped. */
  readonly ifChanged: boolean;
};

/** The states each run of a scope keeps until its output commits (afterCommit). */
const pendingStates = new WeakMap<RunContext, Map<string, DocumentsState[]>>();

/** The stage over `deps`; `documents-inputs.ts` builds it with the real readers. */
export function makeDocumentsStage(deps: DocumentsDeps, opts: DocumentsStageOptions): StageModule {
  return {
    id: DOCUMENTS_STAGE,
    milestone: 15,
    blockingChecks: [HOUSE_FD_UNKNOWN_CODE],
    states: () => Promise.resolve(DOCUMENT_SCOPES),
    async run(ctx: RunContext, scope: string, stageOpts: StageOptions): Promise<StageResult> {
      if (!isDocumentScope(scope)) {
        throw new RangeError('records.unknown_scope');
      }
      const states = new Map<string, DocumentsState | null>();
      for (const id of SCOPE_STATES[scope]) states.set(id, await readState(ctx, id));
      if (opts.ifChanged) {
        const test = await changeTest(ctx, scope, states, deps);
        if (!test.changed) {
          // An unchanged source was still read today: its poll is its last fetch (D-968).
          if (!stageOpts.dryRun) await notePolls(ctx, test.polled);
          ctx.log.info('documents.unchanged', { scope, polled: test.polled.length });
          return { skipped: true, files: [], checks: [], datasets: {} };
        }
      }
      const prior = (id: string): DocumentsState =>
        states.get(id) ?? emptyState(id, ctx.now.toISOString());
      const reads = new Map<string, Promise<string | null>>();
      const build: Build = {
        ctx,
        people: await deps.people(ctx),
        texts: new Map(),
        proposals: new Map(),
        readText(sha) {
          let found = reads.get(sha);
          if (found === undefined) {
            found = deps.text(ctx, sha);
            reads.set(sha, found);
          }
          return found;
        },
      };
      const built =
        scope === 'US'
          ? await buildUs(build, deps, prior)
          : scope === 'WA'
            ? await buildState(build, deps, scope, prior)
            : await buildRegisteredState(build, deps, scope, prior);
      const final = finalRows(built.outcomes);
      const shas = new Set(final.rows.map((row) => row.quote_text_sha256));
      const texts: DocumentTextRow[] = [...build.texts.entries()]
        .filter(([sha]) => shas.has(sha))
        .sort(([a], [b]) => byteOrder(a, b))
        .map(([sha256, text]) => ({ sha256, text }));
      const report: DocumentsReport = {
        scope,
        sources: built.outcomes.map((outcome) => ({
          id: outcome.id,
          rows: final.rows.filter((row) =>
            outcome.id === 'wa-pdc-enforcement'
              ? row.publisher === WA_ORDER_PUBLISHER
              : row.publisher === outcome.id,
          ).length,
          faults: outcome.faults.slice(0, 500),
          counts: outcome.counts,
        })),
        unknown_codes: built.unknownCodes,
        name_disagrees: disagreements(built.outcomes),
      };
      const queue: DocumentsQueue = {
        scope,
        proposals: [...build.proposals.values()].sort(
          (a, b) => byteOrder(a.publisher, b.publisher) || byteOrder(a.name, b.name),
        ),
      };
      const files = [
        await stageOpts.out.writeRows(PERSON_DOCUMENTS_FILE, final.rows),
        await stageOpts.out.writeRows(DOCUMENT_TEXTS_FILE, texts),
      ];
      if (stageOpts.out.writeJson !== undefined) {
        files.push(
          await stageOpts.out.writeJson(DOCUMENTS_REPORT_FILE, report, DocumentsReportSchema),
          await stageOpts.out.writeJson(DOCUMENTS_QUEUE_FILE, queue, DocumentsQueueSchema),
        );
      }
      const keep = pendingStates.get(ctx) ?? new Map<string, DocumentsState[]>();
      keep.set(scope, built.states);
      pendingStates.set(ctx, keep);
      const checks: StageResult['checks'] = [
        {
          name: HOUSE_FD_UNKNOWN_CODE,
          passed: built.unknownCodes.length === 0,
          detail:
            built.unknownCodes.length === 0
              ? 'every filing type code has a kind'
              : `codes: ${built.unknownCodes.join(', ')}`.slice(0, 2000),
        },
        {
          name: 'rows_invalid',
          passed: final.invalid.length === 0,
          detail:
            `failed ${String(final.invalid.length)}: ${final.invalid.slice(0, 20).join(', ')}`.slice(
              0,
              2000,
            ),
        },
        ...built.outcomes.map((outcome) => ({
          name: `source:${outcome.id}`,
          passed: true,
          detail: `faults=${outcome.faults.join(',') || 'none'}`.slice(0, 2000),
        })),
      ];
      ctx.log.info('documents.scope', {
        scope,
        rows: final.rows.length,
        texts: texts.length,
        proposals: queue.proposals.length,
        repeated: final.repeated,
        invalid: final.invalid.length,
        unknownCodes: built.unknownCodes.length,
      });
      return { files, checks, datasets: built.datasets };
    },
    async afterCommit(ctx: RunContext, scope: string): Promise<void> {
      for (const state of pendingStates.get(ctx)?.get(scope) ?? []) {
        await ctx.bucket.putJson(documentsStateKey(state.source), state, DocumentsStateSchema);
      }
    },
  };
}
