// Oklahoma State Auditor and Inspector school district audit reports reader (`ok-school-audits`).
//
// Reads public school district audits (`type=106`) for FY 2026 and FY 2025 from
// `https://www.sai.ok.gov/audit-reports/?type=106&rpp=500&years=2025` (and `years=2026`),
// selecting the newest audit paper for each district.
//
// Extraction and filing-reconciliation rules:
// - Extracts the `School District Officials` page (pages 2–4 of text or scanned PDFs with OCR
//   fallback): President, Vice-President, Clerk, and Board Members (excluding Superintendents,
//   Treasurers, Encumbrance Clerks, Minutes Clerks, and Auditors).
// - Handles auditors that omit the official list cleanly (`no_officials_page`).
// - Sets the audit effective date (`asOf`) to June 30 of the audit fiscal year (`YYYY-06-30`).
// - Reconciles June 2025 audits against Oklahoma State Election Board 2026 filings (70 O.S.
//   § 5-107A: five-year staggered seats, one seat up per year):
//   1. Drops any member whose seat went up in 2026 unless the 2026 filing shows the same person
//      (or a June 2026 audit confirms them).
//   2. Settles contested filings when a later audit names exactly one candidate from the contested
//      filing race.
// - Streams PDFs transiently in memory (`transientStream: true`) and strips all personal contact
//   details via `cleanRows`.
import { load } from 'cheerio';
import { extractPdfLines, PdfUnreadable } from '../../crawlers/text-pdf.ts';
import type {
  OkSchoolContest,
  OkUnopposedOfficial,
} from '../../filings/adapters/ok-filings/adapter.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  normalizeOkSchoolDistrictKey,
  okBoardPersonMatches,
} from '../state-local-rosters/ok-school-boards.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  hasUnsafeComma,
  holderName,
  rowCarriesContact,
  selectRotatingSlice,
  words,
} from '../state-local-rosters/types.ts';
import type {
  DirectoryRead,
  DirectoryRow,
  DirectorySource,
  HolderName,
} from '../state-local-rosters/types.ts';
import { containsPii, scrubPiiText } from '../state-local-rosters/unopposed-winners.ts';
import { ocrPdfPages } from './officer-page-extract.ts';

export const SOURCE_IDS = ['ok-school-audits'] as const;

export const OK_SCHOOL_AUDITS_KEY = 'ok-school-audits';
export const OK_SAI_SCHOOL_AUDITS_BASE = 'https://www.sai.ok.gov/audit-reports/?type=106&rpp=500';
export const OK_SAI_SCHOOL_AUDIT_YEARS = [2026, 2025] as const;
/**
 * Default nightly PDF budget for `ok-school-audits`, coordinated with
 * `DEFAULT_OK_SAI_TOWN_BUDGETS_MAX_REPORTS` (25) for a combined 60 reports/night on `www.sai.ok.gov`.
 */
export const DEFAULT_OK_SCHOOL_AUDITS_MAX_REPORTS = 35;

export const OK_SCHOOL_AUDITS: DirectorySource = {
  key: OK_SCHOOL_AUDITS_KEY,
  state: 'OK',
  name: 'Oklahoma State Auditor School District Audit Reports (FY 2025 and FY 2026)',
  publisher: 'Oklahoma State Auditor and Inspector',
  url: `${OK_SAI_SCHOOL_AUDITS_BASE}&years=2025`,
  hosts: ['www.sai.ok.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.sai.ok.gov/audit-reports/',
    sentence:
      'Public Oklahoma school district financial audit reports (type 106) published by the Oklahoma State Auditor and Inspector; streams PDFs strictly in memory and discards all non-board staff and contact details.',
    readOn: '2026-12-30',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'role', 'termEnd', 'selection', 'asOf'],
  notes:
    'Reads FY 2026 and FY 2025 Oklahoma school district audit reports (type=106), keeps the newest report per district, extracts the School District Officials page (pages 2-4 with OCR fallback), drops 2026 up-seat incumbents unless confirmed by 2026 filings, and settles contested filings corroborated by a later audit.',
};

const ALLOWED_OK_HOSTS: ReadonlySet<string> = new Set(['www.sai.ok.gov', 'sai.ok.gov']);
const MAX_INDEX_BYTES = 5_000_000;
const MAX_PDF_BYTES = 16_000_000;

function isAllowedOkUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'https:' && ALLOWED_OK_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

/** Builds the Oklahoma State Auditor type-106 school audit listing URL for `year` and page `pg`. */
export function okSchoolAuditsIndexUrl(year: number, pg = 1): string {
  return `${OK_SAI_SCHOOL_AUDITS_BASE}&years=${String(year)}${pg > 1 ? `&pg=${String(pg)}` : ''}`;
}

export type OkSchoolAuditIndexEntry = {
  readonly districtName: string;
  readonly districtKey: string;
  readonly districtCode: string | null;
  readonly county: string | null;
  readonly fiscalYear: number;
  readonly submittedOn: string | null;
  readonly pdfUrl: string;
};

const DISTRICT_CODE_RE = /\b((?:I|C|D|T|TC)[-\s]?0*\d{1,3})\b/iu;

function parseIsoOrUsDate(raw: string): string | null {
  const s = words(raw);
  const iso = /\b(20\d{2})-(\d{2})-(\d{2})\b/u.exec(s);
  if (iso?.[1] && iso[2] && iso[3]) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const us = /\b(\d{1,2})\/(\d{1,2})\/(20\d{2})\b/u.exec(s);
  if (us?.[1] && us[2] && us[3]) {
    return `${us[3]}-${us[1].padStart(2, '0')}-${us[2].padStart(2, '0')}`;
  }
  return null;
}

/** Parses one Oklahoma State Auditor type-106 school audit HTML index page into report entries. */
export function parseOkSchoolAuditIndexHtml(
  html: string,
  defaultFiscalYear: number,
  baseUrl = OK_SAI_SCHOOL_AUDITS_BASE,
): readonly OkSchoolAuditIndexEntry[] {
  const $ = load(html);
  const entries: OkSchoolAuditIndexEntry[] = [];
  const seen = new Set<string>();

  $('tr, .audit-row, li').each((_idx, el) => {
    const link = $(el)
      .find('a[href]')
      .toArray()
      .find((a) => /\.pdf(?:$|\?)/iu.test($(a).attr('href')?.trim() ?? ''));
    if (!link) return;

    const href = $(link).attr('href')?.trim() ?? '';
    let resolved: URL;
    try {
      resolved = new URL(href, baseUrl);
    } catch {
      return;
    }
    if (!ALLOWED_OK_HOSTS.has(resolved.hostname.toLowerCase())) return;
    if (seen.has(resolved.href)) return;

    const cells = $(el)
      .children('td')
      .toArray()
      .map((td) => words($(td).text()));
    const rowText = words($(el).text());
    const linkText = words($(link).text());
    const rawDistrict =
      cells.find((c) => /\b(?:school|isd|public\s+schools?)\b/iu.test(c)) ??
      (linkText !== '' && !/^(?:view|download|pdf|report)$/iu.test(linkText)
        ? linkText
        : (cells[0] ?? ''));

    const districtName = words(rawDistrict.replace(/\s*[-–—]\s*20\d{2}.*$/u, ''));
    if (districtName === '' || containsPii(districtName)) return;

    const codeMatch = DISTRICT_CODE_RE.exec(districtName);
    const districtCode = codeMatch?.[1] ? codeMatch[1].toUpperCase().replace(/\s+/gu, '-') : null;

    const countyCell = cells.find((c) => /\bcounty\b/iu.test(c));
    const county = countyCell ? words(countyCell.replace(/\s+County$/iu, '')) : null;

    const fyMatch = /\b(?:fy\s*|2024[-/]?|6\/?30\/?)(202[4-7])\b/iu.exec(
      `${rowText} ${resolved.pathname}`,
    );
    const fiscalYear = fyMatch?.[1] ? Number(fyMatch[1]) : defaultFiscalYear;
    const submittedOn = parseIsoOrUsDate(rowText);

    const districtKey = `${normalizeOkSchoolDistrictKey(districtName)}${districtCode ? `|${districtCode.toLowerCase()}` : ''}`;
    seen.add(resolved.href);
    entries.push({
      districtName,
      districtKey,
      districtCode,
      county,
      fiscalYear,
      submittedOn,
      pdfUrl: resolved.href,
    });
  });

  return entries;
}

/**
 * Deduplicates FY 2026 and FY 2025 Oklahoma school audit entries so only the newest report per
 * school district is downloaded and read.
 */
export function selectNewestOkSchoolAudits(
  entries: readonly OkSchoolAuditIndexEntry[],
): readonly OkSchoolAuditIndexEntry[] {
  const bestByDistrict = new Map<string, OkSchoolAuditIndexEntry>();
  for (const entry of entries) {
    const existing = bestByDistrict.get(entry.districtKey);
    if (existing === undefined) {
      bestByDistrict.set(entry.districtKey, entry);
      continue;
    }
    const newerYear = entry.fiscalYear > existing.fiscalYear;
    const sameYearNewerSub =
      entry.fiscalYear === existing.fiscalYear &&
      (entry.submittedOn ?? '') > (existing.submittedOn ?? '');
    if (newerYear || sameYearNewerSub) {
      bestByDistrict.set(entry.districtKey, entry);
    }
  }
  return [...bestByDistrict.values()].sort((a, b) => a.districtName.localeCompare(b.districtName));
}

const OFFICIALS_PAGE_HEADING_RE =
  /\b(?:school\s+district\s+officials|board\s+of\s+education|directory\s+of\s+officials|principal\s+officials|elected\s+officials)\b/iu;

const OK_SCHOOL_STAFF_RE =
  /\b(?:superintendent|assistant\s+superintendent|deputy\s+superintendent|treasurer|assistant\s+treasurer|encumbrance\s+clerk|minutes\s+clerk|activity\s+fund|custodian|business\s+manager|\bcfo\b|\bcpa\b|auditor|attorney|legal\s+counsel|principal|secretary\s+to|board\s+secretary)\b/iu;

const OK_BOARD_ROLE_RE =
  /^(Board\s+President|President|Board\s+Vice\s*[- ]?President|Vice\s*[- ]?President|Board\s+Clerk|Clerk|Deputy\s+Clerk|Board\s+Member|Member)$/iu;

export type OkSchoolAuditMember = {
  readonly holder: HolderName;
  readonly role: string;
  readonly quote: string;
};

export type OkSchoolAuditParseResult = {
  readonly status: 'ok' | 'no_officials_page' | 'held_overflow';
  readonly asOf: string;
  readonly members: readonly OkSchoolAuditMember[];
};

/**
 * Extracts board members from the `School District Officials` section (typically pages 2–4) of an
 * Oklahoma school district audit PDF. Excludes superintendents, treasurers, encumbrance clerks,
 * minutes clerks, and auditors, and returns `no_officials_page` cleanly when an auditor omits the
 * roster page (e.g., Leach, Cave Springs).
 */
export function parseOkSchoolAuditOfficialsPages(
  pages: readonly string[],
  fiscalYear: number,
): OkSchoolAuditParseResult {
  const asOf = `${String(fiscalYear)}-06-30`;
  const scanPages = pages.slice(0, 8);
  const candidatePages = scanPages.filter((p) => OFFICIALS_PAGE_HEADING_RE.test(p));
  if (candidatePages.length === 0) {
    return { status: 'no_officials_page', asOf, members: [] };
  }

  const found = new Map<string, OkSchoolAuditMember>();

  for (const page of candidatePages) {
    const lines = page
      .split(/\r?\n/u)
      .map((l) => words(scrubPiiText(l).text))
      .filter(Boolean);

    let inBoardSection = false;
    for (const line of lines) {
      if (/\b(?:board\s+of\s+education|school\s+district\s+officials)\b/iu.test(line)) {
        inBoardSection = true;
        continue;
      }
      if (
        /\b(?:superintendent\s+of\s+schools|school\s+district\s+treasurer|independent\s+auditor|table\s+of\s+contents)\b/iu.test(
          line,
        ) &&
        !OK_BOARD_ROLE_RE.test(line.split(/[:–—-]+/u)[0]?.trim() ?? '')
      ) {
        if (found.size > 0) inBoardSection = false;
        continue;
      }
      if (!inBoardSection && !/\b(?:president|vice\s*[- ]?president|clerk|member)\b/iu.test(line)) {
        continue;
      }
      if (OK_SCHOOL_STAFF_RE.test(line)) continue;

      let rawRole = '';
      let rawName = '';

      // Format 1: "President ...... Jane Doe" or "Vice-President: John Smith"
      const roleFirst =
        /^(Board\s+President|President|Board\s+Vice\s*[- ]?President|Vice\s*[- ]?President|Board\s+Clerk|Clerk|Deputy\s+Clerk|Board\s+Member|Member)\s*(?:[:–—-]|\.{2,}|\s{2,})\s*([A-Z][A-Za-z.'-]+(?:\s+[A-Z][A-Za-z.'-]+){1,3}(?:,?\s+(?:Jr\.?|Sr\.?|II|III|IV))?)$/u.exec(
          line,
        );
      // Format 2: "Jane Doe ...... President" or "Jane Doe, Vice-President"
      const nameFirst =
        /^([A-Z][A-Za-z.'-]+(?:\s+[A-Z][A-Za-z.'-]+){1,3}(?:,?\s+(?:Jr\.?|Sr\.?|II|III|IV))?)\s*(?:[,–—-]|\.{2,}|\s{2,})\s*(Board\s+President|President|Board\s+Vice\s*[- ]?President|Vice\s*[- ]?President|Board\s+Clerk|Clerk|Deputy\s+Clerk|Board\s+Member|Member)$/u.exec(
          line,
        );
      // Format 3: Space-separated role then name ("President Jane Doe")
      const spaceRoleFirst =
        /^(President|Vice\s*[- ]?President|Clerk|Deputy\s+Clerk|Member)\s+([A-Z][A-Za-z.'-]+(?:\s+[A-Z][A-Za-z.'-]+){1,3}(?:,?\s+(?:Jr\.?|Sr\.?|II|III|IV))?)$/u.exec(
          line,
        );

      if (roleFirst?.[1] && roleFirst[2]) {
        rawRole = words(roleFirst[1]);
        rawName = words(roleFirst[2]);
      } else if (nameFirst?.[1] && nameFirst[2]) {
        rawName = words(nameFirst[1]);
        rawRole = words(nameFirst[2]);
      } else if (spaceRoleFirst?.[1] && spaceRoleFirst[2]) {
        rawRole = words(spaceRoleFirst[1]);
        rawName = words(spaceRoleFirst[2]);
      } else {
        continue;
      }

      if (OK_SCHOOL_STAFF_RE.test(rawName) || containsPii(rawName)) continue;
      if (/\b(?:vacant|vacancy|none|open|tbd|n\/a)\b/iu.test(rawName)) continue;

      const holder = holderName(rawName);
      if (!holder?.first || !holder.last || hasUnsafeComma(rawName, holder)) continue;

      const key = `${holder.first.toLowerCase()}|${holder.last.toLowerCase()}`;
      if (!found.has(key)) {
        found.set(key, {
          holder,
          role: rawRole.replace(/^Board\s+/iu, ''),
          quote: words(`School District Officials (${asOf}): ${rawRole} — ${holder.full}`),
        });
      }
    }
  }

  if (found.size === 0) {
    return { status: 'no_officials_page', asOf, members: [] };
  }
  if (found.size > 7) {
    return { status: 'held_overflow', asOf, members: [] };
  }

  return {
    status: 'ok',
    asOf,
    members: [...found.values()],
  };
}

export type OkAuditFilingReconcileResult = {
  readonly rows: readonly DirectoryRow[];
  readonly dropped2026UpSeatMembers: readonly string[];
  readonly settledContestedSeats: readonly {
    readonly seat: string;
    readonly winner: string;
    readonly electionYear: number;
  }[];
};

/**
 * Reconciles Oklahoma school audit members against Oklahoma State Election Board filing data:
 * - For a June 2025 audit (`fiscalYear === 2025`), compares against 2026 filings: if a 2026
 *   unopposed/contested filing replaced a known prior seat-holder (or a member matches an outgoing
 *   2026-seat incumbent who did NOT re-file in 2026), drops that member so the remaining 4 of 5
 *   seats stay accurately seated.
 * - For any contested filing from an election year `<= fiscalYear` (e.g., Feb/Apr 2025 contested
 *   race vs June 2025 audit, or Feb/Apr 2026 contested race vs June 2026 audit), if the audit
 *   names EXACTLY ONE candidate from that contested race, settles that candidate with their seat
 *   number and term end!
 */
export function reconcileOkSchoolAuditWithFilings(input: {
  readonly entry: OkSchoolAuditIndexEntry;
  readonly parsed: OkSchoolAuditParseResult;
  readonly today: string;
  readonly contests?: readonly OkSchoolContest[];
  readonly unopposed2026?: readonly OkUnopposedOfficial[];
  /** Optional known incumbent name whose seat was up in the 2026 election cycle. */
  readonly seatUpIn2026Incumbents?: readonly string[];
}): OkAuditFilingReconcileResult {
  if (input.parsed.status !== 'ok' || input.parsed.members.length === 0) {
    return { rows: [], dropped2026UpSeatMembers: [], settledContestedSeats: [] };
  }

  const districtNorm = normalizeOkSchoolDistrictKey(input.entry.districtName);
  const matchingContests = (input.contests ?? []).filter(
    (c) => normalizeOkSchoolDistrictKey(c.entityName) === districtNorm,
  );
  const matching2026Unopposed = (input.unopposed2026 ?? []).filter(
    (u) => normalizeOkSchoolDistrictKey(u.entityName) === districtNorm,
  );

  // Settle contested filings whose election year is <= audit fiscalYear when exactly 1 candidate stands on the audit.
  const settledByMemberKey = new Map<
    string,
    { readonly seat: string; readonly termEnd: string | null; readonly electionYear: number }
  >();
  const settledContestedSeats: {
    readonly seat: string;
    readonly winner: string;
    readonly electionYear: number;
  }[] = [];

  for (const contest of matchingContests) {
    const completed = contest.latestCompleted;
    if (completed === null || !completed.contested) continue;
    if (completed.electionYear > input.entry.fiscalYear) continue;
    const matched = input.parsed.members.filter((m) =>
      completed.filers.some((filer) => okBoardPersonMatches(filer, m.holder.full)),
    );
    if (matched.length === 1 && matched[0]) {
      const winner = matched[0];
      const mKey = `${(winner.holder.first ?? '').toLowerCase()}|${(winner.holder.last ?? '').toLowerCase()}`;
      const seatLabel =
        contest.seatNumber !== null ? `Office ${String(contest.seatNumber)}` : contest.seatLabel;
      const termEnd =
        completed.termEndDate ?? `${String(completed.electionYear + contest.termYears)}-04-30`;
      settledByMemberKey.set(mKey, {
        seat: seatLabel,
        termEnd,
        electionYear: completed.electionYear,
      });
      settledContestedSeats.push({
        seat: seatLabel,
        winner: winner.holder.full,
        electionYear: completed.electionYear,
      });
    }
  }

  // For FY 2025 audits, drop any member whose seat went up in 2026 unless the 2026 filing shows the same name.
  const filers2026: string[] = [
    ...matching2026Unopposed.map((u) => u.candidateName),
    ...matchingContests.flatMap((c) => {
      const list: string[] = [];
      if (c.latestCompleted?.electionYear === 2026) list.push(...c.latestCompleted.filers);
      if (c.pendingRegular?.electionYear === 2026) list.push(...c.pendingRegular.filers);
      return list;
    }),
  ];

  const dropped2026UpSeatMembers: string[] = [];
  const rawRows: DirectoryRow[] = [];

  for (const member of input.parsed.members) {
    if (input.entry.fiscalYear <= 2025 && (input.seatUpIn2026Incumbents?.length ?? 0) > 0) {
      const wasUpIn2026 = (input.seatUpIn2026Incumbents ?? []).some((inc) =>
        okBoardPersonMatches(inc, member.holder.full),
      );
      if (wasUpIn2026) {
        const refiledIn2026 = filers2026.some((f) => okBoardPersonMatches(f, member.holder.full));
        if (!refiledIn2026) {
          dropped2026UpSeatMembers.push(member.holder.full);
          continue;
        }
      }
    }

    const mKey = `${(member.holder.first ?? '').toLowerCase()}|${(member.holder.last ?? '').toLowerCase()}`;
    const settled = settledByMemberKey.get(mKey);

    const row = directoryRow({
      directory: OK_SCHOOL_AUDITS_KEY,
      unit: {
        state: 'OK',
        kind: 'school_district',
        name: input.entry.districtName,
        county: input.entry.county,
      },
      officeTitle: 'Board of Education Member',
      bodyName: 'Board of Education',
      seat: settled?.seat ?? null,
      holder: member.holder,
      role: member.role,
      termEnd: settled?.termEnd ?? null,
      selection: 'elected',
      asOf: input.parsed.asOf,
      readOn: input.today,
      sourceUrl: input.entry.pdfUrl,
      quote: settled
        ? `${member.quote} [settled ${String(settled.electionYear)} contested ${settled.seat}]`
        : member.quote,
    });
    if (!rowCarriesContact(row)) {
      rawRows.push(row);
    }
  }

  return {
    rows: cleanRows(rawRows).rows,
    dropped2026UpSeatMembers,
    settledContestedSeats,
  };
}

async function streamOkBytes(
  ctx: RunContext,
  url: string,
  maxBytes: number,
): Promise<
  | { readonly kind: 'ok'; readonly url: string; readonly bytes: Uint8Array }
  | { readonly kind: 'refused'; readonly url: string; readonly status: number | null }
  | { readonly kind: 'deferred' }
  | { readonly kind: 'fetch_error'; readonly url: string }
> {
  if (!isAllowedOkUrl(url)) return { kind: 'fetch_error', url };
  const chunks: Uint8Array[] = [];
  const res = await ctx.fetcher.stream(
    {
      url,
      class: 'adapter',
      state: 'OK',
      maxBytes,
      transientStream: true,
      followRedirect: isAllowedOkUrl,
    },
    async (body) => {
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array)) return 'abort';
        chunks.push(chunk);
      }
      return 'done';
    },
  );
  if (res.kind !== 'streamed') return failureOf(url, res);
  if (res.aborted || res.status !== 200) return { kind: 'fetch_error', url };
  return { kind: 'ok', url: res.finalUrl, bytes: Buffer.concat(chunks) };
}

async function extractOkAuditPages(
  bytes: Uint8Array,
  ocrFallback?: (pdfBytes: Uint8Array) => Promise<readonly string[]>,
): Promise<readonly string[]> {
  let pages: readonly string[] = [];
  try {
    const extracted = await extractPdfLines(bytes);
    pages = extracted.text.split('\f');
  } catch (error) {
    if (!(error instanceof PdfUnreadable)) {
      pages = [];
    }
  }
  const front = pages.slice(0, 6);
  if (front.some((p) => OFFICIALS_PAGE_HEADING_RE.test(p) && words(p).length >= 40)) {
    return pages;
  }
  const ocr = await (ocrFallback ?? ocrPdfPages)(bytes).catch(() => []);
  return ocr.length > 0 ? ocr : pages;
}

export type OkSchoolAuditMergeRow =
  | {
      readonly unit: { readonly name: string; readonly county: string | null };
      readonly sourceUrl: string;
    }
  | {
      readonly unit_name: string;
      readonly unit_county?: string | null | undefined;
      readonly source_url: string;
    };

function okSchoolAuditRowDistrictKey(row: OkSchoolAuditMergeRow): string {
  const name = 'unit' in row ? row.unit.name : row.unit_name;
  const codeMatch = DISTRICT_CODE_RE.exec(name);
  const code = codeMatch?.[1] ? codeMatch[1].toUpperCase().replace(/\s+/gu, '-') : '';
  const county = ('unit' in row ? row.unit.county : row.unit_county) ?? '';
  return `${normalizeOkSchoolDistrictKey(name)}|${code.toLowerCase()}|${county.trim().toLowerCase()}`;
}

function okSchoolAuditRowUrl(row: OkSchoolAuditMergeRow): string {
  return 'sourceUrl' in row ? row.sourceUrl : row.source_url;
}

/**
 * Merges freshly read Oklahoma school audit rows into previously stored rows: replaces only
 * districts updated in `freshRows` (by district key or exact PDF URL) and preserves every stored
 * row for skipped or unvisited districts.
 */
export function mergeOkSchoolAuditRows<T extends OkSchoolAuditMergeRow>(
  priorRows: readonly T[],
  freshRows: readonly T[],
): T[] {
  const replacedDistricts = new Set<string>();
  const replacedUrls = new Set<string>();
  for (const row of freshRows) {
    replacedDistricts.add(okSchoolAuditRowDistrictKey(row));
    replacedUrls.add(okSchoolAuditRowUrl(row));
  }
  const merged: T[] = [];
  for (const row of priorRows) {
    if (
      replacedDistricts.has(okSchoolAuditRowDistrictKey(row)) ||
      replacedUrls.has(okSchoolAuditRowUrl(row))
    ) {
      continue;
    }
    merged.push(row);
  }
  for (const row of freshRows) {
    merged.push(row);
  }
  return merged;
}

/**
 * Filters out report URLs already read in stored state and selects a deterministic daily rotating
 * slice of up to `maxReports` unread school audit PDFs.
 */
export function selectOkSchoolAuditsBatch(
  entries: readonly OkSchoolAuditIndexEntry[],
  options: {
    readonly maxReports?: number;
    readonly today: string;
    readonly skipReportUrls?: ReadonlySet<string>;
    readonly rotateByDay?: boolean;
  },
): {
  readonly batch: readonly OkSchoolAuditIndexEntry[];
  readonly skippedCount: number;
  readonly unreadCount: number;
} {
  const skip = options.skipReportUrls;
  const unread =
    skip !== undefined && skip.size > 0
      ? entries.filter((entry) => !skip.has(entry.pdfUrl))
      : entries;
  const skippedCount = entries.length - unread.length;
  const limit = options.maxReports ?? DEFAULT_OK_SCHOOL_AUDITS_MAX_REPORTS;
  const batch =
    options.rotateByDay === false
      ? unread.slice(0, Math.max(0, limit))
      : selectRotatingSlice(unread, limit, options.today);
  return { batch, skippedCount, unreadCount: unread.length };
}

export type ReadOkSchoolAuditsOptions = {
  readonly years?: readonly number[];
  readonly entries?: readonly OkSchoolAuditIndexEntry[];
  readonly maxReports?: number;
  /** Report PDF URLs already read in stored state; skipped without re-downloading. */
  readonly skipReportUrls?: ReadonlySet<string>;
  /** Optional previously retained rows to carry forward and merge with newly read reports. */
  readonly priorRows?: readonly DirectoryRow[];
  /** When true (default), rotates unread reports deterministically across UTC days. */
  readonly rotateByDay?: boolean;
  /** Called after each PDF is fetched cleanly so callers can record already-read report URLs. */
  readonly onReportRead?: (pdfUrl: string) => void;
  readonly extractPages?: (bytes: Uint8Array) => Promise<readonly string[]>;
  readonly contests?: readonly OkSchoolContest[];
  readonly unopposed2026?: readonly OkUnopposedOfficial[];
};

/**
 * Fetches FY 2026 and FY 2025 Oklahoma school district audit indexes (`type=106`), selects the
 * newest audit per district, skips already-read PDFs, streams a rotating nightly slice of unread
 * PDFs transiently in memory, extracts `School District Officials` (pages 2–4 with OCR fallback),
 * reconciles against SEB filings, and merges into any `priorRows`.
 */
export async function readOkSchoolAudits(
  ctx: RunContext,
  options: ReadOkSchoolAuditsOptions = {},
): Promise<DirectoryRead> {
  const directory = OK_SCHOOL_AUDITS_KEY;
  const years = options.years ?? OK_SAI_SCHOOL_AUDIT_YEARS;
  const extractPages = options.extractPages ?? ((bytes: Uint8Array) => extractOkAuditPages(bytes));

  const collected: OkSchoolAuditIndexEntry[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  const unreadLines: string[] = [];

  if (options.entries !== undefined) {
    collected.push(...options.entries);
  } else {
    for (const year of years) {
      const url = okSchoolAuditsIndexUrl(year, 1);
      const res = await streamOkBytes(ctx, url, MAX_INDEX_BYTES);
      if (res.kind === 'deferred') break;
      if (res.kind === 'refused') {
        refused.push(res.url);
        break;
      }
      if (res.kind !== 'ok') {
        failed.push(url);
        continue;
      }
      const html = Buffer.from(res.bytes).toString('utf8');
      collected.push(...parseOkSchoolAuditIndexHtml(html, year, res.url));
    }
  }

  const newest = selectNewestOkSchoolAudits(collected);
  const skipUrls = new Set<string>(options.skipReportUrls ?? []);
  for (const row of options.priorRows ?? []) {
    skipUrls.add(row.sourceUrl);
  }
  const { batch } = selectOkSchoolAuditsBatch(newest, {
    ...(options.maxReports !== undefined ? { maxReports: options.maxReports } : {}),
    today: ctx.today,
    skipReportUrls: skipUrls,
    ...(options.rotateByDay !== undefined ? { rotateByDay: options.rotateByDay } : {}),
  });

  const freshRows: DirectoryRow[] = [];
  let documents = 0;

  for (const entry of batch) {
    const pdfRes = await streamOkBytes(ctx, entry.pdfUrl, MAX_PDF_BYTES);
    if (pdfRes.kind === 'deferred') break;
    if (pdfRes.kind === 'refused') {
      refused.push(pdfRes.url);
      break;
    }
    if (pdfRes.kind !== 'ok') {
      failed.push(entry.pdfUrl);
      continue;
    }

    documents += 1;
    options.onReportRead?.(entry.pdfUrl);
    const pages = await extractPages(pdfRes.bytes);
    const parsed = parseOkSchoolAuditOfficialsPages(pages, entry.fiscalYear);
    if (parsed.status !== 'ok') {
      unreadLines.push(
        `OK ${entry.districtName} (FY${String(entry.fiscalYear)}): ${parsed.status}`,
      );
      continue;
    }

    const reconciled = reconcileOkSchoolAuditWithFilings({
      entry,
      parsed,
      today: ctx.today,
      ...(options.contests !== undefined ? { contests: options.contests } : {}),
      ...(options.unopposed2026 !== undefined ? { unopposed2026: options.unopposed2026 } : {}),
    });
    freshRows.push(...reconciled.rows);
  }

  const mergedRows =
    options.priorRows !== undefined && options.priorRows.length > 0
      ? mergeOkSchoolAuditRows(options.priorRows, freshRows)
      : freshRows;

  if (mergedRows.length === 0 && refused.length > 0 && failed.length === 0) {
    return {
      kind: 'refused',
      directory,
      url: refused[0] ?? okSchoolAuditsIndexUrl(2025),
      status: 403,
    };
  }

  const cleaned = cleanRows(mergedRows);
  return {
    kind: 'ok',
    directory,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, documents, cleaned.droppedContact, unreadLines.length),
    refused,
    failed,
    unreadLines,
  };
}
