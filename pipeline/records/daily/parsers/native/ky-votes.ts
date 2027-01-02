// Kentucky General Assembly roll-call parser (`ky-votes`): reads session bill listing pages
// (`https://apps.legislature.ky.gov/record/<session>/house_bills.html` and `senate_bills.html`)
// and per-bill consolidated vote history PDFs (`/record/<session>/<slug>/vote_history.pdf`,
// handed over as `pdfItemLines` text) covering both House and Senate roll calls with stated vs
// listed tally verification.
import { load } from 'cheerio';
import { bump } from '../../../openstates-build.ts';
import type { Counts } from '../../../openstates-build.ts';
import { OwnSiteFormatError, assembleRows } from '../common.ts';
import type { OwnSiteResult, ParsedRollCall } from '../common.ts';
import { PAGE_BREAK } from './pdf-lines.ts';
import { measureId, sessionFor, squash, usDate } from './common.ts';
import type { NativeContext, NativeDocument } from './common.ts';

export const KY_VOTES_PARSER_ID = 'ky-votes';
export const KY_VOTES_HOST = 'apps.legislature.ky.gov';

const KY_OFFICIAL_HOSTS: ReadonlySet<string> = new Set([
  'apps.legislature.ky.gov',
  'legislature.ky.gov',
]);

/** Derives Kentucky's session path segment (`2027RS` -> `27RS`, `26RS` -> `26RS`). */
export function kySessionSlug(sessionId: string): string | null {
  const four = /^20(\d{2})([A-Z0-9]+)$/iu.exec(sessionId.trim());
  if (four?.[1] !== undefined && four[2] !== undefined) {
    return `${four[1]}${four[2].toUpperCase()}`;
  }
  const two = /^(\d{2}[A-Z0-9]+)$/iu.exec(sessionId.trim());
  return two?.[1] !== undefined ? two[1].toUpperCase() : null;
}

/** Official Kentucky session record index URL. */
export function kyRecordUrl(sessionSlug: string): string {
  return `https://${KY_VOTES_HOST}/record/${sessionSlug}/record.html`;
}

/** Official Kentucky chamber bill index URL (`house_bills.html` or `senate_bills.html`). */
export function kyChamberBillsUrl(sessionSlug: string, chamber: 'house' | 'senate'): string {
  return `https://${KY_VOTES_HOST}/record/${sessionSlug}/${chamber}_bills.html`;
}

/** Official Kentucky consolidated per-bill vote history PDF URL. */
export function kyVoteHistoryUrl(sessionSlug: string, billSlug: string): string {
  const clean = billSlug
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]/gu, '');
  return `https://${KY_VOTES_HOST}/record/${sessionSlug}/${clean}/vote_history.pdf`;
}

const BILL_HREF_RE = /^((?:hb|sb|hr|sr|hcr|scr|hjr|sjr)\d+)\.html$/iu;
const PDF_PATH_RE = /^\/record\/([^/]+)\/([^/]+)\/vote_history\.pdf$/iu;
const RCS_LINE_RE = /\b(HB|SB|HR|SR|HCR|SCR|HJR|SJR)\s*0*(\d+)\b.*\b(?:RCS|RSN)#\s*(\d+)/iu;
const DATE_ONLY_RE = /^(\d{1,2}\/\d{1,2}\/\d{4})$/u;
const STATED_COUNT_RE = /^(YEAS|NAYS|ABSTAINED|PASSES|NOT VOTING):\t(\d+)$/iu;
const SECTION_HEADER_RE = /^(YEAS|NAYS|ABSTAINED|PASSES|NOT VOTING)\s*:\s*(\d+)$/iu;

function isOfficialKyUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && KY_OFFICIAL_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

/** Extracts measure slugs (`hb1`, `sb12`) from a Kentucky chamber bill index page. */
export function parseKyBillSlugs(html: string): string[] {
  const $ = load(html);
  const seen = new Set<string>();
  const out: string[] = [];
  $('body')
    .first()
    .find('a[href]')
    .each((_, el) => {
      const href = ($(el).attr('href') ?? '').trim();
      const base = href.split('/').at(-1) ?? '';
      const m = BILL_HREF_RE.exec(base);
      if (m?.[1] === undefined) return;
      const slug = m[1].toLowerCase();
      if (!seen.has(slug)) {
        seen.add(slug);
        out.push(slug);
      }
    });
  return out;
}

function mapKyOption(label: string): string {
  const upper = label.toUpperCase();
  if (upper === 'YEAS') return 'yes';
  if (upper === 'NAYS') return 'no';
  if (upper === 'NOT VOTING') return 'not voting';
  return 'abstain';
}

function parseKyPage(
  pageText: string,
  docUrl: string,
  pageIndex: number,
  ctx: NativeContext,
  counts: Counts,
): ParsedRollCall | null {
  const lines = pageText
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '');
  if (lines.length === 0) return null;

  const isHouse = lines.some((l) => /House of Representatives/iu.test(l));
  const isSenate = lines.some((l) => /SENATE/u.test(l));
  if (!isHouse && !isSenate) {
    throw new OwnSiteFormatError('ky-votes PDF page missing House/Senate chamber header');
  }
  const bodyKey = isHouse ? 'ky-house' : 'ky-senate';
  if (ctx.chambers[bodyKey] === undefined) {
    bump(counts, 'chamber_unknown');
    return null;
  }

  let billIdentifier: string | null = null;
  let rollCallNo = '';
  let date: string | null = null;
  let motionText = '';
  const stated: Record<string, number> = {};
  const listed: Record<string, number> = {};
  const votes: { readonly option: string; readonly name: string }[] = [];
  let activeOption: string | null = null;
  let dateIdx = -1;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? '';
    const rcsMatch = RCS_LINE_RE.exec(line);
    if (rcsMatch !== null && rollCallNo === '') {
      billIdentifier = measureId(rcsMatch[1] ?? '', rcsMatch[2] ?? '');
      rollCallNo = rcsMatch[3] ?? '';
      continue;
    }
    const dateMatch = DATE_ONLY_RE.exec(line);
    if (dateMatch?.[1] !== undefined && date === null) {
      date = usDate(dateMatch[1]);
      dateIdx = i;
      continue;
    }
    const statedMatch = STATED_COUNT_RE.exec(line);
    if (statedMatch !== null) {
      const opt = mapKyOption(statedMatch[1] ?? '');
      stated[opt] = (stated[opt] ?? 0) + Number(statedMatch[2]);
      continue;
    }
    const secMatch = SECTION_HEADER_RE.exec(line);
    if (secMatch !== null) {
      activeOption = mapKyOption(secMatch[1] ?? '');
      if (stated[activeOption] === undefined) {
        stated[activeOption] = Number(secMatch[2]);
      }
      continue;
    }
    if (activeOption !== null) {
      for (const token of line.split('\t')) {
        const name = squash(token);
        if (name === '') continue;
        votes.push({ option: activeOption, name });
        listed[activeOption] = (listed[activeOption] ?? 0) + 1;
      }
    }
  }

  if (dateIdx >= 0 && dateIdx + 1 < lines.length) {
    const nextLine = lines[dateIdx + 1] ?? '';
    if (!STATED_COUNT_RE.test(nextLine) && !SECTION_HEADER_RE.test(nextLine)) {
      motionText = squash(nextLine.split('\t')[0] ?? '');
    }
  }

  if (date === null || stated['yes'] === undefined || stated['no'] === undefined) {
    throw new OwnSiteFormatError('ky-votes PDF page missing date or YEAS/NAYS tally');
  }
  if (ctx.from !== undefined && date < ctx.from) {
    bump(counts, 'before_from');
    return null;
  }

  const pathMatch = PDF_PATH_RE.exec(new URL(docUrl).pathname);
  const slug = pathMatch?.[1] ?? '';
  const yearPrefix = date.slice(0, 4);
  const session = sessionFor(
    ctx.sessions,
    date,
    (s) =>
      s.identifier.toUpperCase() === `${yearPrefix}RS` ||
      kySessionSlug(s.identifier) === slug.toUpperCase() ||
      s.identifier.startsWith(yearPrefix),
    `${yearPrefix}RS`,
  );
  if (session === null) {
    bump(counts, 'session_unknown');
    return null;
  }

  const statedYes = stated['yes'];
  const statedNo = stated['no'];
  const countPairs: [string, number][] = [
    ['yes', statedYes],
    ['no', statedNo],
  ];
  const tallies: { option: string; stated: number; listed: number }[] = [
    { option: 'yes', stated: statedYes, listed: listed['yes'] ?? 0 },
    { option: 'no', stated: statedNo, listed: listed['no'] ?? 0 },
  ];
  for (const opt of ['abstain', 'not voting'] as const) {
    const sVal = stated[opt] ?? 0;
    const lVal = listed[opt] ?? 0;
    if (sVal > 0 || lVal > 0) {
      countPairs.push([opt, sVal]);
      tallies.push({ option: opt, stated: sVal, listed: lVal });
    }
  }

  const billFallback = pathMatch?.[2] ?? '';
  if (billIdentifier === null) {
    const bm = /^([a-z]+)0*(\d+)$/iu.exec(billFallback);
    if (bm !== null) billIdentifier = measureId(bm[1] ?? '', bm[2] ?? '');
  }

  const effectiveMotion = motionText || 'Floor Roll Call';
  return {
    key: `${KY_VOTES_PARSER_ID}|${slug || yearPrefix}|${bodyKey}|${billFallback}|${rollCallNo || String(pageIndex + 1)}`,
    bodyKey,
    sessionId: session.id,
    motionText: effectiveMotion,
    motionClassification: /\b(?:pass|adopt|concur|recede|override)\b/iu.test(effectiveMotion)
      ? '{passage}'
      : '{}',
    startDate: date,
    result: statedYes > statedNo ? 'pass' : 'fail',
    billIdentifier,
    counts: countPairs,
    votes,
    tallies,
    sourceUrl: docUrl,
    dedupeKey: null,
    venue: 'floor',
  };
}

/**
 * Parses Kentucky consolidated per-bill vote history PDFs (as `pdfItemLines` text) into Open
 * States dump-shaped rows with stated vs listed tally verification across both chambers.
 */
export function parseRollCalls(
  documents: readonly NativeDocument[],
  ctx: NativeContext,
): OwnSiteResult {
  const counts: Counts = {};
  const parsedCalls: ParsedRollCall[] = [];

  for (const doc of documents) {
    if (!isOfficialKyUrl(doc.url)) {
      bump(counts, 'unofficial_host_skipped');
      continue;
    }
    const pages = doc.body.split(PAGE_BREAK);
    pages.forEach((page, idx) => {
      const parsed = parseKyPage(page, doc.url, idx, ctx, counts);
      if (parsed !== null) parsedCalls.push(parsed);
    });
  }

  return assembleRows(
    parsedCalls,
    { ...ctx, url: documents[0]?.url ?? kyRecordUrl('27RS') },
    counts,
  );
}
