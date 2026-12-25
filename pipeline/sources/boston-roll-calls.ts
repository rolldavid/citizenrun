// Boston City Council roll-call votes reader covering both:
// 1. Current roll-call HTML pages (`https://www.boston.gov/departments/city-council/city-council-roll-call-votes?page=N`),
//    paged newest-first with incremental stop at known roll-call keys.
// 2. Historical CSV archive (through July 2024) and 2016-2020 resolutions exports, supporting both
//    narrow (one row per member vote) and wide (one column per councillor) schemas with
//    resolution-level deduplication.
//
// Carries `contentSha256` change detection and cursor state, preserves the last-good snapshot on
// failure or refusal, strips personal contact data, and emits canonical local-vote rows compatible
// with `pipeline/records/local.ts`.
import { createHash } from 'node:crypto';
import { load } from 'cheerio';
import { parse as parseCsv } from 'csv-parse/sync';
import { SafeUrlSchema, looksPersonal } from '@citizenrun/shared';
import type { RunContext } from '../lib/runner.ts';
import { LocalSourceItemRowSchema, LocalSourceVoteRowSchema } from '../records/rows.ts';
import type { LocalSourceItemRow, LocalSourceVoteRow } from '../records/rows.ts';
import { digitsId, localOption } from './legistar-model.ts';
import type { LocalItem, LocalMatterText, LocalVoteRow } from './legistar-model.ts';
import { LocalSourceError, apiUrl } from './legistar.ts';

export const SOURCE_IDS = ['boston-roll-calls'] as const;

export const BOSTON_HOST = 'www.boston.gov';
export const BOSTON_ROLL_CALLS_URL =
  'https://www.boston.gov/departments/city-council/city-council-roll-call-votes';
export const BOSTON_CLIENT_SLUG = 'boston-city-council';
export const BOSTON_PAGE_MAX_BYTES = 10_000_000;
export const BOSTON_DEFAULT_MAX_PAGES = 200;

/** Error thrown on invalid caller parameters before any HTTP request is issued. */
export class BostonRollCallRequestError extends Error {
  override readonly name = 'BostonRollCallRequestError';
}

export type BostonRollCallRecord = {
  readonly key: string;
  readonly docket: string | null;
  readonly eventDate: string;
  readonly title: string | null;
  readonly actionName: string;
  readonly resultText: string | null;
  readonly passed: boolean | null;
  readonly sourceUrl: string;
  readonly votes: readonly { readonly memberName: string; readonly value: string }[];
};

export type BostonRollCallsCursor = {
  readonly newestVoteDate: string | null;
  readonly knownRollCallKeys: readonly string[];
  readonly csvSha256: string | null;
};

export type BostonRollCallsCounts = {
  htmlPagesRead: number;
  detailPagesRead: number;
  csvRowsRead: number;
  resolutionsDeduplicated: number;
  items: number;
  votes: number;
  droppedUnknownVote: number;
  droppedPersonalData: number;
  stoppedAtKnownKey: boolean;
};

export type BostonRollCallsSnapshot = {
  readonly items: readonly LocalItem[];
  readonly votes: readonly LocalVoteRow[];
  readonly texts: readonly LocalMatterText[];
  readonly sourceItems: readonly LocalSourceItemRow[];
  readonly sourceVotes: readonly LocalSourceVoteRow[];
  readonly contentSha256: string;
  readonly cursor: BostonRollCallsCursor;
  readonly counts: BostonRollCallsCounts;
};

export type BostonRollCallsReadResult =
  | { readonly kind: 'ok'; readonly snapshot: BostonRollCallsSnapshot }
  | { readonly kind: 'unchanged'; readonly snapshot: BostonRollCallsSnapshot }
  | {
      readonly kind: 'failed' | 'refused';
      readonly reason: string;
      readonly snapshot: BostonRollCallsSnapshot;
    };

export type BostonRollCallsOptions = {
  readonly clientSlug?: string;
  /** Maximum HTML index pages to walk (`?page=0`, `?page=1`, ...). Daily runs typically use 2-5. */
  readonly maxPages?: number;
  /** Optional historical CSV URL (e.g., data.boston.gov archive through July 2024). */
  readonly historicalCsvUrl?: string;
  /** Optional 2016-2020 resolutions CSV URL (narrow or wide column-per-member format). */
  readonly resolutionsCsvUrl?: string;
  /** Whether to follow individual roll-call detail links when the index row omits member votes. */
  readonly followDetailLinks?: boolean;
};

export function emptyBostonCounts(): BostonRollCallsCounts {
  return {
    htmlPagesRead: 0,
    detailPagesRead: 0,
    csvRowsRead: 0,
    resolutionsDeduplicated: 0,
    items: 0,
    votes: 0,
    droppedUnknownVote: 0,
    droppedPersonalData: 0,
    stoppedAtKnownKey: false,
  };
}

export function emptyBostonSnapshot(): BostonRollCallsSnapshot {
  return {
    items: [],
    votes: [],
    texts: [],
    sourceItems: [],
    sourceVotes: [],
    contentSha256: createHash('sha256').update('').digest('hex'),
    cursor: { newestVoteDate: null, knownRollCallKeys: [], csvSha256: null },
    counts: emptyBostonCounts(),
  };
}

/** Builds the Boston City Council roll-call index page URL (`?page=N`). */
export function bostonRollCallsPageUrl(page: number): string {
  if (!Number.isInteger(page) || page < 0) {
    throw new BostonRollCallRequestError('page must be a non-negative integer');
  }
  return page === 0 ? BOSTON_ROLL_CALLS_URL : apiUrl(BOSTON_ROLL_CALLS_URL, { page: String(page) });
}

function clean(value: string | null | undefined): string {
  return (value ?? '').replace(/\s+/gu, ' ').trim().normalize('NFC');
}

function safeText(value: string | null | undefined, maxLen: number): string | null {
  const text = clean(value);
  if (text === '' || looksPersonal(text)) return null;
  return text.length > maxLen ? text.slice(0, maxLen) : text;
}

const MONTHS: Readonly<Record<string, string>> = Object.freeze({
  january: '01',
  jan: '01',
  february: '02',
  feb: '02',
  march: '03',
  mar: '03',
  april: '04',
  apr: '04',
  may: '05',
  june: '06',
  jun: '06',
  july: '07',
  jul: '07',
  august: '08',
  aug: '08',
  september: '09',
  sep: '09',
  sept: '09',
  october: '10',
  oct: '10',
  november: '11',
  nov: '11',
  december: '12',
  dec: '12',
});

/** Parses ISO, `M/D/YYYY`, or `Month D, YYYY` dates into `YYYY-MM-DD`, or `null`. */
export function parseBostonDate(raw: string | null | undefined): string | null {
  const text = clean(raw);
  if (text === '') return null;
  const iso = /(?:^|[^\d])(\d{4}-\d{2}-\d{2})(?:$|T|\s|[^\d])/.exec(text);
  if (iso !== null) {
    const d = iso[1] ?? '';
    const parsed = new Date(`${d}T00:00:00.000Z`);
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === d ? d : null;
  }
  const slash = /\b(\d{1,2})\/(\d{1,2})\/(\d{2,4})\b/.exec(text);
  if (slash !== null) {
    const rawYear = slash[3] ?? '';
    const year = rawYear.length === 2 ? `20${rawYear}` : rawYear;
    const d = `${year}-${(slash[1] ?? '').padStart(2, '0')}-${(slash[2] ?? '').padStart(2, '0')}`;
    const parsed = new Date(`${d}T00:00:00.000Z`);
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === d ? d : null;
  }
  const named = /\b([A-Za-z]+)\.?\s+(\d{1,2}),?\s+(\d{4})\b/.exec(text);
  if (named !== null) {
    const month = MONTHS[(named[1] ?? '').toLowerCase()];
    if (month !== undefined) {
      const d = `${named[3] ?? ''}-${month}-${(named[2] ?? '').padStart(2, '0')}`;
      const parsed = new Date(`${d}T00:00:00.000Z`);
      return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === d ? d : null;
    }
  }
  return null;
}

const BOSTON_VOTE_MAP: Readonly<Record<string, string>> = Object.freeze({
  y: 'Yea',
  yes: 'Yea',
  yea: 'Yea',
  yeas: 'Yea',
  aye: 'Yea',
  ayes: 'Yea',
  'in favor': 'Yea',
  n: 'Nay',
  no: 'Nay',
  nay: 'Nay',
  nays: 'Nay',
  opposed: 'Nay',
  p: 'Present',
  present: 'Present',
  ab: 'Absent',
  abs: 'Absent',
  absent: 'Absent',
  np: 'Absent',
  'not present': 'Absent',
  abstain: 'Abstain',
  abstained: 'Abstain',
  abstention: 'Abstain',
  excused: 'Excused',
  recused: 'Not Voting',
  nv: 'Not Voting',
  'not voting': 'Not Voting',
});

/** Normalizes Boston vote codes (`Y`/`N`/`P`/`NP`/`Yes`/`No`/`Present`/`Absent`) to canonical values. */
export function normalizeBostonVote(raw: string): string | null {
  const key = raw.trim().replace(/\s+/g, ' ').toLowerCase();
  if (key === '') return null;
  if (Object.hasOwn(BOSTON_VOTE_MAP, key)) return BOSTON_VOTE_MAP[key] ?? null;
  return localOption(key) === null ? null : raw.trim();
}

const PASSED_RE = /\b(?:pass(?:ed)?|adopted|approved|carried|confirmed|ordained)\b/i;
const FAILED_RE =
  /\b(?:fail(?:ed)?|defeated|rejected|denied|lost|not\s+passed|placed\s+on\s+file)\b/i;

function inferOutcome(text: string | null): boolean | null {
  if (text === null) return null;
  if (FAILED_RE.test(text)) return false;
  if (PASSED_RE.test(text)) return true;
  return null;
}

function bostonHttpsUrl(href: string | undefined, baseUrl: string): string | null {
  if (href === undefined || href.trim() === '') return null;
  try {
    const resolved = new URL(href.trim(), baseUrl);
    if (resolved.protocol !== 'https:') return null;
    if (resolved.hostname.toLowerCase() !== BOSTON_HOST) return null;
    return resolved.href;
  } catch {
    return null;
  }
}

export type ParsedBostonIndexPage = {
  readonly records: readonly BostonRollCallRecord[];
  readonly detailLinks: readonly { readonly key: string; readonly url: string }[];
  readonly hasNextPage: boolean;
};

/**
 * Parses one Boston City Council roll-call HTML page (`?page=N`), extracting inline roll-call
 * vote cards/tables as well as links to individual roll-call detail pages when present.
 */
export function parseBostonRollCallsHtml(
  html: string,
  pageUrl: string,
  counts: Pick<BostonRollCallsCounts, 'droppedUnknownVote' | 'droppedPersonalData'> = {
    droppedUnknownVote: 0,
    droppedPersonalData: 0,
  },
): ParsedBostonIndexPage {
  const $ = load(html);
  $('script, style, noscript, form').remove();
  const records: BostonRollCallRecord[] = [];
  const detailLinks: { key: string; url: string }[] = [];
  const seenKeys = new Set<string>();

  const containers = $(
    '.roll-call-vote, article.node--type-roll-call-vote, .views-row, .roll-call-item, .vote-record',
  ).toArray();

  for (const el of containers) {
    const node = $(el);
    const docketRaw = clean(
      node.find('.docket-number, .field--name-field-docket, [data-docket]').first().text() ||
        node.attr('data-docket'),
    );
    const docket = docketRaw !== '' && !looksPersonal(docketRaw) ? docketRaw : null;
    const dateRaw =
      node.find('time[datetime]').first().attr('datetime') ??
      node.find('.vote-date, .field--name-field-vote-date, time').first().text();
    const eventDate = parseBostonDate(dateRaw);

    const headingAnchor = node.find('h2 a, h3 a, .roll-call-title a, a.roll-call-link').first();
    const detailUrl = bostonHttpsUrl(headingAnchor.attr('href'), pageUrl);
    const rawTitle =
      node.find('h2, h3, .roll-call-title, .field--name-field-subject').first().text() ||
      headingAnchor.text();
    const title = safeText(rawTitle, 2000);
    const resultText = safeText(
      node.find('.vote-result, .field--name-field-result, .outcome').first().text(),
      200,
    );
    const actionName =
      safeText(node.find('.vote-action, .field--name-field-action, .motion').first().text(), 500) ??
      resultText ??
      'Roll Call Vote';

    const votes: { memberName: string; value: string }[] = [];
    const seenMembers = new Set<string>();
    for (const tr of node.find('table tbody tr, table tr').toArray()) {
      const cells = $(tr)
        .children('td')
        .toArray()
        .map((c) => clean($(c).text()));
      if (cells.length < 2) continue;
      const memberRaw = cells[0] ?? '';
      const voteRaw = cells[1] ?? '';
      if (memberRaw === '' || voteRaw === '') continue;
      if (/^(?:councilor|councillor|member|name)$/i.test(memberRaw)) continue;
      if (looksPersonal(memberRaw)) {
        counts.droppedPersonalData += 1;
        continue;
      }
      const normalized = normalizeBostonVote(voteRaw);
      if (normalized === null) {
        counts.droppedUnknownVote += 1;
        continue;
      }
      const key = memberRaw.toLowerCase();
      if (seenMembers.has(key)) continue;
      seenMembers.add(key);
      votes.push({ memberName: memberRaw, value: normalized });
    }

    if (eventDate === null && detailUrl !== null) {
      const key = `url:${detailUrl}`;
      if (!seenKeys.has(key)) {
        seenKeys.add(key);
        detailLinks.push({ key, url: detailUrl });
      }
      continue;
    }
    if (eventDate === null) continue;

    const recordKey = `${eventDate}|${docket ?? title ?? detailUrl ?? String(records.length)}`;
    if (seenKeys.has(recordKey)) continue;
    seenKeys.add(recordKey);

    if (votes.length === 0 && detailUrl !== null) {
      detailLinks.push({ key: recordKey, url: detailUrl });
      continue;
    }
    if (votes.length >= 2) {
      records.push({
        key: recordKey,
        docket,
        eventDate,
        title,
        actionName,
        resultText,
        passed: inferOutcome(resultText ?? actionName),
        sourceUrl: detailUrl ?? pageUrl,
        votes,
      });
    }
  }

  // Fallback for a standalone detail page without `.views-row` wrappers.
  if (records.length === 0 && detailLinks.length === 0) {
    const main = $('main').first().length > 0 ? $('main').first() : $('body').first();
    const dateRaw =
      main.find('time[datetime]').first().attr('datetime') ??
      main.find('time, .vote-date, .field--name-field-vote-date').first().text();
    const eventDate = parseBostonDate(dateRaw);
    if (eventDate !== null) {
      const docket = safeText(
        main.find('.docket-number, .field--name-field-docket').first().text(),
        120,
      );
      const title = safeText(main.find('h1, h2').first().text(), 2000);
      const resultText = safeText(
        main.find('.vote-result, .field--name-field-result, .outcome').first().text(),
        200,
      );
      const votes: { memberName: string; value: string }[] = [];
      const seenMembers = new Set<string>();
      for (const tr of main.find('table tr').toArray()) {
        const cells = $(tr)
          .children('td')
          .toArray()
          .map((c) => clean($(c).text()));
        if (cells.length < 2) continue;
        const memberRaw = cells[0] ?? '';
        const voteRaw = cells[1] ?? '';
        if (looksPersonal(memberRaw)) {
          counts.droppedPersonalData += 1;
          continue;
        }
        const normalized = normalizeBostonVote(voteRaw);
        if (normalized === null) {
          counts.droppedUnknownVote += 1;
          continue;
        }
        if (seenMembers.has(memberRaw.toLowerCase())) continue;
        seenMembers.add(memberRaw.toLowerCase());
        votes.push({ memberName: memberRaw, value: normalized });
      }
      if (votes.length >= 2) {
        records.push({
          key: `${eventDate}|${docket ?? title ?? pageUrl}`,
          docket,
          eventDate,
          title,
          actionName: resultText ?? 'Roll Call Vote',
          resultText,
          passed: inferOutcome(resultText),
          sourceUrl: pageUrl,
          votes,
        });
      }
    }
  }

  const hasNextPage = $('a[rel="next"], li.pager__item--next a, a.pager-next').length > 0;

  return { records, detailLinks, hasNextPage };
}

const META_CSV_COLUMNS = new Set([
  'date',
  'vote_date',
  'meeting_date',
  'docket',
  'docket_number',
  'resolution',
  'resolution_id',
  'resolution_number',
  'item_id',
  'subject',
  'title',
  'description',
  'motion',
  'action',
  'result',
  'outcome',
  'councilor',
  'councillor',
  'member',
  'member_name',
  'voter',
  'voter_name',
  'vote',
  'vote_value',
  'vote_cast',
  'yeas',
  'nays',
  'present',
  'absent',
  'url',
  'source_url',
]);

function getCsvCol(
  row: Readonly<Record<string, string>>,
  candidates: readonly string[],
): string | null {
  for (const [k, v] of Object.entries(row)) {
    const norm = k.trim().toLowerCase().replace(/\s+/g, '_');
    if (candidates.includes(norm) && clean(v) !== '') {
      return clean(v);
    }
  }
  return null;
}

/**
 * Parses Boston historical CSV exports (through July 2024) as well as 2016-2020 resolutions CSVs
 * (supporting both narrow row-per-vote and wide one-column-per-councillor layouts with resolution
 * deduplication so repeated rows collapse cleanly).
 */
export function parseBostonCsv(
  csvText: string,
  sourceUrl: string,
  counts: Pick<
    BostonRollCallsCounts,
    'csvRowsRead' | 'resolutionsDeduplicated' | 'droppedUnknownVote' | 'droppedPersonalData'
  > = {
    csvRowsRead: 0,
    resolutionsDeduplicated: 0,
    droppedUnknownVote: 0,
    droppedPersonalData: 0,
  },
): BostonRollCallRecord[] {
  const rows = parseCsv<Record<string, string>>(csvText, {
    columns: true,
    skip_empty_lines: true,
    bom: true,
    relax_column_count: true,
  });

  const grouped = new Map<
    string,
    {
      docket: string | null;
      eventDate: string;
      title: string | null;
      actionName: string;
      resultText: string | null;
      passed: boolean | null;
      sourceUrl: string;
      votes: Map<string, { memberName: string; value: string }>;
    }
  >();

  for (const row of rows) {
    counts.csvRowsRead += 1;
    const eventDate = parseBostonDate(getCsvCol(row, ['date', 'vote_date', 'meeting_date']));
    if (eventDate === null) continue;

    const docket = safeText(
      getCsvCol(row, ['docket', 'docket_number', 'resolution_number', 'resolution_id', 'item_id']),
      120,
    );
    const title = safeText(getCsvCol(row, ['subject', 'title', 'description', 'resolution']), 2000);
    const resultText = safeText(getCsvCol(row, ['result', 'outcome']), 200);
    const actionName =
      safeText(getCsvCol(row, ['motion', 'action']), 500) ?? resultText ?? 'Roll Call Vote';
    const rowUrl = getCsvCol(row, ['url', 'source_url']);
    const resolvedUrl =
      rowUrl !== null && SafeUrlSchema.safeParse(rowUrl).success ? rowUrl : sourceUrl;

    const recordKey = `${eventDate}|${docket ?? title ?? ''}`;
    if (recordKey === `${eventDate}|`) continue;

    const existed = grouped.has(recordKey);
    const entry = grouped.get(recordKey) ?? {
      docket,
      eventDate,
      title,
      actionName,
      resultText,
      passed: inferOutcome(resultText ?? actionName),
      sourceUrl: resolvedUrl,
      votes: new Map<string, { memberName: string; value: string }>(),
    };
    grouped.set(recordKey, entry);

    const narrowMember = getCsvCol(row, [
      'councilor',
      'councillor',
      'member',
      'member_name',
      'voter',
      'voter_name',
    ]);
    const narrowVote = getCsvCol(row, ['vote', 'vote_value', 'vote_cast']);

    if (narrowMember !== null && narrowVote !== null) {
      if (looksPersonal(narrowMember)) {
        counts.droppedPersonalData += 1;
        continue;
      }
      const normalized = normalizeBostonVote(narrowVote);
      if (normalized === null) {
        counts.droppedUnknownVote += 1;
        continue;
      }
      const memberKey = narrowMember.toLowerCase();
      if (entry.votes.has(memberKey)) {
        counts.resolutionsDeduplicated += 1;
      } else {
        entry.votes.set(memberKey, { memberName: narrowMember, value: normalized });
      }
    } else {
      // Wide layout: one column per member.
      if (existed) counts.resolutionsDeduplicated += 1;
      for (const [col, val] of Object.entries(row)) {
        const normCol = col.trim().toLowerCase().replace(/\s+/g, '_');
        if (META_CSV_COLUMNS.has(normCol)) continue;
        const memberName = clean(col);
        const voteRaw = clean(val);
        if (memberName === '' || voteRaw === '') continue;
        if (looksPersonal(memberName)) {
          counts.droppedPersonalData += 1;
          continue;
        }
        const normalized = normalizeBostonVote(voteRaw);
        if (normalized === null) {
          counts.droppedUnknownVote += 1;
          continue;
        }
        const memberKey = memberName.toLowerCase();
        if (!entry.votes.has(memberKey)) {
          entry.votes.set(memberKey, { memberName, value: normalized });
        }
      }
    }
  }

  const out: BostonRollCallRecord[] = [];
  for (const [key, entry] of grouped.entries()) {
    const votes = [...entry.votes.values()];
    if (votes.length < 2) continue;
    out.push({
      key,
      docket: entry.docket,
      eventDate: entry.eventDate,
      title: entry.title,
      actionName: entry.actionName,
      resultText: entry.resultText,
      passed: entry.passed,
      sourceUrl: entry.sourceUrl,
      votes,
    });
  }
  return out;
}

function recordsToLocalModel(
  records: readonly BostonRollCallRecord[],
  clientSlug: string,
  fetchedAt: string,
): {
  items: LocalItem[];
  votes: LocalVoteRow[];
  texts: LocalMatterText[];
  sourceItems: LocalSourceItemRow[];
  sourceVotes: LocalSourceVoteRow[];
} {
  const items: LocalItem[] = [];
  const votes: LocalVoteRow[] = [];
  const texts: LocalMatterText[] = [];
  const seenItems = new Set<string>();

  for (const record of records) {
    const itemId = digitsId('socrata', `boston:rc:${record.key}`);
    if (seenItems.has(itemId)) continue;
    seenItems.add(itemId);
    const eventId = digitsId('socrata', `boston:event:${record.eventDate}`);
    const matterId =
      record.docket !== null ? digitsId('socrata', `boston:docket:${record.docket}`) : itemId;

    items.push({
      itemId,
      eventId,
      eventDate: record.eventDate,
      bodyId: digitsId('socrata', 'boston:body:city-council'),
      actionName: record.actionName,
      passed: record.passed,
      resultText: record.resultText,
      matterId,
      matterFile: record.docket,
      matterTitle: record.title,
      matterVersion: null,
      agendaNumber: record.docket,
      eventUrl: SafeUrlSchema.safeParse(record.sourceUrl).success ? record.sourceUrl : null,
      lastModified: null,
    });
    if (record.title !== null && SafeUrlSchema.safeParse(record.sourceUrl).success) {
      texts.push({
        matterId,
        version: null,
        text: record.title,
        sourceUrl: record.sourceUrl,
      });
    }
    for (const v of record.votes) {
      votes.push({
        itemId,
        personId: null,
        personName: v.memberName,
        value: v.value,
      });
    }
  }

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
  return { items, votes, texts, sourceItems, sourceVotes };
}

async function fetchText(
  ctx: RunContext,
  url: string,
  fetchClass: 'crawl' | 'dataset',
  accept: string,
): Promise<{ text: string; sha256: string }> {
  const host = new URL(url).hostname;
  const result = await ctx.fetcher.fetch({
    url,
    class: fetchClass,
    state: 'MA',
    maxBytes: BOSTON_PAGE_MAX_BYTES,
    headers: { Accept: accept },
  });
  if (result.kind !== 'ok') {
    throw new LocalSourceError(
      host,
      result.kind === 'error' || result.kind === 'challenge' ? result.status : null,
      result.kind === 'not_modified'
        ? 'not_modified'
        : result.kind === 'challenge'
          ? 'challenge'
          : result.reason,
    );
  }
  const bytes = await ctx.bucket.getBytes(result.cacheKey);
  if (bytes === null) {
    throw new LocalSourceError(host, result.status, 'not_cached');
  }
  return { text: Buffer.from(bytes).toString('utf8'), sha256: result.sha256 };
}

/**
 * Reads Boston City Council roll-call votes from current HTML index pages (`?page=N`) and
 * optional historical / 2016-2020 resolutions CSV exports, deduplicating overlap cleanly,
 * gating on `contentSha256` and known keys, and preserving `previous` on any failure or refusal.
 */
export async function readBostonRollCalls(
  ctx: RunContext,
  opts: BostonRollCallsOptions = {},
  previous: BostonRollCallsSnapshot = emptyBostonSnapshot(),
): Promise<BostonRollCallsReadResult> {
  const clientSlug = opts.clientSlug ?? BOSTON_CLIENT_SLUG;
  const maxPages = Math.min(
    Math.max(1, opts.maxPages ?? BOSTON_DEFAULT_MAX_PAGES),
    BOSTON_DEFAULT_MAX_PAGES,
  );
  const knownKeys = new Set(previous.cursor.knownRollCallKeys);
  const counts = emptyBostonCounts();
  const collected = new Map<string, BostonRollCallRecord>();
  let csvSha256 = previous.cursor.csvSha256;

  // 1. Optional historical CSV exports (through July 2024 and/or 2016-2020 resolutions).
  for (const csvUrl of [opts.historicalCsvUrl, opts.resolutionsCsvUrl]) {
    if (csvUrl === undefined) continue;
    try {
      const { text, sha256 } = await fetchText(ctx, csvUrl, 'dataset', 'text/csv,text/plain');
      csvSha256 = sha256;
      for (const rec of parseBostonCsv(text, csvUrl, counts)) {
        if (!collected.has(rec.key)) collected.set(rec.key, rec);
      }
    } catch (error) {
      if (error instanceof LocalSourceError) {
        const refused =
          error.status === 403 || error.reason === 'challenge' || error.reason === 'blocked_host';
        return { kind: refused ? 'refused' : 'failed', reason: error.reason, snapshot: previous };
      }
      throw error;
    }
  }

  // 2. Current HTML pages (?page=0, 1, ...) newest-first until a known key is hit.
  for (let page = 0; page < maxPages; page += 1) {
    const pageUrl = bostonRollCallsPageUrl(page);
    let htmlText: string;
    try {
      htmlText = (await fetchText(ctx, pageUrl, 'crawl', 'text/html')).text;
    } catch (error) {
      if (error instanceof LocalSourceError) {
        const refused =
          error.status === 403 || error.reason === 'challenge' || error.reason === 'blocked_host';
        return { kind: refused ? 'refused' : 'failed', reason: error.reason, snapshot: previous };
      }
      throw error;
    }
    counts.htmlPagesRead += 1;

    const parsed = parseBostonRollCallsHtml(htmlText, pageUrl, counts);
    let hitKnown = false;
    for (const rec of parsed.records) {
      if (knownKeys.has(rec.key)) {
        hitKnown = true;
        counts.stoppedAtKnownKey = true;
        break;
      }
      // HTML page overrides CSV on overlapping dates/dockets.
      collected.set(rec.key, rec);
    }

    if (!hitKnown && opts.followDetailLinks !== false) {
      for (const link of parsed.detailLinks) {
        if (knownKeys.has(link.key)) {
          hitKnown = true;
          counts.stoppedAtKnownKey = true;
          break;
        }
        try {
          const detailHtml = (await fetchText(ctx, link.url, 'crawl', 'text/html')).text;
          counts.detailPagesRead += 1;
          const detailParsed = parseBostonRollCallsHtml(detailHtml, link.url, counts);
          for (const rec of detailParsed.records) {
            collected.set(rec.key, rec);
          }
        } catch (error) {
          if (error instanceof LocalSourceError) {
            const refused =
              error.status === 403 ||
              error.reason === 'challenge' ||
              error.reason === 'blocked_host';
            return {
              kind: refused ? 'refused' : 'failed',
              reason: error.reason,
              snapshot: previous,
            };
          }
          throw error;
        }
      }
    }

    if (hitKnown || !parsed.hasNextPage) {
      break;
    }
  }

  const freshModel = recordsToLocalModel(
    [...collected.values()],
    clientSlug,
    ctx.now.toISOString(),
  );

  const mergedItemsMap = new Map<string, LocalItem>();
  for (const item of [...previous.items, ...freshModel.items]) {
    mergedItemsMap.set(item.itemId, item);
  }
  const items = [...mergedItemsMap.values()];
  const freshItemIds = new Set(freshModel.items.map((i) => i.itemId));
  const votes = [...previous.votes.filter((v) => !freshItemIds.has(v.itemId)), ...freshModel.votes];
  const mergedTextsMap = new Map<string, LocalMatterText>();
  for (const text of [...previous.texts, ...freshModel.texts]) {
    mergedTextsMap.set(`${text.matterId}|${text.version ?? ''}`, text);
  }
  const texts = [...mergedTextsMap.values()];

  const contentSha256 = createHash('sha256').update(JSON.stringify({ items, votes })).digest('hex');

  if (contentSha256 === previous.contentSha256 && previous.items.length > 0) {
    return { kind: 'unchanged', snapshot: previous };
  }

  const allKeys = new Set([...knownKeys, ...collected.keys()]);
  const newestVoteDate =
    items
      .map((i) => i.eventDate)
      .sort()
      .at(-1) ?? previous.cursor.newestVoteDate;

  counts.items = items.length;
  counts.votes = votes.length;

  const canonical = recordsToLocalModel([...collected.values()], clientSlug, ctx.now.toISOString());
  const mergedSourceItems = [
    ...previous.sourceItems.filter((i) => !freshItemIds.has(i.item_id)),
    ...canonical.sourceItems,
  ];
  const mergedSourceVotes = [
    ...previous.sourceVotes.filter((v) => !freshItemIds.has(v.item_id)),
    ...canonical.sourceVotes,
  ];

  return {
    kind: 'ok',
    snapshot: {
      items,
      votes,
      texts,
      sourceItems: mergedSourceItems,
      sourceVotes: mergedSourceVotes,
      contentSha256,
      cursor: {
        newestVoteDate,
        knownRollCallKeys: [...allKeys].sort(),
        csvSha256,
      },
      counts,
    },
  };
}
