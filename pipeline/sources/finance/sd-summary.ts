// South Dakota Secretary of State campaign-finance summary and cash-on-hand reader.
// Navigates Search.aspx (committee IDs) -> SearchResults.aspx?cid=<id> (filed statements) ->
// root Document.aspx?DocumentID=<id>&type=doc (NOT under /Search/).
//
// Critical rules enforced here:
// - Scanned image PDFs (`type=img` or PDFs lacking a readable text layer) are skipped and counted.
// - Every parsed PDF summary MUST pass the arithmetic balance check (`opening + raised - spent ==
//   closing` within $1) and carry a valid report period end date (`<= today`).
// - Negative balances are withheld (never clamped to 0), transfers are dropped, and candidate or
//   treasurer email/phone/home addresses in PDF text are never stored, logged, or returned.
import { load } from 'cheerio';
import { PdfUnreadable, extractPdfText } from '../../crawlers/text-pdf.ts';
import type { ContestJurisdiction, ContestOffice } from '../../filings/types.ts';
import type { RunContext } from '../../lib/runner.ts';
import type { FinanceAdapter, FinanceBalance, FinanceEdition } from '../finance.ts';
import {
  byteOrder,
  datedCashBalance,
  ensureSummaryEdition,
  isTransferText,
  normaliseDistrictToken,
  oneSpace,
  parseIsoDate,
  parseMoneyCents,
  readStoredSummaryBalances,
  resolveSummaryOffice,
  sanitizeFilerName,
  streamRequestBuffer,
  validElectionCycleYear,
  withholdNegative,
} from './common.ts';
import type { FinanceSummaryCounts, FinanceSummaryRow, StoredSummaryPayload } from './types.ts';
import { emptySummaryCounts } from './types.ts';
import { sortSummaryRows } from './vendor-portal.ts';

export const SOURCE_IDS = ['sd-sos-cf'] as const;
export const SD_SUMMARY_SOURCE_ID = 'sd-sos-cf';
export const SD_SUMMARY_DATASET = 'sd-sos-cf-summary';
export const SD_SEARCH_URL = 'https://sdcfr.sdsos.gov/Search/Search.aspx';
export const SD_ROOT_URL = 'https://sdcfr.sdsos.gov';

/** Builds the committee filing list URL. */
export function sdCommitteeResultsUrl(cid: string): string {
  return `${SD_ROOT_URL}/Search/SearchResults.aspx?cid=${encodeURIComponent(cid)}`;
}

/**
 * Builds the PDF document URL at the site root (`/Document.aspx?DocumentID=...&type=doc`),
 * NEVER under `/Search/`.
 */
export function sdDocumentUrl(documentId: string): string {
  return `${SD_ROOT_URL}/Document.aspx?DocumentID=${encodeURIComponent(documentId)}&type=doc`;
}

export const SD_STATEWIDE_MAP: Readonly<Record<string, string>> = Object.freeze({
  Governor: 'governor',
  'Lieutenant Governor': 'statewide-executive-other',
  'Secretary of State': 'secretary-of-state',
  'Attorney General': 'attorney-general',
  'State Auditor': 'statewide-executive-other',
  'State Treasurer': 'state-treasurer',
  'Commissioner of School and Public Lands': 'statewide-executive-other',
  'Public Utilities Commissioner': 'utility-commission',
});

export type SdCommitteeRef = {
  readonly cid: string;
  readonly name: string;
  readonly officeText: string;
  readonly district: string | null;
};

export type SdFilingLink = {
  readonly documentId: string;
  readonly reportName: string;
  readonly filedDate: string | null;
  readonly isScan: boolean;
  readonly url: string;
};

export type SdPdfSummary = {
  readonly openingCents: number | null;
  readonly raisedCents: number;
  readonly spentCents: number;
  readonly closingCents: number;
  readonly reportDate: string;
  readonly electionYear: number | null;
  readonly balancesWithinTolerance: boolean;
};

const CID_QUERY = /[?&]cid=(\d+)/iu;
const DOC_ID_QUERY = /[?&]DocumentID=(\d+)/iu;
const SCAN_TYPE = /[?&]type=img\b/iu;

/** Extracts candidate committee IDs and names from `Search.aspx` HTML. */
export function parseSdCommitteeListHtml(html: string): SdCommitteeRef[] {
  const $ = load(html);
  const seen = new Map<string, SdCommitteeRef>();
  $('a[href]').each((_i, el) => {
    const href = $(el).attr('href') ?? '';
    const match = CID_QUERY.exec(href);
    if (match === null) {
      return;
    }
    const cid = match[1] ?? '';
    const name = sanitizeFilerName($(el).text());
    if (cid === '' || name === null) {
      return;
    }
    const row = $(el).closest('tr');
    const cells = row
      .find('td')
      .toArray()
      .map((td) => oneSpace($(td).text()));
    const officeCell = cells[1] ?? '';
    const district = normaliseDistrictToken(cells[2] ?? officeCell);
    if (!seen.has(cid)) {
      seen.set(cid, { cid, name, officeText: officeCell, district });
    }
  });
  return [...seen.values()].sort((a, b) => byteOrder(a.cid, b.cid));
}

/**
 * Extracts filed document links from `SearchResults.aspx?cid=<id>`, tagging `type=img` scans so
 * they are skipped and counted, and normalizing document URLs to root `/Document.aspx`.
 */
export function parseSdCommitteeFilingsHtml(html: string, today: string): SdFilingLink[] {
  const $ = load(html);
  const links: SdFilingLink[] = [];
  const seen = new Set<string>();
  $('a[href]').each((_i, el) => {
    const href = $(el).attr('href') ?? '';
    const docMatch = DOC_ID_QUERY.exec(href);
    if (docMatch === null) {
      return;
    }
    const documentId = docMatch[1] ?? '';
    if (documentId === '' || seen.has(documentId)) {
      return;
    }
    seen.add(documentId);
    const isScan = SCAN_TYPE.test(href);
    const reportName = oneSpace($(el).text());
    const rowText = oneSpace($(el).closest('tr').text());
    const dateMatch = /\b(\d{1,2}\/\d{1,2}\/\d{4}|\d{4}-\d{2}-\d{2})\b/u.exec(rowText);
    const filedDate = dateMatch === null ? null : parseIsoDate(dateMatch[1], today);
    links.push({
      documentId,
      reportName,
      filedDate,
      isScan,
      url: sdDocumentUrl(documentId),
    });
  });
  return links.sort(
    (a, b) =>
      byteOrder(b.filedDate ?? '', a.filedDate ?? '') || byteOrder(b.documentId, a.documentId),
  );
}

const AMOUNT_CAPTURE = /(\(?-?\s*\$?\s*-?\d{1,3}(?:,\d{3})*(?:\.\d{2})?\)?)/u;

function extractLabeledAmount(text: string, patterns: readonly RegExp[]): number | null {
  for (const pattern of patterns) {
    const match = pattern.exec(text);
    if (match !== null) {
      const amount = AMOUNT_CAPTURE.exec(match[1] ?? '');
      if (amount !== null) {
        const parsed = parseMoneyCents(amount[1]);
        if (parsed !== null) {
          return parsed;
        }
      }
    }
  }
  return null;
}

const SD_DATE_PATTERNS: readonly RegExp[] = [
  /(?:reporting\s+period(?:\s+ending|\s+end)?|period\s+ending|through|ending\s+date)\s*[:-]?\s*(\d{1,2}\/\d{1,2}\/\d{4}|\d{4}-\d{2}-\d{2}|[A-Za-z]+\s+\d{1,2},?\s+\d{4})/iu,
  /(?:from\s+\d{1,2}\/\d{1,2}\/\d{4}\s+(?:to|through|-)\s+)(\d{1,2}\/\d{1,2}\/\d{4})/iu,
];

/**
 * Parses a machine-readable South Dakota campaign finance disclosure PDF text into opening,
 * raised (including in-kind), spent, closing cash, and report period end date, running an
 * arithmetic balance check (`opening + raised - spent == closing` within $1). Never retains any
 * email, phone, or home address lines from the PDF.
 */
export function parseSdPdfSummaryText(text: string, today: string): SdPdfSummary | null {
  if (text.trim() === '' || isTransferText(text.slice(0, 120))) {
    return null;
  }
  let reportDate: string | null = null;
  for (const pattern of SD_DATE_PATTERNS) {
    const match = pattern.exec(text);
    if (match !== null) {
      reportDate = parseIsoDate(match[1], today);
      if (reportDate !== null) {
        break;
      }
    }
  }
  if (reportDate === null) {
    return null;
  }

  const openingCents = extractLabeledAmount(text, [
    /(?:beginning\s+balance|opening\s+cash\s+balance|cash\s+on\s+hand\s+at\s+beginning\s+of\s+period)\s*[:-]?\s*([^\n]{1,40})/iu,
  ]);
  const baseRaised = extractLabeledAmount(text, [
    /(?:total\s+(?:monetary\s+)?contributions(?:\s+and\s+other\s+receipts)?|total\s+receipts|total\s+direct\s+contributions)\s*[:-]?\s*([^\n]{1,40})/iu,
  ]);
  const inKind = extractLabeledAmount(text, [
    /(?:total\s+in[- ]kind\s+contributions)\s*[:-]?\s*([^\n]{1,40})/iu,
  ]);
  const spentCents = extractLabeledAmount(text, [
    /(?:total\s+expenditures(?:\s+and\s+disbursements)?|total\s+disbursements|total\s+spending)\s*[:-]?\s*([^\n]{1,40})/iu,
  ]);
  const closingCents = extractLabeledAmount(text, [
    /(?:ending\s+cash\s+(?:balance|on\s+hand)|closing\s+cash\s+(?:balance|on\s+hand)|cash\s+on\s+hand\s+at\s+close\s+of\s+period|ending\s+balance)\s*[:-]?\s*([^\n]{1,40})/iu,
  ]);

  if (baseRaised === null || spentCents === null || closingCents === null) {
    return null;
  }
  const hasCombinedTotal = /total\s+contributions\s+and\s+other\s+receipts|total\s+receipts/iu.test(
    text,
  );
  const raisedCents = !hasCombinedTotal && inKind !== null ? baseRaised + inKind : baseRaised;

  const balancesWithinTolerance =
    openingCents === null || Math.abs(openingCents + baseRaised - spentCents - closingCents) <= 100;

  const cycleMatch =
    /\b(20\d{2})\s+(?:general|primary|election|pre-general|post-general|year[- ]end)/iu.exec(text);
  const electionYear = cycleMatch !== null ? validElectionCycleYear(cycleMatch[1], today) : null;

  return {
    openingCents,
    raisedCents,
    spentCents,
    closingCents,
    reportDate,
    electionYear,
    balancesWithinTolerance,
  };
}

/** Builds a `FinanceSummaryRow` from a verified South Dakota committee + PDF summary. */
export function buildSdSummaryRow(input: {
  readonly committee: SdCommitteeRef;
  readonly filing: SdFilingLink;
  readonly pdf: SdPdfSummary;
  readonly counts?: FinanceSummaryCounts;
}): FinanceSummaryRow | null {
  const counts = input.counts ?? emptySummaryCounts();
  if (!input.pdf.balancesWithinTolerance) {
    counts.unbalancedSkipped += 1;
    return null;
  }
  const raisedCents = withholdNegative(input.pdf.raisedCents, () => {
    counts.negativeWithheld += 1;
  });
  const spentCents = withholdNegative(input.pdf.spentCents, () => {
    counts.negativeWithheld += 1;
  });
  const cashOnHandCents = withholdNegative(input.pdf.closingCents, () => {
    counts.negativeWithheld += 1;
  });
  if (input.committee.officeText === '') {
    counts.incompleteSkipped += 1;
    return null;
  }
  counts.rowsEmitted += 1;
  return {
    state: 'SD',
    sourceId: SD_SUMMARY_SOURCE_ID,
    scope: 'state',
    filerId: input.committee.cid,
    filerName: input.committee.name,
    officeText: `${input.committee.officeText}|${input.committee.district ?? ''}|`,
    district: input.committee.district,
    jurisdictionText: null,
    electionYear: input.pdf.electionYear,
    raisedCents,
    spentCents,
    cashOnHandCents,
    reportDate: cashOnHandCents === null ? null : input.pdf.reportDate,
    sourceUrl: input.filing.url,
  };
}

export function resolveSdFinanceOffice(
  officeText: string,
  offices: readonly ContestOffice[],
  jurisdictions?: readonly ContestJurisdiction[],
): string | null {
  return resolveSummaryOffice({
    state: 'SD',
    officeText,
    offices,
    ...(jurisdictions === undefined ? {} : { jurisdictions }),
    statewideMap: SD_STATEWIDE_MAP,
    houseLabels: ['State Representative', 'House'],
    senateLabels: ['State Senator', 'Senate'],
  });
}

async function fetchBytes(ctx: RunContext, url: string): Promise<Uint8Array | null> {
  return streamRequestBuffer(ctx.fetcher, { url, class: 'dataset', method: 'GET', state: 'SD' });
}

async function fetchSdSummaryPayload(ctx: RunContext): Promise<StoredSummaryPayload | null> {
  const counts = emptySummaryCounts();
  const listBytes = await fetchBytes(ctx, SD_SEARCH_URL);
  if (listBytes === null) {
    return null;
  }
  const committees = parseSdCommitteeListHtml(Buffer.from(listBytes).toString('utf8'));
  const summaries: FinanceSummaryRow[] = [];

  for (const committee of committees) {
    counts.rowsRead += 1;
    const filingsBytes = await fetchBytes(ctx, sdCommitteeResultsUrl(committee.cid));
    if (filingsBytes === null) {
      continue;
    }
    const filings = parseSdCommitteeFilingsHtml(
      Buffer.from(filingsBytes).toString('utf8'),
      ctx.today,
    );
    const newestDoc = filings.find((filing) => !filing.isScan);
    if (newestDoc === undefined) {
      if (filings.some((filing) => filing.isScan)) {
        counts.scansSkipped += 1;
      }
      continue;
    }
    const pdfBytes = await fetchBytes(ctx, newestDoc.url);
    if (pdfBytes === null) {
      continue;
    }
    let pdfText: string;
    try {
      const extracted = await extractPdfText(pdfBytes, newestDoc.url);
      if (!extracted.hasTextLayer) {
        counts.scansSkipped += 1;
        continue;
      }
      pdfText = extracted.text;
    } catch (error) {
      if (error instanceof PdfUnreadable) {
        counts.scansSkipped += 1;
        continue;
      }
      throw error;
    }
    const parsed = parseSdPdfSummaryText(pdfText, ctx.today);
    if (parsed === null) {
      counts.incompleteSkipped += 1;
      continue;
    }
    const row = buildSdSummaryRow({ committee, filing: newestDoc, pdf: parsed, counts });
    if (row !== null) {
      summaries.push(row);
    }
  }

  const sorted = sortSummaryRows(summaries);
  const balances: FinanceBalance[] = [];
  for (const row of sorted) {
    const balance = datedCashBalance(row, ctx.today);
    if (balance !== null) {
      balances.push(balance);
    }
  }
  ctx.log.info('sd_finance.summary', { ...counts, balances: balances.length });
  return {
    sourceId: SD_SUMMARY_SOURCE_ID,
    state: 'SD',
    fetchedOn: ctx.today,
    balances,
    summaries: sorted,
  };
}

export function ensureSdFinanceEdition(ctx: RunContext): Promise<FinanceEdition | null> {
  return ensureSummaryEdition({
    ctx,
    dataset: SD_SUMMARY_DATASET,
    sourceUrl: SD_SEARCH_URL,
    freshDays: 1,
    fetchPayload: () => fetchSdSummaryPayload(ctx),
  });
}

export function createSdSosFinance(): FinanceAdapter {
  return {
    id: SD_SUMMARY_SOURCE_ID,
    state: 'SD',
    async *balances(ctx) {
      const edition = await ensureSdFinanceEdition(ctx);
      yield* readStoredSummaryBalances(ctx, edition);
    },
    async *registrations() {},
  };
}

export const sdSosFinance: FinanceAdapter = createSdSosFinance();
