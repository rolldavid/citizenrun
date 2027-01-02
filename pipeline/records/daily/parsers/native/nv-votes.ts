// Nevada Legislature NELIS roll-call parser (`nv-votes`): reads session bill list tabs
// (`HomeBill/BillsTab`), per-bill Votes tabs (`Bill/FillSelectedBillTab?selectedTab=Votes`),
// final-passage vote summaries (`Bill/GetBillVotes`), and member vote breakdowns
// (`Bill/GetBillVoteMembers?voteKey=<id>&voteResultPanel=All`) with stated vs listed tally
// verification.
import { load } from 'cheerio';
import { bump } from '../../../openstates-build.ts';
import type { Counts } from '../../../openstates-build.ts';
import { OwnSiteFormatError, assembleRows } from '../common.ts';
import type { OwnSiteResult, ParsedRollCall } from '../common.ts';
import { measureId, namedMonthDate, sessionFor, squash } from './common.ts';
import type { NativeContext, NativeDocument } from './common.ts';

export const NV_VOTES_PARSER_ID = 'nv-votes';
export const NV_VOTES_HOST = 'www.leg.state.nv.us';

const NV_OFFICIAL_HOSTS: ReadonlySet<string> = new Set(['www.leg.state.nv.us', 'leg.state.nv.us']);

function ordinal(n: number): string {
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${String(n)}th`;
  const mod10 = n % 10;
  if (mod10 === 1) return `${String(n)}st`;
  if (mod10 === 2) return `${String(n)}nd`;
  if (mod10 === 3) return `${String(n)}rd`;
  return `${String(n)}th`;
}

/** Derives NELIS session slug (`84`, `2027` -> `84th2027`; `2025Special36` -> `36th2025Special`). */
export function nvSessionSlug(sessionId: string, startYear: number): string | null {
  const regular = /^(\d+)$/u.exec(sessionId.trim());
  if (regular?.[1] !== undefined) {
    const num = Number(regular[1]);
    return Number.isInteger(num) && num > 0 ? `${ordinal(num)}${String(startYear)}` : null;
  }
  const special = /^(\d{4})Special(\d+)$/iu.exec(sessionId.trim());
  if (special?.[1] !== undefined && special[2] !== undefined) {
    const num = Number(special[2]);
    return Number.isInteger(num) && num > 0 ? `${ordinal(num)}${special[1]}Special` : null;
  }
  return null;
}

/** Official NELIS paginated bill list URL (50 bills per page). */
export function nvBillsTabUrl(sessionSlug: string, pageNumber = 1): string {
  return `https://${NV_VOTES_HOST}/App/NELIS/REL/${sessionSlug}/HomeBill/BillsTab?selectedTab=List&pageNumber=${String(pageNumber)}`;
}

/** Official NELIS bill Votes tab partial URL. */
export function nvBillVotesTabUrl(sessionSlug: string, billKey: number): string {
  return `https://${NV_VOTES_HOST}/App/NELIS/REL/${sessionSlug}/Bill/FillSelectedBillTab?selectedTab=Votes&billKey=${String(billKey)}`;
}

export type NvBillEntry = {
  readonly billKey: number;
  readonly billIdentifier: string | null;
};

export type NvVoteSummaryBlock = {
  readonly voteKey: number;
  readonly chamber: 'nv-house' | 'nv-senate';
  readonly heading: string;
  readonly result: 'pass' | 'fail';
  readonly date: string | null;
  readonly stated: Readonly<Record<string, number>>;
  readonly membersUrl: string;
};

const BILL_OVERVIEW_RE = /\/Bill\/(\d+)\/Overview\b/iu;
const MEASURE_RE = /\b(AB|SB|AJR|SJR|ACR|SCR|AR|SR)\s*0*(\d+)\b/iu;
const COUNT_LINK_RE = /^(Yea|Nay|Excused|Not Voting|Absent):\s*(\d+)$/iu;
const VOTE_MEMBER_LINE_RE = /^(.+?)\s*\(\s*(Yea|Nay|Excused|Not Voting|Absent)\s*\)$/iu;

function isOfficialNvUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && NV_OFFICIAL_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

/** Extracts `(billKey, billIdentifier)` entries from `HomeBill/BillsTab` HTML. */
export function parseNvBillsTab(html: string): NvBillEntry[] {
  const $ = load(html);
  const seen = new Set<number>();
  const out: NvBillEntry[] = [];
  $('body')
    .first()
    .find('a[href*="/Bill/"]')
    .each((_, el) => {
      const href = $(el).attr('href') ?? '';
      const m = BILL_OVERVIEW_RE.exec(href);
      if (m?.[1] === undefined) return;
      const billKey = Number(m[1]);
      if (!Number.isSafeInteger(billKey) || seen.has(billKey)) return;
      seen.add(billKey);
      const bm = MEASURE_RE.exec(squash($(el).text()));
      out.push({
        billKey,
        billIdentifier: bm !== null ? measureId(bm[1] ?? '', bm[2] ?? '') : null,
      });
    });
  return out;
}

/** Extracts `GetBillVotes` URLs from a bill's `FillSelectedBillTab?selectedTab=Votes` HTML. */
export function parseNvVoteTypeLinks(html: string, baseUrl: string): string[] {
  const $ = load(html);
  const seen = new Set<string>();
  const out: string[] = [];
  $('body')
    .first()
    .find('a[href*="GetBillVotes"]')
    .each((_, el) => {
      const href = $(el).attr('href');
      if (href === undefined) return;
      let resolved: URL;
      try {
        resolved = new URL(href.trim(), baseUrl);
      } catch {
        return;
      }
      if (!isOfficialNvUrl(resolved.href) || seen.has(resolved.href)) return;
      seen.add(resolved.href);
      out.push(resolved.href);
    });
  return out;
}

function mapNvOption(label: string): string | null {
  const low = label.trim().toLowerCase();
  if (low === 'yea') return 'yes';
  if (low === 'nay') return 'no';
  if (low === 'excused') return 'excused';
  if (low === 'not voting') return 'not voting';
  if (low === 'absent') return 'absent';
  return null;
}

/** Parses one `Bill/GetBillVotes` HTML fragment into vote summary blocks (one per chamber vote). */
export function parseNvVoteSummaries(html: string, baseUrl: string): NvVoteSummaryBlock[] {
  const $ = load(html);
  const out: NvVoteSummaryBlock[] = [];
  $('body')
    .first()
    .find('div.vote-revision')
    .each((_, block) => {
      const idAttr = $(block).attr('id') ?? '';
      const idMatch = /(\d+)\s*$/u.exec(idAttr);
      const heading = squash($(block).prev('h2, h3').text());
      const chamber: 'nv-house' | 'nv-senate' | null = /\bSenate\b/iu.test(heading)
        ? 'nv-senate'
        : /\bAssembly\b/iu.test(heading)
          ? 'nv-house'
          : null;
      if (chamber === null) return;

      let date: string | null = null;
      let passed = true;
      for (const li of $(block).find('li.list-group-item').toArray()) {
        const text = squash($(li).text());
        const d = namedMonthDate(text);
        if (d !== null) date = d;
        if (/^Passed\b/iu.test(text)) {
          passed = !/\bNo\b/iu.test(text);
        } else if (/\b(?:Failed|Lost)\b/iu.test(text)) {
          passed = false;
        }
      }

      const stated: Record<string, number> = {};
      let membersUrl = '';
      let voteKey = idMatch?.[1] !== undefined ? Number(idMatch[1]) : 0;

      $(block)
        .find('a[href*="GetBillVoteMembers"]')
        .each((__, a) => {
          const href = $(a).attr('href') ?? '';
          let resolved: URL;
          try {
            resolved = new URL(href.trim(), baseUrl);
          } catch {
            return;
          }
          if (!isOfficialNvUrl(resolved.href)) return;
          const vkParam = Number(resolved.searchParams.get('voteKey') ?? '');
          if (Number.isSafeInteger(vkParam) && vkParam > 0) voteKey = vkParam;
          if (resolved.searchParams.get('voteResultPanel')?.toLowerCase() === 'all') {
            membersUrl = resolved.href;
          }
          const cm = COUNT_LINK_RE.exec(squash($(a).text()));
          if (cm !== null) {
            const opt = mapNvOption(cm[1] ?? '');
            if (opt !== null) stated[opt] = Number(cm[2]);
          }
        });

      if (voteKey <= 0 || membersUrl === '') return;
      out.push({
        voteKey,
        chamber,
        heading: heading || 'Final Passage',
        result: passed ? 'pass' : 'fail',
        date,
        stated,
        membersUrl,
      });
    });
  return out;
}

function parseNvMembersHtml(html: string): { readonly option: string; readonly name: string }[] {
  const $ = load(html);
  const out: { readonly option: string; readonly name: string }[] = [];
  $('body')
    .first()
    .find('div.vote')
    .each((_, div) => {
      const text = squash($(div).text());
      const m = VOTE_MEMBER_LINE_RE.exec(text);
      if (m !== null) {
        const name = squash(m[1] ?? '');
        const opt = mapNvOption(m[2] ?? '');
        if (name !== '' && opt !== null) out.push({ option: opt, name });
        return;
      }
      const cls = ($(div).attr('class') ?? '').toLowerCase();
      const opt = cls.includes('vote-yea')
        ? 'yes'
        : cls.includes('vote-nay')
          ? 'no'
          : cls.includes('vote-excused')
            ? 'excused'
            : cls.includes('vote-notvoting')
              ? 'not voting'
              : cls.includes('vote-absent')
                ? 'absent'
                : null;
      if (opt !== null && text !== '') out.push({ option: opt, name: text });
    });
  return out;
}

/**
 * Parses Nevada NELIS `BillsTab` (optional bill key map), `GetBillVotes` summaries, and
 * `GetBillVoteMembers` member breakdowns into Open States dump-shaped rows with stated tally
 * verification.
 */
export function parseRollCalls(
  documents: readonly NativeDocument[],
  ctx: NativeContext,
): OwnSiteResult {
  const counts: Counts = {};
  const billByKey = new Map<number, string>();
  const membersByVoteKey = new Map<number, { readonly option: string; readonly name: string }[]>();
  const summaryDocs: NativeDocument[] = [];

  for (const doc of documents) {
    if (!isOfficialNvUrl(doc.url)) {
      bump(counts, 'unofficial_host_skipped');
      continue;
    }
    const parsed = new URL(doc.url);
    const path = parsed.pathname.toLowerCase();
    if (path.includes('/homebill/billstab')) {
      for (const entry of parseNvBillsTab(doc.body)) {
        if (entry.billIdentifier !== null) billByKey.set(entry.billKey, entry.billIdentifier);
      }
    } else if (path.includes('/bill/getbillvotemembers')) {
      const vk = Number(parsed.searchParams.get('voteKey') ?? '');
      if (Number.isSafeInteger(vk) && vk > 0) {
        membersByVoteKey.set(vk, parseNvMembersHtml(doc.body));
      }
    } else if (path.includes('/bill/getbillvotes')) {
      summaryDocs.push(doc);
    }
  }

  const parsedCalls: ParsedRollCall[] = [];
  for (const doc of summaryDocs) {
    const parsedUrl = new URL(doc.url);
    const billKey = Number(parsedUrl.searchParams.get('billKey') ?? '');
    const billIdentifier = Number.isSafeInteger(billKey) ? (billByKey.get(billKey) ?? null) : null;
    const summaries = parseNvVoteSummaries(doc.body, doc.url);
    if (summaries.length === 0) {
      throw new OwnSiteFormatError('nv-votes GetBillVotes document contains no vote blocks');
    }

    for (const summary of summaries) {
      if (ctx.chambers[summary.chamber] === undefined) {
        bump(counts, 'chamber_unknown');
        continue;
      }
      if (summary.date === null) {
        bump(counts, 'rows_bad_date');
        continue;
      }
      if (ctx.from !== undefined && summary.date < ctx.from) {
        bump(counts, 'before_from');
        continue;
      }
      const session = sessionFor(ctx.sessions, summary.date, () => true, null);
      if (session === null) {
        bump(counts, 'session_unknown');
        continue;
      }

      const votes = membersByVoteKey.get(summary.voteKey) ?? [];
      const listed: Record<string, number> = {};
      for (const v of votes) listed[v.option] = (listed[v.option] ?? 0) + 1;

      const statedYes = summary.stated['yes'] ?? 0;
      const statedNo = summary.stated['no'] ?? 0;
      const countPairs: [string, number][] = [
        ['yes', statedYes],
        ['no', statedNo],
      ];
      const tallies: { option: string; stated: number; listed: number }[] = [
        { option: 'yes', stated: statedYes, listed: listed['yes'] ?? 0 },
        { option: 'no', stated: statedNo, listed: listed['no'] ?? 0 },
      ];
      for (const opt of ['excused', 'not voting', 'absent'] as const) {
        const sVal = summary.stated[opt] ?? 0;
        const lVal = listed[opt] ?? 0;
        if (sVal > 0 || lVal > 0) {
          countPairs.push([opt, sVal]);
          tallies.push({ option: opt, stated: sVal, listed: lVal });
        }
      }

      parsedCalls.push({
        key: `${NV_VOTES_PARSER_ID}|${session.identifier}|${summary.chamber}|${String(summary.voteKey)}`,
        bodyKey: summary.chamber,
        sessionId: session.id,
        motionText: `Final Passage - ${summary.heading}`,
        motionClassification: '{passage}',
        startDate: summary.date,
        result: summary.result,
        billIdentifier,
        counts: countPairs,
        votes,
        tallies,
        sourceUrl: doc.url,
        dedupeKey: null,
        venue: 'floor',
      });
    }
  }

  return assembleRows(
    parsedCalls,
    { ...ctx, url: documents[0]?.url ?? nvBillsTabUrl('84th2027', 1) },
    counts,
  );
}
