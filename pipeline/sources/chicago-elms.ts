// Direct local roll-call reader for Chicago City Council ELMS (`api.chicityclerkelms.chicago.gov`).
//
// Reads finalized and voted matters newest-first from `/matter` without broken OData date filters,
// fetches each matter's `/matter/{matterId}` detail payload (handling both plain JSON objects and
// double-JSON-encoded string bodies), and emits canonical `LocalItem`, `LocalVoteRow`, and
// `LocalMatterText` rows for City Council floor roll calls while excluding committee actions and
// stripping personal contact information.
import { looksPersonal } from '@citizenrun/shared';
import { z } from 'zod';
import type { RunContext } from '../lib/runner.ts';
import { digitsId, localOption } from './legistar-model.ts';
import type { LocalItem, LocalMatterText, LocalVoteRow } from './legistar-model.ts';
import { LocalSourceError, apiUrl, fetchLocalJson } from './legistar.ts';

export const SOURCE_IDS = ['chicago-elms'] as const;

export const CHICAGO_ELMS_HOST = 'api.chicityclerkelms.chicago.gov';
export const CHICAGO_ELMS_BASE = `https://${CHICAGO_ELMS_HOST}`;
export const CHICAGO_ELMS_CLIENT_SLUG = 'chicago-elms';
export const CHICAGO_ELMS_FIRST_DAY = '2018-01-01';

/** Default and maximum page size for Chicago ELMS `/matter`. */
export const CHICAGO_ELMS_PAGE = 100;
/** Safety ceiling on `/matter` list pages read in one call. */
export const CHICAGO_ELMS_MAX_PAGES = 200;

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MATTER_ID_RE = /^[A-Za-z0-9_-]{1,80}$/;

/** Error thrown on invalid caller arguments before any network request is made. */
export class ChicagoElmsRequestError extends Error {
  override readonly name = 'ChicagoElmsRequestError';
}

export type ChicagoElmsMatterSummary = {
  readonly matterId: string;
  readonly recordNumber: string | null;
  readonly title: string | null;
  readonly status: string | null;
  readonly subStatus: string | null;
  readonly introductionDate: string | null;
  readonly finalActionDate: string | null;
};

function calendarDate(value: string, what: string): string {
  if (!DATE_RE.test(value)) {
    throw new ChicagoElmsRequestError(`${what} is a YYYY-MM-DD date`);
  }
  return value;
}

function cleanText(value: unknown, maxLen: number): string | null {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (typeof value !== 'string') return null;
  const cleaned = value.replace(/\s+/gu, ' ').trim().normalize('NFC');
  if (cleaned === '') return null;
  return cleaned.length > maxLen ? cleaned.slice(0, maxLen) : cleaned;
}

function parseIsoDate(value: unknown): string | null {
  const text = cleanText(value, 40);
  if (text === null) return null;
  const match = /^(\d{4}-\d{2}-\d{2})(?:$|T|\s)/u.exec(text);
  if (match === null) return null;
  const date = match[1] ?? '';
  const parsed = new Date(`${date}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date
    ? date
    : null;
}

/**
 * Unwraps a Chicago ELMS JSON reply: handles both parsed objects/arrays and double-JSON-encoded
 * string payloads safely.
 */
export function unwrapChicagoElmsJson(raw: unknown): unknown {
  if (typeof raw !== 'string') return raw;
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    throw new LocalSourceError(CHICAGO_ELMS_HOST, 200, 'invalid_shape');
  }
}

/**
 * Builds the `/matter` list URL ordered newest-first (`introductionDate desc`) with no date filter
 * (date filters on `/matter` return HTTP 400).
 */
export function chicagoElmsListUrl(opts: {
  readonly skip: number;
  readonly top?: number | undefined;
  readonly filter?: string | undefined;
}): string {
  if (!Number.isInteger(opts.skip) || opts.skip < 0) {
    throw new ChicagoElmsRequestError('skip must be a non-negative integer');
  }
  const top = Math.min(Math.max(1, opts.top ?? CHICAGO_ELMS_PAGE), CHICAGO_ELMS_PAGE);
  const filter = opts.filter ?? 'actions/any(a: a/votes/any())';
  return apiUrl(`${CHICAGO_ELMS_BASE}/matter`, {
    filter,
    sort: 'introductionDate desc',
    top: String(top),
    skip: String(opts.skip),
  });
}

/** Builds the `/matter/{matterId}` detail URL. */
export function chicagoElmsDetailUrl(matterId: string): string {
  if (!MATTER_ID_RE.test(matterId)) {
    throw new ChicagoElmsRequestError('invalid Chicago ELMS matter id');
  }
  return `${CHICAGO_ELMS_BASE}/matter/${encodeURIComponent(matterId)}`;
}

const PASSED_RE = /\b(?:pass(?:ed)?|adopted|approved|carried|concurred)\b/iu;
const FAILED_RE = /\b(?:fail(?:ed)?|defeated|rejected|denied|lost|not\s+passed)\b/iu;

function inferPassed(actionName: string | null, resultText: string | null): boolean | null {
  for (const text of [resultText, actionName]) {
    if (text === null) continue;
    if (FAILED_RE.test(text)) return false;
    if (PASSED_RE.test(text)) return true;
  }
  return null;
}

function normalizeElmsVote(raw: string): string | null {
  const key = raw.trim().replace(/\s+/gu, ' ').toLowerCase();
  if (key === '') return null;
  const map: Record<string, string> = {
    yea: 'Yea',
    yeas: 'Yea',
    aye: 'Yea',
    ayes: 'Yea',
    yes: 'Yea',
    y: 'Yea',
    nay: 'Nay',
    nays: 'Nay',
    no: 'Nay',
    n: 'Nay',
    absent: 'Absent',
    'not voting': 'Not Voting',
    abstain: 'Abstain',
    abstained: 'Abstain',
    present: 'Present',
    excused: 'Excused',
    recused: 'Not Voting',
    'rule 14': 'Not Voting',
    'excused under rule 14': 'Not Voting',
  };
  if (Object.hasOwn(map, key)) return map[key] ?? null;
  return localOption(key) === null ? null : raw.trim();
}

const ListRowSchema = z.object({
  matterId: z.union([z.string().min(1), z.number().int()]).optional(),
  id: z.union([z.string().min(1), z.number().int()]).optional(),
  recordNumber: z.string().nullish(),
  title: z.string().nullish(),
  status: z.string().nullish(),
  subStatus: z.string().nullish(),
  introductionDate: z.string().nullish(),
  finalActionDate: z.string().nullish(),
});

/** Parses one `/matter` list response (object `{ data }`, `{ value }`, `{ items }`, array, or double-encoded string). */
export function parseChicagoElmsMatterList(raw: unknown): ChicagoElmsMatterSummary[] {
  const unwrapped = unwrapChicagoElmsJson(raw);
  const rawList = Array.isArray(unwrapped)
    ? unwrapped
    : typeof unwrapped === 'object' && unwrapped !== null
      ? ((unwrapped as Record<string, unknown>)['data'] ??
        (unwrapped as Record<string, unknown>)['value'] ??
        (unwrapped as Record<string, unknown>)['items'])
      : null;
  if (!Array.isArray(rawList)) {
    throw new LocalSourceError(CHICAGO_ELMS_HOST, 200, 'invalid_shape');
  }
  const out: ChicagoElmsMatterSummary[] = [];
  for (const row of rawList) {
    const parsed = ListRowSchema.safeParse(row);
    if (!parsed.success) continue;
    const idVal = parsed.data.matterId ?? parsed.data.id;
    if (idVal === undefined) continue;
    const matterId = String(idVal).trim();
    if (!MATTER_ID_RE.test(matterId)) continue;
    const rawTitle = cleanText(parsed.data.title, 2000);
    out.push({
      matterId,
      recordNumber: cleanText(parsed.data.recordNumber, 120),
      title: rawTitle !== null && !looksPersonal(rawTitle) ? rawTitle : null,
      status: cleanText(parsed.data.status, 80),
      subStatus: cleanText(parsed.data.subStatus, 120),
      introductionDate: parseIsoDate(parsed.data.introductionDate),
      finalActionDate: parseIsoDate(parsed.data.finalActionDate),
    });
  }
  return out;
}

const VoteSchema = z.object({
  personId: z.union([z.string(), z.number().int()]).nullish(),
  voterId: z.union([z.string(), z.number().int()]).nullish(),
  voterName: z.string().nullish(),
  personName: z.string().nullish(),
  fullName: z.string().nullish(),
  name: z.string().nullish(),
  vote: z.string().nullish(),
  voteValue: z.string().nullish(),
  voteType: z.string().nullish(),
  value: z.string().nullish(),
});

const ActionSchema = z.object({
  historyId: z.union([z.string(), z.number().int()]).nullish(),
  actionId: z.union([z.string(), z.number().int()]).nullish(),
  id: z.union([z.string(), z.number().int()]).nullish(),
  meetingId: z.union([z.string(), z.number().int()]).nullish(),
  actionDate: z.string().nullish(),
  date: z.string().nullish(),
  actionByName: z.string().nullish(),
  bodyName: z.string().nullish(),
  actionName: z.string().nullish(),
  action: z.string().nullish(),
  actionText: z.string().nullish(),
  result: z.string().nullish(),
  votes: z.array(z.unknown()).nullish(),
});

const DetailSchema = z.object({
  matterId: z.union([z.string(), z.number().int()]).optional(),
  id: z.union([z.string(), z.number().int()]).optional(),
  recordNumber: z.string().nullish(),
  title: z.string().nullish(),
  subStatus: z.string().nullish(),
  introductionDate: z.string().nullish(),
  finalActionDate: z.string().nullish(),
  lastPublicationDate: z.string().nullish(),
  actions: z.array(z.unknown()).nullish(),
});

const NON_COUNCIL_BODY_RE =
  /\b(?:committee\s+on|subcommittee|joint\s+committee|board\s+of\s+zoning|plan\s+commission)\b/iu;

/**
 * Parses a `/matter/{matterId}` response (plain object or double-JSON-encoded string) into
 * source-neutral `LocalItem`s, `LocalVoteRow`s, and `LocalMatterText`s. Keeps only City Council
 * floor actions with recorded member votes and drops personal contact fields.
 */
export function parseChicagoElmsMatterDetail(
  raw: unknown,
  fallbackMatterId?: string,
): {
  readonly items: LocalItem[];
  readonly votes: LocalVoteRow[];
  readonly texts: LocalMatterText[];
} {
  const unwrapped = unwrapChicagoElmsJson(raw);
  const parsed = DetailSchema.safeParse(unwrapped);
  if (!parsed.success) {
    throw new LocalSourceError(CHICAGO_ELMS_HOST, 200, 'invalid_shape');
  }
  const matterRawId = String(
    parsed.data.matterId ?? parsed.data.id ?? fallbackMatterId ?? '',
  ).trim();
  if (!MATTER_ID_RE.test(matterRawId)) {
    throw new LocalSourceError(CHICAGO_ELMS_HOST, 200, 'invalid_shape');
  }
  const recordNumber = cleanText(parsed.data.recordNumber, 120);
  const rawTitle = cleanText(parsed.data.title, 2000);
  const title = rawTitle !== null && !looksPersonal(rawTitle) ? rawTitle : null;
  const matterId = digitsId('chicago-elms', matterRawId);
  const detailUrl = chicagoElmsDetailUrl(matterRawId);

  const items: LocalItem[] = [];
  const votes: LocalVoteRow[] = [];
  const texts: LocalMatterText[] = [];

  const rawActions = parsed.data.actions ?? [];
  for (let idx = 0; idx < rawActions.length; idx += 1) {
    const actionParsed = ActionSchema.safeParse(rawActions[idx]);
    if (!actionParsed.success) continue;
    const action = actionParsed.data;
    const rawVotes = action.votes ?? [];
    if (rawVotes.length === 0) continue;

    const actionBody = cleanText(action.actionByName ?? action.bodyName, 160);
    if (actionBody !== null && NON_COUNCIL_BODY_RE.test(actionBody)) {
      continue;
    }

    const eventDate =
      parseIsoDate(action.actionDate ?? action.date) ??
      parseIsoDate(parsed.data.finalActionDate) ??
      parseIsoDate(parsed.data.introductionDate);
    if (eventDate === null) continue;

    const rawActionId = cleanText(action.historyId ?? action.actionId ?? action.id, 80);
    const itemId = digitsId('chicago-elms', rawActionId ?? `action:${matterRawId}:${String(idx)}`);
    const rawMeetingId = cleanText(action.meetingId, 80);
    const eventId =
      rawMeetingId !== null
        ? digitsId('chicago-elms', rawMeetingId)
        : digitsId('chicago-elms', `event:${eventDate}`);

    const rawActionName = cleanText(action.actionName ?? action.action ?? action.actionText, 500);
    const actionName =
      rawActionName !== null && !looksPersonal(rawActionName) ? rawActionName : null;
    const rawResult = cleanText(action.result ?? parsed.data.subStatus, 200);
    const resultText = rawResult !== null && !looksPersonal(rawResult) ? rawResult : null;

    const actionVotes: LocalVoteRow[] = [];
    const seenVoters = new Set<string>();
    for (const rawVote of rawVotes) {
      const voteParsed = VoteSchema.safeParse(rawVote);
      if (!voteParsed.success) continue;
      const v = voteParsed.data;
      const personName = cleanText(v.voterName ?? v.personName ?? v.fullName ?? v.name, 200);
      const rawVal = cleanText(v.vote ?? v.voteValue ?? v.voteType ?? v.value, 80);
      if (personName === null || rawVal === null || looksPersonal(personName)) continue;
      const normalized = normalizeElmsVote(rawVal);
      if (normalized === null) continue;
      const personId = cleanText(v.personId ?? v.voterId, 40);
      const dedupeKey = personId ?? personName.toLowerCase();
      if (seenVoters.has(dedupeKey)) continue;
      seenVoters.add(dedupeKey);
      actionVotes.push({
        itemId,
        personId,
        personName,
        value: normalized,
      });
    }

    if (actionVotes.length < 2) continue;

    items.push({
      itemId,
      eventId,
      eventDate,
      bodyId: null,
      actionName,
      passed: inferPassed(actionName, resultText),
      resultText,
      matterId,
      matterFile: recordNumber,
      matterTitle: title,
      matterVersion: null,
      agendaNumber: recordNumber,
      eventUrl: detailUrl,
      lastModified: cleanText(parsed.data.lastPublicationDate, 40),
    });
    votes.push(...actionVotes);
  }

  if (items.length > 0 && title !== null) {
    texts.push({
      matterId,
      version: null,
      text: title,
      sourceUrl: detailUrl,
    });
  }

  return { items, votes, texts };
}

/**
 * Reads Chicago City Council roll calls dated in `[from, before)` through the pipeline fetcher
 * (`api` class). Pages `/matter` newest-first without a date filter, fetches each candidate
 * matter's detail payload, and filters floor roll calls strictly to `[from, before)`.
 */
export async function chicagoElmsVoteRows(
  ctx: RunContext,
  q: {
    readonly from: string;
    readonly before: string | null;
    readonly pageSize?: number;
    readonly maxPages?: number;
    readonly maxMatters?: number;
  },
): Promise<{ items: LocalItem[]; votes: LocalVoteRow[]; texts: LocalMatterText[] }> {
  const from = calendarDate(q.from, 'from');
  const before = q.before === null ? null : calendarDate(q.before, 'before');
  const pageSize = Math.min(Math.max(1, q.pageSize ?? CHICAGO_ELMS_PAGE), CHICAGO_ELMS_PAGE);
  const maxPages = Math.min(
    Math.max(1, q.maxPages ?? CHICAGO_ELMS_MAX_PAGES),
    CHICAGO_ELMS_MAX_PAGES,
  );
  const maxMatters = q.maxMatters ?? maxPages * pageSize;

  const candidates: ChicagoElmsMatterSummary[] = [];
  const seen = new Set<string>();
  let previousFirstId: string | null = null;

  for (let page = 0; page < maxPages; page += 1) {
    const raw = await fetchLocalJson(
      ctx,
      chicagoElmsListUrl({ skip: page * pageSize, top: pageSize }),
    );
    const list = parseChicagoElmsMatterList(raw);
    const firstId = list[0]?.matterId ?? null;
    if (page > 0 && firstId !== null && firstId === previousFirstId) {
      throw new LocalSourceError(CHICAGO_ELMS_HOST, 200, 'paging_ignored');
    }
    previousFirstId = firstId;

    let anyInOrAfterWindow = false;
    for (const matter of list) {
      const latestKnown = matter.finalActionDate ?? matter.introductionDate;
      if (latestKnown === null || latestKnown >= from) {
        anyInOrAfterWindow = true;
      }
      if (latestKnown !== null && latestKnown < from) continue;
      if (
        before !== null &&
        matter.introductionDate !== null &&
        matter.introductionDate >= before
      ) {
        continue;
      }
      if (!seen.has(matter.matterId)) {
        seen.add(matter.matterId);
        candidates.push(matter);
        if (candidates.length >= maxMatters) break;
      }
    }

    if (list.length < pageSize || !anyInOrAfterWindow || candidates.length >= maxMatters) {
      break;
    }
  }

  const items: LocalItem[] = [];
  const votes: LocalVoteRow[] = [];
  const texts: LocalMatterText[] = [];
  const seenItems = new Set<string>();
  const seenTexts = new Set<string>();

  for (const matter of candidates) {
    const rawDetail = await fetchLocalJson(ctx, chicagoElmsDetailUrl(matter.matterId));
    const parsed = parseChicagoElmsMatterDetail(rawDetail, matter.matterId);
    const keptIds = new Set<string>();
    for (const item of parsed.items) {
      if (item.eventDate < from || (before !== null && item.eventDate >= before)) continue;
      if (seenItems.has(item.itemId)) continue;
      seenItems.add(item.itemId);
      keptIds.add(item.itemId);
      items.push(item);
    }
    if (keptIds.size === 0) continue;
    for (const vote of parsed.votes) {
      if (keptIds.has(vote.itemId)) votes.push(vote);
    }
    for (const text of parsed.texts) {
      if (!seenTexts.has(text.matterId)) {
        seenTexts.add(text.matterId);
        texts.push(text);
      }
    }
  }

  return { items, votes, texts };
}
