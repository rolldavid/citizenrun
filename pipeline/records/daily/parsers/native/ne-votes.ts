// Nebraska Unicameral Legislature HTML roll-call parser (`ne-votes`): reads daily summary sheets
// (`https://nebraskalegislature.gov/calendar/summary.php?day=YYYY-MM-DD`), bill vote lists
// (`bills/view_all_votes.php?DocumentID=<id>`), and individual recorded vote pages
// (`bills/view_votes.php?KeyID=<id>`) with stated totals and senator-by-senator votes.
import { load } from 'cheerio';
import { bump } from '../../../openstates-build.ts';
import type { Counts } from '../../../openstates-build.ts';
import { OwnSiteFormatError, assembleRows } from '../common.ts';
import type { OwnSiteResult, ParsedRollCall } from '../common.ts';
import { namedMonthDate, sessionFor, squash } from './common.ts';
import type { NativeContext, NativeDocument } from './common.ts';

export const NE_VOTES_PARSER_ID = 'ne-votes';
export const NE_VOTES_HOST = 'nebraskalegislature.gov';

const NE_OFFICIAL_HOSTS: ReadonlySet<string> = new Set([
  'nebraskalegislature.gov',
  'www.nebraskalegislature.gov',
]);

/** Official Nebraska daily summary sheet URL for an ISO day (`YYYY-MM-DD`). */
export function neSummarySheetUrl(isoDate: string): string {
  return `https://${NE_VOTES_HOST}/calendar/summary.php?day=${encodeURIComponent(isoDate)}`;
}

/** Official Nebraska bill all-recorded-votes listing URL for a `DocumentID`. */
export function neBillVotesListUrl(documentId: string | number): string {
  return `https://${NE_VOTES_HOST}/bills/view_all_votes.php?DocumentID=${String(documentId)}`;
}

/** Official Nebraska individual recorded-vote detail page URL for a `KeyID`. */
export function neVoteDetailUrl(keyId: string | number): string {
  return `https://${NE_VOTES_HOST}/bills/view_votes.php?KeyID=${String(keyId)}`;
}

export type NeVoteLink = {
  readonly keyId: string;
  readonly url: string;
  readonly date: string | null;
};

const VOTE_DETAIL_PATH_RE = /^\/bills\/view_votes\.php$/iu;
const BILL_HEADER_RE = /^([A-Z]{2,4})\s*0*(\d+[A-Z]?)\b/iu;

function isOfficialNeUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && NE_OFFICIAL_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

function normalizeNeBill(raw: string): string | null {
  const match = BILL_HEADER_RE.exec(squash(raw).toUpperCase());
  if (match === null) return null;
  return `${match[1] ?? ''} ${match[2] ?? ''}`;
}

/** Extracts unique `DocumentID`s of bills acted on from a Nebraska daily summary sheet. */
export function parseNeSummaryDocumentIds(html: string, baseUrl: string): string[] {
  const $ = load(html);
  const seen = new Set<string>();
  const out: string[] = [];
  $('a[href*="DocumentID="]').each((_, el) => {
    const href = $(el).attr('href') ?? '';
    try {
      const resolved = new URL(href.trim(), baseUrl);
      if (!isOfficialNeUrl(resolved.href)) return;
      const docId = resolved.searchParams.get('DocumentID')?.trim() ?? '';
      if (/^\d+$/u.test(docId) && !seen.has(docId)) {
        seen.add(docId);
        out.push(docId);
      }
    } catch {
      // Ignore malformed links.
    }
  });
  return out;
}

/** Extracts `view_votes.php?KeyID=<id>` links dated on or after `from` from `view_all_votes.php`. */
export function parseNeBillVoteLinks(html: string, baseUrl: string, from?: string): NeVoteLink[] {
  const $ = load(html);
  const seen = new Set<string>();
  const out: NeVoteLink[] = [];
  $('table tr').each((_, tr) => {
    const anchor = $(tr).find('a[href*="view_votes.php"]').first();
    if (anchor.length === 0) return;
    const href = anchor.attr('href') ?? '';
    let resolved: URL;
    try {
      resolved = new URL(href.trim(), baseUrl);
    } catch {
      return;
    }
    if (!isOfficialNeUrl(resolved.href)) return;
    const keyId = resolved.searchParams.get('KeyID')?.trim() ?? '';
    if (!/^\d+$/u.test(keyId) || seen.has(keyId)) return;
    const firstTdText = squash($(tr).children('td').first().text());
    const date = namedMonthDate(firstTdText);
    if (from !== undefined && date !== null && date < from) return;
    seen.add(keyId);
    out.push({ keyId, url: neVoteDetailUrl(keyId), date });
  });
  return out;
}

function optionFromNeCardHeader(header: string): string | null {
  const lower = squash(header).toLowerCase();
  if (lower.startsWith('yes')) return 'yes';
  if (lower.startsWith('no')) return 'no';
  if (lower.startsWith('present')) return 'abstain';
  if (lower.startsWith('absent')) return 'absent';
  if (lower.startsWith('excused')) return 'excused';
  return null;
}

function extractLabeledCount(text: string, label: string): number {
  const re = new RegExp(`\\b${label}\\s*:\\s*(\\d+)`, 'iu');
  const match = re.exec(text);
  return match !== null ? Number(match[1]) : 0;
}

/**
 * Parses Nebraska `bills/view_votes.php?KeyID=<id>` pages into Open States dump-shaped rows,
 * checking stated totals against listed senator cards in `#by_vote_viewport`.
 */
export function parseRollCalls(
  documents: readonly NativeDocument[],
  ctx: NativeContext,
): OwnSiteResult {
  const counts: Counts = {};
  const parsedCalls: ParsedRollCall[] = [];

  for (const doc of documents) {
    if (!isOfficialNeUrl(doc.url)) {
      bump(counts, 'unofficial_host_skipped');
      continue;
    }
    const parsedUrl = new URL(doc.url);
    const keyId = parsedUrl.searchParams.get('KeyID')?.trim() ?? '';
    if (!VOTE_DETAIL_PATH_RE.test(parsedUrl.pathname) || !/^\d+$/u.test(keyId)) {
      throw new OwnSiteFormatError('ne-votes document URL is not a view_votes.php?KeyID page');
    }

    const $ = load(doc.body);
    const bodyRoot = $('body').first();
    const metaCard = bodyRoot.find('.card').first();
    if (metaCard.length === 0) {
      throw new OwnSiteFormatError('ne-votes page missing vote metadata card');
    }
    const billHeader = squash(metaCard.find('.card-header').first().text());
    const billIdentifier = normalizeNeBill(billHeader);
    const metaText = squash(metaCard.text());

    const date = namedMonthDate(metaText);
    if (date === null) {
      throw new OwnSiteFormatError('ne-votes page missing vote date');
    }
    if (ctx.from !== undefined && date < ctx.from) {
      bump(counts, 'before_from');
      continue;
    }
    const bodyKey = 'ne-legislature';
    if (ctx.chambers[bodyKey] === undefined) {
      bump(counts, 'chamber_unknown');
      continue;
    }
    const session = sessionFor(ctx.sessions, date, () => true, null);
    if (session === null) {
      bump(counts, 'session_unknown');
      continue;
    }

    const stageMatch = /Stage:\s*(.+?)\s+Date of Vote:/iu.exec(metaText);
    const stage = squash(stageMatch?.[1] ?? '');
    const motionMatch = /Motion\/Amendment:\s*(.*?)\s+Totals:/iu.exec(metaText);
    const motionPart = squash(motionMatch?.[1] ?? '');
    const motionText =
      motionPart !== '' && stage !== ''
        ? `${stage} - ${motionPart}`
        : motionPart || stage || 'Roll Call Vote';

    if (!/\bYes\s*:\s*\d+/iu.test(metaText) || !/\bNo\s*:\s*\d+/iu.test(metaText)) {
      throw new OwnSiteFormatError('ne-votes page missing Yes/No totals');
    }
    const statedYes = extractLabeledCount(metaText, 'Yes');
    const statedNo = extractLabeledCount(metaText, 'No');
    const statedPnv = extractLabeledCount(metaText, 'Present Not Voting');
    const statedAbsent = extractLabeledCount(metaText, 'Absent Not Voting');
    const statedExcused = extractLabeledCount(metaText, 'Excused Not Voting');

    const viewport = bodyRoot.find('#by_vote_viewport').first();
    if (viewport.length === 0) {
      throw new OwnSiteFormatError('ne-votes page missing #by_vote_viewport');
    }

    const votes: { readonly option: string; readonly name: string }[] = [];
    const listed: Record<string, number> = {};
    viewport.find('.card').each((_, card) => {
      const header = squash($(card).find('.card-header').first().text());
      const option = optionFromNeCardHeader(header);
      if (option === null) return;
      $(card)
        .find('td .col')
        .each((__, cell) => {
          const name = squash($(cell).text());
          if (name === '') return;
          votes.push({ option, name });
          listed[option] = (listed[option] ?? 0) + 1;
        });
    });

    const countPairs: [string, number][] = [
      ['yes', statedYes],
      ['no', statedNo],
    ];
    const tallies: { option: string; stated: number; listed: number }[] = [
      { option: 'yes', stated: statedYes, listed: listed['yes'] ?? 0 },
      { option: 'no', stated: statedNo, listed: listed['no'] ?? 0 },
    ];
    const extras: readonly (readonly [string, number])[] = [
      ['abstain', statedPnv],
      ['absent', statedAbsent],
      ['excused', statedExcused],
    ];
    for (const [opt, stated] of extras) {
      const listedCount = listed[opt] ?? 0;
      if (stated > 0 || listedCount > 0) {
        countPairs.push([opt, stated]);
        tallies.push({ option: opt, stated, listed: listedCount });
      }
    }

    parsedCalls.push({
      key: `${NE_VOTES_PARSER_ID}|${session.identifier}|${keyId}`,
      bodyKey,
      sessionId: session.id,
      motionText,
      motionClassification: /\b(?:final reading|pass|advance|adopt|override)\b/iu.test(motionText)
        ? '{passage}'
        : '{}',
      startDate: date,
      result: statedYes > statedNo ? 'pass' : 'fail',
      billIdentifier,
      counts: countPairs,
      votes,
      tallies,
      sourceUrl: doc.url,
      dedupeKey: null,
      venue: 'floor',
    });
  }

  return assembleRows(
    parsedCalls,
    { ...ctx, url: documents[0]?.url ?? `https://${NE_VOTES_HOST}/calendar/calendar.php` },
    counts,
  );
}
