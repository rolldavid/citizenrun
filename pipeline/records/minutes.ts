// Stage `s13-records-minutes` (PIPE-records-minutes, D-942 O-Q): for each minutes body of a state,
// a conditional request for its index page; on a change, each new minutes document in the window
// is fetched and its text extracted (HTML, or a PDF with a text layer; scans are skipped, V6) and
// stored; each new text unit's two passes are queued; then every unit whose two findings exist is
// assembled under V1 to V9 into the body's measures, roll calls read from the minutes and member
// votes linked by rule P1. A body whose index failed three checks running, or whose host refused,
// is failed (`adapter_failed`) and writes no rows. `_meta.json` is written last; the index state and
// the queue only after it. Logs carry counts, body keys and states only.
import { createHash } from 'node:crypto';
import { posix } from 'node:path';
import { Readable } from 'node:stream';
import { BundleManifestSchema, BundlePointerSchema, IsoDateSchema } from '@citizenrun/shared';
import type { BundleManifest } from '@citizenrun/shared';
import { z } from 'zod';
import { extractHtmlText } from '../crawlers/text-html.ts';
import { PdfUnreadable, extractPdfText } from '../crawlers/text-pdf.ts';
import { storeText, textSha256 } from '../crawlers/text-store.ts';
import { readMinutesFindings } from '../extract/minutes-collect.ts';
import { appendAll } from '../lib/arrays.ts';
import { RECORDS_PREFIXES, bucketKeys } from '../lib/bucket.ts';
import { loadRecordsFiles } from '../lib/data-files-records.ts';
import type { LoadedRecordsFiles } from '../lib/data-files-records.ts';
import { readNdjsonGz } from '../lib/ndjson.ts';
import { repoRoot } from '../lib/paths.ts';
import { readStageMeta, readStageRows, runStage } from '../lib/runner.ts';
import type { RunContext, StageModule, StageResult } from '../lib/runner.ts';
import { PIPELINE_STATES } from '../lib/states.ts';
import {
  CONSECUTIVE_MEETINGS_COUNT,
  MinutesAttendanceOutputRowSchema,
  directoryReadFromAttendanceRows,
  extractionFromAgreedAttendance,
  joinConsecutiveMeetingAttendance,
  readOdwMinutesIndex,
  serializeMinutesAttendanceRow,
} from '../sources/minutes-attendance.ts';
import type {
  MeetingAttendanceInput,
  MinutesAttendanceOutputRow,
  OdwMinutesIndexFetchState,
} from '../sources/minutes-attendance.ts';
import type { DirectoryRead, DirectoryUnitKind } from '../sources/state-local-rosters/types.ts';
import {
  granicusMinutesDocuments,
  granicusViewOf,
  isMunicodeMeetingsHost,
  parseGranicusViewPage,
} from '../sources/municode-peak.ts';
import { loadStageRows } from '../stages/shared/stage-io.ts';
import type { TagJob } from './label-queue.ts';
import { assembleMinutes } from './minutes-assemble.ts';
import {
  readRotatingCivicPlusMeetingsSlice,
  readRotatingGranicusPeakSlice,
  seedMinutesBodiesFromDiscovered,
} from './minutes-discovered.ts';
import {
  buildJanuaryOrgProbeUrls,
  classifyIndexLinks,
  classifyJanuaryOrgLinks,
  discoverMinutesBodies,
  htmlOf,
  isEligibleForJanuaryOrgRound,
  isJanuaryOrgRoundDate,
  logJanuaryOrgDiscovery,
  newIndexRow,
  pageLinks,
  readMinutesBodies,
  readMinutesIndex,
  refusalOf,
  seedMinutesBodies,
  writeMinutesIndex,
} from './minutes-index.ts';
import type {
  DiscoveryResult,
  JanuaryOrgLinkMatch,
  MinutesBody,
  MinutesDocument,
  MinutesIndexRow,
  MinutesUnit,
} from './minutes-index.ts';
import type { MinutesHolder } from './minutes-people.ts';
import {
  MINUTES_BODY_OFFICE_TYPES,
  MINUTES_DISCOVERY_MAX_UNITS,
  MINUTES_DISCOVERY_STALE_DAYS,
  MINUTES_DOCUMENTS_PER_RUN,
  MINUTES_FAILED_CHECKS_MAX,
  MINUTES_WINDOW_MONTHS,
} from './minutes-policy.ts';
import { cachedText, enqueueMinutes } from './minutes-queue.ts';
import type { MinutesUnitJob } from './minutes-queue.ts';
import {
  MinutesPersonLinkRowSchema,
  MinutesRollCallRowSchema,
  buildMinutesBodyRows,
} from './minutes-rows.ts';
import type {
  MinutesBodyRows,
  MinutesPersonLinkRow,
  MinutesRollCallRow,
  MinutesUnitItems,
} from './minutes-rows.ts';
import { monthsBefore, ocrSuspect } from './minutes-validity.ts';
import { readPeopleFacts } from './own-words-people.ts';
import type { PeopleFacts } from './own-words-people.ts';
import {
  BodyKeySchema,
  PersonMatchProposalRowSchema,
  RecordsMeasureRowSchema,
  RecordsMemberVoteRowSchema,
  RecordsVersionRowSchema,
  SelectionRowSchema,
} from './rows.ts';
import type { PersonMatchProposalRow, RecordsMeasureRow } from './rows.ts';
import type { MemberVoteRow } from './local-people.ts';
import type { SelectionRow, VersionRow } from './types.ts';

export const MINUTES_STAGE = 's13-records-minutes';

/** The output's files, in the order they are written. */
export const MINUTES_FILES = {
  rollCalls: 'roll_calls',
  memberVotes: 'member_votes',
  measures: 'measures',
  versions: 'measure_versions',
  selection: 'selection',
  bodyStatus: 'body_status',
  personLinks: 'person_links',
  personMatches: 'person_matches',
  attendanceRows: 'attendance_rows',
} as const;

const REPORT_FILE = 'report.json';
const COUNT_KEY = /^[a-z0-9_]+$/;

/** One body's status: PIPE-records-bodies reads `status`, `reason` and `meetings_agreed`. */
export const MinutesBodyStatusRowSchema = z
  .strictObject({
    body_key: BodyKeySchema,
    status: z.enum(['ok', 'failed']),
    reason: z.enum(['adapter_failed']).nullable(),
    /** Why it failed: the host refused the fetcher, or three daily checks failed running. */
    cause: z.enum(['refused', 'failed_checks']).nullable(),
    index_url: z.string().max(2000),
    last_checked_on: IsoDateSchema.nullable(),
    last_ok_on: IsoDateSchema.nullable(),
    failures: z.int().min(0),
    last_agenda_on: IsoDateSchema.nullable(),
    documents: z.int().min(0),
    /** Meetings whose every unit was assembled with every item both passes read agreed, and one item kept or more. */
    meetings_agreed: z.int().min(0),
    /** Text units still waiting for one of their two findings. */
    units_pending: z.int().min(0),
    counts: z.record(z.string().regex(COUNT_KEY), z.int().min(0)),
  })
  .refine((row) => (row.status === 'ok') === (row.reason === null && row.cause === null), {
    path: ['reason'],
    message: 'an ok status has no reason and a failed one has one',
  });
export type MinutesBodyStatusRow = z.infer<typeof MinutesBodyStatusRowSchema>;

/** `report.json`: the state's counts and the hosts of the links written. */
export const MinutesReportSchema = z.strictObject({
  stage: z.literal(MINUTES_STAGE),
  scope: z.string().regex(/^[A-Z]{2}$/),
  run_id: z.string().max(80),
  counts: z.record(z.string().regex(COUNT_KEY), z.int().min(0)),
  dropped: z.record(z.string().regex(COUNT_KEY), z.int().min(0)),
  source_hosts: z
    .array(
      z
        .string()
        .max(253)
        .regex(/^[a-z0-9.-]+$/),
    )
    .max(50),
});
export type MinutesReport = z.infer<typeof MinutesReportSchema>;

/** One state's minutes output, as the stage wrote it. */
export type MinutesOutput = {
  readonly state: string;
  readonly finishedAt: string;
  readonly rollCalls: readonly MinutesRollCallRow[];
  readonly memberVotes: readonly MemberVoteRow[];
  readonly measures: readonly RecordsMeasureRow[];
  readonly versions: readonly VersionRow[];
  readonly selection: readonly SelectionRow[];
  readonly bodyStatus: readonly MinutesBodyStatusRow[];
  readonly personLinks: readonly MinutesPersonLinkRow[];
  readonly personMatches: readonly PersonMatchProposalRow[];
  readonly attendanceRows: readonly MinutesAttendanceOutputRow[];
};

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function bump(counts: Record<string, number>, key: string, by = 1): void {
  counts[key] = (counts[key] ?? 0) + by;
}

function addCounts(into: Record<string, number>, from: Readonly<Record<string, number>>): void {
  for (const [key, value] of Object.entries(from)) bump(into, key, value);
}

function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

// --- inputs: the state's governments and the full bundle's offices ---

const JurisdictionRowSchema = z.looseObject({
  source_key: z.string(),
  kind: z.string(),
  name: z.string(),
  population: z.int().nullable().optional(),
  website: z.string().nullable().optional(),
});
type JurisdictionRow = z.infer<typeof JurisdictionRowSchema>;

const UNIT_KINDS: ReadonlySet<string> = new Set([
  'county',
  'city',
  'township',
  'school_district',
  'special_district',
]);

/** The state's governments from stage 1's `jurisdictions`, by key; empty when it has no output. */
async function readJurisdictions(
  ctx: RunContext,
  state: string,
): Promise<Map<string, JurisdictionRow>> {
  const rows = await loadStageRows(ctx, 's01-base', state, 'jurisdictions', JurisdictionRowSchema);
  return new Map((rows ?? []).map((row) => [row.source_key, row]));
}

const OfficeSeatsRowSchema = z.looseObject({
  source_key: z.string().min(1),
  office_type_id: z.string().min(1),
  jurisdiction_key: z.string().min(1),
  seats: z.int().min(0).nullable().optional(),
  seats_known: z.boolean().nullable().optional(),
});
type OfficeSeatsRow = z.infer<typeof OfficeSeatsRowSchema>;

/** The full bundle's offices with their seats; empty when no full bundle is published or a file differs. */
async function readOfficeSeats(ctx: RunContext): Promise<readonly OfficeSeatsRow[]> {
  const pointer = await ctx.bucket.readIndexFile(bucketKeys.pointer('full'), BundlePointerSchema);
  if (pointer === null) return [];
  const manifest: BundleManifest | null = await ctx.bucket.getJson(
    pointer.manifest,
    BundleManifestSchema,
  );
  if (manifest === null) return [];
  const rows: OfficeSeatsRow[] = [];
  for (const entry of manifest.files.filter((file) => file.name === 'offices')) {
    const key = posix.normalize(posix.join(`bundles/${manifest.version}`, entry.path));
    if (!key.startsWith('bundles/') || key.split('/').includes('..')) return [];
    const bytes = await ctx.bucket.getBytes(key);
    if (bytes === null || createHash('sha256').update(bytes).digest('hex') !== entry.sha256) {
      return [];
    }
    for await (const row of readNdjsonGz(
      Readable.from([Buffer.from(bytes)]),
      OfficeSeatsRowSchema,
    )) {
      rows.push(row);
    }
  }
  return rows;
}

/** V7's seats of a body: its offices' seats summed; null when none of them states its seats. */
function bodySeats(offices: readonly OfficeSeatsRow[], body: MinutesBody): number | null {
  const types = new Set(body.office_type_ids);
  let total: number | null = null;
  for (const office of offices) {
    if (office.jurisdiction_key !== body.jurisdiction_key || !types.has(office.office_type_id))
      continue;
    if (office.seats === null || office.seats === undefined || office.seats_known === false)
      continue;
    total = (total ?? 0) + office.seats;
  }
  return total;
}

/**
 * The current and former holders of a body's offices, with their names and holding windows
 * (`since` and `until`), so meetings held before a member left still link to them.
 */
export function bodyHolders(
  people: PeopleFacts,
  body: MinutesBody,
  state: string,
): MinutesHolder[] {
  const query = {
    officeTypeIds: body.office_type_ids,
    state,
    jurisdiction: body.jurisdiction_key,
  };
  const current = people.currentOffices(query);
  const windows: MinutesHolder[] = [];
  for (const [person, office] of current.entries()) {
    windows.push({
      person,
      office,
      name: people.nameOf(person),
      lastName: people.lastNameOf(person),
      since: people.currentSince(person, office),
      until: null,
    });
  }
  const past = people.pastOffices?.(query);
  if (past !== undefined) {
    for (const [person, span] of past.entries()) {
      windows.push({
        person,
        office: span.office ?? null,
        name: people.nameOf(person),
        lastName: people.lastNameOf(person),
        since: span.from,
        until: span.to,
      });
    }
  }
  return windows.sort(
    (a, b) =>
      byteOrder(a.person, b.person) ||
      byteOrder(a.until ?? '', b.until ?? '') ||
      byteOrder(a.since ?? '', b.since ?? '') ||
      byteOrder(a.office ?? '', b.office ?? ''),
  );
}

/**
 * The units discovery may crawl in a state (step 2): its governments with a validated website and
 * a current holder of a governing-body office type, and no listed Legistar client, Socrata set or
 * CivicClerk tenant (any local body of `bodies.yaml` in that jurisdiction), largest first.
 */
export async function minutesUnits(
  ctx: RunContext,
  state: string,
  files: LoadedRecordsFiles,
  people: PeopleFacts,
): Promise<MinutesUnit[]> {
  const listed = new Set(
    (files.bodies ?? [])
      .filter((body) => body.tier === 'local' && body.jurisdiction !== null)
      .map((body) => body.jurisdiction ?? ''),
  );
  const units: MinutesUnit[] = [];
  for (const row of (await readJurisdictions(ctx, state)).values()) {
    const website = row.website ?? null;
    if (!UNIT_KINDS.has(row.kind) || website === null || listed.has(row.source_key)) continue;
    const officeTypeIds = MINUTES_BODY_OFFICE_TYPES.filter(
      (type) =>
        people.currentOffices({ officeTypeIds: [type], state, jurisdiction: row.source_key }).size >
        0,
    );
    if (officeTypeIds.length === 0) continue;
    units.push({
      key: row.source_key,
      name: row.name,
      population: row.population ?? null,
      website,
      officeTypeIds,
    });
  }
  return units.sort(
    (a, b) => (b.population ?? -1) - (a.population ?? -1) || byteOrder(a.key, b.key),
  );
}

// --- the daily check of one body (step 3) ---

/** PIPE-text-extract rule 6: a unit's text stays under 55,000 estimated tokens with its fixed block. */
export const MINUTES_UNIT_MAX_CHARS = 130_000;

/** A text cut at page or line breaks into units of at most `max` characters. */
export function minutesUnitTexts(text: string, max: number = MINUTES_UNIT_MAX_CHARS): string[] {
  if (text.length <= max) return [text];
  const units: string[] = [];
  let current = '';
  for (const piece of text.split(/(?<=[\f\n])/u)) {
    let rest = piece;
    while (rest.length > max) {
      if (current !== '') {
        units.push(current);
        current = '';
      }
      units.push(rest.slice(0, max));
      rest = rest.slice(max);
    }
    if (current.length + rest.length > max) {
      units.push(current);
      current = '';
    }
    current += rest;
  }
  if (current !== '') units.push(current);
  return units;
}

const PDF_TYPE = /^application\/pdf\b/i;

/** One document's record after its fetch; null when the fetch failed and the document is tried again. */
async function readDocument(
  ctx: RunContext,
  state: string,
  link: { readonly url: string; readonly date: string },
  counts: Record<string, number>,
): Promise<{ document: MinutesDocument; texts: string[] } | 'refused' | null> {
  const result = await ctx.fetcher.fetch({ url: link.url, class: 'crawl', state });
  if (result.kind !== 'ok') {
    if (refusalOf(result) !== null) return 'refused';
    bump(counts, 'document_failed');
    return null;
  }
  const base = { url: link.url, date: link.date, fetched_on: ctx.today };
  const bytes = await ctx.bucket.getBytes(result.cacheKey);
  if (bytes === null) {
    bump(counts, 'document_failed');
    return null;
  }
  let text: string;
  const isPdf =
    (result.contentType !== null && PDF_TYPE.test(result.contentType.trim())) ||
    Buffer.from(bytes.slice(0, 5)).toString('latin1') === '%PDF-';
  if (isPdf) {
    try {
      const pdf = await extractPdfText(bytes);
      if (!pdf.hasTextLayer) {
        bump(counts, 'scanned');
        return { document: { ...base, status: 'scanned', text_sha256: [] }, texts: [] };
      }
      text = pdf.text.normalize('NFC');
    } catch (error) {
      if (!(error instanceof PdfUnreadable)) throw error;
      bump(counts, 'unreadable');
      return { document: { ...base, status: 'unreadable', text_sha256: [] }, texts: [] };
    }
  } else {
    const html = await htmlOf(ctx, result);
    if (html === null) {
      bump(counts, 'unreadable');
      return { document: { ...base, status: 'unreadable', text_sha256: [] }, texts: [] };
    }
    text = extractHtmlText(html);
  }
  if (ocrSuspect(text)) {
    bump(counts, 'ocr_suspect');
    return { document: { ...base, status: 'ocr_suspect', text_sha256: [] }, texts: [] };
  }
  const units = minutesUnitTexts(text);
  bump(counts, 'documents_fetched');
  return {
    document: { ...base, status: 'text', text_sha256: units.map((unit) => textSha256(unit)) },
    texts: units,
  };
}

type BodyCheck = {
  readonly row: MinutesIndexRow;
  /** New text units with their texts, to store and queue. */
  readonly units: readonly { readonly text: string; readonly date: string }[];
  readonly counts: Readonly<Record<string, number>>;
  readonly checked: 'unchanged' | 'changed' | 'failed' | 'refused' | 'deferred';
};

/**
 * During the annual January organizational-meeting round (18 January – 31 March), discovers
 * January organizational minutes on eligible NY/NJ/PA/OH municipal sites via CivicPlus
 * AgendaCenter date-range search and WordPress Jan–Mar upload folders when no January minutes
 * for that year have been recorded yet.
 */
async function probeJanuaryOrgMinutes(
  ctx: RunContext,
  state: string,
  body: MinutesBody,
  jurisdiction: JurisdictionRow | undefined,
  existingDocs: readonly MinutesDocument[],
  indexLinks: readonly { readonly url: string; readonly anchor: string }[],
  counts: Record<string, number>,
): Promise<{
  readonly documents: readonly { readonly url: string; readonly date: string }[];
  readonly lastAgendaOn: string | null;
}> {
  if (!isJanuaryOrgRoundDate(ctx.today)) return { documents: [], lastAgendaOn: null };
  const year = Number(ctx.today.slice(0, 4));
  const website = jurisdiction?.website ?? body.minutes_url;
  const eligible = isEligibleForJanuaryOrgRound(
    {
      state,
      name: jurisdiction?.name ?? body.name,
      kind: jurisdiction?.kind ?? 'township',
      website,
    },
    year,
  );
  if (!eligible) return { documents: [], lastAgendaOn: null };

  const janPrefix = `${String(year)}-01-`;
  const hasJanuaryDoc = existingDocs.some((doc) => doc.date.startsWith(janPrefix));
  const foundMinutes = new Map<string, JanuaryOrgLinkMatch>();
  const foundAgendas = new Map<string, JanuaryOrgLinkMatch>();
  let skippedNonJanuary = 0;
  let skippedDeniedHost = 0;
  let skippedOffSite = 0;

  const absorb = (
    links: readonly { readonly url: string; readonly anchor: string }[],
    pageUrl: string,
  ): number => {
    const classified = classifyJanuaryOrgLinks(links, pageUrl, year, ctx.today);
    skippedNonJanuary += classified.skippedNonJanuary;
    skippedDeniedHost += classified.skippedDeniedHost;
    skippedOffSite += classified.skippedOffSite;
    let addedMinutes = 0;
    for (const m of classified.minutesDocuments) {
      if (!foundMinutes.has(m.url)) {
        foundMinutes.set(m.url, m);
        addedMinutes += 1;
      }
    }
    for (const a of classified.agendaSignals) {
      if (!foundAgendas.has(a.url)) foundAgendas.set(a.url, a);
    }
    return addedMinutes;
  };

  if (indexLinks.length > 0) {
    absorb(indexLinks, body.minutes_url);
  }

  if (!hasJanuaryDoc && foundMinutes.size === 0) {
    const probes = buildJanuaryOrgProbeUrls(website, year);
    if (probes !== null) {
      const probeUrls = [probes.civicPlusSearchUrl, ...probes.wordPressUploadUrls];
      for (const probeUrl of probeUrls) {
        const probeRes = await ctx.fetcher.fetch({
          url: probeUrl,
          class: 'crawl',
          state,
        });
        if (probeRes.kind === 'disallowed' || refusalOf(probeRes) !== null) continue;
        const probeHtml = await htmlOf(ctx, probeRes);
        if (probeHtml === null) continue;
        const added = absorb(pageLinks(probeHtml, probeUrl), probeUrl);
        if (added > 0) break;
      }
    }
  }

  if (foundMinutes.size > 0 || foundAgendas.size > 0) {
    bump(counts, 'january_org_minutes', foundMinutes.size);
    bump(counts, 'january_org_agendas', foundAgendas.size);
    logJanuaryOrgDiscovery(ctx, {
      state,
      jurisdictionKey: body.jurisdiction_key,
      year,
      classification: {
        minutesDocuments: [...foundMinutes.values()],
        agendaSignals: [...foundAgendas.values()],
        skippedNonJanuary,
        skippedDeniedHost,
        skippedOffSite,
      },
    });
  }

  let lastAgendaOn: string | null = null;
  for (const agenda of foundAgendas.values()) {
    if (lastAgendaOn === null || agenda.meetingDate > lastAgendaOn) {
      lastAgendaOn = agenda.meetingDate;
    }
  }
  return {
    documents: [...foundMinutes.values()].map((m) => ({ url: m.url, date: m.meetingDate })),
    lastAgendaOn,
  };
}

/**
 * Step 3 for one body: a conditional request for its index; unchanged (304, or the same text
 * hash) ends the check (except during the January organizational-meeting round when no January
 * minutes have been captured yet). Changed: the documents it newly links in the window are
 * fetched, newest first, at most MINUTES_DOCUMENTS_PER_RUN; an agenda link only refreshes
 * `last_agenda_on`.
 */
export async function checkMinutesBody(
  ctx: RunContext,
  state: string,
  body: MinutesBody,
  previous: MinutesIndexRow | undefined,
  jurisdiction?: JurisdictionRow,
): Promise<BodyCheck> {
  const counts: Record<string, number> = {};
  const base: MinutesIndexRow = previous ?? newIndexRow(body);
  const row: MinutesIndexRow = { ...base, index_url: body.minutes_url, last_checked_on: ctx.today };
  try {
    if (isMunicodeMeetingsHost(new URL(body.minutes_url).hostname)) {
      bump(counts, 'index_refused');
      return { row: { ...row, refused: 'blocked_host' }, units: [], counts, checked: 'refused' };
    }
  } catch {
    // Let fetcher handle malformed URLs.
  }
  const conditional =
    previous !== undefined && previous.index_url === body.minutes_url
      ? { etag: previous.etag, lastModified: previous.last_modified }
      : undefined;
  const result = await ctx.fetcher.fetch({
    url: body.minutes_url,
    class: 'crawl',
    state,
    ...(conditional === undefined ? {} : { conditional }),
  });
  if (result.kind === 'not_modified') {
    const okUnchanged: MinutesIndexRow = {
      ...row,
      failures: 0,
      refused: null,
      last_ok_on: ctx.today,
    };
    const janProbe = await probeJanuaryOrgMinutes(
      ctx,
      state,
      body,
      jurisdiction,
      okUnchanged.documents,
      [],
      counts,
    );
    if (janProbe.documents.length === 0 && janProbe.lastAgendaOn === null) {
      return { row: okUnchanged, units: [], counts, checked: 'unchanged' };
    }
    const seen = new Set(okUnchanged.documents.map((d) => d.url));
    const docs = [...okUnchanged.documents];
    const janUnits: { text: string; date: string }[] = [];
    for (const link of janProbe.documents) {
      if (seen.has(link.url)) continue;
      if (janUnits.length >= MINUTES_DOCUMENTS_PER_RUN) break;
      const read = await readDocument(ctx, state, link, counts);
      if (read === 'refused' || read === null) continue;
      docs.push(read.document);
      for (const text of read.texts) janUnits.push({ text, date: link.date });
    }
    const lastAgenda =
      janProbe.lastAgendaOn !== null &&
      (okUnchanged.last_agenda_on === null || janProbe.lastAgendaOn > okUnchanged.last_agenda_on)
        ? janProbe.lastAgendaOn
        : okUnchanged.last_agenda_on;
    return {
      row: {
        ...okUnchanged,
        last_agenda_on: lastAgenda,
        documents: docs.sort((a, b) => byteOrder(b.date, a.date) || byteOrder(a.url, b.url)),
      },
      units: janUnits,
      counts,
      checked: janUnits.length > 0 ? 'changed' : 'unchanged',
    };
  }
  const refused = refusalOf(result);
  if (refused !== null) {
    bump(counts, 'index_refused');
    return { row: { ...row, refused }, units: [], counts, checked: 'refused' };
  }
  if (result.kind === 'disallowed') {
    // Deferred by the policy (the day's count, a wait asked for): not a failed check.
    bump(counts, 'index_deferred');
    return { row: base, units: [], counts, checked: 'deferred' };
  }
  const html = await htmlOf(ctx, result);
  if (html === null) {
    bump(counts, 'index_failed');
    return { row: { ...row, failures: row.failures + 1 }, units: [], counts, checked: 'failed' };
  }
  const ok: MinutesIndexRow = {
    ...row,
    failures: 0,
    refused: null,
    last_ok_on: ctx.today,
    etag: result.kind === 'ok' ? result.etag : row.etag,
    last_modified: result.kind === 'ok' ? result.lastModified : row.last_modified,
  };
  const pageText = extractHtmlText(html);
  const pageSha = textSha256(pageText);
  const rawLinks = pageLinks(html, body.minutes_url);
  if (pageSha === previous?.text_sha256) {
    const janProbe = await probeJanuaryOrgMinutes(
      ctx,
      state,
      body,
      jurisdiction,
      ok.documents,
      rawLinks,
      counts,
    );
    if (janProbe.documents.length === 0 && janProbe.lastAgendaOn === null) {
      return { row: ok, units: [], counts, checked: 'unchanged' };
    }
    const seen = new Set(ok.documents.map((d) => d.url));
    const docs = [...ok.documents];
    const janUnits: { text: string; date: string }[] = [];
    for (const link of janProbe.documents) {
      if (seen.has(link.url)) continue;
      if (janUnits.length >= MINUTES_DOCUMENTS_PER_RUN) break;
      const read = await readDocument(ctx, state, link, counts);
      if (read === 'refused' || read === null) continue;
      docs.push(read.document);
      for (const text of read.texts) janUnits.push({ text, date: link.date });
    }
    const lastAgenda =
      janProbe.lastAgendaOn !== null &&
      (ok.last_agenda_on === null || janProbe.lastAgendaOn > ok.last_agenda_on)
        ? janProbe.lastAgendaOn
        : ok.last_agenda_on;
    return {
      row: {
        ...ok,
        last_agenda_on: lastAgenda,
        documents: docs.sort((a, b) => byteOrder(b.date, a.date) || byteOrder(a.url, b.url)),
      },
      units: janUnits,
      counts,
      checked: janUnits.length > 0 ? 'changed' : 'unchanged',
    };
  }
  const windowFrom = monthsBefore(ctx.today, MINUTES_WINDOW_MONTHS);
  const links = classifyIndexLinks(rawLinks, body.minutes_url, {
    from: windowFrom,
    today: ctx.today,
  });
  const granicusView = granicusViewOf(body.minutes_url);
  const granicusDocs =
    granicusView === null
      ? []
      : granicusMinutesDocuments(
          parseGranicusViewPage(html, granicusView, body.minutes_url).meetings,
          ctx.today,
          windowFrom,
        );
  const janProbe = await probeJanuaryOrgMinutes(
    ctx,
    state,
    body,
    jurisdiction,
    ok.documents,
    rawLinks,
    counts,
  );
  bump(counts, 'forbidden_platform', links.forbiddenPlatform);
  bump(counts, 'off_site_document', links.offSite);
  const seen = new Set(ok.documents.map((document) => document.url));
  const documents = [...ok.documents];
  const units: { text: string; date: string }[] = [];
  let complete = true;
  let fetched = 0;
  const candidateLinks: { readonly url: string; readonly date: string }[] = [...links.documents];
  const candidateUrls = new Set(candidateLinks.map((l) => l.url));
  for (const gDoc of granicusDocs) {
    if (!candidateUrls.has(gDoc.url)) {
      candidateUrls.add(gDoc.url);
      candidateLinks.push(gDoc);
    }
  }
  for (const janLink of janProbe.documents) {
    if (!candidateUrls.has(janLink.url)) {
      candidateUrls.add(janLink.url);
      candidateLinks.push(janLink);
    }
  }
  for (const link of candidateLinks) {
    if (seen.has(link.url)) continue;
    if (fetched >= MINUTES_DOCUMENTS_PER_RUN) {
      complete = false;
      break;
    }
    fetched += 1;
    const read = await readDocument(ctx, state, link, counts);
    if (read === 'refused') {
      complete = false;
      bump(counts, 'document_refused');
      break;
    }
    if (read === null) {
      complete = false;
      continue;
    }
    documents.push(read.document);
    for (const text of read.texts) units.push({ text, date: link.date });
  }
  let lastAgenda =
    links.lastAgendaOn !== null &&
    (ok.last_agenda_on === null || links.lastAgendaOn > ok.last_agenda_on)
      ? links.lastAgendaOn
      : ok.last_agenda_on;
  if (
    janProbe.lastAgendaOn !== null &&
    (lastAgenda === null || janProbe.lastAgendaOn > lastAgenda)
  ) {
    lastAgenda = janProbe.lastAgendaOn;
  }
  return {
    row: {
      ...ok,
      // An unfinished pass keeps the old hash, so the next run reads the page's links again.
      text_sha256: complete ? pageSha : (previous?.text_sha256 ?? null),
      last_agenda_on: lastAgenda,
      documents: documents.sort((a, b) => byteOrder(b.date, a.date) || byteOrder(a.url, b.url)),
    },
    units,
    counts,
    checked: 'changed',
  };
}

// --- assembly of one body (steps 5 to 7) ---

type BodyResult = {
  readonly body: MinutesBody;
  readonly status: MinutesBodyStatusRow;
  readonly rows: MinutesBodyRows | null;
  readonly attendanceRows: readonly MinutesAttendanceOutputRow[];
  readonly dropped: Readonly<Record<string, number>>;
};

const NO_ROWS_COUNTS = Object.freeze({});

function toDirectoryUnitKind(
  kind: string | undefined,
  officeTypeId: string | undefined,
): DirectoryUnitKind | null {
  switch (kind ?? '') {
    case 'county':
    case 'city':
    case 'town':
    case 'village':
    case 'township':
    case 'borough':
    case 'municipality':
    case 'school_district':
    case 'special_district':
      return kind as DirectoryUnitKind;
    default:
      break;
  }
  switch (officeTypeId ?? '') {
    case 'county-commission':
      return 'county';
    case 'township-board':
      return 'township';
    case 'school-board':
      return 'school_district';
    case 'water-district-board':
    case 'fire-district-board':
    case 'hospital-district-board':
    case 'transit-board':
    case 'public-power-board':
      return 'special_district';
    default:
      return 'city';
  }
}

function unitNameForBody(body: MinutesBody, jurisdiction: JurisdictionRow | undefined): string {
  if (jurisdiction !== undefined && jurisdiction.name.trim() !== '')
    return jurisdiction.name.trim();
  const stripped = body.name
    .replace(
      /\s+(?:city\s+council|town\s+council|village\s+board|township\s+board|county\s+commission|board\s+of\s+education|board\s+of\s+directors|board\s+of\s+trustees|school\s+board)$/iu,
      '',
    )
    .trim();
  return stripped !== '' ? stripped : body.name;
}

async function assembleBody(
  ctx: RunContext,
  body: MinutesBody,
  row: MinutesIndexRow,
  inputs: {
    readonly state: string;
    readonly files: LoadedRecordsFiles;
    readonly jurisdiction: JurisdictionRow | undefined;
    readonly people: () => Promise<PeopleFacts>;
    readonly offices: () => Promise<readonly OfficeSeatsRow[]>;
  },
  counts: Record<string, number>,
): Promise<{
  rows: MinutesBodyRows | null;
  attendanceRows: readonly MinutesAttendanceOutputRow[];
  dropped: Record<string, number>;
  agreed: number;
  pending: number;
}> {
  const dropped: Record<string, number> = {};
  const windowFrom = monthsBefore(ctx.today, MINUTES_WINDOW_MONTHS);
  const seen = new Set<string>();
  const units: MinutesUnitItems[] = [];
  const attendanceByDate = new Map<string, MeetingAttendanceInput>();
  let agreed = 0;
  let pending = 0;
  const seats = bodySeats(await inputs.offices(), body);
  for (const document of row.documents) {
    if (document.status !== 'text' || document.date < windowFrom) continue;
    let all = document.text_sha256.length > 0;
    let kept = 0;
    for (const sha of document.text_sha256) {
      if (seen.has(sha)) continue;
      seen.add(sha);
      const a = await readMinutesFindings(ctx.bucket, sha, 'MA');
      const b = await readMinutesFindings(ctx.bucket, sha, 'MB');
      if (a === null || b === null) {
        pending += 1;
        all = false;
        continue;
      }
      if (a.output === null || b.output === null) {
        bump(counts, 'findings_without_answer');
        all = false;
        continue;
      }
      const text = await cachedText(ctx.bucket, sha);
      if (text === null) {
        bump(counts, 'text_cache_missing');
        all = false;
        continue;
      }
      const assembled = assembleMinutes(text, a.output, b.output, {
        documentDate: document.date,
        today: ctx.today,
        windowFrom,
        seats,
      });
      addCounts(dropped, assembled.dropped);
      addCounts(counts, assembled.counts);
      if (!assembled.agreed) all = false;
      kept += assembled.items.length;
      if (assembled.items.length > 0) {
        units.push({ textSha256: sha, documentUrl: document.url, items: assembled.items });
      }
      const meetingDate = assembled.meetingDate ?? document.date;
      if (assembled.attendance !== null && !attendanceByDate.has(meetingDate)) {
        attendanceByDate.set(meetingDate, {
          meetingDate,
          sourceUrl: document.url,
          minutesText: text,
          extraction: extractionFromAgreedAttendance({
            bodyName: body.name,
            meetingDate,
            attendance: assembled.attendance,
          }),
        });
      }
    }
    if (all && kept > 0) agreed += 1;
  }

  // Two-meeting verified attendance extraction (strictly quote-verified, two-meeting corroborated,
  // governing-body and staff/guest guarded, zero PII).
  let attendanceRows: MinutesAttendanceOutputRow[] = [];
  const recentAttendanceMeetings = [...attendanceByDate.values()]
    .sort((a, b) => byteOrder(b.meetingDate, a.meetingDate) || byteOrder(a.sourceUrl, b.sourceUrl))
    .slice(0, CONSECUTIVE_MEETINGS_COUNT);
  if (recentAttendanceMeetings.length >= CONSECUTIVE_MEETINGS_COUNT) {
    const joined = joinConsecutiveMeetingAttendance({
      unit: {
        state: inputs.state,
        name: unitNameForBody(body, inputs.jurisdiction),
        kind: toDirectoryUnitKind(inputs.jurisdiction?.kind, body.office_type_ids[0]),
        county: null,
      },
      bodyName: body.name,
      knownSeatCount: seats,
      readOn: ctx.today,
      unitSite: inputs.jurisdiction?.website ?? null,
      meetings: recentAttendanceMeetings,
      minMeetings: CONSECUTIVE_MEETINGS_COUNT,
    });
    if (joined.rows.length > 0) {
      attendanceRows = joined.rows
        .map(serializeMinutesAttendanceRow)
        .filter((r): r is MinutesAttendanceOutputRow => r !== null);
      bump(counts, 'attendance_rows', attendanceRows.length);
    } else if (joined.rejectionReason !== null) {
      bump(counts, `attendance_rejected_${joined.rejectionReason}`);
    }
  }

  if (units.length === 0) return { rows: null, attendanceRows, dropped, agreed, pending };
  const people = await inputs.people();
  const rows = buildMinutesBodyRows({
    bodyKey: body.key,
    scope: inputs.state,
    units,
    holders: bodyHolders(people, body, inputs.state),
    aliases: inputs.files.aliases.get(inputs.state) ?? null,
    salience: inputs.files.localSalience ?? [],
    checkedAt: ctx.now.toISOString(),
    today: ctx.today,
    onBadRow(detail) {
      ctx.log.warn('minutes.row_held_back', {
        state: inputs.state,
        bodyKey: detail.bodyKey,
        kind: detail.kind,
        personKey: detail.personKey,
        prefix: detail.prefix,
      });
    },
  });
  return { rows, attendanceRows, dropped, agreed, pending };
}

// --- the run ---

export type MinutesRunOptions = {
  readonly states: readonly string[] | 'all';
  /** Tests only: the records files; the repository's by default. */
  readonly files?: LoadedRecordsFiles;
  /** Soft wall-clock budget in ms before stopping cleanly between states (defaults to 90 min for `all`). */
  readonly budgetMs?: number | null;
  /** Tests only: wall clock in ms; defaults to `Date.now`. */
  readonly nowMs?: () => number;
};

/** Default soft wall-clock budget (90 minutes) so daily `all` runs finish well inside 3 hours. */
export const MINUTES_DEFAULT_BUDGET_MS = 90 * 60 * 1000;

export const MinutesCursorSchema = z.strictObject({
  last_state: z.string().regex(/^[A-Z]{2}$/),
  updated_on: IsoDateSchema,
});
export type MinutesCursor = z.infer<typeof MinutesCursorSchema>;

/** Persisted rotating cursor so each daily `all` run starts after the last completed state. */
export function minutesCursorKey(): string {
  return `${RECORDS_PREFIXES.state}minutes-cursor.json`;
}

/** Rotates `states` to start immediately after `lastState`, wrapping around cleanly. */
export function rotateStatesAfterCursor(
  states: readonly string[],
  lastState: string | null,
): string[] {
  if (lastState === null || states.length === 0) return [...states];
  const idx = states.indexOf(lastState);
  if (idx === -1 || idx === states.length - 1) return [...states];
  return [...states.slice(idx + 1), ...states.slice(0, idx + 1)];
}

type StateWork = {
  readonly state: string;
  readonly bodies: readonly BodyResult[];
  readonly index: readonly MinutesIndexRow[];
  readonly jobs: readonly MinutesUnitJob[];
  readonly counts: Readonly<Record<string, number>>;
  readonly dropped: Readonly<Record<string, number>>;
  readonly partial: boolean;
};

function statusRow(
  body: MinutesBody,
  row: MinutesIndexRow,
  failed: 'refused' | 'failed_checks' | null,
  facts: { documents: number; agreed: number; pending: number },
  counts: Readonly<Record<string, number>>,
): MinutesBodyStatusRow {
  return MinutesBodyStatusRowSchema.parse({
    body_key: body.key,
    status: failed === null ? 'ok' : 'failed',
    reason: failed === null ? null : 'adapter_failed',
    cause: failed,
    index_url: body.minutes_url,
    last_checked_on: row.last_checked_on,
    last_ok_on: row.last_ok_on,
    failures: row.failures,
    last_agenda_on: row.last_agenda_on,
    documents: facts.documents,
    meetings_agreed: facts.agreed,
    units_pending: facts.pending,
    counts,
  });
}

/**
 * Steps 3 to 8 for one state's bodies: checks least-recently-checked bodies first, fetches new
 * documents, stores extracted texts, and assembles findings. When a soft deadline is reached
 * mid-state (after checking at least one body), carries remaining bodies' previous index rows
 * without further network fetches so no prior documents are lost and the next run resumes them.
 */
async function runState(
  ctx: RunContext,
  state: string,
  bodies: readonly MinutesBody[],
  inputs: {
    readonly files: LoadedRecordsFiles;
    readonly people: () => Promise<PeopleFacts>;
    readonly offices: () => Promise<readonly OfficeSeatsRow[]>;
  },
  budget?: { readonly deadlineMs: number | null; readonly nowMs: () => number },
): Promise<StateWork> {
  const previous = await readMinutesIndex(ctx.bucket, state);
  const jurisdictions = await readJurisdictions(ctx, state);
  const counts: Record<string, number> = {};
  const dropped: Record<string, number> = {};
  const results: BodyResult[] = [];
  const index: MinutesIndexRow[] = [];
  const jobs: MinutesUnitJob[] = [];
  const orderedBodies = [...bodies].sort(
    (a, b) =>
      byteOrder(
        previous.get(a.key)?.last_checked_on ?? '',
        previous.get(b.key)?.last_checked_on ?? '',
      ) || byteOrder(a.key, b.key),
  );
  let checkedCount = 0;
  let partial = false;
  for (const body of orderedBodies) {
    const pastBudget =
      checkedCount > 0 &&
      budget !== undefined &&
      budget.deadlineMs !== null &&
      budget.nowMs() >= budget.deadlineMs;
    if (pastBudget) {
      partial = true;
      const carried = previous.get(body.key) ?? newIndexRow(body);
      bump(counts, 'index_budget_deferred');
      index.push(carried);
      const failed =
        carried.refused !== null
          ? 'refused'
          : carried.failures >= MINUTES_FAILED_CHECKS_MAX
            ? 'failed_checks'
            : null;
      const documents = carried.documents.filter((document) => document.status === 'text').length;
      if (failed !== null) {
        results.push({
          body,
          status: statusRow(
            body,
            carried,
            failed,
            { documents, agreed: 0, pending: 0 },
            NO_ROWS_COUNTS,
          ),
          rows: null,
          attendanceRows: [],
          dropped: NO_ROWS_COUNTS,
        });
        continue;
      }
      const bodyCounts: Record<string, number> = {};
      const assembled = await assembleBody(
        ctx,
        body,
        carried,
        { state, jurisdiction: jurisdictions.get(body.jurisdiction_key), ...inputs },
        bodyCounts,
      );
      addCounts(dropped, assembled.dropped);
      if (assembled.rows !== null) {
        addCounts(bodyCounts, assembled.rows.counts);
        for (const text of assembled.rows.texts) await storeText(ctx.bucket, text);
      }
      results.push({
        body,
        status: statusRow(
          body,
          carried,
          null,
          { documents, agreed: assembled.agreed, pending: assembled.pending },
          bodyCounts,
        ),
        rows: assembled.rows,
        attendanceRows: assembled.attendanceRows,
        dropped: assembled.dropped,
      });
      continue;
    }
    const check = await checkMinutesBody(
      ctx,
      state,
      body,
      previous.get(body.key),
      jurisdictions.get(body.jurisdiction_key),
    );
    checkedCount += 1;
    addCounts(counts, check.counts);
    bump(counts, `index_${check.checked}`);
    index.push(check.row);
    const population = jurisdictions.get(body.jurisdiction_key)?.population ?? null;
    for (const unit of check.units) {
      const sha = await storeText(ctx.bucket, unit.text);
      jobs.push({
        textSha256: sha,
        textChars: unit.text.length,
        bodyKey: body.key,
        bodyName: body.name,
        meetingDate: unit.date,
        population,
      });
    }
    const failed =
      check.row.refused !== null
        ? 'refused'
        : check.row.failures >= MINUTES_FAILED_CHECKS_MAX
          ? 'failed_checks'
          : null;
    const documents = check.row.documents.filter((document) => document.status === 'text').length;
    if (failed !== null) {
      // A failed body's rows are not carried (step 8).
      results.push({
        body,
        status: statusRow(
          body,
          check.row,
          failed,
          { documents, agreed: 0, pending: 0 },
          check.counts,
        ),
        rows: null,
        attendanceRows: [],
        dropped: NO_ROWS_COUNTS,
      });
      continue;
    }
    const bodyCounts: Record<string, number> = { ...check.counts };
    const assembled = await assembleBody(
      ctx,
      body,
      check.row,
      { state, jurisdiction: jurisdictions.get(body.jurisdiction_key), ...inputs },
      bodyCounts,
    );
    addCounts(dropped, assembled.dropped);
    if (assembled.rows !== null) {
      addCounts(bodyCounts, assembled.rows.counts);
      for (const text of assembled.rows.texts) await storeText(ctx.bucket, text);
    }
    results.push({
      body,
      status: statusRow(
        body,
        check.row,
        null,
        { documents, agreed: assembled.agreed, pending: assembled.pending },
        bodyCounts,
      ),
      rows: assembled.rows,
      attendanceRows: assembled.attendanceRows,
      dropped: assembled.dropped,
    });
  }
  return { state, bodies: results, index, jobs, counts, dropped, partial };
}

function hostsOf(work: StateWork): string[] {
  const hosts = new Set<string>();
  for (const entry of work.bodies) {
    for (const row of entry.rows?.rollCalls ?? [])
      hosts.add(new URL(row.source_url).hostname.toLowerCase());
  }
  return [...hosts].sort(byteOrder).slice(0, 50);
}

function minutesModule(results: ReadonlyMap<string, StateWork>): StageModule {
  return {
    id: MINUTES_STAGE,
    milestone: 16,
    // A body's failure is not a failed check: the state's output is written with that body failed.
    blockingChecks: [],
    states: () => Promise.resolve([...results.keys()]),
    async run(ctx, state, opts): Promise<StageResult> {
      const work = results.get(state);
      if (work === undefined) return { files: [], checks: [], datasets: {}, skipped: true };
      const all = <T>(pick: (rows: MinutesBodyRows) => readonly T[]): T[] =>
        work.bodies.flatMap((entry) => (entry.rows === null ? [] : [...pick(entry.rows)]));
      const write = async <T>(name: string, schema: z.ZodType<T>, rows: readonly T[]) =>
        opts.out.writeRows(
          name,
          rows.map((row) => schema.parse(row) as Readonly<Record<string, unknown>>),
        );
      const f = MINUTES_FILES;
      const files = [
        await write(
          f.rollCalls,
          MinutesRollCallRowSchema,
          sortBy(
            all((r) => r.rollCalls),
            (r) => r.source_key,
          ),
        ),
        await write(
          f.memberVotes,
          RecordsMemberVoteRowSchema,
          sortBy(
            all((r) => r.memberVotes),
            (r) => r.source_key,
          ),
        ),
        await write(
          f.measures,
          RecordsMeasureRowSchema,
          sortBy(
            all((r) => r.measures),
            (r) => r.source_key,
          ),
        ),
        await write(
          f.versions,
          RecordsVersionRowSchema,
          sortBy(
            all((r) => r.versions),
            (r) => r.source_key,
          ),
        ),
        await write(
          f.selection,
          SelectionRowSchema,
          sortBy(
            all((r) => r.selection),
            (r) => `${r.body_key}\u0000${r.measure_key}`,
          ),
        ),
        await write(
          f.bodyStatus,
          MinutesBodyStatusRowSchema,
          sortBy(
            work.bodies.map((entry) => entry.status),
            (r) => r.body_key,
          ),
        ),
        await write(
          f.personLinks,
          MinutesPersonLinkRowSchema,
          sortBy(
            all((r) => r.personLinks),
            (r) => `${r.body_key}\u0000${r.source_name}`,
          ),
        ),
        await write(
          f.personMatches,
          PersonMatchProposalRowSchema,
          sortBy(
            all((r) => r.personMatches),
            (r) => `${r.body_key}\u0000${r.source_name}`,
          ),
        ),
        await write(
          f.attendanceRows,
          MinutesAttendanceOutputRowSchema,
          sortBy(
            work.bodies.flatMap((entry) => [...entry.attendanceRows]),
            (r) => `${r.unit_name}\u0000${r.body_name}\u0000${r.holder_name}`,
          ),
        ),
      ];
      const counts: Record<string, number> = { ...work.counts };
      bump(counts, 'bodies', work.bodies.length);
      bump(
        counts,
        'failed',
        work.bodies.filter((entry) => entry.status.status === 'failed').length,
      );
      bump(counts, 'units_queued', work.jobs.length);
      bump(
        counts,
        'attendance_rows',
        work.bodies.reduce((sum, entry) => sum + entry.attendanceRows.length, 0),
      );
      for (const entry of work.bodies) addCounts(counts, entry.rows?.counts ?? {});
      if (opts.out.writeJson === undefined)
        throw new Error('the stage writer cannot write a JSON file');
      await opts.out.writeJson(
        REPORT_FILE,
        {
          stage: MINUTES_STAGE,
          scope: state,
          run_id: ctx.runId.slice(0, 80),
          counts,
          dropped: { ...work.dropped },
          source_hosts: hostsOf(work),
        },
        MinutesReportSchema,
      );
      ctx.log.info('stage.done', {
        stage: MINUTES_STAGE,
        state,
        bodies: counts['bodies'] ?? 0,
        failed: counts['failed'] ?? 0,
        roll_calls: counts['roll_calls'] ?? 0,
        member_votes: counts['member_votes'] ?? 0,
        units_queued: work.jobs.length,
      });
      return { files, checks: [], datasets: {} };
    },
    async afterCommit(ctx, state) {
      const work = results.get(state);
      if (work === undefined) return;
      await writeMinutesIndex(ctx.bucket, state, work.index);
      const queued = await enqueueMinutes(ctx.bucket, work.jobs, ctx.now);
      ctx.log.info('minutes.queued', {
        state,
        added: queued.added,
        skippedDone: queued.skippedDone,
      });
    },
  };
}

function sortBy<T>(rows: T[], key: (row: T) => string): T[] {
  return rows.sort((a, b) => byteOrder(key(a), key(b)));
}

/** The states with a minutes bodies file, in code order. */
export async function minutesStates(ctx: RunContext): Promise<string[]> {
  const out: string[] = [];
  for (const state of PIPELINE_STATES) {
    if ((await readMinutesBodies(ctx.bucket, state.code)) !== null) out.push(state.code);
  }
  return out;
}

/**
 * `records-minutes --state <ST[,ST...]|all>` (steps 3 to 8): `all` is every state with a minutes
 * bodies file, rotated to resume after the last completed state cursor; a state named with none
 * has nothing to do and is skipped. Each state's output (`_meta.json` last), updated index, and
 * queued passes are committed immediately as soon as that state finishes so progress is never lost
 * on timeout, stopping cleanly once the soft wall-clock budget (default 90 minutes for `all`) is
 * reached.
 */
export async function runRecordsMinutes(
  ctx: RunContext,
  opts: MinutesRunOptions,
): Promise<StageResult> {
  const files = opts.files ?? loadRecordsFiles(repoRoot());
  const nowMs = opts.nowMs ?? Date.now;
  const startedAtMs = nowMs();
  const budgetMs =
    opts.budgetMs !== undefined
      ? opts.budgetMs
      : opts.states === 'all'
        ? MINUTES_DEFAULT_BUDGET_MS
        : null;
  const deadlineMs = budgetMs !== null && budgetMs > 0 ? startedAtMs + budgetMs : null;

  let states: string[];
  if (opts.states === 'all') {
    const available = await minutesStates(ctx);
    let cursor: MinutesCursor | null = null;
    try {
      cursor = await ctx.bucket.getJson(minutesCursorKey(), MinutesCursorSchema);
    } catch {
      cursor = null;
    }
    states = rotateStatesAfterCursor(available, cursor?.last_state ?? null);
  } else {
    states = [...new Set(opts.states)];
  }

  let people: Promise<PeopleFacts> | null = null;
  let offices: Promise<readonly OfficeSeatsRow[]> | null = null;
  const inputs = {
    files,
    people: () => (people ??= readPeopleFacts(ctx)),
    offices: () => (offices ??= readOfficeSeats(ctx)),
  };

  const allFiles: StageResult['files'][number][] = [];
  const allChecks: StageResult['checks'][number][] = [];
  let completedStates = 0;

  for (let at = 0; at < states.length; at += 1) {
    const state = states[at];
    if (state === undefined) continue;
    if (completedStates > 0 && deadlineMs !== null && nowMs() >= deadlineMs) {
      ctx.log.info('minutes.budget_reached', {
        completedStates,
        remainingStates: states.length - at,
        elapsedMs: Math.max(0, nowMs() - startedAtMs),
        partialState: false,
      });
      break;
    }
    const file = await readMinutesBodies(ctx.bucket, state);
    if (file === null) {
      ctx.log.info('minutes.no_bodies', { state });
      continue;
    }
    const work = await runState(ctx, state, file.bodies, inputs, { deadlineMs, nowMs });
    const single = new Map<string, StateWork>([[state, work]]);
    const { summaries } = await runStage(minutesModule(single), ctx, [state], {
      dryRun: ctx.bucket.dryRun,
    });
    for (const summary of summaries) {
      appendAll(allFiles, summary.files);
      allChecks.push({
        name: `minutes_output:${summary.state}`,
        passed: summary.status !== 'failed',
        detail: summary.status,
      });
    }
    completedStates += 1;
    if (
      opts.states === 'all' &&
      !ctx.bucket.dryRun &&
      !work.partial &&
      summaries.every((summary) => summary.status !== 'failed')
    ) {
      await ctx.bucket.putJson(
        minutesCursorKey(),
        { last_state: state, updated_on: ctx.today },
        MinutesCursorSchema,
      );
    }
    if (work.partial) {
      ctx.log.info('minutes.budget_reached', {
        completedStates,
        remainingStates: states.length - at,
        elapsedMs: Math.max(0, nowMs() - startedAtMs),
        partialState: true,
        state,
      });
      break;
    }
  }

  return {
    files: allFiles,
    checks: allChecks,
    datasets: {},
  };
}

export type MinutesDiscoveryOptions = {
  readonly states: readonly string[] | 'all';
  readonly maxUnits?: number;
  /** Tests only: the records files; the repository's by default. */
  readonly files?: LoadedRecordsFiles;
  /** When false, skips Open Data Works minutes-index seeding before site discovery. */
  readonly seedFromOdw?: boolean;
  /** When false, skips seeding verified council/board minutes URLs from `data/discovered/council-minutes-urls.json`. */
  readonly seedFromDiscovered?: boolean;
  /** When false, skips the bounded UTC-day rotating CivicPlus calendar and Granicus Peak slices. */
  readonly readRotatingMeetingsSlices?: boolean;
  /** Optional override for the per-run CivicPlus host slice budget. */
  readonly civicPlusSliceLimit?: number;
  /** Optional override for the per-run Granicus Peak view slice budget. */
  readonly granicusSliceLimit?: number;
  /** Soft wall-clock budget in ms shared across the rotating CivicPlus and Granicus Peak slices. */
  readonly sliceBudgetMs?: number;
};

const OdwMinutesIndexStateSchema = z.strictObject({
  meetings_content_sha256: z.string().nullable(),
  directory_content_sha256: z.string().nullable(),
  last_build_date: IsoDateSchema.nullable(),
  seeded_on: IsoDateSchema,
});

function odwMinutesIndexStateKey(): string {
  return `${RECORDS_PREFIXES.state}odw-minutes-index-state.json`;
}

export type SeedMinutesFromOdwOptions = {
  readonly states: readonly string[] | 'all';
  readonly manifestUrl?: string;
  readonly packBaseUrl?: string;
  readonly excludeGovernmentIds?: ReadonlySet<string>;
  readonly excludeVotedGovernments?: boolean;
};

export type SeedMinutesFromOdwResult = {
  readonly status: 'seeded' | 'unchanged' | 'skipped';
  readonly statesSeeded: number;
  readonly added: number;
  readonly updated: number;
  readonly skippedDenied: number;
  readonly governments: number;
  readonly bodiesWithTwoMeetings: number;
};

/**
 * Seeds `pipeline-state/records/minutes-bodies/<ST>.json` across the target states from the Open
 * Data Works meetings index (`odw-meetings.csv` + `odw-meeting-pages.csv`), gated by manifest
 * `content_sha256`. Never throws on network/format unavailability so site discovery proceeds.
 */
export async function seedMinutesBodiesFromOdw(
  ctx: RunContext,
  opts: SeedMinutesFromOdwOptions,
): Promise<SeedMinutesFromOdwResult> {
  const empty: SeedMinutesFromOdwResult = {
    status: 'skipped',
    statesSeeded: 0,
    added: 0,
    updated: 0,
    skippedDenied: 0,
    governments: 0,
    bodiesWithTwoMeetings: 0,
  };
  const targetStates =
    opts.states === 'all'
      ? new Set(PIPELINE_STATES.map((s) => s.code))
      : new Set(opts.states.map((s) => s.trim().toUpperCase()));
  const stateFilter = targetStates.size === 1 ? [...targetStates][0] : undefined;

  let storedState: OdwMinutesIndexFetchState | null = null;
  try {
    const raw = await ctx.bucket.getJson(odwMinutesIndexStateKey(), OdwMinutesIndexStateSchema);
    if (raw !== null) {
      storedState = {
        meetingsContentSha256: raw.meetings_content_sha256,
        directoryContentSha256: raw.directory_content_sha256,
        lastBuildDate: raw.last_build_date,
      };
    }
  } catch {
    storedState = null;
  }

  let read;
  try {
    read = await readOdwMinutesIndex(ctx, {
      previousState: storedState,
      excludeVotedGovernments: opts.excludeVotedGovernments ?? true,
      ...(stateFilter !== undefined ? { stateFilter } : {}),
      ...(opts.manifestUrl !== undefined ? { manifestUrl: opts.manifestUrl } : {}),
      ...(opts.packBaseUrl !== undefined ? { packBaseUrl: opts.packBaseUrl } : {}),
      ...(opts.excludeGovernmentIds !== undefined
        ? { excludeGovernmentIds: opts.excludeGovernmentIds }
        : {}),
    });
  } catch (error) {
    ctx.log.warn('minutes_odw_seed.error', {
      error: error instanceof Error ? error.name : 'unknown',
    });
    return empty;
  }

  if (read.kind === 'unchanged') {
    ctx.log.info('minutes_odw_seed.unchanged', { build_date: read.buildDate });
    return { ...empty, status: 'unchanged' };
  }
  if (read.kind !== 'ok') {
    ctx.log.warn('minutes_odw_seed.skipped', { kind: read.kind });
    return empty;
  }

  let statesSeeded = 0;
  let added = 0;
  let updated = 0;
  let skippedDenied = 0;

  for (const [state, seeds] of read.index.seedsByState.entries()) {
    if (!targetStates.has(state) || seeds.length === 0) continue;
    const seeded = await seedMinutesBodies(ctx, state, seeds);
    statesSeeded += 1;
    added += seeded.added;
    updated += seeded.updated;
    skippedDenied += seeded.skippedDenied;
  }

  if (!ctx.bucket.dryRun && opts.states === 'all') {
    await ctx.bucket.putJson(
      odwMinutesIndexStateKey(),
      {
        meetings_content_sha256: read.state.meetingsContentSha256,
        directory_content_sha256: read.state.directoryContentSha256,
        last_build_date: read.state.lastBuildDate,
        seeded_on: ctx.today,
      },
      OdwMinutesIndexStateSchema,
    );
  }

  ctx.log.info('minutes_odw_seed.done', {
    statesSeeded,
    added,
    updated,
    skippedDenied,
    governments: read.index.counts.governments,
    bodiesWithTwoMeetings: read.index.counts.bodiesWithTwoMeetings,
  });

  return {
    status: 'seeded',
    statesSeeded,
    added,
    updated,
    skippedDenied,
    governments: read.index.counts.governments,
    bodiesWithTwoMeetings: read.index.counts.bodiesWithTwoMeetings,
  };
}

/**
 * `records-minutes --discover --state <...> [--max-units <n>]` (step 2): seeds governing-body
 * minutes pages from the Open Data Works meetings index when changed, then crawls the states whose
 * pass is under way or whose last pass completed more than 30 days ago (or never), the oldest
 * first, each continuing its pass with what is left of `maxUnits`.
 */
export async function runMinutesDiscovery(
  ctx: RunContext,
  opts: MinutesDiscoveryOptions,
): Promise<DiscoveryResult[]> {
  if (opts.seedFromOdw !== false) {
    await seedMinutesBodiesFromOdw(ctx, { states: opts.states });
  }
  if (opts.seedFromDiscovered !== false) {
    try {
      await seedMinutesBodiesFromDiscovered(ctx, { states: opts.states });
    } catch {
      // Optional discovered council-minutes registry cannot break isolated discovery fixtures.
    }
    if (opts.readRotatingMeetingsSlices !== false) {
      const sliceDeadlineMs = Date.now() + (opts.sliceBudgetMs ?? 5 * 60 * 1000);
      try {
        await readRotatingCivicPlusMeetingsSlice(ctx, {
          states: opts.states,
          ...(opts.civicPlusSliceLimit !== undefined ? { maxHosts: opts.civicPlusSliceLimit } : {}),
          deadlineMs: sliceDeadlineMs,
        });
      } catch {
        // Optional rotating CivicPlus calendar slice cannot break isolated discovery fixtures.
      }
      try {
        await readRotatingGranicusPeakSlice(ctx, {
          states: opts.states,
          ...(opts.granicusSliceLimit !== undefined ? { maxViews: opts.granicusSliceLimit } : {}),
          deadlineMs: sliceDeadlineMs,
        });
      } catch {
        // Optional rotating Granicus Peak slice cannot break isolated discovery fixtures.
      }
    }
  }
  const files = opts.files ?? loadRecordsFiles(repoRoot());
  const named =
    opts.states === 'all' ? PIPELINE_STATES.map((state) => state.code) : [...new Set(opts.states)];
  const stale = addDays(ctx.today, -MINUTES_DISCOVERY_STALE_DAYS);
  const due: { state: string; since: string }[] = [];
  for (const state of named) {
    const file = await readMinutesBodies(ctx.bucket, state);
    if (file === null || file.pass !== null) {
      due.push({ state, since: file?.pass?.started_on ?? '' });
      continue;
    }
    if (file.completed_on === null || file.completed_on <= stale) {
      due.push({ state, since: file.completed_on ?? '' });
    }
  }
  due.sort((a, b) => byteOrder(a.since, b.since) || byteOrder(a.state, b.state));
  let left = opts.maxUnits ?? MINUTES_DISCOVERY_MAX_UNITS;
  const out: DiscoveryResult[] = [];
  if (due.length === 0 || left <= 0) return out;
  const people = await readPeopleFacts(ctx);
  for (const { state } of due) {
    if (left <= 0) break;
    const units = await minutesUnits(ctx, state, files, people);
    const result = await discoverMinutesBodies(ctx, state, left, units);
    left -= result.crawled;
    out.push(result);
  }
  return out;
}

// --- reading the output (records-build) ---

async function rowsOf<T>(
  ctx: RunContext,
  state: string,
  file: string,
  schema: z.ZodType<T>,
): Promise<T[]> {
  const out: T[] = [];
  for await (const row of readStageRows(ctx.bucket, MINUTES_STAGE, state, file, schema))
    out.push(row);
  return out;
}

/** The newest complete minutes output of `state`; null when there is none. */
export async function readMinutesOutput(
  ctx: RunContext,
  state: string,
): Promise<MinutesOutput | null> {
  const meta = await readStageMeta(ctx.bucket, MINUTES_STAGE, state);
  if (meta === null) return null;
  const f = MINUTES_FILES;
  const hasAttendanceRows = meta.files.some((file) => file.name === f.attendanceRows);
  return {
    state,
    finishedAt: meta.finished_at,
    rollCalls: await rowsOf(ctx, state, f.rollCalls, MinutesRollCallRowSchema),
    memberVotes: await rowsOf(ctx, state, f.memberVotes, RecordsMemberVoteRowSchema),
    measures: await rowsOf(ctx, state, f.measures, RecordsMeasureRowSchema),
    versions: await rowsOf(ctx, state, f.versions, RecordsVersionRowSchema),
    selection: await rowsOf(ctx, state, f.selection, SelectionRowSchema),
    bodyStatus: await rowsOf(ctx, state, f.bodyStatus, MinutesBodyStatusRowSchema),
    personLinks: await rowsOf(ctx, state, f.personLinks, MinutesPersonLinkRowSchema),
    personMatches: await rowsOf(ctx, state, f.personMatches, PersonMatchProposalRowSchema),
    attendanceRows: hasAttendanceRows
      ? await rowsOf(ctx, state, f.attendanceRows, MinutesAttendanceOutputRowSchema)
      : [],
  };
}

/**
 * Reads the newest verified minutes-attendance rows from `s13-records-minutes` for `state` as a
 * fallback-only `DirectoryRead` for `s09-local`. Returns null when the state has no attendance
 * rows in `s13-records-minutes`.
 */
export async function readMinutesAttendanceDirectory(
  ctx: RunContext,
  state: string,
): Promise<DirectoryRead | null> {
  const meta = await readStageMeta(ctx.bucket, MINUTES_STAGE, state);
  if (meta === null) return null;
  if (!meta.files.some((file) => file.name === MINUTES_FILES.attendanceRows)) return null;
  const rows = await rowsOf(
    ctx,
    state,
    MINUTES_FILES.attendanceRows,
    MinutesAttendanceOutputRowSchema,
  );
  if (rows.length === 0) return null;
  return directoryReadFromAttendanceRows(rows);
}

/**
 * The tag jobs of one minutes body (each selected item's version with its tag document), for the
 * `tag_only` entries records-build queues as it does for tier 3.
 */
export function minutesTagJobs(output: MinutesOutput, bodyKey: string): TagJob[] {
  const selected = new Set(
    output.selection
      .filter((row) => row.body_key === bodyKey && row.selected)
      .map((row) => row.measure_key),
  );
  const lastVote = new Map<string, string>();
  for (const row of output.rollCalls) {
    if (row.body_key !== bodyKey || row.version_key === null) continue;
    const had = lastVote.get(row.version_key);
    if (had === undefined || row.vote_date > had) lastVote.set(row.version_key, row.vote_date);
  }
  return output.versions
    .filter(
      (row) =>
        row.measure_key.startsWith(`${bodyKey}:`) &&
        selected.has(row.measure_key) &&
        row.text_sha256 !== null &&
        row.text_chars !== null,
    )
    .map((row) => ({
      body: bodyKey,
      versionKey: row.source_key,
      textSha256: row.text_sha256 ?? '',
      textChars: row.text_chars ?? 0,
      lastVoteOn: lastVote.get(row.source_key) ?? null,
    }))
    .sort((a, b) => byteOrder(a.versionKey, b.versionKey));
}
