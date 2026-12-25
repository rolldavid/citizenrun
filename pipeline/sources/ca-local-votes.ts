// California county board of supervisors and city council roll-call vote datasets published on
// Hugging Face (`chrissoria/ca-county-boards` covering 50 counties 1998-2026 including Los Angeles
// County and San Francisco, and `chrissoria/ca-city-councils` covering Fresno, Long Beach, Oakland,
// Salinas, and San Diego 2000-2026).
//
// Reads dataset metadata (`lastModified`, commit `sha`) for cheap daily change detection and pages
// rows through the keyless Hugging Face Datasets Server JSON API (`datasets-server.huggingface.co`)
// or directly from pre-loaded row records. Preserves `read_from`, drops votes inferred from a tally
// count or unanimous outcome, excludes non-governing boards mixed into county/city files, strips
// personal contact information, preserves the last-good snapshot on failure, and emits canonical
// local-vote rows compatible with `pipeline/records/local.ts`.
import { createHash } from 'node:crypto';
import { SafeUrlSchema, looksPersonal } from '@citizenrun/shared';
import { z } from 'zod';
import type { RunContext } from '../lib/runner.ts';
import { LocalSourceItemRowSchema, LocalSourceVoteRowSchema } from '../records/rows.ts';
import type { LocalSourceItemRow, LocalSourceVoteRow } from '../records/rows.ts';
import { digitsId, localOption } from './legistar-model.ts';
import type { LocalItem, LocalMatterText, LocalVoteRow, MemberOption } from './legistar-model.ts';
import { LocalSourceError, apiUrl, fetchLocalJson } from './legistar.ts';

export const SOURCE_IDS = ['ca-county-boards-votes', 'ca-city-councils-votes'] as const;

export const CA_COUNTY_BOARDS_DATASET = 'chrissoria/ca-county-boards';
export const CA_CITY_COUNCILS_DATASET = 'chrissoria/ca-city-councils';

export const HF_API_HOST = 'huggingface.co';
export const HF_ROWS_HOST = 'datasets-server.huggingface.co';

/** Default rows per Hugging Face Datasets Server page (service ceiling is 100). */
export const HF_ROWS_PAGE_SIZE = 100;
/** Safety ceiling on pages per run so a misbehaving server cannot loop forever. */
export const HF_MAX_PAGES = 500;
/** Upper date bound to reject corrupt far-future meeting dates. */
const MAX_SANE_DATE = '2028-01-01';
const MIN_SANE_DATE = '1995-01-01';
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const DATASET_ID_RE = /^[a-zA-Z0-9._-]+\/[a-zA-Z0-9._-]+$/;

/** Error thrown when caller-supplied dataset parameters are invalid before any network call. */
export class CaVotesRequestError extends Error {
  override readonly name = 'CaVotesRequestError';
}

export type CaDatasetKind = 'county-boards' | 'city-councils';

export type CaDatasetMeta = {
  readonly dataset: string;
  readonly sha: string | null;
  readonly lastModified: string | null;
};

/** One parsed, validated California member-vote record with its `read_from` provenance retained. */
export type CaVoteRecord = {
  readonly jurisdiction: string;
  readonly bodyName: string;
  readonly meetingDate: string;
  readonly meetingId: string;
  readonly itemKey: string;
  readonly matterFile: string | null;
  readonly agendaNumber: string | null;
  readonly title: string | null;
  readonly motion: string | null;
  readonly resultText: string | null;
  readonly passed: boolean | null;
  readonly memberName: string;
  readonly memberId: string | null;
  readonly rawVote: string;
  readonly normalizedVote: string;
  readonly option: MemberOption;
  /** How the dataset obtained this vote (e.g. `county_system`, `legistar`, `minutes_roll_call`). */
  readonly readFrom: string;
  readonly sourceUrl: string | null;
};

export type CaVotesParseCounts = {
  rows: number;
  kept: number;
  droppedDerivedFromCount: number;
  droppedNonGoverningBody: number;
  droppedJurisdictionFilter: number;
  droppedDateOutOfWindow: number;
  droppedUnknownVote: number;
  droppedPersonalData: number;
  droppedInvalidRow: number;
};

export type CaVotesCursor = {
  readonly lastModified: string | null;
  readonly commitSha: string | null;
  readonly offset: number;
  readonly newestVoteDate: string | null;
};

export type CaVotesSnapshot = {
  readonly dataset: string;
  readonly items: readonly LocalItem[];
  readonly votes: readonly LocalVoteRow[];
  readonly texts: readonly LocalMatterText[];
  readonly records: readonly CaVoteRecord[];
  readonly sourceItems: readonly LocalSourceItemRow[];
  readonly sourceVotes: readonly LocalSourceVoteRow[];
  readonly contentSha256: string;
  readonly cursor: CaVotesCursor;
  readonly counts: CaVotesParseCounts;
};

export type CaVotesReadResult =
  | { readonly kind: 'ok'; readonly snapshot: CaVotesSnapshot; readonly pagesRead: number }
  | { readonly kind: 'unchanged'; readonly snapshot: CaVotesSnapshot }
  | {
      readonly kind: 'failed' | 'refused';
      readonly reason: string;
      readonly snapshot: CaVotesSnapshot;
    };

export type CaVotesReadOptions = {
  readonly kind: CaDatasetKind;
  readonly clientSlug: string;
  /** Optional dataset repo override; defaults to `CA_COUNTY_BOARDS_DATASET` or `CA_CITY_COUNCILS_DATASET`. */
  readonly dataset?: string;
  readonly config?: string;
  readonly split?: string;
  /** Optional county or city filter (case-insensitive substring or exact match, e.g. `Los Angeles`). */
  readonly jurisdiction?: string;
  /** Inclusive YYYY-MM-DD start date (default `1998-01-01` for counties, `2000-01-01` for cities). */
  readonly from?: string;
  /** Exclusive YYYY-MM-DD end date (default `2028-01-01`). */
  readonly before?: string;
  readonly pageSize?: number;
  readonly maxPages?: number;
};

export function emptyCaVotesCounts(): CaVotesParseCounts {
  return {
    rows: 0,
    kept: 0,
    droppedDerivedFromCount: 0,
    droppedNonGoverningBody: 0,
    droppedJurisdictionFilter: 0,
    droppedDateOutOfWindow: 0,
    droppedUnknownVote: 0,
    droppedPersonalData: 0,
    droppedInvalidRow: 0,
  };
}

export function emptyCaVotesSnapshot(dataset: string): CaVotesSnapshot {
  return {
    dataset,
    items: [],
    votes: [],
    texts: [],
    records: [],
    sourceItems: [],
    sourceVotes: [],
    contentSha256: createHash('sha256').update('').digest('hex'),
    cursor: { lastModified: null, commitSha: null, offset: 0, newestVoteDate: null },
    counts: emptyCaVotesCounts(),
  };
}

function checkDataset(dataset: string): string {
  if (!DATASET_ID_RE.test(dataset)) {
    throw new CaVotesRequestError('dataset must be in <owner>/<name> format');
  }
  return dataset;
}

function checkDate(date: string, label: string): string {
  if (!ISO_DATE_RE.test(date)) {
    throw new CaVotesRequestError(`${label} must be a YYYY-MM-DD date`);
  }
  return date;
}

/** URL for the Hugging Face dataset metadata endpoint (`lastModified`, `sha`). */
export function caDatasetMetaUrl(dataset: string): string {
  return `https://${HF_API_HOST}/api/datasets/${checkDataset(dataset)}`;
}

/** URL for one page of rows from the keyless Hugging Face Datasets Server. */
export function caDatasetRowsUrl(opts: {
  readonly dataset: string;
  readonly config?: string | undefined;
  readonly split?: string | undefined;
  readonly offset: number;
  readonly length?: number | undefined;
}): string {
  const length = Math.min(Math.max(1, opts.length ?? HF_ROWS_PAGE_SIZE), HF_ROWS_PAGE_SIZE);
  if (!Number.isInteger(opts.offset) || opts.offset < 0) {
    throw new CaVotesRequestError('offset must be a non-negative integer');
  }
  return apiUrl(`https://${HF_ROWS_HOST}/rows`, {
    dataset: checkDataset(opts.dataset),
    config: opts.config ?? 'default',
    split: opts.split ?? 'train',
    offset: String(opts.offset),
    length: String(length),
  });
}

// --- normalization & filtering rules ---

const DERIVED_READ_FROM_RE =
  /(?:^|[^a-z])(?:count|unanimous|inferred|derived|imputed|estimated|tally|assumed|reconstructed)(?:$|[^a-z])/i;

const NON_GOVERNING_BODY_RE =
  /\b(?:planning\s+(?:commission|board|committee)|zoning\s+(?:board|commission|administrator)|design\s+review|architectural\s+review|advisory\s+(?:board|commission|committee|council)|standing\s+committee|subcommittee|finance\s+committee|budget\s+committee|audit\s+committee|rules\s+committee|housing\s+(?:authority|commission)|parks?\s+(?:and\s+recreation\s+)?(?:commission|board)|library\s+(?:commission|board)|civil\s+service|retirement\s+board|pension\s+board|assessment\s+appeals|grand\s+jury|youth\s+commission|human\s+relations|ethics\s+commission|historic\s+preservation|airport\s+commission|port\s+commission|public\s+utilities\s+commission)\b/i;

const GOVERNING_BODY_RE =
  /\b(?:board\s+of\s+supervisors|supervisors|city\s+council|town\s+council|common\s+council|council\s+regular|regular\s+meeting|joint\s+meeting\s+of\s+the\s+(?:city\s+council|board\s+of\s+supervisors))\b/i;

const PASSED_RE = /\b(?:pass(?:ed)?|carried|adopted|approved)\b/i;
const FAILED_RE = /\b(?:fail(?:ed)?|defeated|denied|lost|rejected|not\s+passed)\b/i;

const VOTE_NORMALIZATION_MAP: Readonly<
  Record<string, { readonly label: string; readonly option: MemberOption }>
> = Object.freeze({
  yea: { label: 'Yea', option: 'yes' },
  yeas: { label: 'Yea', option: 'yes' },
  aye: { label: 'Yea', option: 'yes' },
  ayes: { label: 'Yea', option: 'yes' },
  yes: { label: 'Yea', option: 'yes' },
  y: { label: 'Yea', option: 'yes' },
  'in favor': { label: 'Yea', option: 'yes' },
  affirmative: { label: 'Yea', option: 'yes' },
  approve: { label: 'Yea', option: 'yes' },
  for: { label: 'Yea', option: 'yes' },
  nay: { label: 'Nay', option: 'no' },
  nays: { label: 'Nay', option: 'no' },
  no: { label: 'Nay', option: 'no' },
  noes: { label: 'Nay', option: 'no' },
  n: { label: 'Nay', option: 'no' },
  opposed: { label: 'Nay', option: 'no' },
  against: { label: 'Nay', option: 'no' },
  negative: { label: 'Nay', option: 'no' },
  abstain: { label: 'Abstain', option: 'abstain' },
  abstained: { label: 'Abstain', option: 'abstain' },
  abstention: { label: 'Abstain', option: 'abstain' },
  abst: { label: 'Abstain', option: 'abstain' },
  absent: { label: 'Absent', option: 'absent' },
  'not present': { label: 'Absent', option: 'absent' },
  away: { label: 'Absent', option: 'absent' },
  'out of room': { label: 'Absent', option: 'absent' },
  'off dais': { label: 'Absent', option: 'absent' },
  excused: { label: 'Excused', option: 'excused' },
  'excused absence': { label: 'Excused', option: 'excused' },
  present: { label: 'Present', option: 'present' },
  recused: { label: 'Not Voting', option: 'not_voting' },
  recusal: { label: 'Not Voting', option: 'not_voting' },
  disqualified: { label: 'Not Voting', option: 'not_voting' },
  conflict: { label: 'Not Voting', option: 'not_voting' },
  'not voting': { label: 'Not Voting', option: 'not_voting' },
});

/**
 * Normalizes a California dataset vote string to a canonical label (`Yea`, `Nay`, `Abstain`,
 * `Absent`, `Excused`, `Present`, `Not Voting`) and `MemberOption`, or `null` when unknown.
 */
export function normalizeCaVoteValue(
  raw: string,
): { readonly label: string; readonly option: MemberOption } | null {
  const key = raw.trim().replace(/\s+/g, ' ').toLowerCase();
  if (key === '') return null;
  if (Object.hasOwn(VOTE_NORMALIZATION_MAP, key)) {
    return VOTE_NORMALIZATION_MAP[key] ?? null;
  }
  const fallback = localOption(key);
  if (fallback === null) return null;
  switch (fallback) {
    case 'yes':
      return { label: 'Yea', option: 'yes' };
    case 'no':
      return { label: 'Nay', option: 'no' };
    case 'abstain':
      return { label: 'Abstain', option: 'abstain' };
    case 'absent':
      return { label: 'Absent', option: 'absent' };
    case 'excused':
      return { label: 'Excused', option: 'excused' };
    case 'present':
      return { label: 'Present', option: 'present' };
    case 'not_voting':
      return { label: 'Not Voting', option: 'not_voting' };
  }
}

/** True when `read_from` indicates the vote was worked out from a count or unanimous outcome. */
export function isDerivedFromCount(readFrom: string): boolean {
  return DERIVED_READ_FROM_RE.test(readFrom);
}

/** True when the body name identifies a county board of supervisors or city council. */
export function isCaGoverningBody(bodyName: string | null, kind: CaDatasetKind): boolean {
  if (bodyName === null || bodyName.trim() === '') {
    // County board datasets without a body column represent the Board of Supervisors.
    return kind === 'county-boards';
  }
  const normalized = bodyName.trim().replace(/\s+/g, ' ');
  if (NON_GOVERNING_BODY_RE.test(normalized)) return false;
  return GOVERNING_BODY_RE.test(normalized);
}

function cleanTextField(value: unknown, maxLen: number): string | null {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (typeof value !== 'string') return null;
  const cleaned = value.replace(/\s+/gu, ' ').trim().normalize('NFC');
  if (cleaned === '') return null;
  return cleaned.length > maxLen ? cleaned.slice(0, maxLen) : cleaned;
}

function pickString(
  row: Readonly<Record<string, unknown>>,
  keys: readonly string[],
  maxLen: number,
): string | null {
  for (const key of keys) {
    const val = cleanTextField(row[key], maxLen);
    if (val !== null) return val;
  }
  return null;
}

function parseDateValue(raw: string | null): string | null {
  if (raw === null) return null;
  const iso = /^(\d{4}-\d{2}-\d{2})(?:$|T|\s)/.exec(raw);
  if (iso !== null) {
    const candidate = iso[1] ?? '';
    const parsed = new Date(`${candidate}T00:00:00.000Z`);
    if (!Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === candidate) {
      return candidate;
    }
    return null;
  }
  const slash = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(raw);
  if (slash !== null) {
    const candidate = `${slash[3] ?? ''}-${(slash[1] ?? '').padStart(2, '0')}-${(slash[2] ?? '').padStart(2, '0')}`;
    const parsed = new Date(`${candidate}T00:00:00.000Z`);
    if (!Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === candidate) {
      return candidate;
    }
  }
  return null;
}

function parsePassedFlag(rawPassed: unknown, resultText: string | null): boolean | null {
  if (typeof rawPassed === 'boolean') return rawPassed;
  if (typeof rawPassed === 'number') {
    if (rawPassed === 1) return true;
    if (rawPassed === 0) return false;
  }
  if (typeof rawPassed === 'string') {
    if (/^(?:true|1|passed|carried|adopted|approved)$/i.test(rawPassed.trim())) return true;
    if (/^(?:false|0|failed|defeated|denied|lost)$/i.test(rawPassed.trim())) return false;
  }
  if (resultText !== null) {
    if (FAILED_RE.test(resultText)) return false;
    if (PASSED_RE.test(resultText)) return true;
  }
  return null;
}

function safeHttpsUrl(raw: string | null): string | null {
  if (raw === null) return null;
  return SafeUrlSchema.safeParse(raw).success ? raw : null;
}

function jurisdictionMatches(actual: string, filter: string | undefined): boolean {
  if (filter === undefined || filter.trim() === '') return true;
  const normActual = actual
    .toLowerCase()
    .replace(/\b(?:county|city)\s+of\s+/g, '')
    .replace(/\s+(?:county|city)$/g, '')
    .trim();
  const normFilter = filter
    .toLowerCase()
    .replace(/\b(?:county|city)\s+of\s+/g, '')
    .replace(/\s+(?:county|city)$/g, '')
    .trim();
  return normActual === normFilter || normActual.includes(normFilter);
}

/**
 * Parses raw rows from `chrissoria/ca-county-boards` or `chrissoria/ca-city-councils` into
 * validated `CaVoteRecord` entries, `LocalItem`s, `LocalVoteRow`s, and `LocalMatterText`s.
 *
 * Enforces every checked quality gate:
 * - Retains `read_from` and excludes rows worked out from a count or unanimous outcome.
 * - Filters out non-governing bodies mixed into county/city files.
 * - Normalizes vote values and strips personal contact info.
 */
export function parseCaVoteRows(
  rows: readonly Readonly<Record<string, unknown>>[],
  opts: {
    readonly kind: CaDatasetKind;
    readonly jurisdiction?: string | undefined;
    readonly from?: string | undefined;
    readonly before?: string | undefined;
  },
  counts: CaVotesParseCounts = emptyCaVotesCounts(),
): {
  readonly records: CaVoteRecord[];
  readonly items: LocalItem[];
  readonly votes: LocalVoteRow[];
  readonly texts: LocalMatterText[];
} {
  const from = opts.from ?? (opts.kind === 'county-boards' ? '1998-01-01' : '2000-01-01');
  const before = opts.before ?? MAX_SANE_DATE;
  checkDate(from, 'from');
  checkDate(before, 'before');

  const records: CaVoteRecord[] = [];
  const itemMap = new Map<string, LocalItem>();
  const textMap = new Map<string, LocalMatterText>();
  const votes: LocalVoteRow[] = [];
  const seenVoterPerItem = new Set<string>();

  for (const row of rows) {
    counts.rows += 1;
    const readFrom =
      pickString(row, ['read_from', 'readFrom', 'vote_source', 'extraction_method'], 120) ??
      'direct_system';
    if (isDerivedFromCount(readFrom)) {
      counts.droppedDerivedFromCount += 1;
      continue;
    }

    const jurisdiction = pickString(
      row,
      opts.kind === 'county-boards'
        ? ['county', 'county_name', 'jurisdiction', 'place', 'government']
        : ['city', 'city_name', 'jurisdiction', 'place', 'government'],
      120,
    );
    if (jurisdiction === null) {
      counts.droppedInvalidRow += 1;
      continue;
    }
    if (!jurisdictionMatches(jurisdiction, opts.jurisdiction)) {
      counts.droppedJurisdictionFilter += 1;
      continue;
    }

    const bodyName =
      pickString(row, ['body', 'body_name', 'committee', 'chamber', 'meeting_body'], 200) ??
      (opts.kind === 'county-boards' ? 'Board of Supervisors' : 'City Council');
    if (!isCaGoverningBody(bodyName, opts.kind)) {
      counts.droppedNonGoverningBody += 1;
      continue;
    }

    const rawDate = pickString(
      row,
      ['meeting_date', 'vote_date', 'event_date', 'date', 'action_date'],
      40,
    );
    const meetingDate = parseDateValue(rawDate);
    if (
      meetingDate === null ||
      meetingDate < MIN_SANE_DATE ||
      meetingDate >= MAX_SANE_DATE ||
      meetingDate < from ||
      meetingDate >= before
    ) {
      counts.droppedDateOutOfWindow += 1;
      continue;
    }

    const memberName = pickString(
      row,
      ['member_name', 'voter_name', 'supervisor', 'councilmember', 'member', 'name', 'person_name'],
      200,
    );
    const rawVote = pickString(row, ['vote', 'vote_value', 'vote_cast', 'position', 'option'], 80);
    if (memberName === null || rawVote === null) {
      counts.droppedInvalidRow += 1;
      continue;
    }

    if (looksPersonal(memberName)) {
      counts.droppedPersonalData += 1;
      continue;
    }

    const normalized = normalizeCaVoteValue(rawVote);
    if (normalized === null) {
      counts.droppedUnknownVote += 1;
      continue;
    }

    const rawTitle = pickString(
      row,
      ['matter_title', 'item_title', 'agenda_title', 'title', 'subject', 'description'],
      2000,
    );
    const rawMotion = pickString(
      row,
      ['motion', 'action_name', 'action', 'motion_text', 'vote_action'],
      500,
    );
    const title = rawTitle !== null && !looksPersonal(rawTitle) ? rawTitle : null;
    const motion = rawMotion !== null && !looksPersonal(rawMotion) ? rawMotion : null;

    const matterFile = pickString(
      row,
      ['matter_file', 'file_number', 'bill_number', 'ordinance_number', 'resolution_number'],
      120,
    );
    const agendaNumber = pickString(row, ['agenda_number', 'item_number', 'item_no'], 80);
    const rawItemId = pickString(
      row,
      ['item_id', 'roll_call_id', 'vote_event_id', 'agenda_item_id', 'motion_id'],
      160,
    );
    const rawMeetingId = pickString(row, ['meeting_id', 'event_id'], 120);
    const resultText = pickString(row, ['result', 'result_text', 'outcome'], 200);
    const passed = parsePassedFlag(row['passed'], resultText);
    const memberId = pickString(row, ['member_id', 'person_id', 'voter_id'], 40);
    const sourceUrl = safeHttpsUrl(
      pickString(row, ['source_url', 'event_url', 'minutes_url', 'agenda_url', 'url'], 500),
    );

    const stableItemKey =
      rawItemId ??
      `${jurisdiction.toLowerCase()}|${meetingDate}|${matterFile ?? agendaNumber ?? title ?? motion ?? 'item'}`;
    const itemId = digitsId('socrata', `ca:${opts.kind}:${stableItemKey}`);
    const eventId =
      rawMeetingId !== null
        ? digitsId('socrata', `ca:${opts.kind}:event:${jurisdiction.toLowerCase()}:${rawMeetingId}`)
        : digitsId('socrata', `ca:${opts.kind}:event:${jurisdiction.toLowerCase()}:${meetingDate}`);
    const matterId =
      matterFile !== null
        ? digitsId('socrata', `ca:${opts.kind}:matter:${jurisdiction.toLowerCase()}:${matterFile}`)
        : itemId;

    const dedupeKey = `${itemId}|${memberId ?? memberName.toLowerCase()}`;
    if (seenVoterPerItem.has(dedupeKey)) {
      continue;
    }
    seenVoterPerItem.add(dedupeKey);

    if (!itemMap.has(itemId)) {
      itemMap.set(itemId, {
        itemId,
        eventId,
        eventDate: meetingDate,
        bodyId: digitsId(
          'socrata',
          `ca:body:${jurisdiction.toLowerCase()}:${bodyName.toLowerCase()}`,
        ),
        actionName: motion ?? resultText ?? 'Roll Call Vote',
        passed,
        resultText,
        matterId,
        matterFile,
        matterTitle: title,
        matterVersion: null,
        agendaNumber,
        eventUrl: sourceUrl,
        lastModified: null,
      });
    }
    if (title !== null && sourceUrl !== null && !textMap.has(matterId)) {
      textMap.set(matterId, {
        matterId,
        version: null,
        text: title,
        sourceUrl,
      });
    }

    votes.push({
      itemId,
      personId: memberId,
      personName: memberName,
      value: normalized.label,
    });

    records.push({
      jurisdiction,
      bodyName,
      meetingDate,
      meetingId: eventId,
      itemKey: stableItemKey,
      matterFile,
      agendaNumber,
      title,
      motion,
      resultText,
      passed,
      memberName,
      memberId,
      rawVote,
      normalizedVote: normalized.label,
      option: normalized.option,
      readFrom,
      sourceUrl,
    });
    counts.kept += 1;
  }

  return {
    records,
    items: [...itemMap.values()],
    votes,
    texts: [...textMap.values()],
  };
}

const DatasetMetaSchema = z.object({
  id: z.string().optional(),
  sha: z.string().nullish(),
  lastModified: z.string().nullish(),
});

const RowsResponseSchema = z.object({
  rows: z.array(
    z.object({
      row_idx: z.number().int().nonnegative().optional(),
      row: z.record(z.string(), z.unknown()),
    }),
  ),
  num_rows_total: z.number().int().nonnegative().optional(),
});

/** Fetches Hugging Face dataset metadata (`lastModified`, commit `sha`) for cheap change gating. */
export async function fetchCaDatasetMeta(ctx: RunContext, dataset: string): Promise<CaDatasetMeta> {
  const json = await fetchLocalJson(ctx, caDatasetMetaUrl(dataset));
  const parsed = DatasetMetaSchema.safeParse(json);
  if (!parsed.success) {
    throw new LocalSourceError(HF_API_HOST, 200, 'invalid_shape');
  }
  return {
    dataset,
    sha: parsed.data.sha ?? null,
    lastModified: parsed.data.lastModified ?? null,
  };
}

function buildCanonicalSourceRows(
  clientSlug: string,
  items: readonly LocalItem[],
  votes: readonly LocalVoteRow[],
  fetchedAt: string,
): { sourceItems: LocalSourceItemRow[]; sourceVotes: LocalSourceVoteRow[] } {
  const sourceItems = items.map((item) =>
    LocalSourceItemRowSchema.parse({
      client: clientSlug,
      source: 'socrata',
      item_id: item.itemId,
      event_id: item.eventId,
      event_date: item.eventDate,
      body_id: item.bodyId,
      action_name: item.actionName,
      passed: item.passed,
      result_text: item.resultText,
      matter_id: item.matterId,
      matter_file: item.matterFile,
      matter_title: item.matterTitle,
      matter_version: item.matterVersion,
      agenda_number: item.agendaNumber,
      event_url: item.eventUrl,
      last_modified: item.lastModified,
      fetched_at: fetchedAt,
    }),
  );
  const sourceVotes = votes.map((vote) =>
    LocalSourceVoteRowSchema.parse({
      client: clientSlug,
      item_id: vote.itemId,
      person_id: vote.personId,
      person_name: vote.personName,
      value: vote.value,
    }),
  );
  return { sourceItems, sourceVotes };
}

/**
 * Reads California county board or city council votes with metadata change-hash gating
 * (`lastModified` + commit `sha`), keyless cursor pagination, `read_from` derived-vote exclusion,
 * and last-good preservation on failure or refusal.
 */
export async function readCaLocalVotes(
  ctx: RunContext,
  opts: CaVotesReadOptions,
  previous?: CaVotesSnapshot,
): Promise<CaVotesReadResult> {
  const dataset =
    opts.dataset ??
    (opts.kind === 'county-boards' ? CA_COUNTY_BOARDS_DATASET : CA_CITY_COUNCILS_DATASET);
  checkDataset(dataset);
  const prior = previous ?? emptyCaVotesSnapshot(dataset);

  let meta: CaDatasetMeta;
  try {
    meta = await fetchCaDatasetMeta(ctx, dataset);
  } catch (error) {
    if (error instanceof LocalSourceError) {
      const refused =
        error.status === 403 || error.reason === 'challenge' || error.reason === 'blocked_host';
      return { kind: refused ? 'refused' : 'failed', reason: error.reason, snapshot: prior };
    }
    throw error;
  }

  // Short-circuit when neither lastModified nor commit sha has moved since the previous read.
  const sameModified =
    meta.lastModified !== null &&
    prior.cursor.lastModified !== null &&
    meta.lastModified === prior.cursor.lastModified;
  const sameSha =
    meta.sha !== null && prior.cursor.commitSha !== null && meta.sha === prior.cursor.commitSha;
  if ((sameModified || sameSha) && prior.votes.length > 0) {
    return { kind: 'unchanged', snapshot: prior };
  }

  const pageSize = Math.min(Math.max(1, opts.pageSize ?? HF_ROWS_PAGE_SIZE), HF_ROWS_PAGE_SIZE);
  const maxPages = Math.min(Math.max(1, opts.maxPages ?? HF_MAX_PAGES), HF_MAX_PAGES);
  const rawRows: Readonly<Record<string, unknown>>[] = [];
  let previousFirst: string | null = null;
  let pagesRead = 0;
  let offset =
    prior.cursor.commitSha !== null && meta.sha === prior.cursor.commitSha
      ? prior.cursor.offset
      : 0;

  for (let page = 0; page < maxPages; page += 1) {
    const url = caDatasetRowsUrl({
      dataset,
      config: opts.config,
      split: opts.split,
      offset,
      length: pageSize,
    });
    let json: unknown;
    try {
      json = await fetchLocalJson(ctx, url);
    } catch (error) {
      if (error instanceof LocalSourceError) {
        const refused =
          error.status === 403 || error.reason === 'challenge' || error.reason === 'blocked_host';
        return { kind: refused ? 'refused' : 'failed', reason: error.reason, snapshot: prior };
      }
      throw error;
    }

    const parsed = RowsResponseSchema.safeParse(json);
    if (!parsed.success) {
      return { kind: 'failed', reason: 'invalid_shape', snapshot: prior };
    }

    const pageRows = parsed.data.rows.map((entry) => entry.row);
    const firstKey = pageRows.length === 0 ? null : JSON.stringify(pageRows[0]);
    if (page > 0 && firstKey !== null && firstKey === previousFirst) {
      return { kind: 'failed', reason: 'paging_ignored', snapshot: prior };
    }
    previousFirst = firstKey;
    rawRows.push(...pageRows);
    pagesRead += 1;
    offset += pageRows.length;

    if (pageRows.length < pageSize) {
      break;
    }
  }

  const counts = emptyCaVotesCounts();
  const parsed = parseCaVoteRows(
    rawRows,
    {
      kind: opts.kind,
      jurisdiction: opts.jurisdiction,
      from: opts.from,
      before: opts.before,
    },
    counts,
  );

  const contentSha256 = createHash('sha256')
    .update(JSON.stringify({ items: parsed.items, votes: parsed.votes }))
    .digest('hex');

  if (contentSha256 === prior.contentSha256 && prior.votes.length > 0) {
    return {
      kind: 'unchanged',
      snapshot: {
        ...prior,
        cursor: {
          ...prior.cursor,
          lastModified: meta.lastModified ?? prior.cursor.lastModified,
          commitSha: meta.sha ?? prior.cursor.commitSha,
        },
      },
    };
  }

  const newestVoteDate =
    parsed.items
      .map((i) => i.eventDate)
      .sort()
      .at(-1) ?? prior.cursor.newestVoteDate;
  const { sourceItems, sourceVotes } = buildCanonicalSourceRows(
    opts.clientSlug,
    parsed.items,
    parsed.votes,
    ctx.now.toISOString(),
  );

  return {
    kind: 'ok',
    pagesRead,
    snapshot: {
      dataset,
      items: parsed.items,
      votes: parsed.votes,
      texts: parsed.texts,
      records: parsed.records,
      sourceItems,
      sourceVotes,
      contentSha256,
      cursor: {
        lastModified: meta.lastModified,
        commitSha: meta.sha,
        offset,
        newestVoteDate,
      },
      counts,
    },
  };
}

/** Convenience entry point for California County Boards of Supervisors (including LA County & SF). */
export async function readCaCountyBoardVotes(
  ctx: RunContext,
  opts: Omit<CaVotesReadOptions, 'kind'>,
  previous?: CaVotesSnapshot,
): Promise<CaVotesReadResult> {
  return readCaLocalVotes(ctx, { ...opts, kind: 'county-boards' }, previous);
}

/** Convenience entry point for California City Councils (2000-2026). */
export async function readCaCityCouncilVotes(
  ctx: RunContext,
  opts: Omit<CaVotesReadOptions, 'kind'>,
  previous?: CaVotesSnapshot,
): Promise<CaVotesReadResult> {
  return readCaLocalVotes(ctx, { ...opts, kind: 'city-councils' }, previous);
}
