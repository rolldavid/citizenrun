// Tennessee Registry of Election Finance (tncamp) filed campaign finance report reader (DN-232):
// reads the candidate list then each candidate's newest filed report summary from
// `https://apps.tn.gov/tncamp/`.
//
// CRITICAL PRIVACY INVARIANT (DN-232, INV-75, INV-86):
// Tennessee report HTML pages display itemized donor tables containing donor names and HOME
// ADDRESSES. This reader streams/reads report HTML strictly in memory, strips itemized donor
// sections before extraction, extracts and returns ONLY the four summary figures (opening cash,
// raised, spent, closing cash) plus non-PII report period/date/metadata, and NEVER stores raw
// HTML pages or donor names/addresses anywhere.
import { IsoDateSchema } from '@citizenrun/shared';
import type { RunContext } from '../../lib/runner.ts';
import { AmountFormatError, parseCents } from '../../money/amounts.ts';
import { checkFiledReportBalance, validateFiledReports } from '../../money/state/filed-reports.ts';
import type { HeldFiledReport, StateFiledReport } from '../../money/state/types.ts';

export const TN_TNCAMP_SOURCE_ID = 'tn-ref-cf';
export const TN_TNCAMP_BASE = 'https://apps.tn.gov/tncamp';
export const TN_TNCAMP_CANDIDATE_LIST_URL = `${TN_TNCAMP_BASE}/public/cpsearch.htm`;
export const TN_TNCAMP_MAX_BYTES = 16 * 1024 * 1024;

export function tnReportUrl(reportId: string): string {
  return `${TN_TNCAMP_BASE}/public/viewreport.htm?reportId=${encodeURIComponent(reportId)}`;
}

export type TnReportLink = {
  readonly reportId: string;
  readonly reportName: string;
  readonly reportDate: string | null;
  readonly isAmended: boolean;
  readonly url: string;
};

export type TnCandidateEntry = {
  readonly candidateId: string;
  readonly candidateName: string;
  readonly officeText: string | null;
  readonly district: string | null;
  readonly electionYear: number;
  readonly reportLinks: readonly TnReportLink[];
};

function tnStripTags(html: string): string {
  return html
    .replace(/<[^>]+>/gu, ' ')
    .replace(/&nbsp;/giu, ' ')
    .replace(/&amp;/giu, '&')
    .replace(/&lt;/giu, '<')
    .replace(/&gt;/giu, '>')
    .replace(/&quot;/giu, '"')
    .replace(/&#39;/giu, "'")
    .replace(/\s+/gu, ' ')
    .trim();
}

function parseTnDate(raw: string): string | null {
  const trimmed = raw.trim();
  if (IsoDateSchema.safeParse(trimmed.slice(0, 10)).success) {
    const iso = trimmed.slice(0, 10);
    const d = new Date(`${iso}T00:00:00.000Z`);
    if (!Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === iso) return iso;
  }
  const mdy = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/u.exec(trimmed);
  if (mdy !== null) {
    const iso = `${mdy[3] ?? ''}-${(mdy[1] ?? '').padStart(2, '0')}-${(mdy[2] ?? '').padStart(2, '0')}`;
    const d = new Date(`${iso}T00:00:00.000Z`);
    if (!Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === iso) return iso;
  }
  return null;
}

function parseTnMoney(raw: string): number | null {
  const trimmed = raw.trim();
  if (trimmed === '') return null;
  const negParen = /^\(\s*\$?\s*([0-9,]+(?:\.\d{1,2})?)\s*\)$/u.exec(trimmed);
  const cleaned =
    negParen?.[1] !== undefined
      ? `-${negParen[1].replaceAll(',', '')}`
      : trimmed.replace(/^\$/u, '').replace(/(?<=\d),(?=\d)/gu, '');
  try {
    return parseCents(cleaned);
  } catch (error) {
    if (error instanceof AmountFormatError) return null;
    throw error;
  }
}

/**
 * Strips itemized donor/contributor/expenditure schedule sections from a Tennessee report HTML
 * page in memory so only the top-level summary figures can ever be inspected.
 */
function isolateTnSummarySection(html: string): string {
  // Remove scripts/styles first.
  const cleaned = html
    .replace(/<script\b[\s\S]*?<\/script>/giu, ' ')
    .replace(/<style\b[\s\S]*?<\/style>/giu, ' ');
  // Truncate before any itemized donor/contributor/expenditure schedule section.
  const cutoffPatterns = [
    /Itemized\s+Contributions/iu,
    /Schedule\s+A\b/iu,
    /Contributor\s+Name/iu,
    /Itemized\s+Disbursements/iu,
    /Itemized\s+Expenditures/iu,
    /Unitemized\s+and\s+Itemized\s+Contributors/iu,
    /Donor\s+Address/iu,
  ];
  let end = cleaned.length;
  for (const pattern of cutoffPatterns) {
    const match = pattern.exec(cleaned);
    if (match !== null && match.index < end) {
      end = match.index;
    }
  }
  return cleaned.slice(0, end);
}

/**
 * Parses a Tennessee tncamp candidate search results HTML table into `TnCandidateEntry` rows,
 * capturing only public candidate metadata and report links (never contact addresses).
 */
export function parseTnCandidateList(
  html: string,
  opts: { readonly defaultYear?: number } = {},
): TnCandidateEntry[] {
  const candidates: TnCandidateEntry[] = [];
  const trMatches = html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/giu);
  let headers: string[] | null = null;
  for (const tr of trMatches) {
    const body = tr[1] ?? '';
    const thCells = [...body.matchAll(/<th\b[^>]*>([\s\S]*?)<\/th>/giu)].map((m) =>
      tnStripTags(m[1] ?? '').toUpperCase(),
    );
    if (thCells.length > 0 && headers === null) {
      headers = thCells;
      continue;
    }
    const tdRaw = [...body.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/giu)].map((m) => m[1] ?? '');
    if (tdRaw.length === 0) continue;
    const cells = tdRaw.map(tnStripTags);

    const col = (names: readonly string[], fallbackIdx: number): string => {
      if (headers !== null) {
        const idx = headers.findIndex((h) => names.some((n) => h.includes(n)));
        if (idx >= 0) return cells[idx] ?? '';
      }
      return cells[fallbackIdx] ?? '';
    };

    const candidateName = col(['CANDIDATE', 'NAME'], 0);
    if (candidateName === '') continue;
    const officeText = col(['OFFICE'], 1) || null;
    const district = col(['DISTRICT', 'COUNTY'], 2) || null;
    const yearRaw = col(['ELECTION', 'YEAR'], 3);
    const yearMatch = /\b(20\d{2})\b/u.exec(yearRaw);
    const electionYear =
      yearMatch?.[1] !== undefined ? Number.parseInt(yearMatch[1], 10) : (opts.defaultYear ?? 0);
    if (electionYear < 1976 || electionYear > 2100) continue;

    const candIdMatch = /candidateId=([A-Za-z0-9_-]+)/iu.exec(body);
    const reportLinks: TnReportLink[] = [];
    for (const a of body.matchAll(
      /<a\b[^>]*href=["']([^"']*reportId=([A-Za-z0-9_-]+)[^"']*)["'][^>]*>([\s\S]*?)<\/a>/giu,
    )) {
      const href = a[1] ?? '';
      const reportId = a[2] ?? '';
      const label = tnStripTags(a[3] ?? '');
      if (reportId === '') continue;
      const url = href.startsWith('https://')
        ? href
        : href.startsWith('/')
          ? `https://apps.tn.gov${href}`
          : tnReportUrl(reportId);
      const dateMatch = /(\d{1,2}\/\d{1,2}\/\d{4}|\d{4}-\d{2}-\d{2})/u.exec(label);
      reportLinks.push({
        reportId,
        reportName: label || 'Campaign Financial Disclosure',
        reportDate: dateMatch?.[1] !== undefined ? parseTnDate(dateMatch[1]) : null,
        isAmended: /\bAMEND/iu.test(label),
        url,
      });
    }

    const candidateId =
      candIdMatch?.[1] ??
      reportLinks[0]?.reportId ??
      candidateName
        .toLowerCase()
        .replace(/[^a-z0-9]+/gu, '-')
        .replace(/^-|-$/gu, '');
    candidates.push({
      candidateId,
      candidateName,
      officeText,
      district,
      electionYear,
      reportLinks,
    });
  }
  return candidates;
}

/** Selects the newest non-superseded report link for a candidate. */
export function newestTnReportLink(links: readonly TnReportLink[]): TnReportLink | null {
  let best: TnReportLink | null = null;
  for (const link of links) {
    if (best === null) {
      best = link;
      continue;
    }
    const aDate = link.reportDate ?? '';
    const bDate = best.reportDate ?? '';
    if (
      aDate > bDate ||
      (aDate === bDate &&
        ((link.isAmended && !best.isAmended) ||
          (link.isAmended === best.isAmended && link.reportId > best.reportId)))
    ) {
      best = link;
    }
  }
  return best;
}

function extractTnAmount(text: string, patterns: readonly RegExp[]): number | null {
  for (const pattern of patterns) {
    const match = pattern.exec(text);
    if (match?.[1] !== undefined) {
      const cents = parseTnMoney(match[1]);
      if (cents !== null) return cents;
    }
  }
  return null;
}

export type TnParsedReport =
  | { readonly kind: 'report'; readonly report: StateFiledReport; readonly isShortForm: boolean }
  | { readonly kind: 'held'; readonly held: HeldFiledReport }
  | { readonly kind: 'unreadable' };

/**
 * Parses a Tennessee tncamp filed report HTML page strictly in memory, isolating ONLY the summary
 * section and discarding all donor/contributor tables so NO donor name or home address is ever
 * read or retained (DN-232 privacy invariant).
 *
 * Returns a balanced four-figure `StateFiledReport` (or `held` if `opening + raised - spent !==
 * closing`). Handles Tennessee short forms (balances only, no receipts/disbursements lines).
 */
export function parseTnReportSummary(
  html: string,
  meta: {
    readonly filerId: string;
    readonly reportId: string;
    readonly reportName?: string | null;
    readonly reportDate?: string | null;
    readonly isAmended?: boolean;
    readonly sourceUrl: string;
  },
): TnParsedReport {
  const summaryHtml = isolateTnSummarySection(html);
  const flat = tnStripTags(summaryHtml);
  const AMT = String.raw`(\(?-?\$?\s*[0-9,]+(?:\.\d{1,2})?\)?)`;

  const openingCashCents = extractTnAmount(flat, [
    new RegExp(`Beginning\\s+Balance[:\\s]+${AMT}`, 'iu'),
    new RegExp(`Balance\\s+on\\s+Hand\\s+at\\s+Beginning(?:\\s+of\\s+Period)?[:\\s]+${AMT}`, 'iu'),
    new RegExp(`Cash\\s+on\\s+Hand\\s+at\\s+Beginning[:\\s]+${AMT}`, 'iu'),
  ]);
  const raisedCents = extractTnAmount(flat, [
    new RegExp(`Total\\s+Receipts[:\\s]+${AMT}`, 'iu'),
    new RegExp(`Total\\s+Contributions(?:\\s+Received)?[:\\s]+${AMT}`, 'iu'),
  ]);
  const spentCents = extractTnAmount(flat, [
    new RegExp(`Total\\s+Disbursements[:\\s]+${AMT}`, 'iu'),
    new RegExp(`Total\\s+Expenditures[:\\s]+${AMT}`, 'iu'),
  ]);
  const closingCashCents = extractTnAmount(flat, [
    new RegExp(`Ending\\s+Balance[:\\s]+${AMT}`, 'iu'),
    new RegExp(
      `Balance\\s+on\\s+Hand\\s+at\\s+(?:Close|End)(?:\\s+of\\s+Period)?[:\\s]+${AMT}`,
      'iu',
    ),
    new RegExp(`Cash\\s+on\\s+Hand\\s+at\\s+(?:Close|End)[:\\s]+${AMT}`, 'iu'),
  ]);

  const periodMatch =
    /(?:Reporting\s+Period|Period\s+Covered|Period)[:\s]+(\d{1,2}\/\d{1,2}\/\d{4}|\d{4}-\d{2}-\d{2})\s*(?:to|through|-|–)\s*(\d{1,2}\/\d{1,2}\/\d{4}|\d{4}-\d{2}-\d{2})/iu.exec(
      flat,
    );
  const filedMatch =
    /(?:Date\s+Filed|Filed\s+Date|Received\s+Date)[:\s]+(\d{1,2}\/\d{1,2}\/\d{4}|\d{4}-\d{2}-\d{2})/iu.exec(
      flat,
    );

  const periodFromRaw = periodMatch?.[1] !== undefined ? parseTnDate(periodMatch[1]) : null;
  const periodToRaw = periodMatch?.[2] !== undefined ? parseTnDate(periodMatch[2]) : null;
  const filedDate =
    (filedMatch?.[1] !== undefined ? parseTnDate(filedMatch[1]) : null) ??
    meta.reportDate ??
    periodToRaw;

  const periodTo = periodToRaw ?? filedDate;
  if (periodTo === null || filedDate === null) {
    return { kind: 'unreadable' };
  }
  const periodFrom = periodFromRaw !== null && periodFromRaw <= periodTo ? periodFromRaw : periodTo;

  const shortFormDetected =
    /\bSHORT\s+FORM\b/iu.test(flat) ||
    (openingCashCents !== null &&
      closingCashCents !== null &&
      raisedCents === null &&
      spentCents === null);

  if (shortFormDetected && openingCashCents !== null && closingCashCents !== null) {
    const report: StateFiledReport = {
      filerId: meta.filerId,
      reportId: meta.reportId,
      isAmendment: meta.isAmended === true || /\bAMEND/iu.test(flat),
      reportName: meta.reportName ?? 'Short Form',
      periodFrom,
      periodTo,
      reportDate: filedDate,
      openingCashCents,
      raisedCents: raisedCents ?? 0,
      spentCents: spentCents ?? 0,
      closingCashCents,
      loansIncludedInRaised: true,
      carryForwardIncludedInRaised: false,
      sourceUrl: meta.sourceUrl,
      isShortForm: true,
    };
    const check = checkFiledReportBalance(report);
    if (!check.ok) return { kind: 'held', held: check.held };
    return { kind: 'report', report, isShortForm: true };
  }

  if (
    openingCashCents === null ||
    raisedCents === null ||
    spentCents === null ||
    closingCashCents === null
  ) {
    return { kind: 'unreadable' };
  }

  const report: StateFiledReport = {
    filerId: meta.filerId,
    reportId: meta.reportId,
    isAmendment: meta.isAmended === true || /\bAMEND/iu.test(flat),
    reportName: meta.reportName ?? null,
    periodFrom,
    periodTo,
    reportDate: filedDate,
    openingCashCents,
    raisedCents,
    spentCents,
    closingCashCents,
    loansIncludedInRaised: true,
    carryForwardIncludedInRaised: false,
    sourceUrl: meta.sourceUrl,
    isShortForm: false,
  };
  const check = checkFiledReportBalance(report);
  if (!check.ok) {
    return { kind: 'held', held: check.held };
  }
  return { kind: 'report', report, isShortForm: false };
}

async function fetchTnHtmlInMemory(ctx: RunContext, url: string): Promise<string | null> {
  let body = '';
  const result = await ctx.fetcher.stream({ url, class: 'adapter' }, async (stream) => {
    const chunks: Buffer[] = [];
    let bytes = 0;
    for await (const chunk of stream) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
      bytes += buf.length;
      if (bytes > TN_TNCAMP_MAX_BYTES) {
        stream.destroy();
        return 'abort';
      }
      chunks.push(buf);
    }
    body = Buffer.concat(chunks).toString('utf8');
    return 'done';
  });
  return result.kind === 'streamed' && result.status >= 200 && result.status <= 299 ? body : null;
}

/**
 * Reads Tennessee candidate list then each candidate's newest filed report summary from tncamp,
 * streaming HTML strictly in memory and keeping ONLY the four summary totals + non-PII metadata
 * (never storing raw HTML pages or donor names/addresses).
 */
export async function readTnFiledReports(
  ctx: RunContext,
  opts: { readonly electionYear: number; readonly listUrl?: string },
): Promise<{
  readonly candidates: TnCandidateEntry[];
  readonly reports: StateFiledReport[];
  readonly held: HeldFiledReport[];
  readonly superseded: number;
  readonly shortForms: number;
  readonly withoutReport: number;
}> {
  const listHtml = await fetchTnHtmlInMemory(ctx, opts.listUrl ?? TN_TNCAMP_CANDIDATE_LIST_URL);
  if (listHtml === null) {
    return {
      candidates: [],
      reports: [],
      held: [],
      superseded: 0,
      shortForms: 0,
      withoutReport: 0,
    };
  }
  const candidates = parseTnCandidateList(listHtml, { defaultYear: opts.electionYear }).filter(
    (cand) => cand.electionYear === opts.electionYear,
  );
  const rawReports: StateFiledReport[] = [];
  const preHeld: HeldFiledReport[] = [];
  let shortForms = 0;
  let withoutReport = 0;

  for (const cand of candidates) {
    const newest = newestTnReportLink(cand.reportLinks);
    if (newest === null) {
      withoutReport += 1;
      continue;
    }
    const reportHtml = await fetchTnHtmlInMemory(ctx, newest.url);
    if (reportHtml === null) continue;
    // Parse immediately and discard `reportHtml` — never stored to disk, bucket, or logs.
    const parsed = parseTnReportSummary(reportHtml, {
      filerId: cand.candidateId,
      reportId: newest.reportId,
      reportName: newest.reportName,
      reportDate: newest.reportDate,
      isAmended: newest.isAmended,
      sourceUrl: newest.url,
    });
    if (parsed.kind === 'report') {
      rawReports.push(parsed.report);
      if (parsed.isShortForm) shortForms += 1;
    } else if (parsed.kind === 'held') {
      preHeld.push(parsed.held);
    }
  }

  const validated = validateFiledReports(rawReports);
  return {
    candidates,
    reports: validated.valid,
    held: [...preHeld, ...validated.held],
    superseded: validated.superseded,
    shortForms,
    withoutReport,
  };
}
