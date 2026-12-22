// The correction loop's fixture world: state ZZ, "Fixture County" with three offices, a full bundle
// that holds them, the worker's export files and a recording fetcher over saved pages. Every report
// id, slug, host and value here is a fixture.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { BUNDLE_SCHEMA_VERSION, BundleManifestSchema, BundlePointerSchema } from '@citizenrun/shared';
import type { BundleManifest } from '@citizenrun/shared';
import { fixturePdf } from '../../../__fixtures__/s06/zz-pdf.ts';
import { contestRefKey } from '../../../crawlers/refs.ts';
import { bucketKeys } from '../../../lib/bucket.ts';
import type { DataBucket } from '../../../lib/bucket.ts';
import type { FetchRequest, FetchResult, Fetcher } from '../../../lib/fetch/types.ts';
import { encodeNdjsonGz } from '../../../lib/ndjson.ts';

export const FIXTURE_NOW = new Date('2026-12-15T15:00:00.000Z');
export const FIXTURE_STATE = 'ZZ';
export const JURISDICTION_KEY = 'census:000001';
export const WEBSITE = 'https://www.fixturecounty.example';
export const WEBSITE_HOST = 'www.fixturecounty.example';
/** A host the ZZ crawl fetched: in ZZ's page index only. */
export const INDEXED_HOST = 'records.fixture-archive.example';

export const OFFICE_CLERK = 'fixture-county-clerk';
export const OFFICE_BOARD = 'fixture-county-board-of-supervisors';
export const OFFICE_TREASURER = 'fixture-county-treasurer';

export const CLERK_GENERAL = `${OFFICE_CLERK}|2027-11-02|general`;
export const CLERK_PRIMARY = `${OFFICE_CLERK}|2027-06-01|primary`;
export const CLERK_PAST = `${OFFICE_CLERK}|2025-11-04|general`;
export const CLERK_TRACK = `${CLERK_GENERAL}|nonpartisan`;

const SCOPE = { kind: 'jurisdiction', key: JURISDICTION_KEY } as const;
/** The contest key of the clerk's 2027 general election, nonpartisan filers. */
export const CLERK_CONTEST = contestRefKey('2027-11-02', 'general', 'nonpartisan', SCOPE);

/** The links reports name. */
export const LINK_HTML = `${WEBSITE}/fees`;
export const LINK_PDF = `${WEBSITE}/docs/statute.pdf`;
export const LINK_SCANNED = `${WEBSITE}/docs/scan.pdf`;

/** Report ids: a fixed uuid per number. */
export function reportId(n: number): string {
  return `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
}

const FIXTURES = join(import.meta.dirname, '..', '..', '..', '__fixtures__');
/** A saved government page, from the crawl's extraction fixtures. */
export const HTML_PAGE = new Uint8Array(readFileSync(join(FIXTURES, 's06', 'pay-page.html')));
export const HTML_TYPE = 'text/html; charset=UTF-8';
/** A saved statute section PDF with a text layer. */
export const TEXT_PDF = new Uint8Array(readFileSync(join(FIXTURES, 's03', 'zz-statute-section.pdf')));
/** A two-page PDF with no text layer, as a scan reads. */
export const SCANNED_PDF = fixturePdf(['', '']);

const jurisdiction = {
  source_key: JURISDICTION_KEY,
  state: FIXTURE_STATE,
  name: 'Fixture County',
  website: WEBSITE,
  population: 50_000,
  timezone: 'America/New_York',
};

function office(slug: string, title: string, seats: number) {
  return {
    source_key: slug,
    slug,
    jurisdiction_key: JURISDICTION_KEY,
    title,
    seats,
    pay_period: null,
  };
}

function election(officeKey: string, date: string, kind: string) {
  return {
    source_key: `${officeKey}|${date}|${kind}`,
    office_key: officeKey,
    election_date: date,
    kind,
  };
}

function track(
  electionKey: string,
  kind: string,
  dates: { opens_on?: string; closes_on?: string } = {},
) {
  return {
    source_key: `${electionKey}|${kind}`,
    election_key: electionKey,
    track: kind,
    opens_on: dates.opens_on ?? null,
    closes_on: dates.closes_on ?? null,
    closes_time: null,
  };
}

/** The board has seven upcoming general elections, one a month, so its contests are capped at six. */
const BOARD_ELECTIONS = Array.from({ length: 7 }, (_, i) =>
  election(OFFICE_BOARD, `2027-0${String(i + 1)}-15`, 'general'),
);

export const FIXTURE_ROWS = {
  jurisdictions: [jurisdiction],
  offices: [
    office(OFFICE_BOARD, 'Board of Supervisors', 5),
    office(OFFICE_CLERK, 'County Clerk', 1),
    office(OFFICE_TREASURER, 'County Treasurer', 1),
  ],
  elections: [
    election(OFFICE_CLERK, '2027-11-02', 'general'),
    election(OFFICE_CLERK, '2027-06-01', 'primary'),
    election(OFFICE_CLERK, '2025-11-04', 'general'),
    ...BOARD_ELECTIONS,
  ],
  filing_tracks: [
    track(CLERK_GENERAL, 'nonpartisan', { opens_on: '2027-02-01', closes_on: '2027-03-01' }),
    track(CLERK_GENERAL, 'write_in'),
    track(CLERK_PRIMARY, 'party_primary'),
    track(CLERK_PAST, 'nonpartisan'),
    ...BOARD_ELECTIONS.map((e) => track(e.source_key, 'nonpartisan')),
  ],
};

/** The version string of a full bundle built at `at`. */
export function fullVersion(at: Date): string {
  const stamp = at.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
  return `${stamp}-full`;
}

/** Writes a full bundle of the fixture rows built at `createdAt`, its manifest and the pointer. */
export async function writeFixtureBundle(
  bucket: DataBucket,
  createdAt: Date,
  resolvedReportIds: readonly string[] = [],
): Promise<string> {
  const version = fullVersion(createdAt);
  const files: BundleManifest['files'] = [];
  const contents: [BundleManifest['files'][number]['name'], readonly Record<string, unknown>[]][] = [
    ['jurisdictions', FIXTURE_ROWS.jurisdictions],
    ['offices', FIXTURE_ROWS.offices],
    ['elections', FIXTURE_ROWS.elections],
    ['filing_tracks', FIXTURE_ROWS.filing_tracks],
    [
      'field_report_resolutions',
      resolvedReportIds.map((id) => ({
        source_key: id,
        report_id: id,
        office_key: OFFICE_CLERK,
        field: null,
      })),
    ],
  ];
  for (const [name, rows] of contents) {
    const bytes = encodeNdjsonGz(rows);
    const path = `${name}.ndjson.gz`;
    await bucket.putBytes(bucketKeys.bundleFile(version, path), bytes, 'application/gzip');
    files.push({
      name,
      state: null,
      path,
      sha256: createHash('sha256').update(bytes).digest('hex'),
      bytes: bytes.byteLength,
      rows: rows.length,
    });
  }
  const manifest = BundleManifestSchema.parse({
    format: 'citizenrun-bundle',
    kind: 'full',
    version,
    schema_version: BUNDLE_SCHEMA_VERSION,
    schema_revision: 5,
    created_at: createdAt.toISOString(),
    git_sha: 'f'.repeat(40),
    geometry_version: null,
    tiger_vintage: null,
    states: [FIXTURE_STATE],
    files,
    assets: [],
    datasets: {},
    checks: [],
    filing_sources: [],
    two_source_fields: 0,
    coverage_path: null,
    attribution_path: null,
  });
  await bucket.putJson(bucketKeys.bundleFile(version, 'manifest.json'), manifest, BundleManifestSchema);
  await bucket.putJson(
    bucketKeys.pointer('full'),
    {
      kind: 'full',
      version,
      manifest: `bundles/${version}/manifest.json`,
      published_at: createdAt.toISOString(),
    },
    BundlePointerSchema,
  );
  return version;
}

/** One export row; `overrides` replaces fields or adds keys a strict row refuses. */
export function exportRow(
  n: number,
  overrides: Readonly<Record<string, unknown>> = {},
): Record<string, unknown> {
  return {
    report_id: reportId(n),
    office_slug: OFFICE_CLERK,
    field: 'filing_fee_cents',
    source_url: LINK_HTML,
    created_at: '2026-12-14T12:00:00.000Z',
    ...overrides,
  };
}

/** Writes an export file of the given rows (or raw lines) under `field-reports/<date>/<id>`. */
export async function writeExport(
  bucket: DataBucket,
  date: string,
  exportId: string,
  rows: readonly (Readonly<Record<string, unknown>> | string)[],
): Promise<string> {
  const key = bucketKeys.fieldReports(date, exportId);
  const body = rows.map((row) => (typeof row === 'string' ? row : JSON.stringify(row))).join('\n');
  await bucket.putBytes(key, new Uint8Array(gzipSync(`${body}\n`)), 'application/gzip');
  return key;
}

export type FixtureAnswer =
  | Exclude<FetchResult, { kind: 'ok' }>
  | { readonly body: Uint8Array; readonly contentType: string; readonly finalUrl?: string };

export type RecordingFetcher = Fetcher & { readonly requests: FetchRequest[] };

const EXTENSIONS: Readonly<Record<string, string>> = {
  'text/html': 'html',
  'application/pdf': 'pdf',
};

/**
 * Answers each URL from `answers`, a list answered in turn (its last answer repeats); `ok` bodies
 * are stored under their raw-cache key as the real fetcher stores them. A URL the table does not
 * hold is a network error. Every request is recorded.
 */
export function recordingFetcher(
  bucket: DataBucket,
  answers: Readonly<Record<string, FixtureAnswer | readonly FixtureAnswer[]>>,
): RecordingFetcher {
  const requests: FetchRequest[] = [];
  const asked = new Map<string, number>();
  return {
    requests,
    async fetch(req) {
      requests.push(req);
      const listed = answers[req.url];
      if (listed === undefined) return { kind: 'error', status: null, reason: 'network' };
      const list: readonly FixtureAnswer[] = Array.isArray(listed) ? listed : [listed];
      const turn = asked.get(req.url) ?? 0;
      asked.set(req.url, turn + 1);
      const answer = list[Math.min(turn, list.length - 1)];
      if (answer === undefined) return { kind: 'error', status: null, reason: 'network' };
      if ('kind' in answer) return answer;
      const sha256 = createHash('sha256').update(answer.body).digest('hex');
      const media = answer.contentType.split(';')[0]?.trim() ?? '';
      const cacheKey = bucketKeys.rawCache(sha256, EXTENSIONS[media] ?? 'bin');
      await bucket.putBytes(cacheKey, answer.body, answer.contentType);
      return {
        kind: 'ok',
        finalUrl: answer.finalUrl ?? req.url,
        status: 200,
        contentType: answer.contentType,
        etag: null,
        lastModified: null,
        sha256,
        bytes: answer.body.byteLength,
        cacheKey,
      };
    },
    download() {
      return Promise.reject(new Error('the fixture fetcher downloads nothing'));
    },
    stream() {
      return Promise.reject(new Error('the fixture fetcher streams nothing'));
    },
  };
}

/** The saved pages, each under its link. */
export const SAVED_PAGES: Readonly<Record<string, FixtureAnswer>> = {
  [LINK_HTML]: { body: HTML_PAGE, contentType: HTML_TYPE },
  [LINK_PDF]: { body: TEXT_PDF, contentType: 'application/pdf' },
  [LINK_SCANNED]: { body: SCANNED_PDF, contentType: 'application/pdf' },
};
