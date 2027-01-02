// Tennessee General Assembly HTML roll-call parser (`tn-votes`): reads bill index pages
// (`https://wapp.capitol.tn.gov/apps/Indexes/BillsByIndex?ga=<ga>` -> `BillIndex?...`) and
// individual bill pages (`https://wapp.capitol.tn.gov/apps/BillInfo/Default?BillNumber=<n>&GA=<ga>`),
// parsing `<li id="tabpanel-votes">` -> `pnlHouseVotes` and `pnlSenateVotes`, strictly keeping
// `FLOOR VOTE:` blocks while excluding committee/subcommittee votes, and verifying Ayes/Noes/PNV
// stated tallies against parsed member lists.
import { load } from 'cheerio';
import { appendAll } from '../../../../lib/arrays.ts';
import { bump } from '../../../openstates-build.ts';
import type { Counts } from '../../../openstates-build.ts';
import { OwnSiteFormatError, assembleRows } from '../common.ts';
import type { OwnSiteResult, ParsedRollCall } from '../common.ts';
import { measureId, sessionFor, squash, usDate } from './common.ts';
import type { NativeContext, NativeDocument } from './common.ts';

export const TN_VOTES_PARSER_ID = 'tn-votes';
export const TN_VOTES_HOST = 'wapp.capitol.tn.gov';

const TN_OFFICIAL_HOSTS: ReadonlySet<string> = new Set([
  'wapp.capitol.tn.gov',
  'www.capitol.tn.gov',
  'capitol.tn.gov',
]);

/** Extracts the numeric General Assembly code (e.g., `114`, `115`) from a session id. */
export function tnGeneralAssembly(sessionId: string): string | null {
  const match = /^(\d{2,3})/u.exec(sessionId.trim());
  return match?.[1] ?? null;
}

/** Official Tennessee General Assembly bills-by-index landing URL (`ga=114`, `ga=115`, ...). */
export function tnBillsByIndexUrl(ga: string | number): string {
  return `https://${TN_VOTES_HOST}/apps/Indexes/BillsByIndex?ga=${String(ga)}`;
}

/** Formats a Tennessee bill identifier (`HB 6` -> `HB0006`, `SJR 12` -> `SJR0012`). */
export function formatTnBillCode(billIdentifier: string): string | null {
  const match = /^([A-Z]{1,4})\s*0*(\d+)$/iu.exec(squash(billIdentifier));
  if (match === null) return null;
  const prefix = (match[1] ?? '').toUpperCase();
  const num = Number(match[2]);
  if (!Number.isSafeInteger(num) || num <= 0) return null;
  return `${prefix}${String(num).padStart(4, '0')}`;
}

/** Official Tennessee bill detail page URL (`BillNumber=HB0006&GA=114`). */
export function tnBillInfoUrl(billCode: string, ga: string | number): string {
  const clean = billCode
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/gu, '');
  return `https://${TN_VOTES_HOST}/apps/BillInfo/Default?BillNumber=${encodeURIComponent(clean)}&GA=${String(ga)}`;
}

export type TnBillLink = {
  readonly url: string;
  readonly billCode: string;
  readonly ga: string;
};

const BILL_INFO_PATH_RE = /^\/apps\/BillInfo\/Default(?:\.aspx)?$/iu;
const BILL_INDEX_PATH_RE = /^\/apps\/Indexes\/BillIndex(?:\.aspx)?$/iu;
const VOTE_BLOCK_HEAD_RE = /^([A-Z]{1,4}\d+)\s+by\s+.+?\s+-\s+([^:]+):\s*(.*)$/iu;
const TRAILING_DATE_RE = /\b(\d{1,2}\/\d{1,2}\/\d{4})\s*$/u;
const AYES_COUNT_RE = /^Ayes[\s.:]+(\d+)$/iu;
const NOES_COUNT_RE = /^Noes[\s.:]+(\d+)$/iu;
const PNV_COUNT_RE = /^Present\s+and\s+not\s+voting[\s.:]+(\d+)$/iu;
const AYE_LIST_RE = /^(?:Representatives|Senators)\s+voting\s+Aye\s+were:\s*(.+)$/iu;
const NO_LIST_RE = /^(?:Representatives|Senators)\s+voting\s+No\s+were:\s*(.+)$/iu;
const PNV_LIST_RE =
  /^(?:Representatives|Senators)\s+present\s+and\s+not\s+voting\s+were:\s*(.+)$/iu;
const TRAILING_COUNT_RE = /\s*--\s*\d+\.?\s*$/u;

function isOfficialTnUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && TN_OFFICIAL_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

function normalizeTnBill(code: string): string | null {
  const match = /^([A-Z]{1,4})0*(\d+)$/iu.exec(code.trim().toUpperCase());
  return match === null ? null : measureId(match[1] ?? '', match[2] ?? '');
}

/** Extracts `BillIndex?startNum=...&endNum=...&ga=...` range URLs from `BillsByIndex`. */
export function parseTnBillRangeLinks(html: string, baseUrl: string): string[] {
  const $ = load(html);
  const seen = new Set<string>();
  const out: string[] = [];
  $('body')
    .first()
    .find('a[href]')
    .each((_, el) => {
      const href = $(el).attr('href');
      if (href === undefined) return;
      let resolved: URL;
      try {
        resolved = new URL(href.trim(), baseUrl);
      } catch {
        return;
      }
      if (!isOfficialTnUrl(resolved.href)) return;
      if (!BILL_INDEX_PATH_RE.test(resolved.pathname)) return;
      if (seen.has(resolved.href)) return;
      seen.add(resolved.href);
      out.push(resolved.href);
    });
  return out;
}

/** Extracts `BillInfo/Default?BillNumber=...&GA=...` bill page links from a `BillIndex` page. */
export function parseTnBillLinks(html: string, baseUrl: string): TnBillLink[] {
  const $ = load(html);
  const seen = new Set<string>();
  const out: TnBillLink[] = [];
  $('body')
    .first()
    .find('a[href]')
    .each((_, el) => {
      const href = $(el).attr('href');
      if (href === undefined) return;
      let resolved: URL;
      try {
        resolved = new URL(href.trim(), baseUrl);
      } catch {
        return;
      }
      if (!isOfficialTnUrl(resolved.href)) return;
      if (!BILL_INFO_PATH_RE.test(resolved.pathname)) return;
      const billCode = (resolved.searchParams.get('BillNumber') ?? '').trim().toUpperCase();
      const ga = (resolved.searchParams.get('GA') ?? resolved.searchParams.get('ga') ?? '').trim();
      if (billCode === '' || !/^\d{2,3}$/u.test(ga)) return;
      const canonical = tnBillInfoUrl(billCode, ga);
      if (seen.has(canonical)) return;
      seen.add(canonical);
      out.push({ url: canonical, billCode, ga });
    });
  return out;
}

function parseTnNameList(raw: string): string[] {
  const stripped = squash(raw.replace(TRAILING_COUNT_RE, '')).replace(/\.$/u, '');
  if (stripped === '' || /^none$/iu.test(stripped)) return [];
  const out: string[] = [];
  for (const part of stripped.split(',')) {
    const token = squash(part).replace(/\.$/u, '');
    if (token === '' || /^none$/iu.test(token)) continue;
    out.push(token);
  }
  return out;
}

type VoteBlock = {
  readonly billCode: string;
  readonly venue: string;
  readonly headerRest: string;
  readonly lines: string[];
};

function extractPanelVoteBlocks(panelHtml: string): VoteBlock[] {
  const lines = panelHtml
    .split(/<br\s*\/?>/iu)
    .map((fragment) => squash(load(`<div>${fragment}</div>`)('div').first().text()))
    .filter((line) => line !== '');

  const blocks: VoteBlock[] = [];
  let current: VoteBlock | null = null;

  for (const line of lines) {
    const head = VOTE_BLOCK_HEAD_RE.exec(line);
    if (head !== null) {
      current = {
        billCode: (head[1] ?? '').toUpperCase(),
        venue: squash(head[2] ?? ''),
        headerRest: squash(head[3] ?? ''),
        lines: [],
      };
      blocks.push(current);
      continue;
    }
    if (current !== null) {
      current.lines.push(line);
    }
  }
  return blocks;
}

function parseTnPanel(
  panelHtml: string,
  bodyKey: 'tn-house' | 'tn-senate',
  ga: string,
  docUrl: string,
  ctx: NativeContext,
  counts: Counts,
): ParsedRollCall[] {
  const out: ParsedRollCall[] = [];
  const blocks = extractPanelVoteBlocks(panelHtml);

  for (const block of blocks) {
    // Strictly keep floor roll calls; exclude committee and subcommittee votes.
    if (!/^FLOOR\s+VOTE$/iu.test(block.venue)) {
      bump(counts, 'committee_votes_skipped');
      continue;
    }

    let dateRaw: string | null = null;
    let motionText = block.headerRest;
    const headDate = TRAILING_DATE_RE.exec(motionText);
    if (headDate !== null) {
      dateRaw = headDate[1] ?? null;
      motionText = squash(motionText.slice(0, headDate.index));
    } else if (block.lines[0] !== undefined) {
      const lineDate = TRAILING_DATE_RE.exec(block.lines[0]);
      if (lineDate !== null) {
        dateRaw = lineDate[1] ?? null;
        const prefix = squash(block.lines[0].slice(0, lineDate.index));
        motionText = squash(`${motionText} ${prefix}`);
      }
    }

    let statedYes: number | null = null;
    let statedNo: number | null = null;
    let statedPnv = 0;
    let outcomeWord = '';
    let isVoiceVote = false;
    const yesNames: string[] = [];
    const noNames: string[] = [];
    const pnvNames: string[] = [];

    for (const line of block.lines) {
      if (/^Voice\s+Vote\b/iu.test(line)) {
        isVoiceVote = true;
        continue;
      }
      if (outcomeWord === '' && /^(?:Passed|Failed|Adopted|Defeated|Tabled|Lost)\b/iu.test(line)) {
        outcomeWord = line;
        continue;
      }
      const ayeCount = AYES_COUNT_RE.exec(line);
      if (ayeCount !== null) {
        statedYes = Number(ayeCount[1]);
        continue;
      }
      const noCount = NOES_COUNT_RE.exec(line);
      if (noCount !== null) {
        statedNo = Number(noCount[1]);
        continue;
      }
      const pnvCount = PNV_COUNT_RE.exec(line);
      if (pnvCount !== null) {
        statedPnv = Number(pnvCount[1]);
        continue;
      }
      const ayeList = AYE_LIST_RE.exec(line);
      if (ayeList?.[1] !== undefined) {
        appendAll(yesNames, parseTnNameList(ayeList[1]));
        continue;
      }
      const noList = NO_LIST_RE.exec(line);
      if (noList?.[1] !== undefined) {
        appendAll(noNames, parseTnNameList(noList[1]));
        continue;
      }
      const pnvList = PNV_LIST_RE.exec(line);
      if (pnvList?.[1] !== undefined) {
        appendAll(pnvNames, parseTnNameList(pnvList[1]));
      }
    }

    if (isVoiceVote || statedYes === null || statedNo === null) continue;

    const voteDate = dateRaw !== null ? usDate(dateRaw) : null;
    if (voteDate === null) {
      bump(counts, 'rows_bad_date');
      continue;
    }
    if (ctx.from !== undefined && voteDate < ctx.from) {
      bump(counts, 'before_from');
      continue;
    }

    if (ctx.chambers[bodyKey] === undefined) {
      bump(counts, 'chamber_unknown');
      continue;
    }
    const session = sessionFor(
      ctx.sessions,
      voteDate,
      (s) => ga === '' || s.identifier === ga || s.identifier.startsWith(ga),
      ga || null,
    );
    if (session === null) {
      bump(counts, 'session_unknown');
      continue;
    }

    const billIdentifier = normalizeTnBill(block.billCode);
    const cleanMotion = motionText !== '' ? motionText : 'Floor Roll Call';
    const result: 'pass' | 'fail' = /\b(?:fail|defeat|lost|table)\b/iu.test(outcomeWord)
      ? 'fail'
      : /\b(?:pass|adopt)\b/iu.test(outcomeWord)
        ? 'pass'
        : statedYes > statedNo
          ? 'pass'
          : 'fail';

    const countPairs: [string, number][] = [
      ['yes', statedYes],
      ['no', statedNo],
    ];
    const tallies: { option: string; stated: number; listed: number }[] = [
      { option: 'yes', stated: statedYes, listed: yesNames.length },
      { option: 'no', stated: statedNo, listed: noNames.length },
    ];
    if (statedPnv > 0 || pnvNames.length > 0) {
      countPairs.push(['not voting', statedPnv]);
      tallies.push({ option: 'not voting', stated: statedPnv, listed: pnvNames.length });
    }

    const votes = [
      ...yesNames.map((name) => ({ option: 'yes', name })),
      ...noNames.map((name) => ({ option: 'no', name })),
      ...pnvNames.map((name) => ({ option: 'not voting', name })),
    ];

    const key = [
      TN_VOTES_PARSER_ID,
      ga || session.identifier,
      bodyKey,
      block.billCode,
      voteDate,
      cleanMotion.toUpperCase(),
      String(statedYes),
      String(statedNo),
      String(statedPnv),
    ].join('|');

    out.push({
      key,
      bodyKey,
      sessionId: session.id,
      motionText: cleanMotion,
      motionClassification: /\b(?:passage|third\s+consideration|adopt|concur|override)\b/iu.test(
        cleanMotion,
      )
        ? '{passage}'
        : '{}',
      startDate: voteDate,
      result,
      billIdentifier,
      counts: countPairs,
      votes,
      tallies,
      sourceUrl: docUrl,
      dedupeKey: null,
      venue: 'floor',
    });
  }

  return out;
}

/**
 * Parses Tennessee General Assembly bill detail HTML pages (`<li id="tabpanel-votes">` ->
 * `pnlHouseVotes` and `pnlSenateVotes`) into Open States dump-shaped rows, strictly filtering to
 * `FLOOR VOTE:` blocks and verifying stated tallies against member lists.
 */
export function parseRollCalls(
  documents: readonly NativeDocument[],
  ctx: NativeContext,
): OwnSiteResult {
  const counts: Counts = {};
  const parsedCalls: ParsedRollCall[] = [];

  for (const doc of documents) {
    if (!isOfficialTnUrl(doc.url)) {
      bump(counts, 'unofficial_host_skipped');
      continue;
    }
    const parsedUrl = new URL(doc.url);
    if (!BILL_INFO_PATH_RE.test(parsedUrl.pathname)) {
      throw new OwnSiteFormatError('tn-votes document URL is not a BillInfo detail page');
    }
    const ga = (parsedUrl.searchParams.get('GA') ?? parsedUrl.searchParams.get('ga') ?? '').trim();

    const $ = load(doc.body);
    const tabPanel = $('body').first().find('#tabpanel-votes');
    if (tabPanel.length === 0) {
      throw new OwnSiteFormatError('tn-votes bill page missing #tabpanel-votes');
    }

    const housePanel = tabPanel.find('[id="pnlHouseVotes"] p').first();
    if (housePanel.length > 0) {
      const calls = parseTnPanel(housePanel.html() ?? '', 'tn-house', ga, doc.url, ctx, counts);
      for (const call of calls) parsedCalls.push(call);
    }

    const senatePanel = tabPanel.find('[id="pnlSenateVotes"] p').first();
    if (senatePanel.length > 0) {
      const calls = parseTnPanel(senatePanel.html() ?? '', 'tn-senate', ga, doc.url, ctx, counts);
      for (const call of calls) parsedCalls.push(call);
    }
  }

  return assembleRows(
    parsedCalls,
    { ...ctx, url: documents[0]?.url ?? tnBillsByIndexUrl('115') },
    counts,
  );
}
