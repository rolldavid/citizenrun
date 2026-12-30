// Indiana State Board of Accounts (SBOA) 2026 Audit Reports — Schedule of Officials reader
// (`https://audit.sboa.in.gov:8090/filings/search`).
//
// Queries the public SBOA audit index for Indiana cities and towns with recent audit filings
// (`reportDate >= 2026-01-01`), opens the newest report PDF per municipality, locates the
// `SCHEDULE OF OFFICIALS` table, and extracts sitting elected municipal officials
// (Clerk-Treasurer, Clerk, Mayor, and Council President / President Pro Tempore).
//
// Strict date and safety guards:
// - NEVER sets `termEnd` from the audit's printed end date: the printed end date (e.g. 12-31-25
//   or 12-31-26) is the end of the audited report year, NOT the end of the official's term.
// - NEVER sets `termStart` when the printed start date is on or before the audited period's own
//   `startDate`: audits routinely print the first day of the audited period for incumbents who
//   began earlier. Only a start date strictly after `periodStart` proves a mid-term replacement.
// - When an office has multiple rows in the schedule, takes the LAST row; if that final row is
//   vacant / placeholder (including punctuation like `(`), emits nothing for that office.
// - Skips appointed controllers and non-elected utility/staff positions, and skips pre-2027
//   audit periods for Indiana cities and towns whose municipal seats were on the Nov 2026 ballot.
import { z } from 'zod';
import { extractPdfLines, extractPdfText } from '../../crawlers/text-pdf.ts';
import type { RunContext } from '../../lib/runner.ts';
import { normalizeInCountyName } from '../pay/in-gateway-budgets.ts';
import { inUnitKey } from './in-aim.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  fetchBody,
  hasUnsafeComma,
  holderName,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, DirectoryUnit } from './types.ts';

export const SOURCE_IDS = ['in-audit-officials'] as const;

export const IN_AUDIT_SEARCH_URL = 'https://audit.sboa.in.gov:8090/filings/search';
export const IN_AUDIT_MIN_REPORT_DATE = '2026-01-01';
export const IN_AUDIT_DEFAULT_PAGE_SIZE = 5000;
export const IN_AUDIT_DEFAULT_MAX_REPORTS = 300;

export const IN_AUDIT_OFFICIALS: DirectorySource = {
  key: 'in-audit-officials',
  state: 'IN',
  name: 'Indiana State Board of Accounts (SBOA) Audit Reports — Schedule of Officials',
  publisher: 'Indiana State Board of Accounts',
  url: IN_AUDIT_SEARCH_URL,
  hosts: ['audit.sboa.in.gov'],
  form: 'pdf',
  cadence: 'weekly',
  coverage: 'partial',
  terms: {
    decision: 'allow',
    url: 'https://audit.sboa.in.gov/',
    sentence:
      'Public audit reports and Schedule of Officials tables published by the Indiana State Board of Accounts; audit.sboa.in.gov has no robots.txt restriction and no terms barring public civic reuse.',
    readOn: '2026-12-27',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'role', 'termStart', 'selection'],
  notes:
    'Queries the SBOA filings index for 2026 city and town audit reports and reads elected officials from each Schedule of Officials without ever turning the audit report-year end date into termEnd.',
};

const MAX_SEARCH_BYTES = 20_000_000;
const MAX_PDF_BYTES = 15_000_000;
const IsoDateSchema = z.iso.date();

const IN_2026_CITIES: ReadonlySet<string> = new Set(['attica', 'covington'].map(inUnitKey));

const IN_2026_CLERK_TOWNS: ReadonlySet<string> = new Set(
  [
    'Advance',
    'Akron',
    'Alamo',
    'Ambia',
    'Birdseye',
    'Boswell',
    'Brook',
    'Brooklyn',
    'Campbellsburg',
    'Cayuga',
    'Center Point',
    'Clear Lake',
    'Clifford',
    'Converse',
    'Crane',
    'Dana',
    'Dayton',
    'Dillsboro',
    'Dublin',
    'Earl Park',
    'Elberfeld',
    'Elizabethtown',
    'Fairland',
    'Francesville',
    'Fulton',
    'Galveston',
    'Georgetown',
    'Glenwood',
    'Goodland',
    'Greentown',
    'Hamlet',
    'Hanover',
    'Huntertown',
    'Kentland',
    'Kewanna',
    'Knightstown',
    'Lynnville',
    'Milford',
    'Monroe City',
    'Monrovia',
    'Montezuma',
    'Morgantown',
    'Morocco',
    'Mount Ayr',
    'New Pekin',
    'New Richmond',
    'New Ross',
    'Newport',
    'North Salem',
    'Ogden Dunes',
    'Orland',
    'Otterbein',
    'Oxford',
    'Paragon',
    'Perrysville',
    'Pine Village',
    "Prince's Lakes",
    'Rockville',
    'Sandborn',
    'Shoals',
    'Spurgeon',
    'Sunman',
    'Tennyson',
    'Thorntown',
    'Ulen',
    'Versailles',
    'Waveland',
    'West Lebanon',
    'Williamsport',
    'Wingate',
    'Winslow',
    'Zanesville',
  ].map(inUnitKey),
);

const SboaFilingSchema = z.object({
  id: z.number().int().optional(),
  reportNumber: z.string().min(1),
  reportDate: z.string().min(1),
  startDate: z.string().optional().nullable(),
  endDate: z.string().optional().nullable(),
  county: z.string().min(1),
  unitName: z.string().min(1),
  unitType: z.string().min(1),
  pdfLink: z.string().min(1),
  reportDescription: z.string().optional().nullable(),
});

const SboaSearchResponseSchema = z.object({
  pagination: z
    .object({
      pageNumber: z.number().int(),
      pageSize: z.number().int(),
      totalPages: z.number().int(),
      totalResults: z.number().int(),
    })
    .optional(),
  results: z.array(SboaFilingSchema),
});

export type SboaFiling = z.infer<typeof SboaFilingSchema>;

/** Parses SBOA `MM-DD-YYYY`, `MM-DD-YY`, or `YYYY-MM-DD` (including spaced digits) into `YYYY-MM-DD`. */
export function parseSboaDate(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  const compact = raw.replace(/\s+/gu, '').trim();
  if (compact === '') return null;
  if (/^\d{4}-\d{2}-\d{2}$/u.test(compact)) {
    return IsoDateSchema.safeParse(compact).success ? compact : null;
  }
  const mdy4 = /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/u.exec(compact);
  if (mdy4?.[1] !== undefined && mdy4[2] !== undefined && mdy4[3] !== undefined) {
    const iso = `${mdy4[3]}-${mdy4[1].padStart(2, '0')}-${mdy4[2].padStart(2, '0')}`;
    return IsoDateSchema.safeParse(iso).success ? iso : null;
  }
  const mdy2 = /^(\d{1,2})[-/](\d{1,2})[-/](\d{2})$/u.exec(compact);
  if (mdy2?.[1] !== undefined && mdy2[2] !== undefined && mdy2[3] !== undefined) {
    const iso = `20${mdy2[3]}-${mdy2[1].padStart(2, '0')}-${mdy2[2].padStart(2, '0')}`;
    return IsoDateSchema.safeParse(iso).success ? iso : null;
  }
  return null;
}

function titleCaseWord(word: string): string {
  if (word === '') return '';
  if (/^mc[a-z]/iu.test(word) && word.length >= 4) {
    return `Mc${word.slice(2, 3).toUpperCase()}${word.slice(3).toLowerCase()}`;
  }
  return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
}

function titleCasePlace(raw: string): string {
  return raw
    .split(/\s+/u)
    .map((token) =>
      token
        .split('-')
        .map((part) =>
          part
            .split("'")
            .map((seg, idx) => (idx === 0 ? titleCaseWord(seg) : seg.toLowerCase()))
            .join("'"),
        )
        .join('-'),
    )
    .join(' ');
}

function normalizeSboaCounty(rawCounty: string): string {
  const normalized = normalizeInCountyName(rawCounty);
  if (/^(?:LaPorte|DeKalb|LaGrange|St\. Joseph)$/u.test(normalized)) return normalized;
  return titleCasePlace(normalized);
}

/** Normalizes an SBOA city/town `unitName` (e.g. `TOWN OF LINDEN AND UTILITIES` -> `Linden`). */
export function normalizeSboaMunicipalName(rawUnitName: string): string {
  const stripped = words(rawUnitName)
    .replace(/^(?:the\s+)?(?:city|town)\s+of\s+/iu, '')
    .replace(/\s+(?:and|&)\s+(?:municipal\s+)?utilities$/iu, '')
    .replace(/\s+(?:municipal\s+)?utilities$/iu, '')
    .replace(/\s+civil\s+(?:city|town)$/iu, '')
    .trim();
  if (stripped === '') return '';
  const titled =
    stripped === stripped.toUpperCase() || stripped === stripped.toLowerCase()
      ? titleCasePlace(stripped)
      : stripped;
  return titled
    .replace(/\bLa\s+Porte\b/gu, 'LaPorte')
    .replace(/\bDe\s+Kalb\b/gu, 'DeKalb')
    .replace(/\bLa\s+Grange\b/gu, 'LaGrange')
    .replace(/\bSaint\s+Joseph\b/gu, 'St. Joseph');
}

export type ScheduleOfficialEntry = {
  readonly office: string;
  readonly name: string;
  readonly periodStart: string;
  readonly periodEnd: string;
};

const DATE_TOKEN = String.raw`\d ?\d ?[-/] ?\d ?\d ?[-/] ?(?:\d ?\d ?\d ?\d|\d ?\d)`;
const SCHEDULE_ROW_RE = new RegExp(
  String.raw`^(.*?)\s*(${DATE_TOKEN})\s+to\s+(${DATE_TOKEN})\s*$`,
  'iu',
);

const NEW_OFFICE_HEAD_RE =
  /^(?:president|chair|clerk|superintendent|county|mayor|trustee|utility|treasurer|town|city|controller|chief|director|school|deputy|general|executive|board|manager)\b/iu;

const DANGLING_OFFICE_TAIL_RE = /\b(?:of|of\s+the|the|pro\s+tempore|board\s+of|and)$/iu;

const PAGE_NOISE_RE = /^(?:\d+\.?|indiana\s+state\s+board\b|[ivx]+\.?)$/iu;

/**
 * Extracts raw `(office, name, periodStart, periodEnd)` rows from the `SCHEDULE OF OFFICIALS`
 * section of an Indiana SBOA audit report's page text.
 */
export function extractSboaScheduleRows(pagesText: string): readonly ScheduleOfficialEntry[] {
  const pages = pagesText.includes('\f')
    ? pagesText.split('\f')
    : pagesText.split(/\n=== page \d+\n/u);

  for (const page of pages) {
    if (!/schedule\s+of\s+officials/iu.test(page)) continue;
    // Skip table-of-contents entries containing dotted leaders.
    if (/\.{6}/u.test(page)) continue;

    const afterHeader = page.split(/^.*\bterm\b.*$/imu, 2);
    if (afterHeader.length < 2) continue;
    const body = afterHeader[1] ?? '';

    const rows: { office: string; name: string; periodStart: string; periodEnd: string }[] = [];
    let currentOffice = '';
    let pendingOffice: string[] = [];

    for (const rawLine of body.split(/\r?\n/u)) {
      const line = rawLine.trim();
      if (line === '' || PAGE_NOISE_RE.test(line)) continue;

      const match = SCHEDULE_ROW_RE.exec(line);
      if (match !== null) {
        const left = (match[1] ?? '').trim();
        const start = parseSboaDate(match[2]);
        const end = parseSboaDate(match[3]);
        if (start === null || end === null) continue;

        // Split on tabs first (from `extractPdfLines`), else on 2+ spaces (from `extractPdfText`).
        const cols = (left.includes('\t') ? left.split('\t') : left.split(/\s{2,}/u))
          .map((cell) => words(cell))
          .filter((cell) => cell !== '');

        let name = '';
        if (cols.length >= 2) {
          currentOffice = words([...pendingOffice, cols[0] ?? ''].join(' '));
          name = cols.slice(1).join(' ');
          pendingOffice = [];
        } else if (pendingOffice.length > 0) {
          currentOffice = words(pendingOffice.join(' '));
          name = cols[0] ?? '';
          pendingOffice = [];
        } else {
          name = cols[0] ?? '';
        }

        if (currentOffice !== '') {
          rows.push({ office: currentOffice, name, periodStart: start, periodEnd: end });
        }
      } else {
        if (NEW_OFFICE_HEAD_RE.test(line) && !DANGLING_OFFICE_TAIL_RE.test(currentOffice)) {
          pendingOffice = [line];
        } else if (pendingOffice.length > 0) {
          pendingOffice.push(line);
        } else if (rows.length > 0) {
          const previous = currentOffice;
          currentOffice = words(`${currentOffice} ${line}`);
          const last = rows[rows.length - 1];
          if (last !== undefined && last.office === previous) {
            last.office = currentOffice;
          }
        }
      }
    }

    if (rows.length > 0) return rows;
  }

  return [];
}

type ElectedMapping = {
  readonly officeTitle: string;
  readonly bodyName: string | null;
  readonly role: string | null;
};

function classifyMunicipalScheduleOffice(
  rawOffice: string,
  unitKind: 'city' | 'town',
): ElectedMapping | null {
  const norm = words(rawOffice).toLowerCase();
  if (
    norm === '' ||
    /\b(?:deputy|assistant|interim|acting|controller|utility|superintendent)\b/iu.test(norm)
  ) {
    return null;
  }
  if (/^(?:(?:city|town)\s+)?clerk\s*[-/]\s*treasurer$/u.test(norm)) {
    return { officeTitle: 'Clerk-Treasurer', bodyName: null, role: null };
  }
  if (/^(?:(?:city|town)\s+)?clerk$/u.test(norm)) {
    return {
      officeTitle: unitKind === 'city' ? 'City Clerk' : 'Town Clerk',
      bodyName: null,
      role: null,
    };
  }
  if (unitKind === 'city' && /^mayor$/u.test(norm)) {
    return { officeTitle: 'Mayor', bodyName: null, role: null };
  }
  if (/^president\s+of\s+the\s+town\s+council$/u.test(norm)) {
    return { officeTitle: 'Council President', bodyName: 'Town Council', role: 'President' };
  }
  if (/^president\s+of\s+the\s+(?:common|city)\s+council$/u.test(norm)) {
    return { officeTitle: 'Council President', bodyName: 'Common Council', role: 'President' };
  }
  if (/^president\s+pro\s+tem(?:pore)?\s+of\s+the\s+(?:common|city)\s+council$/u.test(norm)) {
    return {
      officeTitle: 'Council President',
      bodyName: 'Common Council',
      role: 'President Pro Tempore',
    };
  }
  return null;
}

const VACANT_OR_INVALID_NAME_RE =
  /^\W+$|\b(?:vacan(?:t|cy)|unfilled|unknown|interim|acting|none|n\/a|tbd|open|pending|deceased|resigned)\b/iu;

export type InAuditParseOptions = {
  readonly county: string;
  readonly unitName: string;
  readonly unitKind: 'city' | 'town';
  readonly reportNumber: string;
  readonly reportDate: string;
  /** Audited period start (`YYYY-MM-DD`) from the SBOA filing metadata, if known. */
  readonly auditPeriodStart?: string | null;
  /** Audited period end (`YYYY-MM-DD`) from the SBOA filing metadata, if known. */
  readonly auditPeriodEnd?: string | null;
  readonly sourceUrl: string;
  readonly readOn: string;
};

export type InAuditParseResult = {
  readonly rows: readonly DirectoryRow[];
  readonly skippedNonElected: number;
  readonly skippedVacant: number;
  readonly droppedContact: number;
  readonly unread: readonly string[];
};

/**
 * Parses elected municipal officials from an Indiana SBOA audit report's `SCHEDULE OF OFFICIALS`.
 * Never sets `termEnd` from the audit report-year end date, and only records `termStart` when an
 * official began strictly after the audited period's opening day (proving a mid-term change).
 */
export function parseInAuditScheduleOfOfficials(
  pagesText: string,
  opts: InAuditParseOptions,
): InAuditParseResult {
  if (!IsoDateSchema.safeParse(opts.readOn).success) {
    return { rows: [], skippedNonElected: 0, skippedVacant: 0, droppedContact: 0, unread: [] };
  }

  const normalizedPlace = normalizeSboaMunicipalName(opts.unitName);
  const placeKey = inUnitKey(normalizedPlace);
  const effectiveAuditEnd = opts.auditPeriodEnd ?? null;
  // Hold pre-2027 audit periods for municipalities whose offices were on the November 2026 ballot.
  if (
    (effectiveAuditEnd === null || effectiveAuditEnd <= '2026-12-31') &&
    ((opts.unitKind === 'town' && IN_2026_CLERK_TOWNS.has(placeKey)) ||
      (opts.unitKind === 'city' && IN_2026_CITIES.has(placeKey)))
  ) {
    return { rows: [], skippedNonElected: 0, skippedVacant: 0, droppedContact: 0, unread: [] };
  }

  const rawEntries = extractSboaScheduleRows(pagesText);
  if (rawEntries.length === 0) {
    return { rows: [], skippedNonElected: 0, skippedVacant: 0, droppedContact: 0, unread: [] };
  }

  // Determine the earliest printed start date across the schedule as fallback audit period start.
  let earliestPrintedStart = rawEntries[0]?.periodStart ?? '';
  for (const entry of rawEntries) {
    if (entry.periodStart < earliestPrintedStart) earliestPrintedStart = entry.periodStart;
  }
  const periodStartFloor =
    opts.auditPeriodStart !== undefined && opts.auditPeriodStart !== null
      ? opts.auditPeriodStart
      : earliestPrintedStart;

  // Keep the LAST entry per office (in SBOA schedules, earlier incumbents precede the current one).
  const latestByOffice = new Map<string, ScheduleOfficialEntry>();
  for (const entry of rawEntries) {
    latestByOffice.set(words(entry.office).toLowerCase(), entry);
  }

  const county = normalizeSboaCounty(opts.county);
  const unit: DirectoryUnit = {
    state: 'IN',
    name: normalizedPlace,
    kind: opts.unitKind,
    county: `${county} County`,
  };

  const rawRows: DirectoryRow[] = [];
  const unread: string[] = [];
  let skippedNonElected = 0;
  let skippedVacant = 0;

  for (const entry of latestByOffice.values()) {
    const mapped = classifyMunicipalScheduleOffice(entry.office, opts.unitKind);
    if (mapped === null) {
      skippedNonElected += 1;
      continue;
    }

    const cleanedName = words(entry.name);
    if (cleanedName === '' || VACANT_OR_INVALID_NAME_RE.test(cleanedName)) {
      skippedVacant += 1;
      continue;
    }

    const holder = holderName(cleanedName);
    if (
      holder === null ||
      holder.first === null ||
      holder.last === null ||
      hasUnsafeComma(cleanedName, holder)
    ) {
      unread.push(`${opts.reportNumber} | ${opts.unitName} | ${entry.office} | ${cleanedName}`);
      continue;
    }

    // Only treat the printed start date as a real term/service start when strictly after the
    // opening day of the audited period (otherwise it merely repeats the start of the audit).
    const termStart =
      periodStartFloor !== '' && entry.periodStart > periodStartFloor ? entry.periodStart : null;

    rawRows.push(
      directoryRow({
        directory: IN_AUDIT_OFFICIALS.key,
        unit,
        officeTitle: mapped.officeTitle,
        bodyName: mapped.bodyName,
        holder,
        role: mapped.role,
        termStart,
        // NEVER set termEnd from the audit's printed end date (it is the report year end, not the term end).
        termEnd: null,
        selection: 'elected',
        sourceUrl: opts.sourceUrl,
        asOf: entry.periodEnd,
        quote: `Indiana SBOA Audit ${opts.reportNumber} (${opts.reportDate}) Schedule of Officials | ${opts.unitName} (${county} County) | ${entry.office} | ${holder.full} (${entry.periodStart} to ${entry.periodEnd})`,
        readOn: opts.readOn,
      }),
    );
  }

  const cleaned = cleanRows(rawRows);
  return {
    rows: cleaned.rows,
    skippedNonElected,
    skippedVacant,
    droppedContact: cleaned.droppedContact,
    unread,
  };
}

/** Filters SBOA search filings to the newest 2026+ city/town report per municipality. */
export function selectLatestMunicipalAuditFilings(
  filings: readonly SboaFiling[],
  minReportDate = IN_AUDIT_MIN_REPORT_DATE,
  maxReports = IN_AUDIT_DEFAULT_MAX_REPORTS,
): readonly SboaFiling[] {
  const best = new Map<string, { readonly filing: SboaFiling; readonly reportIso: string }>();

  for (const filing of filings) {
    const kind = filing.unitType.trim().toLowerCase();
    if (kind !== 'city' && kind !== 'town') continue;
    const reportIso = parseSboaDate(filing.reportDate);
    if (reportIso === null || reportIso < minReportDate) continue;
    try {
      const parsedUrl = new URL(filing.pdfLink);
      if (parsedUrl.hostname.toLowerCase() !== 'audit.sboa.in.gov') continue;
    } catch {
      continue;
    }

    const countyKey = normalizeInCountyName(filing.county).toLowerCase();
    const unitKey = inUnitKey(normalizeSboaMunicipalName(filing.unitName));
    if (countyKey === '' || unitKey === '') continue;

    const key = `${countyKey}|${unitKey}|${kind}`;
    const prev = best.get(key);
    const preferNewer =
      prev === undefined ||
      reportIso > prev.reportIso ||
      (reportIso === prev.reportIso &&
        filing.reportNumber.endsWith('A') &&
        !prev.filing.reportNumber.endsWith('A'));
    if (preferNewer) {
      best.set(key, { filing, reportIso });
    }
  }

  return [...best.values()]
    .sort((a, b) => (a.reportIso > b.reportIso ? -1 : a.reportIso < b.reportIso ? 1 : 0))
    .slice(0, maxReports)
    .map((entry) => entry.filing);
}

export type InAuditReadOptions = {
  readonly minReportDate?: string;
  readonly maxReports?: number;
  readonly pageSize?: number;
  /** Injectable PDF text extractor for unit tests. */
  readonly extractText?: (bytes: Uint8Array) => Promise<string>;
};

async function extractAuditPdfText(bytes: Uint8Array): Promise<string> {
  try {
    const lined = await extractPdfLines(bytes);
    if (lined.text.trim() !== '') return lined.text;
  } catch {
    // Fall back to plain unpdf text extraction.
  }
  const plain = await extractPdfText(bytes);
  return plain.text;
}

/** Queries the SBOA audit index and reads Schedules of Officials from 2026 city/town audit PDFs. */
export async function readInAuditOfficials(
  ctx: RunContext,
  opts: InAuditReadOptions = {},
): Promise<DirectoryRead> {
  const directory = IN_AUDIT_OFFICIALS.key;
  const minReportDate = opts.minReportDate ?? IN_AUDIT_MIN_REPORT_DATE;
  const maxReports = opts.maxReports ?? IN_AUDIT_DEFAULT_MAX_REPORTS;
  const pageSize = opts.pageSize ?? IN_AUDIT_DEFAULT_PAGE_SIZE;
  const pdfReader = opts.extractText ?? extractAuditPdfText;

  const payload = Buffer.from(JSON.stringify({ pageNumber: 1, pageSize }), 'utf8');
  const chunks: Uint8Array[] = [];
  const searchRes = await ctx.fetcher.stream(
    {
      url: IN_AUDIT_SEARCH_URL,
      method: 'POST',
      body: payload,
      headers: { 'Content-Type': 'application/json' },
      class: 'adapter',
      state: 'IN',
      maxBytes: MAX_SEARCH_BYTES,
      transientStream: true,
      followRedirect: () => false,
    },
    async (body) => {
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array)) return 'abort';
        chunks.push(chunk);
      }
      return 'done';
    },
  );
  if (searchRes.kind !== 'streamed') {
    const failure = failureOf(IN_AUDIT_SEARCH_URL, searchRes);
    if (failure.kind === 'deferred') return { kind: 'deferred', directory };
    if (failure.kind === 'refused') {
      return { kind: 'refused', directory, url: failure.url, status: failure.status };
    }
    return { kind: 'fetch_error', directory, url: failure.url };
  }
  if (searchRes.aborted || searchRes.status !== 200) {
    return { kind: 'fetch_error', directory, url: IN_AUDIT_SEARCH_URL };
  }

  let parsedSearch: z.infer<typeof SboaSearchResponseSchema>;
  try {
    const rawJson: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    const checked = SboaSearchResponseSchema.safeParse(rawJson);
    if (!checked.success) return { kind: 'format', directory, url: IN_AUDIT_SEARCH_URL };
    parsedSearch = checked.data;
  } catch {
    return { kind: 'format', directory, url: IN_AUDIT_SEARCH_URL };
  }

  const selected = selectLatestMunicipalAuditFilings(
    parsedSearch.results,
    minReportDate,
    maxReports,
  );
  if (selected.length === 0) {
    return { kind: 'format', directory, url: IN_AUDIT_SEARCH_URL };
  }

  const rows: DirectoryRow[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  const unreadLines: string[] = [];
  let droppedContact = 0;
  let documents = 1;

  for (const filing of selected) {
    const pdf = await fetchBody(ctx, filing.pdfLink, {
      class: 'adapter',
      maxBytes: MAX_PDF_BYTES,
      state: 'IN',
    });
    if (pdf.kind === 'deferred') continue;
    if (pdf.kind === 'refused') {
      refused.push(filing.pdfLink);
      continue;
    }
    if (pdf.kind !== 'ok') {
      failed.push(filing.pdfLink);
      continue;
    }
    documents += 1;

    let text: string;
    try {
      text = await pdfReader(pdf.bytes);
    } catch {
      failed.push(filing.pdfLink);
      continue;
    }

    const reportIso = parseSboaDate(filing.reportDate) ?? ctx.today;
    const unitKind = filing.unitType.trim().toLowerCase() === 'city' ? 'city' : 'town';
    const parsed = parseInAuditScheduleOfOfficials(text, {
      county: filing.county,
      unitName: filing.unitName,
      unitKind,
      reportNumber: filing.reportNumber,
      reportDate: reportIso,
      auditPeriodStart: parseSboaDate(filing.startDate),
      auditPeriodEnd: parseSboaDate(filing.endDate),
      sourceUrl: pdf.finalUrl,
      readOn: ctx.today,
    });
    rows.push(...parsed.rows);
    droppedContact += parsed.droppedContact;
    unreadLines.push(...parsed.unread);
  }

  if (rows.length === 0) {
    return { kind: 'format', directory, url: IN_AUDIT_SEARCH_URL };
  }

  return {
    kind: 'ok',
    directory,
    rows,
    counts: countsOf(rows, documents, droppedContact, unreadLines.length),
    refused,
    failed,
    unreadLines,
  };
}
