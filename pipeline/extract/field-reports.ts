// The field-report correction loop (PIPE-field-report-loop, P8-60): the worker's exports of
// open reports are read (the home bucket's, and a deployed environment's from a pulled folder), a
// report's link is fetched only on an official host and only through the one fetch layer, its text
// gets one pass A queue entry at the head of the queue asking the reported field alone, and
// grounded, plausible findings become evidence the bundle writer merges. The state file holds
// report ids, office slugs, fields, hosts, official URLs, quotes from government pages and states,
// never a user id or a report's message. Logs carry counts and object keys only.
import { readFile, readdir } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { EXTRACTION_FIELDS, PROMPT_TOKEN_LIMIT, estimateExtractionTokens } from '@citizenrun/ai';
import type { ExtractionField } from '@citizenrun/ai';
import {
  BFieldReportResolutionSchema,
  BundleManifestSchema,
  BundlePointerSchema,
  ElectionKindSchema,
  FieldReportExportRowSchema,
  Hex64Schema,
  IsoInstantSchema,
  SafeUrlSchema,
  SlugSchema,
  SourceKeySchema,
  StateCodeSchema,
  TrackSchema,
  daysUntil,
  text,
} from '@citizenrun/shared';
import type { BundleManifest, FieldReportExportRow } from '@citizenrun/shared';
import { z } from 'zod';
import { contestRefKey } from '../crawlers/refs.ts';
import { readPageIndex } from '../crawlers/page-index.ts';
import { decodeHtml } from '../crawlers/text-decode.ts';
import { extractHtmlText } from '../crawlers/text-html.ts';
import { PdfUnreadable, extractPdfText } from '../crawlers/text-pdf.ts';
import { storeText } from '../crawlers/text-store.ts';
import { CHUNK_TOKEN_LIMIT, chunkText, windowText } from '../crawlers/window.ts';
import { BucketJsonError, bucketKeys, loggedKey } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { canonicalJson } from '../lib/confidence.ts';
import type { FetchResult } from '../lib/fetch/types.ts';
import { readNdjsonGz } from '../lib/ndjson.ts';
import {
  checkDateInRange,
  checkFee,
  checkHours,
  checkPay,
  checkSeats,
  checkSignatures,
  checkTerm,
  checkTrackDates,
} from '../lib/plausibility.ts';
import type { PlausibilityFailure } from '../lib/plausibility.ts';
import type { RunContext } from '../lib/runner.ts';
import { OFFICE_COLUMN } from './canonical.ts';
import { readFindings } from './findings-file.ts';
import type { FindingsFile } from './findings-file.ts';
import { readLocalFindings } from './local-findings-file.ts';
import type { LocalFindingsFile } from './local-findings-file.ts';
import {
  QueueEntrySchema,
  combineEntries,
  inFlightKeys,
  queueKey,
  upsertQueueEntries,
} from './queue.ts';
import type { QueueEntry, QueueRef } from './queue.ts';

// ---------------------------------------------------------------------------------------------
// The state file.

export const FIELD_REPORT_STATUSES = [
  'no_link',
  'office_unknown',
  'field_not_extractable',
  'host_not_allowed',
  'fetch_waiting',
  'fetch_failed',
  'queued',
  'no_value',
  'supported',
  'resolved',
  'not_supported',
] as const;
export type FieldReportStatus = (typeof FIELD_REPORT_STATUSES)[number];

export const FIELD_REPORT_REASONS = [
  'robots',
  'not_https',
  'blocked_host',
  'challenge',
  'too_large',
  'http_status',
  'attempts',
  'content_type',
  'redirect_host',
  'final_url_invalid',
  'scanned',
  'no_finding',
  'disagreement',
  'implausible',
] as const;
export type FieldReportReason = (typeof FIELD_REPORT_REASONS)[number];

/** Why a fetched report gave no evidence. */
export type NoValueReason = 'no_finding' | 'disagreement' | 'implausible';

const COLUMN = /^[a-z][a-z0-9_]*$/;
const EXPORT_KEY = /^field-reports\/(\d{4}-\d{2}-\d{2})\/[A-Za-z0-9-]+\.ndjson\.gz$/;

const RefSchema = z.strictObject({
  ref: z.string().regex(/^[oc][1-9][0-9]*$/),
  kind: z.enum(['office', 'contest']),
  key: SourceKeySchema,
  label: text(300),
});

const EvidenceSchema = z.strictObject({
  table: z.enum(['offices', 'elections', 'filing_tracks']),
  key: SourceKeySchema,
  // The finding's ref key: the office slug or the contest key.
  ref_key: SourceKeySchema,
  // The text unit the finding came from.
  unit_sha256: Hex64Schema,
  column: z.string().regex(COLUMN),
  kind: z.enum(['field_report', 'notice']),
  // Canonical (PIPE-grounding step 6).
  value: z.union([z.string(), z.number(), z.boolean(), z.array(z.string())]),
  source_url: SafeUrlSchema,
  quote: text(2000),
  checked_at: IsoInstantSchema,
});

const RecordSchema = z.strictObject({
  report_id: z.uuid(),
  office_slug: SlugSchema,
  state: StateCodeSchema.nullable(),
  field: z.string().regex(COLUMN).nullable(),
  export_key: z.string().max(200),
  // The export row's created_at.
  reported_at: IsoInstantSchema,
  status: z.enum(FIELD_REPORT_STATUSES),
  reason: z.enum(FIELD_REPORT_REASONS).nullable(),
  // The link's host, lower-case; null without a link.
  host: z.string().max(253).nullable(),
  // Set only once the host rule admitted the link.
  url: SafeUrlSchema.nullable(),
  // The fetched page after redirects.
  final_url: SafeUrlSchema.nullable(),
  attempts: z.int().min(0).max(3),
  texts: z.array(Hex64Schema).max(20),
  refs: z.array(RefSchema).max(40),
  fields: z.array(z.string()).max(19),
  evidence: z.array(EvidenceSchema).max(40),
  updated_at: IsoInstantSchema,
  supported_at: IsoInstantSchema.nullable(),
});

const AskedSchema = z.record(SourceKeySchema, z.array(z.string()));

const TextSchema = z.strictObject({
  // Per office key, the fields the request behind the current A.json asked.
  asked: AskedSchema,
  pending: z.strictObject({ asked: AskedSchema, since: IsoInstantSchema }).nullable(),
});

export const FieldReportStateSchema = z.strictObject({
  version: z.literal(1),
  exports_read: z.array(z.string().regex(EXPORT_KEY)),
  reports: z.record(z.uuid(), RecordSchema),
  texts: z.record(Hex64Schema, TextSchema),
});

export type FieldReportState = z.infer<typeof FieldReportStateSchema>;
export type FieldReportRecord = z.infer<typeof RecordSchema>;
export type FieldReportEvidence = z.infer<typeof EvidenceSchema>;
export type FieldReportRef = z.infer<typeof RefSchema>;
export type TextRecord = z.infer<typeof TextSchema>;

export const FIELD_REPORT_STATE_KEY = 'pipeline-state/field-reports/processed.json';

/** The state file exists but is not JSON or fails its schema; it is never overwritten. */
export class FieldReportStateError extends Error {
  override readonly name = 'FieldReportStateError';
  readonly objectKey: string;

  constructor(key: string) {
    super(`the field-report state ${key} is invalid`);
    this.objectKey = key;
  }
}

/** The state, null when absent; throws FieldReportStateError when invalid. */
export async function readFieldReportState(bucket: DataBucket): Promise<FieldReportState | null> {
  try {
    return await bucket.getJson(FIELD_REPORT_STATE_KEY, FieldReportStateSchema);
  } catch (error) {
    if (error instanceof BucketJsonError) {
      throw new FieldReportStateError(FIELD_REPORT_STATE_KEY);
    }
    throw error;
  }
}

function emptyState(): FieldReportState {
  return { version: 1, exports_read: [], reports: {}, texts: {} };
}

// ---------------------------------------------------------------------------------------------
// The field plan (7.2).

export type EvidenceTarget = {
  readonly table: FieldReportEvidence['table'];
  readonly column: string;
  readonly kind: FieldReportEvidence['kind'];
  readonly ref: 'office' | 'contest';
};

/** The 7.2 fields asked for a report and the target each finding becomes. */
export type FieldPlan = {
  /** In 7.2's order. */
  readonly fields: readonly ExtractionField[];
  /** The fields read on the office ref. */
  readonly officeFields: readonly ExtractionField[];
  /** The date fields, read on contest refs. */
  readonly contestFields: readonly ExtractionField[];
};

const CONTEST_TARGETS: Readonly<Partial<Record<ExtractionField, EvidenceTarget>>> = {
  election_date: { table: 'elections', column: 'election_date', kind: 'notice', ref: 'contest' },
  filing_opens: { table: 'filing_tracks', column: 'opens_on', kind: 'notice', ref: 'contest' },
  filing_closes: { table: 'filing_tracks', column: 'closes_on', kind: 'notice', ref: 'contest' },
  filing_closes_time: {
    table: 'filing_tracks',
    column: 'closes_time',
    kind: 'notice',
    ref: 'contest',
  },
};

const OFFICE_FIELDS: readonly ExtractionField[] = [
  'pay_amount',
  'pay_period',
  'pay_annual',
  'benefits',
  'hours_per_week',
  'full_time',
  'meeting_times',
  'seats',
  'body_size',
  'term_years',
  'filing_fee',
  'signatures',
  'where_to_file',
  'pay_change_note',
];

/** The target of a 7.2 field the loop asks, null for a field it never asks. */
export function targetOf(field: ExtractionField): EvidenceTarget | null {
  const contest = CONTEST_TARGETS[field];
  if (contest !== undefined) return contest;
  const column = OFFICE_COLUMN[field];
  if (!OFFICE_FIELDS.includes(field) || column === undefined) return null;
  return { table: 'offices', column, kind: 'field_report', ref: 'office' };
}

/** Report fields (L-field-report-fields) to the 7.2 fields of the same meaning. */
const REPORT_FIELDS: Readonly<Record<string, readonly ExtractionField[]>> = {
  seats: ['seats'],
  body_size: ['body_size'],
  term_years: ['term_years'],
  pay_annual_cents: ['pay_annual'],
  pay_amount_cents: ['pay_amount'],
  pay_period: ['pay_period'],
  pay_change_note: ['pay_change_note'],
  benefits: ['benefits'],
  hours_per_week: ['hours_per_week'],
  full_time: ['full_time'],
  meeting_times: ['meeting_times'],
  where_to_file: ['where_to_file'],
  filing_fee_cents: ['filing_fee'],
  signatures_required: ['signatures'],
  election_date: ['election_date'],
  filing_opens: ['filing_opens'],
  filing_deadline: ['filing_closes'],
};

/** The act-on fields of 7.2, asked for a report on the whole office. */
const WHOLE_OFFICE: readonly ExtractionField[] = [
  'pay_amount',
  'pay_period',
  'pay_annual',
  'election_date',
  'filing_opens',
  'filing_closes',
  'filing_closes_time',
  'filing_fee',
  'signatures',
  'where_to_file',
];

function inFieldOrder(fields: Iterable<string>): ExtractionField[] {
  const set = new Set(fields);
  return EXTRACTION_FIELDS.filter((field) => set.has(field));
}

/** The plan of a report's field; null when the extractor cannot read it. */
export function fieldPlan(field: string | null): FieldPlan | null {
  let fields: readonly ExtractionField[];
  if (field === null) {
    fields = WHOLE_OFFICE;
  } else if (Object.hasOwn(REPORT_FIELDS, field)) {
    fields = REPORT_FIELDS[field] ?? [];
  } else {
    return null;
  }
  const ordered = inFieldOrder(fields);
  return {
    fields: ordered,
    officeFields: ordered.filter((f) => targetOf(f)?.ref === 'office'),
    contestFields: ordered.filter((f) => targetOf(f)?.ref === 'contest'),
  };
}

// ---------------------------------------------------------------------------------------------
// The host rule (P8-60).

/** PIPE-page-selection step 2: the host with its first label removed when it has more than two. */
export function registrableDomain(host: string): string {
  const labels = host.split('.');
  return labels.length > 2 ? labels.slice(1).join('.') : host;
}

/** Hosting domains under which anyone can publish: only the website's exact host is admitted. */
export const SHARED_HOSTING_DOMAINS: ReadonlySet<string> = new Set([
  'wixsite.com',
  'wix.com',
  'squarespace.com',
  'weebly.com',
  'wordpress.com',
  'blogspot.com',
  'github.io',
  'godaddysites.com',
  'webflow.io',
  'netlify.app',
  'vercel.app',
  'pages.dev',
  'herokuapp.com',
  'google.com',
  'azurewebsites.net',
  'cloudfront.net',
  'amazonaws.com',
  'firebaseapp.com',
  'web.app',
  'jimdosite.com',
  'jimdofree.com',
  'strikingly.com',
  'mystrikingly.com',
  'myshopify.com',
  'edublogs.org',
  'carrd.co',
  'yolasite.com',
  'webnode.com',
  'site123.me',
]);

/**
 * Hosts on which many owners publish under one host name, told apart only by the path
 * (sites.google.com/view/<name>, www.facebook.com/<name>, s3.amazonaws.com/<bucket>). A
 * website or an indexed page on such a host says nothing about who wrote another page there,
 * so neither admits a link on it; the host and every host under it count.
 */
export const PATH_TENANCY_DOMAINS: ReadonlySet<string> = new Set([
  'google.com',
  'googleapis.com',
  'googleusercontent.com',
  'facebook.com',
  'fb.com',
  'fb.me',
  'instagram.com',
  'twitter.com',
  'x.com',
  'linkedin.com',
  'youtube.com',
  'tiktok.com',
  'nextdoor.com',
  'medium.com',
  'substack.com',
  'github.com',
  'githubusercontent.com',
  'gitlab.com',
  'bitbucket.org',
  'dropbox.com',
  'box.com',
  'live.com',
  'issuu.com',
  'scribd.com',
  'yumpu.com',
  'flickr.com',
  'pinterest.com',
  'reddit.com',
  'smore.com',
  'padlet.com',
  'linktr.ee',
  'canva.com',
  'wix.com',
]);

/** Path-style object storage hosts: s3.amazonaws.com and its regional forms. */
const PATH_STYLE_STORAGE = /^s3([.-][a-z0-9-]+)*\.amazonaws\.com$/;

/** Whether owners on this host are told apart only by the path (see PATH_TENANCY_DOMAINS). */
export function isPathTenancyHost(host: string): boolean {
  const h = normaliseHost(host);
  if (PATH_STYLE_STORAGE.test(h)) return true;
  for (const domain of PATH_TENANCY_DOMAINS) {
    if (h === domain || h.endsWith(`.${domain}`)) return true;
  }
  return false;
}

export type HostBasis = 'website' | 'website_domain' | 'gov' | 'page_index';
export type HostDecision =
  { readonly allowed: false } | { readonly allowed: true; readonly basis: HostBasis };

const REFUSED: HostDecision = { allowed: false };

function normaliseHost(hostname: string): string {
  const lower = hostname.toLowerCase();
  return lower.endsWith('.') ? lower.slice(0, -1) : lower;
}

function isIpLiteral(host: string): boolean {
  return host.startsWith('[') || host.includes(':') || /^[0-9.]+$/.test(host);
}

/** The URL's host, lower-case without a trailing dot; null when it does not parse. */
export function hostOf(url: string): string | null {
  try {
    return normaliseHost(new URL(url).hostname);
  } catch {
    return null;
  }
}

/** Whether a link may be fetched (P8-60). */
export function decideHost(input: {
  readonly url: string;
  readonly websiteHost: string | null;
  readonly stateHosts: ReadonlySet<string>;
}): HostDecision {
  let parsed: URL;
  try {
    parsed = new URL(input.url);
  } catch {
    return REFUSED;
  }
  if (parsed.protocol !== 'https:') return REFUSED;
  const host = normaliseHost(parsed.hostname);
  if (host === '' || isIpLiteral(host) || !host.includes('.')) return REFUSED;
  const site = input.websiteHost === null ? null : normaliseHost(input.websiteHost);
  if (site !== null && site !== '' && !isPathTenancyHost(site)) {
    if (host === site) return { allowed: true, basis: 'website' };
    const domain = registrableDomain(site);
    if (!SHARED_HOSTING_DOMAINS.has(domain) && (host === domain || host.endsWith(`.${domain}`))) {
      return { allowed: true, basis: 'website_domain' };
    }
  }
  if (host.endsWith('.gov')) return { allowed: true, basis: 'gov' };
  if (input.stateHosts.has(host) && !isPathTenancyHost(host)) {
    return { allowed: true, basis: 'page_index' };
  }
  return REFUSED;
}

// ---------------------------------------------------------------------------------------------
// After a fetch.

/** The most fetch errors a report's link gets. */
const MAX_ATTEMPTS = 3;

export type FetchFailReason = Extract<
  FieldReportReason,
  | 'robots'
  | 'not_https'
  | 'blocked_host'
  | 'challenge'
  | 'too_large'
  | 'http_status'
  | 'attempts'
  | 'final_url_invalid'
>;

export type FetchStep =
  | {
      readonly next: 'extract';
      readonly finalUrl: string;
      readonly cacheKey: string;
      readonly contentType: string | null;
    }
  | { readonly next: 'wait'; readonly attempts: number }
  | { readonly next: 'failed'; readonly reason: FetchFailReason; readonly attempts: number }
  | { readonly next: 'redirect_host' };

/** One more error: waiting again, or failed at the third. */
function retry(attempts: number): FetchStep {
  const next = attempts + 1;
  return next >= MAX_ATTEMPTS
    ? { next: 'failed', reason: 'attempts', attempts: MAX_ATTEMPTS }
    : { next: 'wait', attempts: next };
}

/** A refused request: a crawl-policy deferral waits, a refusal by rule ends the fetch. */
function afterRefusal(
  reason: Extract<FetchResult, { kind: 'disallowed' }>['reason'],
  attempts: number,
): FetchStep {
  switch (reason) {
    case 'not_https':
    case 'blocked_host':
      return { next: 'failed', reason, attempts };
    case 'daily_cap':
    case 'election_night':
    case 'election_night_pace':
    case 'retry_later':
    case 'host_cap':
    case 'needs_browser':
    case 'local_only':
    case 'terms_unread':
      // A crawl-policy deferral, or a host mode that waits for a browser, a local run or a terms
      // reading: not a failure.
      return { next: 'wait', attempts };
  }
}

/**
 * What a fetch result does to a waiting report. A crawl-policy deferral keeps it waiting with its
 * attempts unchanged; a network error, a timeout or a 5xx counts an attempt; a refusal, a challenge
 * (D-331), a 4xx or a body over the limit ends it. The final URL's host is checked by the caller.
 */
export function afterFetch(result: FetchResult, attempts: number): FetchStep {
  switch (result.kind) {
    case 'ok': {
      if (!SafeUrlSchema.safeParse(result.finalUrl).success) {
        return { next: 'failed', reason: 'final_url_invalid', attempts };
      }
      return {
        next: 'extract',
        finalUrl: result.finalUrl,
        cacheKey: result.cacheKey,
        contentType: result.contentType,
      };
    }
    case 'not_modified':
      // No conditional request is sent, so this answer is not expected; it counts as an error.
      return retry(attempts);
    case 'disallowed':
      return afterRefusal(result.reason, attempts);
    case 'challenge':
      return { next: 'failed', reason: 'challenge', attempts };
    case 'error':
      switch (result.reason) {
        case 'too_large':
          return { next: 'failed', reason: 'too_large', attempts };
        case 'unexpected_payload':
          return { next: 'failed', reason: 'http_status', attempts };
        case 'redirect_refused':
          return { next: 'redirect_host' };
        case 'http_status':
          if (result.status !== null && result.status >= 400 && result.status < 500) {
            return { next: 'failed', reason: 'http_status', attempts };
          }
          return retry(attempts);
        case 'timeout':
        case 'network':
        case 'too_many_redirects':
          return retry(attempts);
      }
  }
}

// ---------------------------------------------------------------------------------------------
// The newest full bundle's rows the run needs.

const OfficeRowSchema = z.looseObject({
  slug: SlugSchema,
  jurisdiction_key: SourceKeySchema,
  title: z.string(),
  seats: z.number(),
  pay_period: z.string().nullable().optional(),
});
const JurisdictionRowSchema = z.looseObject({
  source_key: SourceKeySchema,
  state: StateCodeSchema,
  name: z.string(),
  website: z.string().nullable(),
  population: z.int().min(0).nullable(),
  timezone: z.string().nullable(),
});
const ElectionRowSchema = z.looseObject({
  source_key: SourceKeySchema,
  office_key: SlugSchema,
  election_date: z.string(),
  kind: ElectionKindSchema,
});
const TrackRowSchema = z.looseObject({
  source_key: SourceKeySchema,
  election_key: SourceKeySchema,
  track: TrackSchema,
  opens_on: z.string().nullable(),
  closes_on: z.string().nullable(),
  closes_time: z.string().nullable(),
});

export type BundleOffice = z.infer<typeof OfficeRowSchema>;
export type BundleJurisdiction = z.infer<typeof JurisdictionRowSchema>;
export type BundleElection = z.infer<typeof ElectionRowSchema>;
export type BundleTrack = z.infer<typeof TrackRowSchema>;

type BundleView = {
  readonly createdAt: string;
  readonly offices: ReadonlyMap<string, BundleOffice>;
  readonly jurisdictions: ReadonlyMap<string, BundleJurisdiction>;
  readonly electionsByOffice: ReadonlyMap<string, readonly BundleElection[]>;
  readonly tracksByElection: ReadonlyMap<string, readonly BundleTrack[]>;
  readonly resolved: ReadonlySet<string>;
};

async function newestManifest(bucket: DataBucket): Promise<BundleManifest | null> {
  const pointer = await bucket.readIndexFile(bucketKeys.pointer('full'), BundlePointerSchema);
  if (pointer === null) return null;
  return bucket.readIndexFile(pointer.manifest, BundleManifestSchema);
}

async function* bundleFile<T>(
  bucket: DataBucket,
  manifest: BundleManifest,
  name: BundleManifest['files'][number]['name'],
  schema: z.ZodType<T>,
): AsyncIterable<T> {
  const file = manifest.files.find((f) => f.name === name && f.state === null);
  if (file === undefined) return;
  const found = await bucket.getStream(bucketKeys.bundleFile(manifest.version, file.path));
  if (found === null) return;
  yield* readNdjsonGz(found.body, schema);
}

function pushTo<T>(map: Map<string, T[]>, key: string, value: T): void {
  const list = map.get(key);
  if (list === undefined) map.set(key, [value]);
  else list.push(value);
}

async function readBundleView(
  bucket: DataBucket,
  manifest: BundleManifest,
  slugs: ReadonlySet<string>,
): Promise<BundleView> {
  const offices = new Map<string, BundleOffice>();
  if (slugs.size > 0) {
    for await (const row of bundleFile(bucket, manifest, 'offices', OfficeRowSchema)) {
      if (slugs.has(row.slug)) offices.set(row.slug, row);
    }
  }
  const jurisdictionKeys = new Set([...offices.values()].map((o) => o.jurisdiction_key));
  const jurisdictions = new Map<string, BundleJurisdiction>();
  const electionsByOffice = new Map<string, BundleElection[]>();
  const tracksByElection = new Map<string, BundleTrack[]>();
  if (offices.size > 0) {
    for await (const row of bundleFile(bucket, manifest, 'jurisdictions', JurisdictionRowSchema)) {
      if (jurisdictionKeys.has(row.source_key)) jurisdictions.set(row.source_key, row);
    }
    const electionKeys = new Set<string>();
    for await (const row of bundleFile(bucket, manifest, 'elections', ElectionRowSchema)) {
      if (offices.has(row.office_key)) {
        pushTo(electionsByOffice, row.office_key, row);
        electionKeys.add(row.source_key);
      }
    }
    for await (const row of bundleFile(bucket, manifest, 'filing_tracks', TrackRowSchema)) {
      if (electionKeys.has(row.election_key)) pushTo(tracksByElection, row.election_key, row);
    }
  }
  const resolved = new Set<string>();
  for await (const row of bundleFile(
    bucket,
    manifest,
    'field_report_resolutions',
    BFieldReportResolutionSchema,
  )) {
    resolved.add(row.report_id);
  }
  return {
    createdAt: manifest.created_at,
    offices,
    jurisdictions,
    electionsByOffice,
    tracksByElection,
    resolved,
  };
}

// ---------------------------------------------------------------------------------------------
// Refs (7.2 "Ref keys").

/** Contest refs a date field asks, at most this many: the earliest by key. */
const MAX_CONTEST_REFS = 6;
const LABEL_MAX = 300;

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

/** `<title>, <jurisdiction name>, <seats> seat(s)`, the office label of 7.2. */
function officeLabel(office: BundleOffice, jurisdiction: BundleJurisdiction | null): string {
  const seats = `${String(office.seats)} seat${office.seats === 1 ? '' : 's'}`;
  const parts =
    jurisdiction === null ? [office.title, seats] : [office.title, jurisdiction.name, seats];
  return parts.join(', ').slice(0, LABEL_MAX);
}

/**
 * One contest ref per (election date, kind, track) of the office's elections from today on in the
 * jurisdiction's zone, keyed with the jurisdiction scope, the earliest six by key.
 */
function contestRefs(
  office: BundleOffice,
  jurisdiction: BundleJurisdiction | null,
  view: BundleView,
  now: Date,
): { key: string; label: string }[] {
  const zone = jurisdiction?.timezone ?? null;
  const refs = new Map<string, string>();
  for (const election of view.electionsByOffice.get(office.slug) ?? []) {
    if (daysUntil(election.election_date, zone, now) < 0) continue;
    for (const track of view.tracksByElection.get(election.source_key) ?? []) {
      const key = contestRefKey(election.election_date, election.kind, track.track, {
        kind: 'jurisdiction',
        key: office.jurisdiction_key,
      });
      refs.set(key, `${election.election_date} ${election.kind}, ${track.track} filers`);
    }
  }
  return [...refs.entries()]
    .sort(([a], [b]) => byteOrder(a, b))
    .slice(0, MAX_CONTEST_REFS)
    .map(([key, label]) => ({ key, label }));
}

/** Office refs o1..oN by key, then contest refs c1..cM by key. */
function renumber(refs: Iterable<QueueRef>): QueueRef[] {
  const all = [...refs];
  const sorted = (kind: QueueRef['kind']) =>
    all.filter((r) => r.kind === kind).sort((a, b) => byteOrder(a.key, b.key));
  return [
    ...sorted('office').map((r, i) => ({ ...r, ref: `o${String(i + 1)}` })),
    ...sorted('contest').map((r, i) => ({ ...r, ref: `c${String(i + 1)}` })),
  ];
}

// ---------------------------------------------------------------------------------------------
// Evaluation (D-286 rule 7).

export type UnitFindings = {
  readonly unit_sha256: string;
  readonly A: FindingsFile;
  readonly B: FindingsFile | null;
  readonly L: LocalFindingsFile | null;
};

export type EvaluateInput = {
  readonly record: FieldReportRecord;
  readonly units: readonly UnitFindings[];
  readonly bundleRows: {
    readonly office: BundleOffice;
    readonly elections: readonly BundleElection[];
    readonly tracksByElection: ReadonlyMap<string, readonly BundleTrack[]>;
  };
  readonly today: string;
  readonly now: Date;
};

type Target = {
  readonly table: FieldReportEvidence['table'];
  readonly key: string;
  readonly column: string;
  readonly kind: FieldReportEvidence['kind'];
  readonly election: BundleElection | null;
  readonly track: BundleTrack | null;
};

type Candidate = {
  readonly target: Target;
  readonly refKey: string;
  readonly field: ExtractionField;
  readonly unit: UnitFindings;
  readonly value: FieldReportEvidence['value'];
  readonly quote: string;
};

/** Arrays sorted and unique, so list values compare as sets. */
function canonicalValueJson(value: unknown): string {
  if (Array.isArray(value)) {
    return canonicalJson([...new Set(value.map(String))].sort(byteOrder));
  }
  return canonicalJson(value);
}

function targetKey(t: Pick<Target, 'table' | 'key' | 'column'>): string {
  return `${t.table}|${t.key}|${t.column}`;
}

/** The ref name to key map of a findings file. */
function refKeys(file: { readonly refs: readonly QueueRef[] }): Map<string, string> {
  return new Map(file.refs.map((r) => [r.ref, r.key]));
}

function targetsFor(field: ExtractionField, refKey: string, input: EvaluateInput): Target[] {
  const plan = targetOf(field);
  if (plan === null) return [];
  const officeKey = input.record.office_slug;
  if (plan.ref === 'office') {
    if (refKey !== officeKey) return [];
    return [
      {
        table: 'offices',
        key: officeKey,
        column: plan.column,
        kind: plan.kind,
        election: null,
        track: null,
      },
    ];
  }
  const contest = input.record.refs.find((r) => r.kind === 'contest' && r.key === refKey);
  if (contest === undefined) return [];
  const out: Target[] = [];
  for (const election of input.bundleRows.elections) {
    for (const track of input.bundleRows.tracksByElection.get(election.source_key) ?? []) {
      const key = contestRefKey(election.election_date, election.kind, track.track, {
        kind: 'jurisdiction',
        key: input.bundleRows.office.jurisdiction_key,
      });
      if (key !== refKey) continue;
      if (plan.table === 'elections') {
        out.push({
          table: 'elections',
          key: election.source_key,
          column: plan.column,
          kind: plan.kind,
          election,
          track: null,
        });
      } else {
        out.push({
          table: 'filing_tracks',
          key: track.source_key,
          column: plan.column,
          kind: plan.kind,
          election,
          track,
        });
      }
    }
  }
  // An election with several tracks of one key gives its election date once.
  const seen = new Set<string>();
  return out.filter((t) => {
    const k = targetKey(t);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/** A second reading of the same text that holds a different value for the ref and field. */
function disagrees(
  file: {
    readonly refs: readonly QueueRef[];
    readonly findings: readonly { ref: string; field: string; value: unknown }[];
  } | null,
  refKey: string,
  field: ExtractionField,
  value: unknown,
): boolean {
  if (file === null) return false;
  const keys = refKeys(file);
  const own = canonicalValueJson(value);
  return file.findings.some(
    (f) => f.field === field && keys.get(f.ref) === refKey && canonicalValueJson(f.value) !== own,
  );
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const PAY_PERIODS: ReadonlySet<string> = new Set(['year', 'month', 'meeting', 'day']);

function isInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value);
}

function failure(check: string): PlausibilityFailure {
  return { check, detail: check };
}

/** The checks that need the bundle row (D-286 rule 7); null when the value passes. */
function implausible(
  target: Target,
  value: FieldReportEvidence['value'],
  candidates: readonly Candidate[],
  input: EvaluateInput,
): PlausibilityFailure | null {
  const office = input.bundleRows.office;
  switch (target.column) {
    case 'election_date':
    case 'opens_on':
    case 'closes_on': {
      if (typeof value !== 'string' || !DATE.test(value)) return failure('date_format');
      const range = checkDateInRange(value, input.today);
      if (range !== null) return range;
      const track = target.track;
      const electionDate = target.election?.election_date ?? null;
      if (target.column === 'closes_on' && track !== null && electionDate !== null) {
        return checkTrackDates(
          { opens_on: track.opens_on, closes_on: value, petition_opens: null, petition_due: null },
          electionDate,
        );
      }
      if (target.column === 'opens_on' && track !== null && track.closes_on !== null) {
        return value > track.closes_on ? failure('opens_before_closes') : null;
      }
      return null;
    }
    case 'closes_time':
      return typeof value === 'string' && TIME.test(value) ? null : failure('time_format');
    case 'seats':
    case 'body_size':
      if (!isInt(value)) return failure(target.column);
      return checkSeats({
        seats: target.column === 'seats' ? value : null,
        body_size: target.column === 'body_size' ? value : null,
        seats_up_next: null,
      });
    case 'term_years':
      return typeof value === 'number' ? checkTerm(value) : failure('term_years');
    case 'hours_per_week':
      return typeof value === 'number' ? checkHours(value) : failure('hours_per_week');
    case 'filing_fee_cents':
      return isInt(value) ? checkFee(value) : failure('fee');
    case 'signatures_required':
      return isInt(value) ? checkSignatures(value, null) : failure('signatures');
    case 'pay_annual_cents':
    case 'pay_amount_cents': {
      if (!isInt(value) || value < 0) return failure(target.column);
      const period = candidates.find((c) => c.target.column === 'pay_period')?.value;
      const payPeriod =
        typeof period === 'string' && PAY_PERIODS.has(period)
          ? period
          : (office.pay_period ?? null);
      return checkPay(
        {
          pay_annual_cents: target.column === 'pay_annual_cents' ? value : null,
          pay_amount_cents: target.column === 'pay_amount_cents' ? value : null,
          pay_period:
            payPeriod !== null && PAY_PERIODS.has(payPeriod)
              ? (payPeriod as 'year' | 'month' | 'meeting' | 'day')
              : null,
        },
        null,
      );
    }
    case 'pay_period':
      return typeof value === 'string' && PAY_PERIODS.has(value) ? null : failure('pay_period');
    case 'full_time':
      return typeof value === 'boolean' ? null : failure('full_time');
    case 'benefits':
    case 'meeting_times':
      return Array.isArray(value) ? null : failure(target.column);
    case 'where_to_file':
    case 'pay_change_note':
      return typeof value === 'string' && value.trim() !== '' ? null : failure(target.column);
    default:
      return failure(target.column);
  }
}

/**
 * The record's evidence from the findings of its text units, or the reason there is none. Pure:
 * collect has already grounded every finding and checked its value against its quote.
 */
export function evaluateFindings(input: EvaluateInput): {
  evidence: FieldReportEvidence[];
  reason: NoValueReason | null;
} {
  const { record } = input;
  const officeKey = record.office_slug;
  const contestKeys = new Set(record.refs.filter((r) => r.kind === 'contest').map((r) => r.key));
  const fields = new Set(record.fields);
  const candidates: Candidate[] = [];
  for (const unit of input.units) {
    const keys = refKeys(unit.A);
    for (const finding of unit.A.findings) {
      const refKey = keys.get(finding.ref);
      if (refKey === undefined) continue;
      if (refKey !== officeKey && !contestKeys.has(refKey)) continue;
      if (!fields.has(finding.field)) continue;
      for (const target of targetsFor(finding.field, refKey, input)) {
        candidates.push({
          target,
          refKey,
          field: finding.field,
          unit,
          value: finding.value,
          quote: finding.quote,
        });
      }
    }
  }
  let disagreement = false;
  let implausibleSeen = false;
  const byTarget = new Map<string, Candidate[]>();
  for (const candidate of candidates) pushTo(byTarget, targetKey(candidate.target), candidate);
  const evidence: FieldReportEvidence[] = [];
  const checkedAt = input.now.toISOString();
  for (const key of [...byTarget.keys()].sort(byteOrder)) {
    const group = byTarget.get(key) ?? [];
    const first = group[0];
    if (first === undefined) continue;
    const value = canonicalValueJson(first.value);
    if (group.some((c) => canonicalValueJson(c.value) !== value)) {
      disagreement = true;
      continue;
    }
    if (
      group.some(
        (c) =>
          disagrees(c.unit.B, c.refKey, c.field, c.value) ||
          disagrees(c.unit.L, c.refKey, c.field, c.value),
      )
    ) {
      disagreement = true;
      continue;
    }
    if (implausible(first.target, first.value, candidates, input) !== null) {
      implausibleSeen = true;
      continue;
    }
    if (record.final_url === null) continue;
    evidence.push(
      EvidenceSchema.parse({
        table: first.target.table,
        key: first.target.key,
        ref_key: first.refKey,
        unit_sha256: first.unit.unit_sha256,
        column: first.target.column,
        kind: first.target.kind,
        value: first.value,
        source_url: record.final_url,
        quote: first.quote,
        checked_at: checkedAt,
      }),
    );
  }
  if (evidence.length > 0) return { evidence: evidence.slice(0, 40), reason: null };
  return {
    evidence: [],
    reason: disagreement ? 'disagreement' : implausibleSeen ? 'implausible' : 'no_finding',
  };
}

/** A supported report settles at the first full bundle built after its evidence. */
export function outcomeAfterBundle(
  record: FieldReportRecord,
  bundle: { readonly createdAt: string; readonly resolved: ReadonlySet<string> },
): FieldReportStatus {
  if (record.status !== 'supported' || record.supported_at === null) return record.status;
  if (Date.parse(bundle.createdAt) <= Date.parse(record.supported_at)) return 'supported';
  return bundle.resolved.has(record.report_id) ? 'resolved' : 'not_supported';
}

// ---------------------------------------------------------------------------------------------
// The run.

export type FieldReportRunResult = {
  readonly exportsRead: number;
  readonly invalidRows: number;
  readonly newReports: number;
  readonly queued: number;
  readonly byStatus: Record<FieldReportStatus, number>;
};

/** Export keys dated more than this many days before today are dropped and no longer read. */
const EXPORTS_KEPT_DAYS = 100;
const MS_PER_DAY = 86_400_000;
/** Line numbers of invalid rows one log line names. */
const INVALID_LINES_LOGGED = 20;
const CHARS_PER_TOKEN = 2.5;
const MAX_TEXTS = 20;

function zeroCounts(): Record<FieldReportStatus, number> {
  return Object.fromEntries(FIELD_REPORT_STATUSES.map((s) => [s, 0])) as Record<
    FieldReportStatus,
    number
  >;
}

function cutoffDate(today: string): string {
  return new Date(Date.parse(`${today}T00:00:00Z`) - EXPORTS_KEPT_DAYS * MS_PER_DAY)
    .toISOString()
    .slice(0, 10);
}

/** The date of an export's key, null for a key that is not an export's. */
export function exportDate(key: string): string | null {
  return EXPORT_KEY.exec(key)?.[1] ?? null;
}

/**
 * The rows of an export file that parse, in their order, and the numbers of the lines that do not;
 * null when the file is not gzip.
 */
export function parseExport(
  bytes: Uint8Array,
): { readonly rows: FieldReportExportRow[]; readonly invalidLines: number[] } | null {
  let body: string;
  try {
    body = gunzipSync(bytes).toString('utf8');
  } catch {
    return null;
  }
  const rows: FieldReportExportRow[] = [];
  const invalidLines: number[] = [];
  body.split('\n').forEach((line, index) => {
    if (line.trim() === '') return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      invalidLines.push(index + 1);
      return;
    }
    const row = FieldReportExportRowSchema.safeParse(parsed);
    if (row.success) rows.push(row.data);
    else invalidLines.push(index + 1);
  });
  return { rows, invalidLines };
}

/** The file a pull writes last at the root of its folder, and the format it names. */
export const PULL_FILE = 'pull.json';
export const PULL_FORMAT = 'citizenrun-field-reports-pull';
const PullFormatSchema = z.object({ format: z.literal(PULL_FORMAT) });

/** The folder given to read pulled exports from was not written by `field-reports pull`. */
export class FieldReportsFromError extends Error {
  override readonly name = 'FieldReportsFromError';

  constructor() {
    super(`the folder holds no ${PULL_FILE} of a field-report pull`);
  }
}

async function checkPullFolder(dir: string): Promise<void> {
  let value: unknown;
  try {
    value = JSON.parse(await readFile(join(dir, PULL_FILE), 'utf8'));
  } catch {
    throw new FieldReportsFromError();
  }
  if (!PullFormatSchema.safeParse(value).success) throw new FieldReportsFromError();
}

/** The keys of the pulled exports, from their paths under the folder; none for an empty pull. */
async function pulledExportKeys(dir: string): Promise<string[]> {
  try {
    const root = join(dir, bucketKeys.fieldReportsPrefix());
    const entries = await readdir(root, { recursive: true, withFileTypes: true });
    return entries
      .filter((entry) => entry.isFile())
      .map((entry) => relative(dir, join(entry.parentPath, entry.name)).split(sep).join('/'));
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return [];
    throw error;
  }
}

type ExportRead = {
  readonly rows: { readonly row: FieldReportExportRow; readonly key: string }[];
  readonly files: number;
  readonly invalidRows: number;
};

/** The new exports of the home bucket, then those of the pulled folder, each in key order. */
async function readExports(
  ctx: RunContext,
  state: FieldReportState,
  fromDir: string | null,
): Promise<ExportRead> {
  const cutoff = cutoffDate(ctx.today);
  const done = new Set(state.exports_read);
  const isCurrent = (key: string): boolean => (exportDate(key) ?? '') >= cutoff;
  const home: string[] = [];
  for await (const info of ctx.bucket.list(bucketKeys.fieldReportsPrefix())) {
    if (isCurrent(info.key)) home.push(info.key);
  }
  const pulled = fromDir === null ? [] : (await pulledExportKeys(fromDir)).filter(isCurrent);
  const sources: { readonly key: string; readonly read: () => Promise<Uint8Array | null> }[] = [
    ...home.sort(byteOrder).map((key) => ({ key, read: () => ctx.bucket.getBytes(key) })),
    ...pulled
      .sort(byteOrder)
      .map((key) => ({ key, read: () => readFile(join(fromDir ?? '', key)) })),
  ];
  const rows: { row: FieldReportExportRow; key: string }[] = [];
  const seen = new Set<string>();
  let files = 0;
  let invalidRows = 0;
  for (const { key, read } of sources) {
    if (done.has(key)) continue;
    const bytes = await read();
    if (bytes === null) continue;
    files += 1;
    const parsed = parseExport(bytes);
    if (parsed === null) {
      ctx.log.warn('field_reports.export_unreadable', { objectKey: loggedKey(key) });
      done.add(key);
      continue;
    }
    const { invalidLines } = parsed;
    for (const row of parsed.rows) {
      if (Object.hasOwn(state.reports, row.report_id) || seen.has(row.report_id)) continue;
      seen.add(row.report_id);
      rows.push({ row, key });
    }
    if (invalidLines.length > 0) {
      invalidRows += invalidLines.length;
      ctx.log.warn('field_reports.export_invalid_rows', {
        objectKey: loggedKey(key),
        rows: invalidLines.length,
        lines: invalidLines.slice(0, INVALID_LINES_LOGGED),
      });
    }
    done.add(key);
  }
  state.exports_read = [...done].filter(isCurrent).sort(byteOrder);
  return { rows, files, invalidRows };
}

type RowsFor = {
  readonly office: BundleOffice;
  readonly jurisdiction: BundleJurisdiction | null;
};

function websiteHostOf(jurisdiction: BundleJurisdiction | null): string | null {
  return jurisdiction?.website === null || jurisdiction === null
    ? null
    : hostOf(jurisdiction.website);
}

function htmlType(contentType: string | null): 'html' | 'pdf' | null {
  const mime = (contentType ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
  if (mime === 'text/html' || mime === 'application/xhtml+xml') return 'html';
  if (mime === 'application/pdf') return 'pdf';
  return null;
}

type Extracted =
  | { readonly kind: 'units'; readonly texts: readonly string[] }
  | { readonly kind: 'no_value'; readonly reason: 'scanned' | 'no_finding' }
  | { readonly kind: 'failed'; readonly reason: 'content_type' }
  | { readonly kind: 'missing' };

function extractionRefs(refs: readonly FieldReportRef[]) {
  return refs.map(({ ref, kind, label }) => ({ ref, kind, label }));
}

/** PIPE-text-extract over the fetched body: the text units, stored under `cache/text/`. */
async function extractUnits(
  ctx: RunContext,
  record: FieldReportRecord,
  step: Extract<FetchStep, { next: 'extract' }>,
): Promise<Extracted> {
  const bytes = await ctx.bucket.getBytes(step.cacheKey);
  if (bytes === null) return { kind: 'missing' };
  const kind = htmlType(step.contentType);
  if (kind === null) return { kind: 'failed', reason: 'content_type' };
  let text: string;
  if (kind === 'html') {
    text = extractHtmlText(decodeHtml(bytes, step.contentType));
  } else {
    try {
      const pdf = await extractPdfText(bytes);
      // A PDF without a text layer is ungroundable: it never applies a fix (D-286 rule 5).
      if (!pdf.hasTextLayer) return { kind: 'no_value', reason: 'scanned' };
      text = pdf.text;
    } catch (error) {
      if (error instanceof PdfUnreadable) return { kind: 'failed', reason: 'content_type' };
      throw error;
    }
  }
  const windowed = windowText(text, kind);
  if (windowed.text.trim() === '') return { kind: 'no_value', reason: 'no_finding' };
  const fields = inFieldOrder(record.fields);
  const overhead = estimateExtractionTokens({
    url: step.finalUrl,
    state: record.state ?? '',
    retrievedOn: ctx.today,
    content: { kind: 'text', text: '' },
    refs: extractionRefs(record.refs),
    fields,
  });
  const maxChars = Math.floor((CHUNK_TOKEN_LIMIT - overhead) * CHARS_PER_TOKEN);
  if (maxChars < 1) return { kind: 'no_value', reason: 'no_finding' };
  const texts: string[] = [];
  for (const chunk of chunkText(windowed.text, kind, maxChars).slice(0, MAX_TEXTS)) {
    const sha = await storeText(ctx.bucket, chunk);
    if (!texts.includes(sha)) texts.push(sha);
  }
  return { kind: 'units', texts };
}

function unionAsked(
  a: Readonly<Record<string, readonly string[]>>,
  b: Readonly<Record<string, readonly string[]>>,
): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const key of [...new Set([...Object.keys(a), ...Object.keys(b)])].sort(byteOrder)) {
    out[key] = inFieldOrder([...(a[key] ?? []), ...(b[key] ?? [])]);
  }
  return out;
}

/** True when the findings file answers the record: its refs hold every key and its request every field. */
function usable(
  file: FindingsFile,
  textRecord: TextRecord | undefined,
  record: FieldReportRecord,
): boolean {
  const keys = new Set(file.refs.map((r) => r.key));
  if (!keys.has(record.office_slug)) return false;
  if (record.refs.some((r) => r.kind === 'contest' && !keys.has(r.key))) return false;
  const asked =
    textRecord === undefined
      ? new Set<string>(file.fields)
      : new Set(textRecord.asked[record.office_slug] ?? []);
  return record.fields.every((field) => asked.has(field));
}

/**
 * The run (PIPE-field-report-loop steps 2 to 6): exports, triage, fetch and extract, queue entries,
 * evaluation and the outcome after the newest full bundle. The queue is written before the state
 * file, so a run that stops early repeats its work. With `fromDir`, the folder a pull wrote is read
 * after the home's own exports and handled the same way; a folder without its `pull.json` throws
 * FieldReportsFromError before anything is read.
 */
export async function runFieldReports(
  ctx: RunContext,
  opts: { readonly dryRun: boolean; readonly fromDir: string | null },
): Promise<FieldReportRunResult> {
  const { bucket, log } = ctx;
  if (opts.fromDir !== null) await checkPullFolder(opts.fromDir);
  let stored: FieldReportState | null;
  try {
    stored = await readFieldReportState(bucket);
  } catch (error) {
    if (error instanceof FieldReportStateError) {
      log.error('field_reports.state_invalid', { objectKey: error.objectKey });
    }
    throw error;
  }
  const manifest = await newestManifest(bucket);
  if (manifest === null) {
    log.info('field_reports.no_bundle', {});
    return { exportsRead: 0, invalidRows: 0, newReports: 0, queued: 0, byStatus: zeroCounts() };
  }
  const state: FieldReportState = stored === null ? emptyState() : structuredClone(stored);
  const nowIso = ctx.now.toISOString();

  // Step 6: the new exports.
  const exportsRead = await readExports(ctx, state, opts.fromDir);

  // Step 5: the bundle rows of the offices the new and waiting reports name.
  const slugs = new Set(exportsRead.rows.map(({ row }) => row.office_slug));
  for (const record of Object.values(state.reports)) {
    if (record.status === 'fetch_waiting' || record.status === 'queued') {
      slugs.add(record.office_slug);
    }
  }
  const view = await readBundleView(bucket, manifest, slugs);
  const rowsFor = (slug: string): RowsFor | null => {
    const office = view.offices.get(slug);
    if (office === undefined) return null;
    return { office, jurisdiction: view.jurisdictions.get(office.jurisdiction_key) ?? null };
  };
  const hostsByState = new Map<string, ReadonlySet<string>>();
  const stateHosts = async (st: string | null): Promise<ReadonlySet<string>> => {
    if (st === null) return new Set();
    let hosts = hostsByState.get(st);
    if (hosts === undefined) {
      hosts = new Set([...(await readPageIndex(bucket, st)).values()].map((row) => row.host));
      hostsByState.set(st, hosts);
    }
    return hosts;
  };
  const update = (record: FieldReportRecord, patch: Partial<FieldReportRecord>): void => {
    state.reports[record.report_id] = { ...record, ...patch, updated_at: nowIso };
  };

  // Step 7: triage of each new report.
  for (const { row, key } of exportsRead.rows) {
    const rows = rowsFor(row.office_slug);
    const base: FieldReportRecord = {
      report_id: row.report_id,
      office_slug: row.office_slug,
      state: rows?.jurisdiction?.state ?? null,
      field: row.field,
      export_key: key,
      reported_at: row.created_at,
      status: 'no_link',
      reason: null,
      host: row.source_url === null ? null : hostOf(row.source_url),
      url: null,
      final_url: null,
      attempts: 0,
      texts: [],
      refs: [],
      fields: [],
      evidence: [],
      updated_at: nowIso,
      supported_at: null,
    };
    state.reports[row.report_id] = await triage(base, row, rows);
  }

  async function triage(
    base: FieldReportRecord,
    row: FieldReportExportRow,
    rows: RowsFor | null,
  ): Promise<FieldReportRecord> {
    if (row.source_url === null) return { ...base, status: 'no_link' };
    if (rows === null) return { ...base, status: 'office_unknown' };
    const plan = fieldPlan(row.field);
    if (plan === null) return { ...base, status: 'field_not_extractable' };
    const decision = decideHost({
      url: row.source_url,
      websiteHost: websiteHostOf(rows.jurisdiction),
      stateHosts: await stateHosts(base.state),
    });
    if (!decision.allowed) return { ...base, status: 'host_not_allowed' };
    const contests =
      plan.contestFields.length > 0
        ? contestRefs(rows.office, rows.jurisdiction, view, ctx.now)
        : [];
    const refs: FieldReportRef[] = [
      {
        ref: 'o1',
        kind: 'office',
        key: rows.office.slug,
        label: officeLabel(rows.office, rows.jurisdiction),
      },
      ...contests.map((c, i) => ({
        ref: `c${String(i + 1)}`,
        kind: 'contest' as const,
        key: c.key,
        label: c.label,
      })),
    ];
    const fields = contests.length > 0 ? plan.fields : plan.officeFields;
    // A date field on an office with no contest from today on has nothing to ask.
    if (fields.length === 0) {
      return { ...base, status: 'no_value', reason: 'no_finding', refs, fields: [...plan.fields] };
    }
    return { ...base, status: 'fetch_waiting', url: row.source_url, refs, fields: [...fields] };
  }

  // Step 8: fetch and extract, one at a time.
  const extracted = new Set<string>();
  for (const id of Object.keys(state.reports).sort(byteOrder)) {
    const record = state.reports[id];
    if (record?.status !== 'fetch_waiting' || record.url === null) continue;
    const rows = rowsFor(record.office_slug);
    if (rows === null) {
      update(record, { status: 'office_unknown', url: null });
      continue;
    }
    const hosts = await stateHosts(record.state);
    const websiteHost = websiteHostOf(rows.jurisdiction);
    const admits = (url: string) => decideHost({ url, websiteHost, stateHosts: hosts }).allowed;
    const result = await ctx.fetcher.fetch({
      url: record.url,
      class: 'crawl',
      ...(record.state === null ? {} : { state: record.state }),
      followRedirect: admits,
    });
    const step = afterFetch(result, record.attempts);
    switch (step.next) {
      case 'wait':
        if (step.attempts !== record.attempts) update(record, { attempts: step.attempts });
        continue;
      case 'failed':
        update(record, { status: 'fetch_failed', reason: step.reason, attempts: step.attempts });
        continue;
      case 'redirect_host':
        update(record, { status: 'host_not_allowed', reason: 'redirect_host', url: null });
        continue;
      case 'extract':
        break;
    }
    if (!admits(step.finalUrl)) {
      update(record, { status: 'host_not_allowed', reason: 'redirect_host', url: null });
      continue;
    }
    const withUrl = { ...record, final_url: step.finalUrl };
    const units = await extractUnits(ctx, withUrl, step);
    switch (units.kind) {
      case 'missing': {
        const again = retry(record.attempts);
        if (again.next === 'failed') {
          update(record, {
            status: 'fetch_failed',
            reason: again.reason,
            attempts: again.attempts,
          });
        } else if (again.next === 'wait') {
          update(record, { attempts: again.attempts });
        }
        continue;
      }
      case 'failed':
        update(record, { status: 'fetch_failed', reason: units.reason, final_url: step.finalUrl });
        continue;
      case 'no_value':
        update(record, { status: 'no_value', reason: units.reason, final_url: step.finalUrl });
        continue;
      case 'units':
        update(record, { status: 'queued', final_url: step.finalUrl, texts: [...units.texts] });
        extracted.add(id);
    }
  }

  // Steps 9 and 10: findings or a queue entry for every queued record.
  const entries = new Map<string, QueueEntry>();
  let inFlight: ReadonlySet<string> | null = null;
  let refused = 0;
  for (const id of Object.keys(state.reports).sort(byteOrder)) {
    const record = state.reports[id];
    if (record?.status !== 'queued') continue;
    const rows = rowsFor(record.office_slug);
    if (rows === null || record.final_url === null) {
      update(record, { status: 'office_unknown' });
      continue;
    }
    const ready: UnitFindings[] = [];
    for (const t of record.texts) {
      let textRecord = state.texts[t];
      const passA = await readFindings(bucket, t, 'A');
      // 9.1: a finished pending request is promoted.
      if (textRecord?.pending != null && passA !== null) {
        const head = await bucket.head(bucketKeys.findings(t, 'A'));
        if (head !== null && head.lastModified.getTime() > Date.parse(textRecord.pending.since)) {
          textRecord = { asked: textRecord.pending.asked, pending: null };
          state.texts[t] = textRecord;
        }
      }
      // 9.2: usable findings.
      if (passA !== null && usable(passA, textRecord, record)) {
        ready.push({
          unit_sha256: t,
          A: passA,
          B: await readFindings(bucket, t, 'B'),
          L: await readLocalFindings(bucket, t),
        });
        continue;
      }
      // 9.3: in flight.
      inFlight ??= await inFlightKeys(bucket);
      if (inFlight.has(queueKey({ text_sha256: t, pass: 'A' }))) continue;
      // 9.4: one pass A entry at the head of the queue.
      const entry = await entryFor(record, rows, t, passA, textRecord);
      if (entry === null) {
        refused += 1;
        continue;
      }
      const key = queueKey(entry);
      const queued = entries.get(key);
      const combined = queued === undefined ? null : combineEntries(queued, entry);
      entries.set(key, combined?.kind === 'union' ? combined.entry : (queued ?? entry));
      const asked: Record<string, string[]> = {};
      for (const ref of entry.refs) {
        if (ref.kind === 'office') asked[ref.key] = [...entry.fields];
      }
      const pending = textRecord?.pending ?? null;
      state.texts[t] = {
        asked: textRecord?.asked ?? {},
        pending: {
          asked: unionAsked(pending?.asked ?? {}, asked),
          since: pending?.since ?? nowIso,
        },
      };
    }
    if (ready.length !== record.texts.length) continue;
    const elections = view.electionsByOffice.get(record.office_slug) ?? [];
    const result = evaluateFindings({
      record,
      units: ready,
      bundleRows: { office: rows.office, elections, tracksByElection: view.tracksByElection },
      today: ctx.today,
      now: ctx.now,
    });
    if (result.reason === null) {
      update(record, {
        status: 'supported',
        reason: null,
        evidence: result.evidence,
        supported_at: nowIso,
      });
    } else {
      update(record, { status: 'no_value', reason: result.reason });
    }
  }
  if (refused > 0) log.warn('field_reports.entry_refused', { entries: refused });

  async function entryFor(
    record: FieldReportRecord,
    rows: RowsFor,
    t: string,
    passA: FindingsFile | null,
    textRecord: TextRecord | undefined,
  ): Promise<QueueEntry | null> {
    const bytes = await bucket.getBytes(bucketKeys.textCache(t));
    if (bytes === null || record.final_url === null || record.state === null) return null;
    const stored = gunzipSync(bytes).toString('utf8');
    const refsByKey = new Map<string, QueueRef>();
    for (const ref of [...(passA?.refs ?? []), ...record.refs]) refsByKey.set(ref.key, ref);
    const refs = renumber(refsByKey.values());
    const fromCrawl = passA !== null && textRecord === undefined;
    const fields = fromCrawl
      ? [...EXTRACTION_FIELDS]
      : inFieldOrder([
          ...record.fields,
          ...(passA?.fields ?? []),
          ...Object.values(textRecord?.asked ?? {}).flat(),
          ...Object.values(textRecord?.pending?.asked ?? {}).flat(),
        ]);
    const page = {
      url: record.final_url,
      state: record.state,
      retrievedOn: ctx.today,
      content: { kind: 'text' as const, text: stored },
      refs: refs.map(({ ref, kind, label }) => ({ ref, kind, label })),
      fields,
    };
    const estimate = Math.max(1, Math.min(PROMPT_TOKEN_LIMIT, estimateExtractionTokens(page)));
    const jurisdictionKeys = [
      ...new Set([...(passA?.jurisdiction_keys ?? []), rows.office.jurisdiction_key]),
    ].sort(byteOrder);
    const parsed = QueueEntrySchema.safeParse({
      text_sha256: t,
      pass: 'A',
      url: record.final_url,
      state: record.state,
      jurisdiction_keys: jurisdictionKeys,
      refs,
      fields,
      urgency_days: 0,
      population: rows.jurisdiction?.population ?? null,
      est_input_tokens: estimate,
      enqueued_at: nowIso,
      content: 'text',
    });
    return parsed.success ? parsed.data : null;
  }

  // Step 11: the outcome after the newest full bundle.
  for (const record of Object.values(state.reports)) {
    const next = outcomeAfterBundle(record, view);
    if (next !== record.status) update(record, { status: next });
  }

  // Steps 12 and 13: the queue, then the state file last.
  const queued = [...entries.values()];
  if (!opts.dryRun) {
    if (queued.length > 0) await upsertQueueEntries(bucket, queued);
    if (canonicalJson(stored ?? emptyState()) !== canonicalJson(state)) {
      await bucket.putJson(FIELD_REPORT_STATE_KEY, state, FieldReportStateSchema);
    }
  }
  const byStatus = zeroCounts();
  for (const record of Object.values(state.reports)) byStatus[record.status] += 1;
  const result: FieldReportRunResult = {
    exportsRead: exportsRead.files,
    invalidRows: exportsRead.invalidRows,
    newReports: exportsRead.rows.length,
    queued: queued.length,
    byStatus,
  };
  log.info('field_reports.done', { ...result, dryRun: opts.dryRun, extracted: extracted.size });
  return result;
}
