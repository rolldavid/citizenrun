// Chicago City Clerk eLMS alderperson roll-call vote reader (`api.chicityclerkelms.chicago.gov`).
//
// Important API constraint: date filters on `/matter` return HTTP 400. This reader always pages
// `/matter` newest-first (`sort=introductionDate desc`) without a date filter, stopping as soon
// as a matter ID already stored in the cursor is reached, then fetches `/matter/{matterId}` to
// extract `actions[].votes[]` for each alderperson. Strips all personal contact fields, preserves
// the last-good snapshot on failure, and emits canonical local-vote rows compatible with
// `pipeline/records/local.ts`.
import { createHash } from 'node:crypto';
import { looksPersonal } from '@citizenrun/shared';
import { z } from 'zod';
import type { RunContext } from '../lib/runner.ts';
import { LocalSourceItemRowSchema, LocalSourceVoteRowSchema } from '../records/rows.ts';
import type { LocalSourceItemRow, LocalSourceVoteRow } from '../records/rows.ts';
import { digitsId, localOption } from './legistar-model.ts';
import type { LocalItem, LocalMatterText, LocalVoteRow } from './legistar-model.ts';
import { LocalSourceError, apiUrl, fetchLocalJson } from './legistar.ts';

export const SOURCE_IDS = ['chicago-clerk-votes'] as const;

export const CHICAGO_CLERK_HOST = 'api.chicityclerkelms.chicago.gov';
export const CHICAGO_CLERK_BASE = `https://${CHICAGO_CLERK_HOST}`;
export const CHICAGO_CLIENT_SLUG = 'chicago-clerk';

/** Default and maximum page size for Chicago eLMS `/matter`. */
export const CHICAGO_PAGE_SIZE = 100;
/** Safety ceiling on list pages read in a single run. */
export const CHICAGO_MAX_PAGES = 200;

const MATTER_ID_RE = /^[A-Za-z0-9_-]{1,80}$/;

/** Error thrown on invalid caller parameters before any HTTP request is issued. */
export class ChicagoClerkRequestError extends Error {
  override readonly name = 'ChicagoClerkRequestError';
}

export type ChicagoMatterSummary = {
  readonly matterId: string;
  readonly recordNumber: string | null;
  readonly title: string | null;
  readonly introductionDate: string | null;
  readonly routine: boolean;
  readonly keyLegislation: boolean;
  readonly matterCategory: string | null;
};

export type ChicagoClerkCursor = {
  readonly newestMatterId: string | null;
  readonly newestIntroductionDate: string | null;
  readonly knownMatterIds: readonly string[];
};

export type ChicagoClerkCounts = {
  listPages: number;
  mattersListed: number;
  mattersFetched: number;
  items: number;
  votes: number;
  droppedUnknownVote: number;
  droppedPersonalData: number;
  stoppedAtKnownMatter: boolean;
};

export type ChicagoClerkSnapshot = {
  readonly items: readonly LocalItem[];
  readonly votes: readonly LocalVoteRow[];
  readonly texts: readonly LocalMatterText[];
  readonly sourceItems: readonly LocalSourceItemRow[];
  readonly sourceVotes: readonly LocalSourceVoteRow[];
  readonly contentSha256: string;
  readonly cursor: ChicagoClerkCursor;
  readonly counts: ChicagoClerkCounts;
};

export type ChicagoClerkReadResult =
  | { readonly kind: 'ok'; readonly snapshot: ChicagoClerkSnapshot }
  | { readonly kind: 'unchanged'; readonly snapshot: ChicagoClerkSnapshot }
  | {
      readonly kind: 'failed' | 'refused';
      readonly reason: string;
      readonly snapshot: ChicagoClerkSnapshot;
    };

export type ChicagoClerkReadOptions = {
  readonly clientSlug?: string;
  /** When false (default), queries `routine eq 'NO'` first to prioritize substantive roll calls. */
  readonly includeRoutine?: boolean;
  readonly pageSize?: number;
  readonly maxPages?: number;
  readonly maxMatters?: number;
};

export function emptyChicagoCounts(): ChicagoClerkCounts {
  return {
    listPages: 0,
    mattersListed: 0,
    mattersFetched: 0,
    items: 0,
    votes: 0,
    droppedUnknownVote: 0,
    droppedPersonalData: 0,
    stoppedAtKnownMatter: false,
  };
}

export function emptyChicagoSnapshot(): ChicagoClerkSnapshot {
  return {
    items: [],
    votes: [],
    texts: [],
    sourceItems: [],
    sourceVotes: [],
    contentSha256: createHash('sha256').update('').digest('hex'),
    cursor: { newestMatterId: null, newestIntroductionDate: null, knownMatterIds: [] },
    counts: emptyChicagoCounts(),
  };
}

/**
 * Builds the `/matter` list URL ordered newest-first (`introductionDate desc`) with NO date
 * filter (date filters on the Chicago eLMS endpoint return HTTP 400).
 */
export function chicagoMatterListUrl(opts: {
  readonly skip: number;
  readonly top?: number | undefined;
  readonly includeRoutine?: boolean | undefined;
}): string {
  if (!Number.isInteger(opts.skip) || opts.skip < 0) {
    throw new ChicagoClerkRequestError('skip must be a non-negative integer');
  }
  const top = Math.min(Math.max(1, opts.top ?? CHICAGO_PAGE_SIZE), CHICAGO_PAGE_SIZE);
  const filter =
    opts.includeRoutine === true
      ? 'actions/any(a: a/votes/any())'
      : "actions/any(a: a/votes/any()) and routine eq 'NO'";
  return apiUrl(`${CHICAGO_CLERK_BASE}/matter`, {
    filter,
    sort: 'introductionDate desc',
    top: String(top),
    skip: String(opts.skip),
  });
}

/** Builds the `/matter/{matterId}` detail URL. */
export function chicagoMatterDetailUrl(matterId: string): string {
  if (!MATTER_ID_RE.test(matterId)) {
    throw new ChicagoClerkRequestError('invalid Chicago eLMS matter id');
  }
  return `${CHICAGO_CLERK_BASE}/matter/${encodeURIComponent(matterId)}`;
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
  const match = /^(\d{4}-\d{2}-\d{2})(?:$|T|\s)/.exec(text);
  if (match === null) return null;
  const date = match[1] ?? '';
  const parsed = new Date(`${date}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date
    ? date
    : null;
}

function yesNoFlag(value: unknown): boolean {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') return /^(?:yes|true|1|y)$/i.test(value.trim());
  return false;
}

const PASSED_RE = /\b(?:pass(?:ed)?|adopted|approved|carried|concurred)\b/i;
const FAILED_RE = /\b(?:fail(?:ed)?|defeated|rejected|denied|lost|not\s+passed)\b/i;

function inferPassed(actionName: string | null, resultText: string | null): boolean | null {
  for (const text of [resultText, actionName]) {
    if (text === null) continue;
    if (FAILED_RE.test(text)) return false;
    if (PASSED_RE.test(text)) return true;
  }
  return null;
}

function normalizeChicagoVote(raw: string): string | null {
  const key = raw.trim().replace(/\s+/g, ' ').toLowerCase();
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

const MatterListRowSchema = z.object({
  matterId: z.union([z.string().min(1), z.number().int()]).optional(),
  id: z.union([z.string().min(1), z.number().int()]).optional(),
  recordNumber: z.string().nullish(),
  title: z.string().nullish(),
  introductionDate: z.string().nullish(),
  routine: z.union([z.string(), z.boolean()]).nullish(),
  keyLegislation: z.union([z.string(), z.boolean()]).nullish(),
  matterCategory: z.string().nullish(),
});

/** Parses one `/matter` list response (supports `{ data: [...] }`, `{ value: [...] }`, or bare array). */
export function parseChicagoMatterList(json: unknown): ChicagoMatterSummary[] {
  const rawList = Array.isArray(json)
    ? json
    : typeof json === 'object' && json !== null
      ? ((json as Record<string, unknown>)['data'] ??
        (json as Record<string, unknown>)['value'] ??
        (json as Record<string, unknown>)['items'])
      : null;
  if (!Array.isArray(rawList)) {
    throw new LocalSourceError(CHICAGO_CLERK_HOST, 200, 'invalid_shape');
  }
  const out: ChicagoMatterSummary[] = [];
  for (const raw of rawList) {
    const parsed = MatterListRowSchema.safeParse(raw);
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
      introductionDate: parseIsoDate(parsed.data.introductionDate),
      routine: yesNoFlag(parsed.data.routine),
      keyLegislation: yesNoFlag(parsed.data.keyLegislation),
      matterCategory: cleanText(parsed.data.matterCategory, 120),
    });
  }
  return out;
}

const MatterVoteSchema = z.object({
  personId: z.union([z.string(), z.number().int()]).nullish(),
  voterId: z.union([z.string(), z.number().int()]).nullish(),
  personName: z.string().nullish(),
  voterName: z.string().nullish(),
  fullName: z.string().nullish(),
  name: z.string().nullish(),
  vote: z.string().nullish(),
  voteValue: z.string().nullish(),
  voteType: z.string().nullish(),
  value: z.string().nullish(),
});

const MatterActionSchema = z.object({
  actionId: z.union([z.string(), z.number().int()]).nullish(),
  id: z.union([z.string(), z.number().int()]).nullish(),
  actionDate: z.string().nullish(),
  date: z.string().nullish(),
  actionName: z.string().nullish(),
  actionText: z.string().nullish(),
  action: z.string().nullish(),
  result: z.string().nullish(),
  actionByName: z.string().nullish(),
  bodyName: z.string().nullish(),
  votes: z.array(z.unknown()).nullish(),
});

const MatterDetailSchema = z.object({
  matterId: z.union([z.string(), z.number().int()]).optional(),
  id: z.union([z.string(), z.number().int()]).optional(),
  recordNumber: z.string().nullish(),
  title: z.string().nullish(),
  introductionDate: z.string().nullish(),
  actions: z.array(z.unknown()).nullish(),
});

const NON_COUNCIL_BODY_RE =
  /\b(?:committee\s+on|subcommittee|joint\s+committee|board\s+of\s+zoning|plan\s+commission)\b/i;

/**
 * Parses a single `/matter/{matterId}` JSON payload into `LocalItem`s, `LocalVoteRow`s, and
 * `LocalMatterText`s. Only reads legislative vote fields — never contact fields (address/phone/email).
 */
export function parseChicagoMatterDetail(
  json: unknown,
  fallbackMatterId: string,
  counts: Pick<ChicagoClerkCounts, 'droppedUnknownVote' | 'droppedPersonalData'> = {
    droppedUnknownVote: 0,
    droppedPersonalData: 0,
  },
): {
  readonly items: LocalItem[];
  readonly votes: LocalVoteRow[];
  readonly texts: LocalMatterText[];
} {
  const parsed = MatterDetailSchema.safeParse(json);
  if (!parsed.success) {
    throw new LocalSourceError(CHICAGO_CLERK_HOST, 200, 'invalid_shape');
  }
  const matterRawId = String(parsed.data.matterId ?? parsed.data.id ?? fallbackMatterId).trim();
  const recordNumber = cleanText(parsed.data.recordNumber, 120);
  const rawTitle = cleanText(parsed.data.title, 2000);
  const title = rawTitle !== null && !looksPersonal(rawTitle) ? rawTitle : null;
  const matterId = digitsId('socrata', `chicago:matter:${matterRawId}`);
  const detailUrl = chicagoMatterDetailUrl(matterRawId);

  const items: LocalItem[] = [];
  const votes: LocalVoteRow[] = [];
  const texts: LocalMatterText[] = [];

  const rawActions = parsed.data.actions ?? [];
  for (let idx = 0; idx < rawActions.length; idx += 1) {
    const actionParsed = MatterActionSchema.safeParse(rawActions[idx]);
    if (!actionParsed.success) continue;
    const action = actionParsed.data;
    const rawVotes = action.votes ?? [];
    if (rawVotes.length === 0) continue;

    const actionBody = cleanText(action.actionByName ?? action.bodyName, 160);
    if (actionBody !== null && NON_COUNCIL_BODY_RE.test(actionBody)) {
      continue;
    }

    const eventDate =
      parseIsoDate(action.actionDate ?? action.date) ?? parseIsoDate(parsed.data.introductionDate);
    if (eventDate === null) continue;

    const rawActionId = String(action.actionId ?? action.id ?? `${matterRawId}:${String(idx)}`);
    const itemId = digitsId('socrata', `chicago:action:${matterRawId}:${rawActionId}`);
    const eventId = digitsId('socrata', `chicago:event:${eventDate}`);

    const rawActionName = cleanText(action.actionName ?? action.action ?? action.actionText, 500);
    const actionName =
      rawActionName !== null && !looksPersonal(rawActionName) ? rawActionName : 'Roll Call Vote';
    const rawResult = cleanText(action.result, 200);
    const resultText = rawResult !== null && !looksPersonal(rawResult) ? rawResult : null;

    const actionVotes: LocalVoteRow[] = [];
    const seenVoters = new Set<string>();
    for (const rawVote of rawVotes) {
      const voteParsed = MatterVoteSchema.safeParse(rawVote);
      if (!voteParsed.success) continue;
      const v = voteParsed.data;
      const personName = cleanText(v.personName ?? v.voterName ?? v.fullName ?? v.name, 200);
      const rawVal = cleanText(v.vote ?? v.voteValue ?? v.voteType ?? v.value, 80);
      if (personName === null || rawVal === null) continue;
      if (looksPersonal(personName)) {
        counts.droppedPersonalData += 1;
        continue;
      }
      const normalized = normalizeChicagoVote(rawVal);
      if (normalized === null) {
        counts.droppedUnknownVote += 1;
        continue;
      }
      const personId =
        v.personId !== null && v.personId !== undefined
          ? cleanText(String(v.personId), 40)
          : v.voterId !== null && v.voterId !== undefined
            ? cleanText(String(v.voterId), 40)
            : null;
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
      bodyId: digitsId('socrata', 'chicago:body:city-council'),
      actionName,
      passed: inferPassed(actionName, resultText),
      resultText,
      matterId,
      matterFile: recordNumber,
      matterTitle: title,
      matterVersion: null,
      agendaNumber: recordNumber,
      eventUrl: detailUrl,
      lastModified: null,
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

function toCanonicalRows(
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
 * Reads Chicago City Council alderperson votes by paging `/matter` newest-first (never sending
 * a broken date filter) until a known matter id in `previous.cursor.knownMatterIds` is reached,
 * then fetching each new matter's `/matter/{id}` vote rows. Preserves `previous` on any error.
 */
export async function readChicagoClerkVotes(
  ctx: RunContext,
  opts: ChicagoClerkReadOptions = {},
  previous: ChicagoClerkSnapshot = emptyChicagoSnapshot(),
): Promise<ChicagoClerkReadResult> {
  const clientSlug = opts.clientSlug ?? CHICAGO_CLIENT_SLUG;
  const pageSize = Math.min(Math.max(1, opts.pageSize ?? CHICAGO_PAGE_SIZE), CHICAGO_PAGE_SIZE);
  const maxPages = Math.min(Math.max(1, opts.maxPages ?? CHICAGO_MAX_PAGES), CHICAGO_MAX_PAGES);
  const maxMatters = opts.maxMatters ?? maxPages * pageSize;
  const knownIds = new Set(previous.cursor.knownMatterIds);
  const counts = emptyChicagoCounts();

  const newMatters: ChicagoMatterSummary[] = [];
  const seenInRun = new Set<string>();
  let previousFirstId: string | null = null;

  for (let page = 0; page < maxPages; page += 1) {
    const url = chicagoMatterListUrl({
      skip: page * pageSize,
      top: pageSize,
      includeRoutine: opts.includeRoutine,
    });
    let json: unknown;
    try {
      json = await fetchLocalJson(ctx, url);
    } catch (error) {
      if (error instanceof LocalSourceError) {
        const refused =
          error.status === 403 || error.reason === 'challenge' || error.reason === 'blocked_host';
        return { kind: refused ? 'refused' : 'failed', reason: error.reason, snapshot: previous };
      }
      throw error;
    }

    let list: ChicagoMatterSummary[];
    try {
      list = parseChicagoMatterList(json);
    } catch (error) {
      if (error instanceof LocalSourceError) {
        return { kind: 'failed', reason: error.reason, snapshot: previous };
      }
      throw error;
    }

    counts.listPages += 1;
    counts.mattersListed += list.length;

    const firstId = list[0]?.matterId ?? null;
    if (page > 0 && firstId !== null && firstId === previousFirstId) {
      return { kind: 'failed', reason: 'paging_ignored', snapshot: previous };
    }
    previousFirstId = firstId;

    let hitKnown = false;
    for (const matter of list) {
      if (knownIds.has(matter.matterId)) {
        hitKnown = true;
        counts.stoppedAtKnownMatter = true;
        break;
      }
      if (!seenInRun.has(matter.matterId)) {
        seenInRun.add(matter.matterId);
        newMatters.push(matter);
        if (newMatters.length >= maxMatters) break;
      }
    }

    if (hitKnown || list.length < pageSize || newMatters.length >= maxMatters) {
      break;
    }
  }

  if (newMatters.length === 0 && previous.items.length > 0) {
    return { kind: 'unchanged', snapshot: previous };
  }

  const freshItems: LocalItem[] = [];
  const freshVotes: LocalVoteRow[] = [];
  const freshTexts: LocalMatterText[] = [];
  const nextKnown = new Set(knownIds);

  for (const matter of newMatters) {
    let detailJson: unknown;
    try {
      detailJson = await fetchLocalJson(ctx, chicagoMatterDetailUrl(matter.matterId));
    } catch (error) {
      if (error instanceof LocalSourceError) {
        const refused =
          error.status === 403 || error.reason === 'challenge' || error.reason === 'blocked_host';
        return { kind: refused ? 'refused' : 'failed', reason: error.reason, snapshot: previous };
      }
      throw error;
    }
    try {
      const detail = parseChicagoMatterDetail(detailJson, matter.matterId, counts);
      freshItems.push(...detail.items);
      freshVotes.push(...detail.votes);
      freshTexts.push(...detail.texts);
      nextKnown.add(matter.matterId);
      counts.mattersFetched += 1;
    } catch (error) {
      if (error instanceof LocalSourceError) {
        return { kind: 'failed', reason: error.reason, snapshot: previous };
      }
      throw error;
    }
  }

  const mergedItemsMap = new Map<string, LocalItem>();
  for (const item of [...previous.items, ...freshItems]) {
    mergedItemsMap.set(item.itemId, item);
  }
  const items = [...mergedItemsMap.values()];
  const freshItemIds = new Set(freshItems.map((i) => i.itemId));
  const votes = [...previous.votes.filter((v) => !freshItemIds.has(v.itemId)), ...freshVotes];
  const mergedTextsMap = new Map<string, LocalMatterText>();
  for (const text of [...previous.texts, ...freshTexts]) {
    mergedTextsMap.set(`${text.matterId}|${text.version ?? ''}`, text);
  }
  const texts = [...mergedTextsMap.values()];

  counts.items = items.length;
  counts.votes = votes.length;

  const contentSha256 = createHash('sha256').update(JSON.stringify({ items, votes })).digest('hex');

  if (contentSha256 === previous.contentSha256 && previous.items.length > 0) {
    return { kind: 'unchanged', snapshot: previous };
  }

  const newestMatterId = newMatters[0]?.matterId ?? previous.cursor.newestMatterId;
  const newestIntroductionDate =
    newMatters
      .map((m) => m.introductionDate)
      .filter((d): d is string => d !== null)
      .sort()
      .at(-1) ?? previous.cursor.newestIntroductionDate;
  const { sourceItems, sourceVotes } = toCanonicalRows(
    clientSlug,
    items,
    votes,
    ctx.now.toISOString(),
  );

  return {
    kind: 'ok',
    snapshot: {
      items,
      votes,
      texts,
      sourceItems,
      sourceVotes,
      contentSha256,
      cursor: {
        newestMatterId,
        newestIntroductionDate,
        knownMatterIds: [...nextKnown].sort(),
      },
      counts,
    },
  };
}
