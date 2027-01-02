// Open Data Works local member votes pack reader.
//
// Checks the daily pack index (`manifest.json`), downloads `odw-meetings-csv.zip` ONLY when its
// `content_sha256` changes, filters strictly to elected municipal councils and county governing
// boards (excluding planning boards, zoning boards, committees, and advisory bodies), collapses
// duplicate consent-agenda roll calls into a single "Consent agenda" roll call, builds canonical
// local roll-call, measure, and service rows with official meeting links, and links member votes
// via `linkLocalVotes` under strict full-first-name + unique-surname matching, carrying required
// CC BY 4.0 license attribution.
import { createHash } from 'node:crypto';
import { IsoDateSchema, SafeUrlSchema, StateCodeSchema, looksPersonal } from '@citizenrun/shared';
import { z } from 'zod';
import { appendAll } from '../lib/arrays.ts';
import { RECORDS_PREFIXES } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { aliasNameKey } from '../lib/data-files-records.ts';
import type { RecordsAliasesFile } from '../lib/data-files.ts';
import type { RunContext } from '../lib/runner.ts';
import { digitsId, isAttendanceOnly, localOption } from '../sources/legistar-model.ts';
import type { MemberOption } from '../sources/legistar-model.ts';
import {
  ODW_ATTRIBUTION,
  ODW_LICENSE_SPDX,
  ODW_MANIFEST_URL,
  ODW_PACK_BASE_URL,
  findOdwPack,
  isElectedGoverningBody,
  odwPackUrl,
  parseOdwGovernments,
  parseOdwManifest,
  readOdwZipCsvTables,
  streamOdwBytes,
} from '../sources/state-local-rosters/open-data-works.ts';
import type { OdwGovernment } from '../sources/state-local-rosters/open-data-works.ts';
import { linkLocalVotes } from './local-people.ts';
import type { LocalVoteHolder, MemberVoteRow } from './local-people.ts';
import { cutAtSpace } from './local-rows.ts';
import { contestOf, yesRelationOf } from './motion-rules.ts';
import { cutChars } from './openstates-build.ts';
import {
  BodyKeySchema,
  LocalSourceVoteRowSchema,
  RecordsMeasureRowSchema,
  RecordsMemberServiceRowSchema,
  RecordsRollCallRowSchema,
  localBodyKey,
  localMeasureKey,
  localRollCallKey,
} from './rows.ts';
import type {
  LocalSourceVoteRow,
  RecordsMeasureRow,
  RecordsMemberServiceRow,
  RecordsRollCallRow,
} from './rows.ts';

const MAX_MANIFEST_BYTES = 2_000_000;
const MAX_MEETINGS_PACK_BYTES = 250_000_000;
const MIN_VOTE_DATE = '2020-01-01';
const TITLE_MAX = 2000;
const IDENTIFIER_MAX = 80;
const MOTION_MAX = 1000;
const QUESTION_MAX = 300;
const RESULT_MAX = 200;
const ROLL_NUMBER_MAX = 40;
const UNKNOWN_VALUE_MAX = 80;
const UNKNOWN_VALUES_MAX = 50;
const MAX_CLIENT_SLUG_LEN = 71;
const CONSENT_WORD_RE = /\bconsent\b/iu;
const REDACTED_MOTION_FALLBACK = 'Local council motion (details omitted)';

/** Body-key prefix shared by dynamic Open Data Works local governing bodies. */
export const ODW_BODY_PREFIX = 'legistar:odw-';

/** True when `bodyKey` identifies a dynamic Open Data Works local governing body. */
export function isOdwBodyKey(bodyKey: string): boolean {
  return bodyKey.startsWith(ODW_BODY_PREFIX);
}

/** Sort base for dynamic Open Data Works local bodies (after `bodies.yaml` and minutes bodies). */
export const ODW_SORT_BASE = 60_000;

export { ODW_ATTRIBUTION, ODW_LICENSE_SPDX, ODW_MANIFEST_URL };

// --- persisted state of dynamic Open Data Works bodies per state ---

const HOST_SCHEMA = z
  .string()
  .max(253)
  .regex(/^[a-z0-9-]+(\.[a-z0-9-]+)+$/);

export const OdwBodyMetaSchema = z.strictObject({
  key: BodyKeySchema.refine((k) => isOdwBodyKey(k), 'not an ODW body key'),
  government_id: z.string().min(1).max(40),
  name: z.string().min(1).max(200),
  state: StateCodeSchema,
  office_type_ids: z.array(z.string().min(1).max(80)).min(1).max(10),
  jurisdiction_key: z.string().min(1).max(600),
  official_hosts: z.array(HOST_SCHEMA).min(1).max(20),
  window_from: IsoDateSchema,
  retrieved_on: IsoDateSchema,
  sort: z.number().int().min(0).max(100_000),
});
export type OdwBodyMeta = z.infer<typeof OdwBodyMetaSchema>;

export const OdwBodiesFileSchema = z
  .strictObject({
    version: z.literal(1),
    state: StateCodeSchema,
    retrieved_on: IsoDateSchema,
    bodies: z.array(OdwBodyMetaSchema).max(50_000),
  })
  .refine(
    (file) => file.bodies.every((body, i, all) => i === 0 || (all[i - 1]?.key ?? '') < body.key),
    { path: ['bodies'], message: 'bodies sorted by key, each once' },
  );
export type OdwBodiesFile = z.infer<typeof OdwBodiesFileSchema>;

export function odwBodiesKey(state: string): string {
  const parsed = StateCodeSchema.parse(state);
  return `${RECORDS_PREFIXES.state}odw-bodies/${parsed}.json`;
}

export async function readOdwBodies(
  bucket: DataBucket,
  state: string,
): Promise<OdwBodiesFile | null> {
  if (!/^[A-Z]{2}$/u.test(state)) return null;
  return bucket.getJson(odwBodiesKey(state), OdwBodiesFileSchema);
}

export async function writeOdwBodies(
  bucket: DataBucket,
  state: string,
  retrievedOn: string,
  bodies: readonly OdwBodyMeta[],
): Promise<void> {
  const sorted = [...bodies].sort((a, b) => byteOrder(a.key, b.key));
  await bucket.putJson(
    odwBodiesKey(state),
    { version: 1, state, retrieved_on: retrievedOn, bodies: sorted },
    OdwBodiesFileSchema,
  );
}

export type OdwVotesPackState = {
  readonly meetingsContentSha256: string | null;
  readonly directoryContentSha256: string | null;
  readonly lastBuildDate: string | null;
};

/** Linking context for one local government's governing body. */
export type OdwBodyLinkContext = {
  readonly governmentId: string;
  /** Kebab-case client slug used to form canonical `legistar:<slug>` body and roll-call keys. */
  readonly clientSlug: string;
  /** Two-letter state code of the government (when known). */
  readonly state?: string;
  /** Display name of the governing body (when known). */
  readonly bodyName?: string;
  readonly aliases: RecordsAliasesFile | null;
  readonly allowed: ReadonlySet<string>;
  readonly holders: readonly LocalVoteHolder[];
};

export type OdwGovernmentVotesOutput = {
  readonly governmentId: string;
  readonly state: string | null;
  readonly bodyKey: string;
  readonly bodyName: string;
  readonly officialHosts: readonly string[];
  readonly rollCalls: readonly RecordsRollCallRow[];
  readonly measures: readonly RecordsMeasureRow[];
  readonly memberVotes: readonly MemberVoteRow[];
  readonly service: readonly RecordsMemberServiceRow[];
  readonly sourceVotes: readonly LocalSourceVoteRow[];
  readonly linkedNames: ReadonlyMap<string, string>;
  readonly counts: Readonly<Record<string, number>>;
};

export type BuildOdwVotesInput = {
  readonly meetings: readonly Record<string, string>[];
  readonly agendaItems: readonly Record<string, string>[];
  readonly agendaItemVotes: readonly Record<string, string>[];
  readonly governments?: ReadonlyMap<string, OdwGovernment>;
  readonly bodies: ReadonlyMap<string, OdwBodyLinkContext>;
  readonly checkedAt: string;
  readonly today: string;
  readonly minDate?: string;
  readonly maxDate?: string;
};

export type BuildOdwVotesResult = {
  readonly rollCalls: readonly RecordsRollCallRow[];
  readonly measures: readonly RecordsMeasureRow[];
  readonly memberVotes: readonly MemberVoteRow[];
  readonly service: readonly RecordsMemberServiceRow[];
  readonly sourceVotes: readonly LocalSourceVoteRow[];
  readonly byGovernment: ReadonlyMap<string, OdwGovernmentVotesOutput>;
  readonly counts: Readonly<Record<string, number>>;
  readonly unknownValues: readonly string[];
  readonly licenseSpdx: typeof ODW_LICENSE_SPDX;
  readonly attribution: typeof ODW_ATTRIBUTION;
};

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function bump(counts: Record<string, number>, key: string, by = 1): void {
  counts[key] = (counts[key] ?? 0) + by;
}

function pick(record: Record<string, string>, keys: readonly string[]): string {
  for (const key of keys) {
    const val = record[key];
    if (val !== undefined && val.trim() !== '') return val.replace(/\s+/gu, ' ').trim();
  }
  return '';
}

function isCancelled(value: string | undefined): boolean {
  const v = value?.trim().toLowerCase() ?? '';
  return (
    v === '1' || v === 'true' || v === 'yes' || v === 't' || v === 'cancelled' || v === 'canceled'
  );
}

function parseSaneDate(raw: string, minDate: string, maxDate: string): string | null {
  const prefix = /^(\d{4}-\d{2}-\d{2})/u.exec(raw.trim())?.[1];
  if (prefix === undefined || !IsoDateSchema.safeParse(prefix).success) return null;
  if (prefix < minDate || prefix > maxDate) return null;
  return prefix;
}

function parsePlatform(raw: string): 'legistar' | 'civicclerk' {
  return raw.trim().toLowerCase().includes('civicclerk') ? 'civicclerk' : 'legistar';
}

function odwVoteOption(raw: string): MemberOption | null {
  const mapped = localOption(raw);
  if (mapped !== null) return mapped;
  if (raw.trim().toLowerCase() === 'other') return 'not_voting';
  return null;
}

function normalizedVoteValue(raw: string): string {
  return raw.trim().toLowerCase() === 'other' ? 'Not Voting' : raw;
}

function compareMotionSeq(a: string, b: string): number {
  const aDigits = /^\d+$/u.test(a);
  const bDigits = /^\d+$/u.test(b);
  if (aDigits && bDigits) return Number(a) - Number(b) || byteOrder(a, b);
  return byteOrder(a, b);
}

function parsePassedFlag(rawPassed: string, rawOutcome: string): boolean | null {
  const p = rawPassed.trim().toLowerCase();
  if (p === '1' || p === 'true' || p === 'yes' || p === 'pass' || p === 'passed') return true;
  if (p === '0' || p === 'false' || p === 'no' || p === 'fail' || p === 'failed') return false;
  const o = rawOutcome.trim().toLowerCase();
  if (
    /\b(?:passed|adopted|approved|carried)\b/u.test(o) &&
    !/\b(?:not|failed|denied|rejected)\b/u.test(o)
  ) {
    return true;
  }
  if (/\b(?:failed|denied|rejected|defeated)\b/u.test(o)) return false;
  return null;
}

/** Returns a safe https official meeting URL, rejecting aggregator links on `opendataworks.org`. */
export function safeOfficialMeetingUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (trimmed === '') return null;
  const normalized = /^http:\/\//iu.test(trimmed)
    ? `https://${trimmed.slice('http://'.length)}`
    : trimmed;
  if (!SafeUrlSchema.safeParse(normalized).success) return null;
  try {
    const host = new URL(normalized).hostname.toLowerCase();
    if (host === 'opendataworks.org' || host.endsWith('.opendataworks.org')) return null;
    if (!HOST_SCHEMA.safeParse(host).success) return null;
    return normalized;
  } catch {
    return null;
  }
}

/** Derives a canonical `odw-`-prefixed kebab-case slug fitting within `BodyKeySchema`. */
export function defaultOdwClientSlug(governmentId: string, gov?: OdwGovernment): string {
  const pid = governmentId.replace(/[^a-z0-9]/giu, '').toLowerCase() || 'unknown';
  if (gov === undefined) return `odw-${pid}`.slice(0, MAX_CLIENT_SLUG_LEN).replace(/-+$/u, '');
  const state = gov.state.toLowerCase().replace(/[^a-z]/gu, '');
  const base = gov.unitName
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, '-')
    .replace(/^-+|-+$/gu, '');
  const prefix = state !== '' ? `odw-${state}` : 'odw';
  const suffix = `-${pid}`;
  const maxBase = Math.max(0, MAX_CLIENT_SLUG_LEN - prefix.length - suffix.length - 1);
  const clippedBase = base !== '' && maxBase > 0 ? base.slice(0, maxBase).replace(/-+$/u, '') : '';
  const slug = clippedBase !== '' ? `${prefix}-${clippedBase}${suffix}` : `${prefix}${suffix}`;
  return slug.replace(/-+/gu, '-').replace(/^-+|-+$/gu, '');
}

function safeMotionText(raw: string, fallback: string): string {
  const cleaned = raw.replace(/\s+/gu, ' ').trim();
  if (cleaned === '') return fallback;
  return looksPersonal(cleaned) ? REDACTED_MOTION_FALLBACK : cleaned;
}

type MeetingInfo = {
  readonly meetingId: string;
  readonly governmentId: string;
  readonly bodyName: string;
  readonly bodyKind: string;
  readonly meetingDate: string;
  readonly platform: 'legistar' | 'civicclerk';
  readonly sourceUrl: string | null;
};

type ItemInfo = {
  readonly rawItemId: string;
  readonly meetingId: string;
  readonly governmentId: string;
  readonly bodyName: string;
  readonly bodyKind: string;
  readonly voteDate: string;
  readonly platform: 'legistar' | 'civicclerk';
  readonly agendaNumber: string;
  readonly matterId: string;
  readonly title: string;
  readonly motion: string;
  readonly outcome: string;
  readonly passed: boolean | null;
  readonly sourceUrl: string | null;
};

type RawVote = {
  readonly personId: string | null;
  readonly personName: string;
  readonly value: string;
  readonly motionText: string;
  readonly outcome: string;
  readonly passedRaw: string;
};

type PreparedRollCall = {
  readonly item: ItemInfo;
  readonly motionSeq: string;
  readonly hasMultipleMotions: boolean;
  readonly rawVotes: readonly RawVote[];
  readonly options: readonly MemberOption[];
  readonly effectiveMotion: string;
  readonly effectiveOutcome: string;
  readonly effectivePassed: boolean | null;
  readonly sourceUrl: string;
  readonly consentKey: string | null;
};

function voteSignature(votes: readonly RawVote[], options: readonly MemberOption[]): string {
  return votes
    .map((v, i) => `${aliasNameKey(v.personName)}=${options[i] ?? 'not_voting'}`)
    .sort(byteOrder)
    .join('|');
}

function deriveStateCode(
  bodyCtx: OdwBodyLinkContext | undefined,
  gov: OdwGovernment | undefined,
): string | null {
  const candidate = bodyCtx?.state ?? gov?.state ?? null;
  if (candidate === null) return null;
  const upper = candidate.trim().toUpperCase();
  return StateCodeSchema.safeParse(upper).success ? upper : null;
}

/**
 * Pure builder turning Open Data Works `meetings`, `agenda_items`, and `agenda_item_votes` tables
 * into canonical local roll-call, measure, service, and member-vote rows linked through
 * `linkLocalVotes` with strict full-first-name + unique-surname matching.
 */
export function buildOdwLocalVotes(input: BuildOdwVotesInput): BuildOdwVotesResult {
  const minDate = input.minDate ?? MIN_VOTE_DATE;
  const maxDate = input.maxDate ?? input.today;
  const counts: Record<string, number> = {};
  const unknownValues = new Set<string>();

  // 1. Index valid governing-body meetings by meeting_id.
  const meetingsById = new Map<string, MeetingInfo>();
  for (const row of input.meetings) {
    const meetingId = pick(row, ['meeting_id', 'id']);
    const governmentId = pick(row, ['government_id', 'census_id_pid6', 'pid6']);
    if (meetingId === '' || governmentId === '') continue;
    if (isCancelled(row['cancelled'] ?? row['is_cancelled'])) {
      bump(counts, 'cancelled_meetings');
      continue;
    }
    const bodyName = pick(row, ['body_name', 'body', 'governing_body']);
    const bodyKind = pick(row, ['body_kind', 'body_type']);
    if (!isElectedGoverningBody(bodyName, bodyKind)) {
      bump(counts, 'non_governing_meetings');
      continue;
    }
    const meetingDate = parseSaneDate(
      pick(row, ['meeting_date', 'event_date', 'date']),
      minDate,
      maxDate,
    );
    if (meetingDate === null) {
      bump(counts, 'invalid_date_meetings');
      continue;
    }
    const sourceUrl =
      safeOfficialMeetingUrl(
        pick(row, ['source_url', 'meeting_url', 'minutes_url', 'agenda_url']),
      ) ?? null;
    meetingsById.set(meetingId, {
      meetingId,
      governmentId,
      bodyName,
      bodyKind,
      meetingDate,
      platform: parsePlatform(pick(row, ['platform', 'source_platform', 'source'])),
      sourceUrl,
    });
  }

  // 2. Index agenda items belonging to elected governing bodies.
  const itemsById = new Map<string, ItemInfo>();
  for (const row of input.agendaItems) {
    const rawItemId = pick(row, ['agenda_item_id', 'item_id', 'id']);
    if (rawItemId === '') continue;
    const meetingId = pick(row, ['meeting_id', 'event_id']);
    const meeting = meetingId !== '' ? meetingsById.get(meetingId) : undefined;
    const governmentId =
      pick(row, ['government_id', 'census_id_pid6', 'pid6']) || meeting?.governmentId || '';
    if (governmentId === '') continue;

    const bodyName = pick(row, ['body_name', 'body', 'governing_body']) || meeting?.bodyName || '';
    const bodyKind = pick(row, ['body_kind', 'body_type']) || meeting?.bodyKind || '';
    if (!isElectedGoverningBody(bodyName, bodyKind)) {
      bump(counts, 'non_governing_items');
      continue;
    }

    const voteDate =
      parseSaneDate(
        pick(row, ['meeting_date', 'vote_date', 'event_date', 'date']),
        minDate,
        maxDate,
      ) ??
      meeting?.meetingDate ??
      null;
    if (voteDate === null) {
      bump(counts, 'invalid_date_items');
      continue;
    }

    const platform =
      pick(row, ['platform', 'source_platform', 'source']) !== ''
        ? parsePlatform(pick(row, ['platform', 'source_platform', 'source']))
        : (meeting?.platform ?? 'legistar');

    const title = pick(row, ['title', 'item_title', 'matter_title']);
    const motion = pick(row, ['motion_text', 'motion', 'action_name', 'action']);
    const outcome = pick(row, ['outcome', 'result', 'result_text']);
    const passed = parsePassedFlag(pick(row, ['passed', 'passed_flag']), outcome);
    const sourceUrl =
      safeOfficialMeetingUrl(pick(row, ['source_url', 'item_url', 'meeting_url'])) ??
      meeting?.sourceUrl ??
      null;

    itemsById.set(rawItemId, {
      rawItemId,
      meetingId,
      governmentId,
      bodyName,
      bodyKind,
      voteDate,
      platform,
      agendaNumber: pick(row, ['agenda_number', 'item_number', 'file_number']),
      matterId: pick(row, ['matter_id', 'matter_file', 'file_number']),
      title,
      motion,
      outcome,
      passed,
      sourceUrl,
    });
  }

  // 3. Group member vote rows by agenda_item_id and motion_seq, strictly excluding non-governing bodies.
  const votesByItem = new Map<string, Map<string, RawVote[]>>();
  for (const row of input.agendaItemVotes) {
    const rawItemId = pick(row, ['agenda_item_id', 'item_id']);
    if (rawItemId === '') continue;
    const item = itemsById.get(rawItemId);
    if (item === undefined) {
      bump(counts, 'skipped_votes_no_governing_item');
      continue;
    }
    const rowBody = pick(row, ['body_name', 'body', 'governing_body']);
    const rowBodyKind = pick(row, ['body_kind', 'body_type']);
    if (rowBody !== '' && !isElectedGoverningBody(rowBody, rowBodyKind)) {
      bump(counts, 'non_governing_votes');
      continue;
    }
    const personName = pick(row, [
      'voter_name',
      'official_name',
      'person_name',
      'member_name',
      'name',
    ]);
    if (personName === '') continue;
    const value = pick(row, ['vote', 'vote_value', 'value']);
    const personId = pick(row, ['official_id', 'person_id', 'voter_id']) || null;
    const motionSeq = pick(row, ['motion_seq', 'motion_sequence']);
    const motionText = pick(row, ['motion_text', 'motion', 'action_name', 'action']);
    const outcome = pick(row, ['outcome', 'result', 'result_text']);
    const passedRaw = pick(row, ['passed', 'passed_flag']);
    let byMotion = votesByItem.get(rawItemId);
    if (byMotion === undefined) {
      byMotion = new Map<string, RawVote[]>();
      votesByItem.set(rawItemId, byMotion);
    }
    const list = byMotion.get(motionSeq) ?? [];
    list.push({ personId, personName, value, motionText, outcome, passedRaw });
    byMotion.set(motionSeq, list);
  }

  // 4a. Prepare valid candidate roll calls and detect consent-agenda duplicates across items of
  //     the same meeting with the same consent motion text and identical voter choices.
  const sortedItems = [...itemsById.values()].sort(
    (a, b) =>
      byteOrder(a.governmentId, b.governmentId) ||
      byteOrder(a.voteDate, b.voteDate) ||
      byteOrder(a.rawItemId, b.rawItemId),
  );

  const prepared: PreparedRollCall[] = [];
  const consentGroupCounts = new Map<string, number>();

  for (const item of sortedItems) {
    const byMotion = votesByItem.get(item.rawItemId);
    if (byMotion === undefined || byMotion.size === 0) {
      bump(counts, 'voice_vote');
      continue;
    }

    const motionEntries = [...byMotion.entries()].sort(([a], [b]) => compareMotionSeq(a, b));
    const hasMultipleMotions = motionEntries.length > 1;
    if (hasMultipleMotions) {
      bump(counts, 'multi_motion_items');
    }

    for (const [motionSeq, rawVotes] of motionEntries) {
      if (rawVotes.length === 0) continue;

      const options: MemberOption[] = [];
      let allKnown = true;
      for (const vote of rawVotes) {
        const option = odwVoteOption(vote.value);
        if (option === null) {
          allKnown = false;
          unknownValues.add(cutChars(vote.value.trim(), UNKNOWN_VALUE_MAX));
        } else {
          options.push(option);
        }
      }
      if (!allKnown) {
        bump(counts, 'vote_value_unknown');
        continue;
      }
      if (isAttendanceOnly(options)) {
        bump(counts, 'attendance_only');
        continue;
      }
      if (item.sourceUrl === null) {
        bump(counts, 'missing_official_meeting_url');
        continue;
      }

      const rowMotion = rawVotes.find((v) => v.motionText !== '')?.motionText ?? '';
      const rowOutcome = rawVotes.find((v) => v.outcome !== '')?.outcome ?? '';
      const rowPassedRaw = rawVotes.find((v) => v.passedRaw !== '')?.passedRaw ?? '';
      const effectiveMotion = rowMotion !== '' ? rowMotion : item.motion;
      const effectiveOutcome = rowOutcome !== '' ? rowOutcome : item.outcome;
      const effectivePassed =
        rowPassedRaw !== '' || rowOutcome !== ''
          ? parsePassedFlag(rowPassedRaw, effectiveOutcome)
          : item.passed;

      const consentKey =
        item.meetingId !== '' && CONSENT_WORD_RE.test(effectiveMotion)
          ? [
              item.governmentId,
              item.meetingId,
              effectiveMotion.replace(/\s+/gu, ' ').trim().toLowerCase(),
              voteSignature(rawVotes, options),
            ].join('\u0000')
          : null;
      if (consentKey !== null) {
        consentGroupCounts.set(consentKey, (consentGroupCounts.get(consentKey) ?? 0) + 1);
      }

      prepared.push({
        item,
        motionSeq,
        hasMultipleMotions,
        rawVotes,
        options,
        effectiveMotion,
        effectiveOutcome,
        effectivePassed,
        sourceUrl: item.sourceUrl,
        consentKey,
      });
    }
  }

  // 4b. Build canonical roll calls, measures, and source vote rows grouped per government,
  //     collapsing each duplicate consent-agenda group into one "Consent agenda" roll call.
  type GovBucket = {
    readonly clientSlug: string;
    readonly state: string | null;
    readonly bodyKey: string;
    readonly bodyName: string;
    readonly officialHosts: Set<string>;
    readonly rollCalls: RecordsRollCallRow[];
    readonly measuresByKey: Map<string, RecordsMeasureRow>;
    readonly sourceVotes: LocalSourceVoteRow[];
    readonly rollCallByItem: Map<string, { readonly key: string; readonly date: string }>;
  };
  const buckets = new Map<string, GovBucket>();
  const emittedConsentKeys = new Set<string>();

  for (const entry of prepared) {
    const {
      item,
      motionSeq,
      hasMultipleMotions,
      rawVotes,
      options,
      effectiveMotion,
      effectiveOutcome,
      effectivePassed,
      sourceUrl,
      consentKey,
    } = entry;

    const consentGroupSize = consentKey === null ? 0 : (consentGroupCounts.get(consentKey) ?? 0);
    const isCollapsedConsent = consentKey !== null && consentGroupSize >= 2;
    if (isCollapsedConsent) {
      if (emittedConsentKeys.has(consentKey)) {
        bump(counts, 'consent_agenda_duplicates_merged');
        continue;
      }
      emittedConsentKeys.add(consentKey);
      bump(counts, 'consent_agenda_collapsed');
    }

    const bodyCtx = input.bodies.get(item.governmentId);
    const gov = input.governments?.get(item.governmentId);
    const clientSlug = bodyCtx?.clientSlug ?? defaultOdwClientSlug(item.governmentId, gov);
    const bodyKey = localBodyKey(clientSlug);
    const state = deriveStateCode(bodyCtx, gov);
    const bodyName =
      bodyCtx?.bodyName ??
      (gov !== undefined ? `${gov.unitName} ${item.bodyName}`.trim() : item.bodyName || clientSlug);

    let bucket = buckets.get(item.governmentId);
    if (bucket === undefined) {
      bucket = {
        clientSlug,
        state,
        bodyKey,
        bodyName: cutChars(bodyName, 200),
        officialHosts: new Set(),
        rollCalls: [],
        measuresByKey: new Map(),
        sourceVotes: [],
        rollCallByItem: new Map(),
      };
      buckets.set(item.governmentId, bucket);
    }

    const rawRollId = isCollapsedConsent
      ? `consent:${item.meetingId}:${item.rawItemId}`
      : hasMultipleMotions
        ? `${item.rawItemId}:m${motionSeq === '' ? '0' : motionSeq}`
        : item.rawItemId;
    const numericItemId = digitsId(item.platform, rawRollId);
    const rollCallKey = localRollCallKey(clientSlug, numericItemId);
    if (bucket.rollCallByItem.has(numericItemId)) {
      bump(counts, 'duplicate_item');
      continue;
    }

    const countOpt = (wanted: readonly MemberOption[]) =>
      options.filter((opt) => wanted.includes(opt)).length;
    const yesCount = countOpt(['yes']);
    const noCount = countOpt(['no']);
    const presentCount = countOpt(['present', 'abstain']);
    const notVotingCount = countOpt(['absent', 'excused', 'not_voting']);

    // Consent agenda collapsed vote: named "Consent agenda" with item count in the measure title.
    // Legistar rows without motion text: show title and action (`<title> — <outcome>`).
    let rawActionLabel: string;
    if (isCollapsedConsent) {
      rawActionLabel = 'Consent agenda';
    } else if (effectiveMotion !== '') {
      rawActionLabel = effectiveMotion;
    } else if (item.title !== '' && effectiveOutcome !== '') {
      rawActionLabel = `${item.title} — ${effectiveOutcome}`;
    } else if (item.title !== '') {
      rawActionLabel = item.title;
    } else if (effectiveOutcome !== '') {
      rawActionLabel = effectiveOutcome;
    } else {
      rawActionLabel = 'Recorded vote';
    }
    const actionLabel = safeMotionText(rawActionLabel, 'Recorded vote');

    const measureNumericId =
      !isCollapsedConsent && item.matterId !== ''
        ? digitsId(item.platform, item.matterId)
        : numericItemId;
    const measureKey = localMeasureKey(clientSlug, measureNumericId);

    const rawMeasureTitle = isCollapsedConsent
      ? `Consent agenda (${String(consentGroupSize)} items)`
      : item.title !== ''
        ? item.title
        : actionLabel;
    const measureTitle = cutAtSpace(
      safeMotionText(rawMeasureTitle, 'Local council measure'),
      TITLE_MAX,
    ).text;

    const kind =
      effectivePassed !== null && (effectiveMotion !== '' || effectiveOutcome !== '')
        ? 'passage'
        : 'unknown';

    const rollCall = RecordsRollCallRowSchema.parse({
      source_key: rollCallKey,
      body_key: bodyKey,
      session: item.voteDate.slice(0, 4),
      roll_number: cutChars(
        isCollapsedConsent
          ? `consent-${item.meetingId}`
          : item.agendaNumber !== ''
            ? hasMultipleMotions && motionSeq !== ''
              ? `${item.agendaNumber}-m${motionSeq}`
              : item.agendaNumber
            : numericItemId,
        ROLL_NUMBER_MAX,
      ),
      vote_date: item.voteDate,
      motion_text: cutChars(actionLabel, MOTION_MAX),
      question: cutChars(actionLabel, QUESTION_MAX),
      procedure: [],
      measure_key: measureKey,
      measure_type: 'local_matter',
      measure_title: measureTitle,
      yes_count: yesCount,
      no_count: noCount,
      present_count: presentCount,
      not_voting_count: notVotingCount,
      party_tallies: null,
      tally_only: false,
      result: cutChars(effectiveOutcome !== '' ? effectiveOutcome : actionLabel, RESULT_MAX),
      passed: effectivePassed,
      source_url: sourceUrl,
      cross_check: item.platform,
      checked_at: input.checkedAt,
      kind,
      yes_relation: yesRelationOf(kind),
      fast_track_statute: null,
      rule_id: null,
      contest: contestOf(yesCount, noCount),
      version_key: null,
      not_counted_reason: null,
    });

    bucket.rollCalls.push(rollCall);
    bucket.rollCallByItem.set(numericItemId, { key: rollCallKey, date: item.voteDate });
    bucket.officialHosts.add(new URL(sourceUrl).hostname.toLowerCase());

    if (!bucket.measuresByKey.has(measureKey) && bucket.state !== null) {
      const identifier = cutChars(
        isCollapsedConsent
          ? `Consent ${item.voteDate}`
          : item.matterId !== ''
            ? item.matterId
            : item.agendaNumber !== ''
              ? item.agendaNumber
              : numericItemId,
        IDENTIFIER_MAX,
      );
      bucket.measuresByKey.set(
        measureKey,
        RecordsMeasureRowSchema.parse({
          source_key: measureKey,
          scope: bucket.state,
          body_key: bodyKey,
          session: item.voteDate.slice(0, 4),
          identifier,
          measure_type: 'local_matter',
          title: measureTitle,
          source_url: sourceUrl,
          policy_area: null,
          subjects: [],
          summary_source: null,
          summary_sha256: null,
          checked_at: input.checkedAt,
        }),
      );
    }

    for (const vote of rawVotes) {
      bucket.sourceVotes.push(
        LocalSourceVoteRowSchema.parse({
          client: clientSlug,
          item_id: numericItemId,
          person_id: vote.personId === null ? null : cutChars(vote.personId, 40),
          person_name: cutChars(vote.personName, 200),
          value: cutChars(normalizedVoteValue(vote.value), 80),
        }),
      );
    }
  }

  // 5. Link member votes per government using strict full-first-name + unique-surname matching.
  const allRollCalls: RecordsRollCallRow[] = [];
  const allMeasures: RecordsMeasureRow[] = [];
  const allMemberVotes: MemberVoteRow[] = [];
  const allService: RecordsMemberServiceRow[] = [];
  const allSourceVotes: LocalSourceVoteRow[] = [];
  const byGovernment = new Map<string, OdwGovernmentVotesOutput>();

  for (const [governmentId, bucket] of [...buckets.entries()].sort((a, b) =>
    byteOrder(a[0], b[0]),
  )) {
    const bodyCtx = input.bodies.get(governmentId);
    const linked = linkLocalVotes({
      bodyKey: bucket.bodyKey,
      votes: bucket.sourceVotes,
      rollCallKeyOf: (itemId) => bucket.rollCallByItem.get(itemId)?.key ?? null,
      aliases: bodyCtx?.aliases ?? null,
      allowed: bodyCtx?.allowed ?? new Set<string>(),
      holders: bodyCtx?.holders ?? [],
      voteDateOf: (itemId) => bucket.rollCallByItem.get(itemId)?.date ?? null,
      today: input.today,
      matchMode: 'strict_full_first_name',
    });

    const rollCallDateByKey = new Map(bucket.rollCalls.map((rc) => [rc.source_key, rc.vote_date]));
    const spans = new Map<string, { first: string; last: string }>();
    for (const vote of linked.memberVotes) {
      const date = rollCallDateByKey.get(vote.roll_call_key);
      if (date === undefined) continue;
      const had = spans.get(vote.person_key);
      if (had === undefined) {
        spans.set(vote.person_key, { first: date, last: date });
      } else {
        if (date < had.first) had.first = date;
        if (date > had.last) had.last = date;
      }
    }
    const service = [...spans.entries()]
      .map(([personKey, span]) =>
        RecordsMemberServiceRowSchema.parse({
          body_key: bucket.bodyKey,
          person_key: personKey,
          first_day: span.first,
          last_day: span.last,
          basis: 'linked_roll_calls',
        }),
      )
      .sort((a, b) => byteOrder(a.person_key, b.person_key));

    const sortedRollCalls = [...bucket.rollCalls].sort((a, b) =>
      byteOrder(a.source_key, b.source_key),
    );
    const sortedMeasures = [...bucket.measuresByKey.values()].sort((a, b) =>
      byteOrder(a.source_key, b.source_key),
    );
    const officialHosts = [...bucket.officialHosts].sort(byteOrder);

    byGovernment.set(governmentId, {
      governmentId,
      state: bucket.state,
      bodyKey: bucket.bodyKey,
      bodyName: bucket.bodyName,
      officialHosts,
      rollCalls: sortedRollCalls,
      measures: sortedMeasures,
      memberVotes: linked.memberVotes,
      service,
      sourceVotes: bucket.sourceVotes,
      linkedNames: linked.linkedNames,
      counts: linked.counts,
    });

    appendAll(allRollCalls, sortedRollCalls);
    appendAll(allMeasures, sortedMeasures);
    appendAll(allMemberVotes, linked.memberVotes);
    appendAll(allService, service);
    appendAll(allSourceVotes, bucket.sourceVotes);
    for (const [key, val] of Object.entries(linked.counts)) {
      bump(counts, key, val);
    }
  }

  bump(counts, 'governments_with_votes', byGovernment.size);
  bump(counts, 'roll_calls', allRollCalls.length);
  bump(counts, 'measures', allMeasures.length);
  bump(counts, 'source_votes', allSourceVotes.length);

  return {
    rollCalls: allRollCalls.sort((a, b) => byteOrder(a.source_key, b.source_key)),
    measures: allMeasures.sort((a, b) => byteOrder(a.source_key, b.source_key)),
    memberVotes: allMemberVotes.sort((a, b) => byteOrder(a.source_key, b.source_key)),
    service: allService.sort(
      (a, b) => byteOrder(a.body_key, b.body_key) || byteOrder(a.person_key, b.person_key),
    ),
    sourceVotes: allSourceVotes,
    byGovernment,
    counts,
    unknownValues: [...unknownValues].sort(byteOrder).slice(0, UNKNOWN_VALUES_MAX),
    licenseSpdx: ODW_LICENSE_SPDX,
    attribution: ODW_ATTRIBUTION,
  };
}

// --- network pack reader gated on content_sha256 ---

export type ReadOdwVotesOptions = {
  readonly previousState?: OdwVotesPackState | null;
  readonly bodies: ReadonlyMap<string, OdwBodyLinkContext>;
  readonly governments?: ReadonlyMap<string, OdwGovernment>;
  readonly manifestUrl?: string;
  readonly packBaseUrl?: string;
  readonly minDate?: string;
  readonly maxDate?: string;
};

export type OdwVotesReadResult =
  | {
      readonly kind: 'unchanged';
      readonly state: OdwVotesPackState;
      readonly buildDate: string;
      readonly licenseSpdx: typeof ODW_LICENSE_SPDX;
      readonly attribution: typeof ODW_ATTRIBUTION;
    }
  | {
      readonly kind: 'ok';
      readonly state: OdwVotesPackState;
      readonly buildDate: string;
      readonly result: BuildOdwVotesResult;
      readonly licenseSpdx: typeof ODW_LICENSE_SPDX;
      readonly attribution: typeof ODW_ATTRIBUTION;
    }
  | {
      readonly kind: 'refused' | 'deferred' | 'fetch_error' | 'format';
      readonly url: string;
      readonly state: OdwVotesPackState;
      readonly licenseSpdx: typeof ODW_LICENSE_SPDX;
      readonly attribution: typeof ODW_ATTRIBUTION;
    };

/**
 * Reads the Open Data Works pack index and downloads `odw-meetings-csv.zip` (and `odw-directory-csv.zip`
 * when `governments` is not provided) ONLY when `content_sha256` changes.
 */
export async function readOpenDataWorksVotes(
  ctx: RunContext,
  opts: ReadOdwVotesOptions,
): Promise<OdwVotesReadResult> {
  const manifestUrl = opts.manifestUrl ?? ODW_MANIFEST_URL;
  const packBaseUrl = opts.packBaseUrl ?? ODW_PACK_BASE_URL;
  const previousState: OdwVotesPackState = opts.previousState ?? {
    meetingsContentSha256: null,
    directoryContentSha256: null,
    lastBuildDate: null,
  };

  const manifestRes = await streamOdwBytes(ctx, manifestUrl, MAX_MANIFEST_BYTES, 'US');
  if (manifestRes.kind !== 'ok') {
    return {
      kind: manifestRes.kind,
      url: manifestUrl,
      state: previousState,
      licenseSpdx: ODW_LICENSE_SPDX,
      attribution: ODW_ATTRIBUTION,
    };
  }

  const manifest = parseOdwManifest(manifestRes.bytes);
  if (manifest === null) {
    return {
      kind: 'format',
      url: manifestUrl,
      state: previousState,
      licenseSpdx: ODW_LICENSE_SPDX,
      attribution: ODW_ATTRIBUTION,
    };
  }

  const meetingsPack = findOdwPack(manifest, 'meetings', 'csv');
  if (meetingsPack === null) {
    return {
      kind: 'format',
      url: manifestUrl,
      state: previousState,
      licenseSpdx: ODW_LICENSE_SPDX,
      attribution: ODW_ATTRIBUTION,
    };
  }

  if (previousState.meetingsContentSha256 === meetingsPack.content_sha256) {
    return {
      kind: 'unchanged',
      state: previousState,
      buildDate: manifest.build_date,
      licenseSpdx: ODW_LICENSE_SPDX,
      attribution: ODW_ATTRIBUTION,
    };
  }

  let governments = opts.governments;
  let nextDirSha = previousState.directoryContentSha256;
  if (governments === undefined) {
    const dirPack = findOdwPack(manifest, 'directory', 'csv');
    if (dirPack !== null) {
      const dirUrl = odwPackUrl(dirPack.name, packBaseUrl);
      const dirRes = await streamOdwBytes(ctx, dirUrl, MAX_MEETINGS_PACK_BYTES, 'US');
      if (dirRes.kind === 'ok') {
        const digest = createHash('sha256').update(dirRes.bytes).digest('hex');
        if (digest.toLowerCase() === dirPack.sha256.toLowerCase()) {
          try {
            const tables = await readOdwZipCsvTables(dirRes.bytes, ['odw-governments.csv']);
            governments = parseOdwGovernments(tables.get('odw-governments.csv') ?? []);
            nextDirSha = dirPack.content_sha256;
          } catch {
            // Directory enrichment is optional when body contexts supply client slugs.
          }
        }
      }
    }
  }

  const meetingsUrl = odwPackUrl(meetingsPack.name, packBaseUrl);
  const meetingsRes = await streamOdwBytes(ctx, meetingsUrl, MAX_MEETINGS_PACK_BYTES, 'US');
  if (meetingsRes.kind !== 'ok') {
    return {
      kind: meetingsRes.kind,
      url: meetingsUrl,
      state: previousState,
      licenseSpdx: ODW_LICENSE_SPDX,
      attribution: ODW_ATTRIBUTION,
    };
  }

  const meetingsDigest = createHash('sha256').update(meetingsRes.bytes).digest('hex');
  if (meetingsDigest.toLowerCase() !== meetingsPack.sha256.toLowerCase()) {
    return {
      kind: 'format',
      url: meetingsUrl,
      state: previousState,
      licenseSpdx: ODW_LICENSE_SPDX,
      attribution: ODW_ATTRIBUTION,
    };
  }

  let tables: ReadonlyMap<string, readonly Record<string, string>[]>;
  try {
    tables = await readOdwZipCsvTables(meetingsRes.bytes, [
      'odw-meetings.csv',
      'odw-agenda-items.csv',
      'odw-votes.csv',
      'odw-agenda-item-votes.csv',
    ]);
  } catch {
    return {
      kind: 'format',
      url: meetingsUrl,
      state: previousState,
      licenseSpdx: ODW_LICENSE_SPDX,
      attribution: ODW_ATTRIBUTION,
    };
  }

  const meetings = tables.get('odw-meetings.csv') ?? [];
  const agendaItems = tables.get('odw-agenda-items.csv') ?? [];
  const agendaItemVotes =
    tables.get('odw-votes.csv') ?? tables.get('odw-agenda-item-votes.csv') ?? [];

  const result = buildOdwLocalVotes({
    meetings,
    agendaItems,
    agendaItemVotes,
    ...(governments !== undefined ? { governments } : {}),
    bodies: opts.bodies,
    checkedAt: ctx.now.toISOString(),
    today: ctx.today,
    ...(opts.minDate !== undefined ? { minDate: opts.minDate } : {}),
    ...(opts.maxDate !== undefined ? { maxDate: opts.maxDate } : {}),
  });

  return {
    kind: 'ok',
    state: {
      meetingsContentSha256: meetingsPack.content_sha256,
      directoryContentSha256: nextDirSha,
      lastBuildDate: manifest.build_date,
    },
    buildDate: manifest.build_date,
    result,
    licenseSpdx: ODW_LICENSE_SPDX,
    attribution: ODW_ATTRIBUTION,
  };
}
