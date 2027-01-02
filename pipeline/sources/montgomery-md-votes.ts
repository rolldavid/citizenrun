// Direct local roll-call reader for Montgomery County, MD County Council Socrata dataset
// (`https://data.montgomerycountymd.gov/resource/ksj8-bd3u.json`).
//
// Each row represents one County Council bill with comma-separated member vote lists in `yeas`,
// `nays`, `absent`, and `abstain`, plus `bill_no`, `title`, `status`, `action_date`, `final_vote`,
// and optional `enacted_bill.url`. Reads paged SoQL slices through `fetchLocalJson` (`api` class,
// no app token), expands member vote lists into canonical `LocalItem`, `LocalVoteRow`, and
// `LocalMatterText` rows, and drops personal contact fields.
import { looksPersonal } from '@citizenrun/shared';
import { z } from 'zod';
import type { RunContext } from '../lib/runner.ts';
import { digitsId } from './legistar-model.ts';
import type { LocalItem, LocalMatterText, LocalVoteRow } from './legistar-model.ts';
import { LocalSourceError, apiUrl, fetchLocalJson } from './legistar.ts';

export const SOURCE_IDS = ['montgomery-md-votes'] as const;

export const MONTGOMERY_MD_HOST = 'data.montgomerycountymd.gov';
export const MONTGOMERY_MD_RESOURCE_URL = `https://${MONTGOMERY_MD_HOST}/resource/ksj8-bd3u.json`;
export const MONTGOMERY_MD_CLIENT_SLUG = 'montgomery-md-votes';
export const MONTGOMERY_MD_FIRST_DAY = '2018-01-01';

/** Default and maximum SoQL page size for Montgomery County MD Socrata dataset. */
export const MONTGOMERY_MD_PAGE = 1000;
/** Safety ceiling on Socrata pages read in one call. */
export const MONTGOMERY_MD_MAX_PAGES = 200;

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const FINAL_VOTE_RE = /(\d+)\s*Yeas?\s*-\s*(\d+)\s*Nays?/iu;
const PASSED_RE = /\b(?:enacted|passed|adopted|approved)\b/iu;
const FAILED_RE = /\b(?:failed|defeated|rejected|denied|vetoed|not\s+passed)\b/iu;
const INITIAL_NO_SPACE_RE = /^([A-Z])\.([A-Z])/u;
const PLACEHOLDER_TOKENS = new Set(['blank', 'none', 'n/a', 'na', '-', 'null']);

const MONTGOMERY_OFFICIAL_HOSTS: ReadonlySet<string> = new Set([
  'data.montgomerycountymd.gov',
  'apps.montgomerycountymd.gov',
  'www.montgomerycountymd.gov',
]);

/** Error thrown on invalid caller arguments before any network request is made. */
export class MontgomeryMdRequestError extends Error {
  override readonly name = 'MontgomeryMdRequestError';
}

function calendarDate(value: string, what: string): string {
  if (!DATE_RE.test(value)) {
    throw new MontgomeryMdRequestError(`${what} is a YYYY-MM-DD date`);
  }
  return value;
}

function cleanText(value: unknown, maxLen: number): string | null {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (typeof value !== 'string') return null;
  const cleaned = value
    .replace(/\uFFFD/gu, '-')
    .replace(/\s+/gu, ' ')
    .trim()
    .normalize('NFC');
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

function officialBillUrl(raw: unknown, billNo: string): string {
  if (typeof raw === 'string' && raw.trim() !== '') {
    try {
      const parsed = new URL(raw.trim());
      if (
        parsed.protocol === 'https:' &&
        MONTGOMERY_OFFICIAL_HOSTS.has(parsed.hostname.toLowerCase())
      ) {
        return parsed.href;
      }
    } catch {
      // fall through to dataset query URL
    }
  }
  return `${MONTGOMERY_MD_RESOURCE_URL}?bill_no=${encodeURIComponent(billNo)}`;
}

/**
 * Builds the SoQL page URL for Montgomery County MD Council legislation (`ksj8-bd3u`) filtered
 * to `[from, before)` on `action_date` and ordered newest-first.
 */
export function montgomeryMdPageUrl(opts: {
  readonly from: string;
  readonly before: string | null;
  readonly offset: number;
  readonly limit?: number | undefined;
}): string {
  const from = calendarDate(opts.from, 'from');
  if (!Number.isInteger(opts.offset) || opts.offset < 0) {
    throw new MontgomeryMdRequestError('offset must be a non-negative integer');
  }
  const limit = Math.min(Math.max(1, opts.limit ?? MONTGOMERY_MD_PAGE), MONTGOMERY_MD_PAGE);
  const where = [`action_date >= '${from}T00:00:00'`];
  if (opts.before !== null) {
    where.push(`action_date < '${calendarDate(opts.before, 'before')}T00:00:00'`);
  }
  return apiUrl(MONTGOMERY_MD_RESOURCE_URL, {
    $where: where.join(' AND '),
    $order: 'action_date DESC, bill_no ASC',
    $limit: String(limit),
    $offset: String(opts.offset),
  });
}

function parseMemberList(raw: unknown): string[] {
  const text = cleanText(raw, 4000);
  if (text === null) return [];
  const out: string[] = [];
  for (const part of text.split(',')) {
    const token = part.replace(/\s+/gu, ' ').trim().replace(INITIAL_NO_SPACE_RE, '$1. $2');
    if (token === '' || PLACEHOLDER_TOKENS.has(token.toLowerCase())) continue;
    if (looksPersonal(token)) continue;
    out.push(token);
  }
  return out;
}

function inferPassed(status: string | null): boolean | null {
  if (status === null) return null;
  if (FAILED_RE.test(status)) return false;
  if (PASSED_RE.test(status)) return true;
  return null;
}

const MontgomeryRowSchema = z.object({
  item_id: z.union([z.string(), z.number().int()]).nullish(),
  bill_no: z.string().nullish(),
  title: z.string().nullish(),
  status: z.string().nullish(),
  action_date: z.string().nullish(),
  final_vote: z.string().nullish(),
  yeas: z.string().nullish(),
  nays: z.string().nullish(),
  absent: z.string().nullish(),
  abstain: z.string().nullish(),
  enacted_bill: z.object({ url: z.string().nullish() }).nullish(),
});

/**
 * Parses one Montgomery County MD Socrata JSON array (or single bill row object) into
 * source-neutral `LocalItem`s, `LocalVoteRow`s, and `LocalMatterText`s.
 */
export function parseMontgomeryMdRows(raw: unknown): {
  readonly items: LocalItem[];
  readonly votes: LocalVoteRow[];
  readonly texts: LocalMatterText[];
} {
  const rawList = Array.isArray(raw) ? raw : typeof raw === 'object' && raw !== null ? [raw] : null;
  if (rawList === null) {
    throw new LocalSourceError(MONTGOMERY_MD_HOST, 200, 'invalid_shape');
  }

  const items: LocalItem[] = [];
  const votes: LocalVoteRow[] = [];
  const texts: LocalMatterText[] = [];
  const seenItems = new Set<string>();

  for (const entry of rawList) {
    const parsed = MontgomeryRowSchema.safeParse(entry);
    if (!parsed.success) continue;
    const row = parsed.data;

    const billNo = cleanText(row.bill_no, 80);
    const eventDate = parseIsoDate(row.action_date);
    if (billNo === null || eventDate === null) continue;

    const finalVote = cleanText(row.final_vote, 80);
    const voteCounts = finalVote !== null ? FINAL_VOTE_RE.exec(finalVote) : null;
    if (voteCounts !== null && Number(voteCounts[1]) === 0 && Number(voteCounts[2]) === 0) {
      continue;
    }

    const rawId = cleanText(row.item_id, 40);
    const itemId = digitsId('montgomery-md-votes', rawId ?? `${billNo}:${eventDate}`);
    if (seenItems.has(itemId)) continue;

    const rowVotes: LocalVoteRow[] = [];
    const seenVoters = new Set<string>();
    const addVotes = (members: readonly string[], value: string) => {
      for (const personName of members) {
        const key = personName.toLowerCase();
        if (seenVoters.has(key)) continue;
        seenVoters.add(key);
        rowVotes.push({
          itemId,
          personId: null,
          personName,
          value,
        });
      }
    };
    addVotes(parseMemberList(row.yeas), 'Yea');
    addVotes(parseMemberList(row.nays), 'Nay');
    addVotes(parseMemberList(row.absent), 'Absent');
    addVotes(parseMemberList(row.abstain), 'Abstain');

    if (rowVotes.length < 2) continue;

    const rawTitle = cleanText(row.title, 2000);
    const title = rawTitle !== null && !looksPersonal(rawTitle) ? rawTitle : null;
    const rawStatus = cleanText(row.status, 120);
    const actionName = rawStatus !== null && !looksPersonal(rawStatus) ? rawStatus : null;
    const eventId = digitsId('montgomery-md-votes', `event:${eventDate}`);
    const matterId = digitsId('montgomery-md-votes', `matter:${billNo}`);
    const eventUrl = officialBillUrl(row.enacted_bill?.url, billNo);

    seenItems.add(itemId);
    items.push({
      itemId,
      eventId,
      eventDate,
      bodyId: null,
      actionName,
      passed: inferPassed(actionName),
      resultText: finalVote,
      matterId,
      matterFile: billNo,
      matterTitle: title,
      matterVersion: null,
      agendaNumber: billNo,
      eventUrl,
      lastModified: null,
    });
    votes.push(...rowVotes);

    if (title !== null) {
      texts.push({
        matterId,
        version: null,
        text: title,
        sourceUrl: eventUrl,
      });
    }
  }

  return { items, votes, texts };
}

/**
 * Reads Montgomery County, MD County Council roll calls dated in `[from, before)` through the
 * pipeline fetcher (`api` class, no app token).
 */
export async function montgomeryMdVoteRows(
  ctx: RunContext,
  q: {
    readonly from: string;
    readonly before: string | null;
    readonly pageSize?: number;
    readonly maxPages?: number;
  },
): Promise<{ items: LocalItem[]; votes: LocalVoteRow[]; texts: LocalMatterText[] }> {
  const from = calendarDate(q.from, 'from');
  const before = q.before === null ? null : calendarDate(q.before, 'before');
  const pageSize = Math.min(Math.max(1, q.pageSize ?? MONTGOMERY_MD_PAGE), MONTGOMERY_MD_PAGE);
  const maxPages = Math.min(
    Math.max(1, q.maxPages ?? MONTGOMERY_MD_MAX_PAGES),
    MONTGOMERY_MD_MAX_PAGES,
  );

  const items: LocalItem[] = [];
  const votes: LocalVoteRow[] = [];
  const texts: LocalMatterText[] = [];
  const seenItems = new Set<string>();
  const seenTexts = new Set<string>();
  let previousFirstKey: string | null = null;

  for (let page = 0; page < maxPages; page += 1) {
    const raw = await fetchLocalJson(
      ctx,
      montgomeryMdPageUrl({ from, before, offset: page * pageSize, limit: pageSize }),
    );
    if (!Array.isArray(raw)) {
      throw new LocalSourceError(MONTGOMERY_MD_HOST, 200, 'invalid_shape');
    }
    const firstRow = raw[0] as Record<string, unknown> | undefined;
    const firstKey =
      firstRow !== undefined
        ? `${cleanText(firstRow['bill_no'], 80) ?? ''}|${cleanText(firstRow['action_date'], 40) ?? ''}`
        : null;
    if (page > 0 && firstKey !== null && firstKey === previousFirstKey) {
      throw new LocalSourceError(MONTGOMERY_MD_HOST, 200, 'paging_ignored');
    }
    previousFirstKey = firstKey;

    const parsed = parseMontgomeryMdRows(raw);
    const keptIds = new Set<string>();
    for (const item of parsed.items) {
      if (item.eventDate < from || (before !== null && item.eventDate >= before)) continue;
      if (seenItems.has(item.itemId)) continue;
      seenItems.add(item.itemId);
      keptIds.add(item.itemId);
      items.push(item);
    }
    for (const vote of parsed.votes) {
      if (keptIds.has(vote.itemId)) votes.push(vote);
    }
    for (const text of parsed.texts) {
      if (!seenTexts.has(text.matterId) && keptIds.size > 0) {
        seenTexts.add(text.matterId);
        texts.push(text);
      }
    }

    if (raw.length < pageSize) break;
  }

  return { items, votes, texts };
}
