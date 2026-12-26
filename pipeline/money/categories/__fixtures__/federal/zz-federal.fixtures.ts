// Synthetic federal fixtures of the donor categories (12b section 9): every contributor is made up
// (`Fixture Person <n>`, ZIP 00000, state ZZ, `FIXTURE EMPLOYER <n>`, `FIXTURE OCCUPATION <n>`),
// and no saved FEC reply is used. Builders for `indiv` lines, `.fec` filings in the mapping's field
// order and the `fec-rss` feed, and a fake fetcher that serves them and records each request.
import { Readable } from 'node:stream';
import { createLogger } from '@citizenrun/shared';
import type { Logger } from '@citizenrun/shared';
import { loadEnv } from '../../../../env.ts';
import type { DataBucket } from '../../../../lib/bucket.ts';
import type { Fetcher, FetchResult, StreamResult } from '../../../../lib/fetch/types.ts';
import { repoRoot } from '../../../../lib/paths.ts';
import { createRunContext } from '../../../../lib/runner.ts';
import type { RunContext } from '../../../../lib/runner.ts';
import { storedZip } from '../../../../lib/zip.fixtures.ts';
import { RSS_ALL_URL } from '../../../../sources/fec/rss.ts';
import { fieldsFor, loadFecMapping } from '../../../../sources/fec-raw/mapping.ts';
import type { FecMapping } from '../../../../sources/fec-raw/mapping.ts';

export const FIXTURE_NOW = new Date('2026-12-15T13:07:00.000Z');
export const FIXTURE_ZIP = '00000';
export const FIXTURE_STATE = 'ZZ';
export const INDIV_URL_2022 = 'https://www.fec.gov/files/bulk-downloads/2022/indiv22.zip';
export const INDIV_URL_2024 = 'https://www.fec.gov/files/bulk-downloads/2024/indiv24.zip';
export const INDIV_URL_2026 = 'https://www.fec.gov/files/bulk-downloads/2026/indiv26.zip';
export const LAST_MODIFIED = 'Mon, 14 Dec 2026 06:00:00 GMT';

export const fixturePerson = (n: number): string => `Fixture Person ${String(n)}`;
export const fixtureEmployer = (n: number): string => `FIXTURE EMPLOYER ${String(n)}`;
export const fixtureOccupation = (n: number): string => `FIXTURE OCCUPATION ${String(n)}`;
/** An employer text the rules file's law-firm pattern decides (naics-5411). */
export const fixtureLawFirm = (n: number): string => `FIXTURE LAW FIRM ${String(n)}`;

/** The texts no stored line may hold (the ZIP code is no marker: file numbers hold its digits). */
export const MARKERS: readonly string[] = [
  'Fixture Person',
  'Person Fixture',
  'FIXTURE EMPLOYER',
  'FIXTURE OCCUPATION',
  'FIXTURE LAW FIRM',
  'RETIRED',
  'TESTVILLE',
  'Testville',
];

// --- indiv ---

export type IndivRow = {
  readonly cmte: string;
  readonly type: string;
  readonly person: number;
  readonly employer: string | null;
  readonly occupation: string | null;
  /** Whole dollars, as the bulk file has them. */
  readonly dollars: number;
  readonly fileNum: number;
  readonly memo?: boolean;
  readonly entity?: string;
};

/** One `indiv` line in the 21 fields of the `fec-indiv` entry. */
export function indivLine(row: IndivRow): string {
  return [
    row.cmte, // CMTE_ID
    'N', // AMNDT_IND
    'Q3', // RPT_TP
    'P', // TRANSACTION_PGI
    '202610159999999999', // IMAGE_NUM
    row.type, // TRANSACTION_TP
    row.entity ?? 'IND', // ENTITY_TP
    fixturePerson(row.person), // NAME
    'TESTVILLE', // CITY
    FIXTURE_STATE, // STATE
    FIXTURE_ZIP, // ZIP_CODE
    row.employer ?? '', // EMPLOYER
    row.occupation ?? '', // OCCUPATION
    '09152026', // TRANSACTION_DT
    String(row.dollars), // TRANSACTION_AMT
    '', // OTHER_ID
    `FIXTURE-${String(row.person)}`, // TRAN_ID
    String(row.fileNum), // FILE_NUM
    row.memo === true ? 'X' : '', // MEMO_CD
    '', // MEMO_TEXT
    String(4_000_000_000 + row.person), // SUB_ID
  ].join('|');
}

export function indivText(rows: readonly IndivRow[]): string {
  return `${rows.map(indivLine).join('\n')}\n`;
}

// --- .fec filings ---

const VERSION = '8.3';
const SEPARATOR = '\u001c';

let mapping: FecMapping | null = null;

export function fixtureMapping(): FecMapping {
  mapping ??= loadFecMapping(repoRoot());
  return mapping;
}

/** A line of `recordType` with the given fields by the mapping's names; every other field empty. */
function fecLine(recordType: string, values: Readonly<Record<string, string>>): string {
  const names = fieldsFor(fixtureMapping(), recordType, VERSION);
  if (names === null) throw new Error(`the mapping has no ${recordType}`);
  const fields = names.map((name) => values[name] ?? '');
  fields[0] = recordType;
  return fields.join(SEPARATOR);
}

export type FecReceipt =
  | {
      readonly kind: 'individual';
      readonly recordType?: string;
      readonly person: number;
      readonly employer: string | null;
      readonly occupation: string | null;
      /** Decimal dollars, `250.00`. */
      readonly amount: string;
      readonly memo?: boolean;
      readonly entity?: string;
    }
  | {
      readonly kind: 'organisation';
      readonly recordType: string;
      readonly committeeId: string;
      readonly amount: string;
    };

export type FecFiling = {
  readonly committeeId: string;
  /** F3N, F3A, F3PN, F3XN, ... */
  readonly form: string;
  readonly amends?: number;
  /** YYYYMMDD */
  readonly coverageFrom: string;
  readonly coverageThrough: string;
  readonly receipts: readonly FecReceipt[];
};

/** A synthetic `.fec` filing: the HDR line, the form line and one Schedule A line per receipt. */
export function fecFiling(filing: FecFiling): string {
  const hdr = ['HDR', 'FEC', VERSION, 'FIXTURE', '1.0', filing.amends === undefined ? '' : `FEC-${String(filing.amends)}`, '', ''];
  const form = fecLine(filing.form, {
    filer_committee_id_number: filing.committeeId,
    committee_name: 'FIXTURE COMMITTEE',
    state: FIXTURE_STATE,
    zip_code: FIXTURE_ZIP,
    report_code: 'Q3',
    coverage_from_date: filing.coverageFrom,
    coverage_through_date: filing.coverageThrough,
  });
  const rows = filing.receipts.map((receipt, i) =>
    receipt.kind === 'individual'
      ? fecLine(receipt.recordType ?? 'SA11AI', {
          filer_committee_id_number: filing.committeeId,
          transaction_id: `FIXTURE-${String(i + 1)}`,
          entity_type: receipt.entity ?? 'IND',
          contributor_last_name: 'Person',
          contributor_first_name: `Fixture ${String(receipt.person)}`,
          contributor_city: 'Testville',
          contributor_state: FIXTURE_STATE,
          contributor_zip_code: FIXTURE_ZIP,
          contribution_date: '20260915',
          contribution_amount: receipt.amount,
          contributor_employer: receipt.employer ?? '',
          contributor_occupation: receipt.occupation ?? '',
          memo_code: receipt.memo === true ? 'X' : '',
        })
      : fecLine(receipt.recordType, {
          filer_committee_id_number: filing.committeeId,
          transaction_id: `FIXTURE-${String(i + 1)}`,
          entity_type: 'PAC',
          contributor_organization_name: 'FIXTURE PAC',
          donor_committee_fec_id: receipt.committeeId,
          contribution_date: '20260915',
          contribution_amount: receipt.amount,
        }),
  );
  return `${[hdr.join(SEPARATOR), form, ...rows].join('\n')}\n`;
}

// --- The fec-rss feed ---

export type FeedItem = {
  readonly committeeId: string;
  readonly fileNumber: number;
  readonly form: string;
  /** MM/DD/YYYY */
  readonly coverageFrom: string;
  readonly coverageThrough: string;
};

export function rssFeed(items: readonly FeedItem[]): string {
  const body = items
    .map(
      (item) =>
        `<item><title>FIXTURE COMMITTEE</title><pubDate>Mon, 14 Dec 2026 10:00:00 GMT</pubDate><description>*********CommitteeId: ${item.committeeId} | FilingId: ${String(item.fileNumber)} | FormType: ${item.form} | CoverageFrom: ${item.coverageFrom} | CoverageThrough: ${item.coverageThrough} | ReportType: Q3*********</description></item>`,
    )
    .join('');
  return `<?xml version="1.0"?><rss version="2.0"><channel><title>fixture</title>${body}</channel></rss>`;
}

// --- The run ---

const RSS_CACHE_KEY = 'cache/raw/fixture-rss.xml';

export type FixtureHeadAnswer =
  | {
      readonly status: 200;
      readonly contentLength?: number | null;
      readonly lastModified?: string | null;
    }
  | {
      readonly status: number | null;
      readonly reason?: 'http_status' | 'network' | 'timeout';
    };

export type FixtureServer = {
  /** `indiv` text, Last-Modified and optional Content-Length by cycle URL. */
  readonly indiv?: ReadonlyMap<
    string,
    {
      readonly text: string;
      readonly lastModified: string;
      readonly contentLength?: number | null;
    }
  >;
  /** Optional HEAD responses for arbitrary URLs (such as change zips). */
  readonly head?: ReadonlyMap<string, FixtureHeadAnswer>;
  readonly rss?: string;
  /** Posted `.fec` text by file number. */
  readonly posted?: ReadonlyMap<number, string>;
};

export type FixtureRun = {
  readonly ctx: RunContext;
  /** Every request, as `<method> <url>`. */
  readonly requests: string[];
};

function ok(
  url: string,
  lastModified: string | null,
  cacheKey: string,
  contentLength?: number | null,
): FetchResult {
  return {
    kind: 'ok',
    finalUrl: url,
    status: 200,
    contentType: null,
    etag: null,
    lastModified,
    ...(contentLength === undefined || contentLength === null ? {} : { contentLength }),
    sha256: '0'.repeat(64),
    bytes: 0,
    cacheKey,
  };
}

const POSTED = /^https:\/\/docquery\.fec\.gov\/dcdev\/posted\/(\d+)\.fec$/;

/** A run context whose fetcher serves `server` and records each request; nothing else answers. */
export async function fixtureRun(
  bucket: DataBucket,
  server: FixtureServer,
  opts: { readonly log?: Logger; readonly runId?: string } = {},
): Promise<FixtureRun> {
  const requests: string[] = [];
  if (server.rss !== undefined) {
    await bucket.putBytes(RSS_CACHE_KEY, Buffer.from(server.rss, 'utf8'), 'application/xml');
  }
  const fetcher: Fetcher = {
    fetch(req) {
      const method = req.method ?? 'GET';
      requests.push(`${method} ${req.url}`);
      if (method === 'HEAD') {
        const custom = server.head?.get(req.url);
        if (custom !== undefined) {
          if (custom.status === 200 && !('reason' in custom)) {
            return Promise.resolve(
              ok(
                req.url,
                'lastModified' in custom ? (custom.lastModified ?? null) : null,
                'cache/raw/fixture-head',
                'contentLength' in custom ? custom.contentLength : undefined,
              ),
            );
          }
          return Promise.resolve({
            kind: 'error',
            status: custom.status,
            reason: ('reason' in custom ? custom.reason : undefined) ?? 'http_status',
          });
        }
        const indiv = server.indiv?.get(req.url);
        if (indiv !== undefined) {
          const length =
            indiv.contentLength !== undefined
              ? indiv.contentLength
              : storedZip([{ name: 'itcont.txt', data: Buffer.from(indiv.text, 'utf8') }]).length;
          return Promise.resolve(ok(req.url, indiv.lastModified, 'cache/raw/fixture-head', length));
        }
      }
      if (method === 'GET' && req.url === RSS_ALL_URL && server.rss !== undefined) {
        return Promise.resolve(ok(req.url, null, RSS_CACHE_KEY));
      }
      return Promise.resolve({ kind: 'error', status: 404, reason: 'http_status' });
    },
    async download(req, key) {
      requests.push(`GET ${req.url}`);
      const n = POSTED.exec(req.url)?.[1];
      const text = n === undefined ? undefined : server.posted?.get(Number(n));
      if (text === undefined) {
        return { kind: 'error', status: 404, reason: 'http_status' };
      }
      await bucket.putBytes(key, Buffer.from(text, 'utf8'), 'application/octet-stream');
      return ok(req.url, null, key);
    },
    async stream(req, consume): Promise<StreamResult> {
      requests.push(`GET ${req.url}`);
      const indiv = server.indiv?.get(req.url);
      if (indiv === undefined) {
        return { kind: 'error', status: 404, reason: 'http_status' };
      }
      const zip = storedZip([{ name: 'itcont.txt', data: Buffer.from(indiv.text, 'utf8') }]);
      await consume(Readable.from([zip]), {
        status: 200,
        contentType: 'application/zip',
        etag: null,
        lastModified: indiv.lastModified,
        contentRange: null,
        contentLength: zip.length,
      });
      return { kind: 'streamed', finalUrl: req.url, status: 200, bytes: zip.length, aborted: false };
    },
  };
  const log =
    opts.log ?? createLogger({ service: 'pipeline', level: 'error', sink: () => undefined });
  const env = loadEnv(
    {
      DATA_BUCKET: 'fixture-bucket',
      DATA_ENDPOINT: 'http://localhost:8333',
      DATA_REGION: 'us-east-1',
      DATA_ACCESS_KEY_ID: 'fixture-access-id',
      DATA_SECRET_ACCESS_KEY: 'fixture-secret-value',
      PIPELINE_RUN_ID: opts.runId ?? 'run-1',
    },
    log,
  );
  const ctx = createRunContext({ env, now: FIXTURE_NOW, bucket, fetcher, log });
  return { ctx, requests };
}
