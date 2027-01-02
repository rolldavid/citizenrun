// Montana Department of Administration Local Government Services (LGS) Portal reader.
//
// Queries the official Montana LGS Salesforce Experience Cloud portal (`https://mtlgsb.my.site.com/s/`)
// via its public Aura endpoints (`Audit_Report__c` and `Annual_Financial_Report__c`), fetches
// `CombinedAttachments` ContentDocument IDs in batches of up to 11 records per POST, and streams
// PDF/XLSX files strictly in memory (`transientStream: true`).
//
// Strict date, privacy, and reconciliation guards:
// - Accepts ONLY school and special-district audit reports with `auditPeriodEnd >= '2026-06-01'`
//   and a non-null `receivedDate` (FY2025 / June 2025 audits are never used as proof of current
//   officeholding).
// - Uses PDF text-layer extraction first, invoking OCR only on scanned PDFs without a text layer;
//   detects XLSX workbooks by `PK` magic bytes.
// - Strips all personal contact details in memory and excludes superintendents, district clerks,
//   principals, business managers, and other hired staff.
// - Reconciles June 2026+ school audits against the Montana OPI trustee directory: trustees whose
//   OPI term ended in May 2026 and who appear in a June 2026+ audit were re-elected (3-year term
//   under MCA 20-3-301), new names filled the seat, and May 2027 terms stay unchanged.
import { nameKey } from '@citizenrun/shared';
import { extractPdfLines, PdfUnreadable } from '../../crawlers/text-pdf.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  containsAnyPii,
  extractOfficersFromXlsxBytes,
  isAppointedBoardText,
  isAppointedOrStaffTitle,
  normalizeAuditDate,
  ocrPdfPages,
  stripInlinePii,
} from '../audit-rosters/officer-page-extract.ts';
import {
  MT_MAX_TRUSTEES_PER_SYSTEM,
  normalizeMtSchoolSystemName,
  type MtOpiExpiredTrustee,
} from './mt-opi-trustees.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  holderName,
  readFailure,
  rowCarriesContact,
  words,
  type DirectoryRead,
  type DirectoryRow,
  type DirectorySource,
  type DirectoryUnitKind,
  type HolderName,
} from './types.ts';

export const SOURCE_IDS = ['mt-lgs-reports'] as const;

export const MT_LGS_REPORTS_KEY = 'mt-lgs-reports';
export const MT_LGS_PORTAL_ORIGIN = 'https://mtlgsb.my.site.com';
export const MT_LGS_PORTAL_URL = 'https://mtlgsb.my.site.com/s/';
export const MT_LGS_AURA_URL = 'https://mtlgsb.my.site.com/s/sfsites/aura';
export const MT_LGS_DOWNLOAD_PREFIX =
  'https://mtlgsb.my.site.com/sfc/servlet.shepherd/document/download/';

/** Earliest audit period end accepted as post-May-2026 proof (June 2026 or later). */
export const MT_AUDIT_MIN_PERIOD_END = '2026-06-01';

/** Default Montana school and special-district entity types read from `Audit_Report__c`. */
export const MT_LGS_DEFAULT_AUDIT_ENTITY_TYPES = [
  'SCHOOL DISTRICTS',
  'RURAL FIRE DISTRICTS',
  'COUNTY WATER AND SEWER DISTRICTS',
  'HOSPITAL DISTRICTS',
  'IRRIGATION DISTRICTS',
  'PARK AND RECREATION DISTRICTS',
  'CONSERVATION DISTRICTS',
] as const;

export const MT_LGS_REPORTS: DirectorySource = {
  key: MT_LGS_REPORTS_KEY,
  state: 'MT',
  name: 'Montana Local Government Services Portal Audit and Financial Reports',
  publisher: 'Montana Department of Administration, Local Government Services',
  url: MT_LGS_PORTAL_URL,
  hosts: ['mtlgsb.my.site.com'],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://mt.gov/discover/disclaimer.mcpx',
    sentence:
      'Public local government audit and annual financial reports published by Montana Local Government Services; streams report PDFs and workbooks strictly in memory and strips any contact data at parse time.',
    readOn: '2026-12-28',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'role', 'selection', 'asOf'],
  notes:
    'Queries Montana LGS portal Aura endpoints for school and special-district audits with period end June 2026 or later, batches CombinedAttachments lookups, streams PDF/XLSX files transiently in memory with scan-only OCR fallback, and extracts elected governing boards while excluding hired staff.',
};

const ALLOWED_MT_LGS_HOSTS: ReadonlySet<string> = new Set(['mtlgsb.my.site.com']);
export const MT_LGS_MAX_PORTAL_BYTES = 30_000_000;
const MAX_PORTAL_BYTES = MT_LGS_MAX_PORTAL_BYTES;
const MAX_FILE_BYTES = 35_000_000;
const MAX_ATTACHMENT_BATCH = 11;
const MAX_SCAN_PAGES = 30;
const MAX_SPECIAL_DISTRICT_BOARD_SIZE = 15;

function isAllowedMtLgsUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && ALLOWED_MT_LGS_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

export type MtLgsAuraConfig = {
  readonly fwuid: string;
  readonly loaded: Readonly<Record<string, string>>;
};

/**
 * Extracts the current Salesforce Experience Cloud `fwuid` and `loaded` app hashes from the
 * `/s/` landing page HTML (embedded URL-encoded inside `/s/sfsites/l/<json>/`).
 */
export function extractMtLgsAuraConfig(html: string): MtLgsAuraConfig | null {
  const re = /\/s\/sfsites\/l\/([^/"'\s]+)\//gu;
  let match: RegExpExecArray | null;
  while ((match = re.exec(html)) !== null) {
    const raw = match[1];
    if (!raw) continue;
    try {
      const decoded = decodeURIComponent(raw);
      const parsed = JSON.parse(decoded) as {
        readonly fwuid?: unknown;
        readonly loaded?: unknown;
      };
      if (
        typeof parsed.fwuid === 'string' &&
        parsed.fwuid.length > 10 &&
        typeof parsed.loaded === 'object' &&
        parsed.loaded !== null &&
        !Array.isArray(parsed.loaded)
      ) {
        return {
          fwuid: parsed.fwuid,
          loaded: parsed.loaded as Readonly<Record<string, string>>,
        };
      }
    } catch {
      // Try next `/s/sfsites/l/` token.
    }
  }
  return null;
}

export type MtLgsObjectType = 'Audit_Report__c' | 'Annual_Financial_Report__c';

/** Builds the URL-encoded form body for an Aura `POST /s/sfsites/aura?r=N` call. */
export function buildMtLgsAuraFormBody(
  config: MtLgsAuraConfig,
  actions: readonly Record<string, unknown>[],
): Uint8Array {
  const context = JSON.stringify({
    mode: 'PROD',
    fwuid: config.fwuid,
    app: 'siteforce:communityApp',
    loaded: config.loaded,
    dn: [],
    globals: {},
    uad: true,
  });
  const message = JSON.stringify({ actions });
  const params = new URLSearchParams();
  params.set('message', message);
  params.set('aura.context', context);
  params.set('aura.pageURI', '/s/');
  params.set('aura.token', 'null');
  return new TextEncoder().encode(params.toString());
}

/** Builds the Aura action requesting the newest 2,000 Montana LGS reports. */
export function buildMtLgsListAction(
  opts: {
    readonly objectType?: MtLgsObjectType;
    readonly pageSize?: number;
    readonly currentPage?: number;
  } = {},
): Record<string, unknown> {
  const objectType = opts.objectType ?? 'Audit_Report__c';
  const sortBy =
    objectType === 'Audit_Report__c' ? '-Audit_Received_Date__c' : '-AFR_Received_Date__c';
  return {
    id: '1;a',
    descriptor:
      'serviceComponent://ui.force.components.controllers.lists.selectableListDataProvider.SelectableListDataProviderController/ACTION$getItems',
    callingDescriptor: 'UNKNOWN',
    params: {
      entityNameOrId: objectType,
      layoutType: 'FULL',
      pageSize: opts.pageSize ?? 2000,
      currentPage: opts.currentPage ?? 0,
      useTimeout: false,
      getCount: true,
      enableRowActions: false,
      sortBy,
    },
  };
}

/** Builds a batch of up to 11 Aura `CombinedAttachments` lookup actions. */
export function buildMtLgsAttachmentsActions(
  recordIds: readonly string[],
): readonly Record<string, unknown>[] {
  return recordIds.slice(0, MAX_ATTACHMENT_BATCH).map((recordId, idx) => ({
    id: `${String(idx + 1)};a`,
    descriptor:
      'serviceComponent://ui.force.components.controllers.relatedList.RelatedListContainerDataProviderController/ACTION$getRecords',
    callingDescriptor: 'UNKNOWN',
    params: {
      recordId,
      parentRecordId: recordId,
      relatedListId: 'CombinedAttachments',
      relatedListApiNames: ['CombinedAttachments'],
      numRecordsToShow: 20,
      showPartialCount: false,
      showAllActions: false,
      useUiApiAdapter: false,
      pageSize: 20,
      currentPage: 0,
      layoutType: 'FULL',
      getCount: false,
      useTimeout: false,
      enableRowActions: false,
    },
  }));
}

export type MtLgsReportSummary = {
  readonly recordId: string;
  readonly entityName: string;
  readonly entityType: string;
  readonly county: string | null;
  readonly fiscalYear: string | null;
  readonly periodEnd: string | null;
  readonly receivedDate: string | null;
  readonly status: string | null;
};

function cleanIsoDateField(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (trimmed === '') return null;
  const iso = /^(\d{4}-\d{2}-\d{2})/u.exec(trimmed);
  if (iso?.[1] !== undefined) return iso[1];
  return normalizeAuditDate(trimmed);
}

function cleanCounty(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = words(raw)
    .replace(/\s+County$/iu, '')
    .trim();
  if (cleaned === '' || containsAnyPii(cleaned)) return null;
  return cleaned;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Parses an Aura `getItems` response for `Audit_Report__c` or `Annual_Financial_Report__c`,
 * filtering to requested `entityTypes`, requiring a non-null `receivedDate`, and enforcing
 * `periodEnd >= minPeriodEnd` (default `2026-06-01`, rejecting FY2025 / June 2025 audits).
 */
export function parseMtLgsReportListResponse(
  json: unknown,
  opts: {
    readonly entityTypes?: readonly string[];
    readonly minPeriodEnd?: string;
    readonly requireReceivedDate?: boolean;
  } = {},
): readonly MtLgsReportSummary[] {
  if (!isPlainObject(json) || !Array.isArray(json['actions'])) return [];
  const rawActions: readonly unknown[] = json['actions'];
  const first = rawActions[0];
  if (!isPlainObject(first) || first['state'] !== 'SUCCESS') return [];
  const rv = first['returnValue'];
  if (!isPlainObject(rv) || !Array.isArray(rv['result'])) return [];
  const rawResult: readonly unknown[] = rv['result'];

  const allowedTypes =
    opts.entityTypes !== undefined ? new Set(opts.entityTypes.map((t) => t.toUpperCase())) : null;
  const minPeriodEnd = opts.minPeriodEnd ?? MT_AUDIT_MIN_PERIOD_END;
  const requireReceived = opts.requireReceivedDate ?? true;

  const out: MtLgsReportSummary[] = [];
  const seen = new Set<string>();

  for (const item of rawResult) {
    if (!isPlainObject(item)) continue;
    const rec = isPlainObject(item['record']) ? item['record'] : item;
    const recordId = typeof rec['Id'] === 'string' ? rec['Id'].trim() : '';
    const entityNameRaw =
      typeof rec['Account_Entity_Name__c'] === 'string'
        ? rec['Account_Entity_Name__c']
        : typeof rec['Entity_Name_Text__c'] === 'string'
          ? rec['Entity_Name_Text__c']
          : '';
    const entityName = words(entityNameRaw);
    const entityType =
      typeof rec['Entity_Type__c'] === 'string' ? words(rec['Entity_Type__c']).toUpperCase() : '';
    if (recordId === '' || entityName === '' || entityType === '' || containsAnyPii(entityName)) {
      continue;
    }
    if (allowedTypes !== null && !allowedTypes.has(entityType)) continue;

    const periodEnd =
      cleanIsoDateField(rec['Audit_Period_End_Date__c']) ??
      cleanIsoDateField(rec['Entity_Fiscal_Year_End__c']);
    const receivedDate =
      cleanIsoDateField(rec['Audit_Received_Date__c']) ??
      cleanIsoDateField(rec['AFR_Received_Date__c']);

    if (requireReceived && receivedDate === null) continue;
    if (periodEnd === null || periodEnd < minPeriodEnd) continue;

    if (seen.has(recordId)) continue;
    seen.add(recordId);

    out.push({
      recordId,
      entityName,
      entityType,
      county: cleanCounty(rec['County__c']),
      fiscalYear: typeof rec['Fiscal_Year__c'] === 'string' ? words(rec['Fiscal_Year__c']) : null,
      periodEnd,
      receivedDate,
      status: typeof rec['Status__c'] === 'string' ? words(rec['Status__c']) : null,
    });
  }

  return out;
}

/**
 * Parses a batched Aura `CombinedAttachments` response and maps each input `recordId` to its
 * `069...` ContentDocument attachment IDs.
 */
export function parseMtLgsAttachmentsResponse(
  json: unknown,
  recordIds: readonly string[],
): ReadonlyMap<string, readonly string[]> {
  const result = new Map<string, readonly string[]>();
  if (!isPlainObject(json) || !Array.isArray(json['actions'])) return result;
  const rawActions: readonly unknown[] = json['actions'];

  for (let i = 0; i < Math.min(rawActions.length, recordIds.length); i += 1) {
    const recId = recordIds[i];
    const action = rawActions[i];
    if (!recId || !isPlainObject(action) || action['state'] !== 'SUCCESS') continue;

    const rv = action['returnValue'];
    const combined = isPlainObject(rv) ? rv['CombinedAttachments'] : null;
    const rawIds: readonly unknown[] =
      isPlainObject(combined) && Array.isArray(combined['recordIds']) ? combined['recordIds'] : [];
    const docIds = rawIds.filter(
      (id): id is string => typeof id === 'string' && /^069[A-Za-z0-9]{12,15}$/u.test(id),
    );
    result.set(recId, docIds);
  }

  return result;
}

/** Detects whether streamed attachment bytes are an XLSX (`PK`), PDF (`%PDF-`), or unknown format. */
export function detectMtLgsFileFormat(bytes: Uint8Array): 'pdf' | 'xlsx' | 'unknown' {
  if (bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b) {
    return 'xlsx';
  }
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, 1024)).trimStart();
  if (head.startsWith('%PDF-')) return 'pdf';
  return 'unknown';
}

// --- Montana Audit Board Page Extractor ----------------------------------------------------------

const MT_BOARD_PAGE_HEADING_RE =
  /\b(?:organization|board\s+of\s+(?:trustees|directors|commissioners)|elected\s+officials|governing\s+(?:board|body)|school\s+board|trustees)\b/iu;

const MT_STAFF_STOP_HEADING_RE =
  /^\s*(?:administration|administrative(?:\s+officials|\s+staff)?|officials|district\s+administration|school\s+administration|central\s+office|staff|employees|superintendent|district\s+clerk|business\s+manager|auditors?|independent\s+auditors?|other\s+officials)\b/iu;

const MT_STAFF_ROLE_RE =
  /\b(?:superintendent|district\s+clerk|school\s+clerk|business\s+manager|clerk\s*\/\s*business\s+manager|clerk\s+of\s+the\s+board|principal|assistant\s+superintendent|finance\s+director|attorney|counsel|engineer|cpa|auditor|fire\s+chief|chief|administrator|manager|coordinator|director\s+of|bookkeeper|accountant|secretary\s+to\s+the\s+board|recording\s+secretary|ex[-\s]?officio)\b/iu;

const MT_BOARD_TITLE_RE =
  /^(?:board\s+)?(chair(?:man|woman|person)?|vice[-\s]?chair(?:man|woman|person)?|president|vice[-\s]?president|trustee|director|member|board\s+member|commissioner|supervisor|secretary[-\s/]treasurer|secretary|treasurer)$/iu;

const MT_TOC_OR_MONEY_RE =
  /\b(?:table\s+of\s+contents|independent\s+auditors?['’]?\s+report|statement\s+of\s+net\s+position|notes\s+to\s+(?:the\s+)?(?:basic\s+)?financial\s+statements)\b/iu;

const MT_PLACEHOLDER_NAME_RE =
  /\b(?:vacant|vacancy|open|unfilled|tbd|none|n\/a|unknown|resigned|deceased|former|organization|board|trustees|directors|officials|district|school|county|montana|fiscal|year|ended|june|audit|report|name|position|title|office|term|expires|chair|chairman|vice|member)\b/iu;

function parseMtPersonName(raw: string): HolderName | null {
  let clean = words(raw)
    .replace(/^(?:hon\.?|mr\.?|mrs\.?|ms\.?|dr\.?)\s+/iu, '')
    .replace(/\s*\([^)]*\)\s*/gu, ' ')
    .replace(/[*•·]+$/gu, '')
    .trim();
  if (
    clean === '' ||
    /\d/u.test(clean) ||
    containsAnyPii(clean) ||
    MT_PLACEHOLDER_NAME_RE.test(clean)
  ) {
    return null;
  }
  const lastFirst = /^([A-Z][\p{L}'’-]+),\s+([A-Z][\p{L}'’-]+(?:\s+[A-Z]\.?)?)$/u.exec(clean);
  if (lastFirst !== null) {
    const first = lastFirst[2] ?? '';
    const last = lastFirst[1] ?? '';
    if (!/^(?:Jr\.?|Sr\.?|II|III|IV|V)$/iu.test(first)) {
      clean = `${first} ${last}`;
    }
  }
  const parsed = holderName(clean);
  if (parsed === null || parsed.first === null || parsed.last === null) return null;
  if (MT_PLACEHOLDER_NAME_RE.test(parsed.full)) return null;
  return parsed;
}

function splitMtCols(line: string): readonly string[] {
  if (line.includes('\t')) {
    return line
      .split(/\t+/u)
      .map((s) => words(s))
      .filter(Boolean);
  }
  if (/\s{2,}/u.test(line)) {
    return line
      .split(/\s{2,}/u)
      .map((s) => words(s))
      .filter(Boolean);
  }
  const colon = /^([^:]{2,45}):\s+(.+)$/u.exec(line);
  if (colon?.[1] !== undefined && colon[2] !== undefined) {
    return [words(colon[1]), words(colon[2])];
  }
  const dash = /^(.+?)\s+[-–—]\s+(.+)$/u.exec(line);
  if (dash?.[1] !== undefined && dash[2] !== undefined) {
    return [words(dash[1]), words(dash[2])];
  }
  return [words(line)].filter(Boolean);
}

function unitKindForEntityType(entityType: string): DirectoryUnitKind {
  return entityType.toUpperCase() === 'SCHOOL DISTRICTS' ? 'school_district' : 'special_district';
}

function defaultOfficeTitleForEntityType(entityType: string): {
  readonly officeTitle: string;
  readonly bodyName: string;
  readonly maxBoardSize: number;
} {
  if (entityType.toUpperCase() === 'SCHOOL DISTRICTS') {
    return {
      officeTitle: 'School Trustee',
      bodyName: 'Board of Trustees',
      maxBoardSize: MT_MAX_TRUSTEES_PER_SYSTEM,
    };
  }
  if (entityType.toUpperCase().includes('CONSERVATION')) {
    return {
      officeTitle: 'Supervisor',
      bodyName: 'Board of Supervisors',
      maxBoardSize: MAX_SPECIAL_DISTRICT_BOARD_SIZE,
    };
  }
  return {
    officeTitle: 'Trustee',
    bodyName: 'Board of Trustees',
    maxBoardSize: MAX_SPECIAL_DISTRICT_BOARD_SIZE,
  };
}

export type MtAuditBoardExtractResult = {
  readonly rows: readonly DirectoryRow[];
  readonly matchedPage: number | null;
  readonly rejectedReason:
    | 'stale_before_june_2026'
    | 'appointed_board'
    | 'no_board_page'
    | 'board_overflow'
    | 'no_valid_members'
    | null;
  readonly droppedStaff: number;
  readonly piiTokensStripped: number;
};

/**
 * Extracts governing-board members from a Montana school or special-district audit PDF's pages.
 * Strictly requires `report.periodEnd >= '2026-06-01'`, excludes hired staff (superintendent,
 * district clerk, business manager, principal), strips inline PII in memory, and enforces
 * statutory board size limits (9 trustees for Montana school systems).
 */
export function extractMtAuditBoardFromPages(
  pages: readonly string[],
  opts: {
    readonly report: MtLgsReportSummary;
    readonly sourceUrl: string;
    readonly today: string;
    readonly minPeriodEnd?: string;
  },
): MtAuditBoardExtractResult {
  const minPeriodEnd = opts.minPeriodEnd ?? MT_AUDIT_MIN_PERIOD_END;
  if (opts.report.periodEnd === null || opts.report.periodEnd < minPeriodEnd) {
    return {
      rows: [],
      matchedPage: null,
      rejectedReason: 'stale_before_june_2026',
      droppedStaff: 0,
      piiTokensStripped: 0,
    };
  }

  const unitKind = unitKindForEntityType(opts.report.entityType);
  const unitName =
    unitKind === 'school_district'
      ? normalizeMtSchoolSystemName(opts.report.entityName)
      : words(opts.report.entityName);
  const spec = defaultOfficeTitleForEntityType(opts.report.entityType);

  let bestPage: number | null = null;
  let bestMembers: {
    readonly holder: HolderName;
    readonly role: string | null;
    readonly quote: string;
  }[] = [];
  let droppedStaff = 0;
  let piiTokensStripped = 0;
  let sawAppointed = false;

  const limit = Math.min(pages.length, MAX_SCAN_PAGES);
  for (let pIdx = 0; pIdx < limit; pIdx += 1) {
    const rawPage = pages[pIdx] ?? '';
    if (!MT_BOARD_PAGE_HEADING_RE.test(rawPage)) continue;
    if (MT_TOC_OR_MONEY_RE.test(rawPage)) continue;
    // Skip financial table pages full of dollar figures.
    if ((rawPage.match(/\b\d{1,3},\d{3}\b/gu) ?? []).length > 5) continue;

    if (isAppointedBoardText(rawPage) && !/\b(?:elected|board\s+of\s+trustees)\b/iu.test(rawPage)) {
      sawAppointed = true;
      continue;
    }

    let inBoardSection = false;
    const pageMembers: {
      readonly holder: HolderName;
      readonly role: string | null;
      readonly quote: string;
    }[] = [];
    const seenKeys = new Set<string>();

    for (const rawLine of rawPage.split(/\r?\n/u)) {
      const segments = rawLine.split(/(\s{2,}|\t+)/u);
      const scrubbed = segments
        .map((seg) => {
          if (/^\s+$/u.test(seg)) return seg;
          const res = stripInlinePii(seg);
          piiTokensStripped += res.stripped;
          return res.cleaned;
        })
        .join('')
        .trim();
      if (scrubbed === '') continue;

      if (MT_STAFF_STOP_HEADING_RE.test(scrubbed)) {
        if (pageMembers.length > 0) {
          inBoardSection = false;
          break;
        }
        continue;
      }

      if (
        /^\s*(?:board\s+of\s+(?:trustees|directors|commissioners)|elected\s+officials|school\s+board|trustees)\b/iu.test(
          scrubbed,
        ) &&
        scrubbed.length < 70
      ) {
        inBoardSection = true;
        continue;
      }

      const cols = splitMtCols(scrubbed);
      if (cols.length === 0) continue;

      // Skip table header rows (e.g. "Name  Position" or "Board of Trustees  Office").
      if (
        cols.length >= 2 &&
        cols.every((c) =>
          /^(?:name|trustee|member|position|title|office|role|term(?:\s+expires?)?|board\s+of\s+trustees)$/iu.test(
            c,
          ),
        )
      ) {
        inBoardSection = true;
        continue;
      }

      // Drop any staff/clerk/superintendent row immediately; once >= 3 board members were read
      // and a superintendent/district clerk line appears, stop reading the board block.
      const lineHasStaff = cols.some((c) => MT_STAFF_ROLE_RE.test(c) || isAppointedOrStaffTitle(c));
      if (lineHasStaff) {
        droppedStaff += 1;
        if (
          pageMembers.length >= 3 &&
          /\b(?:superintendent|district\s+clerk|business\s+manager|principal)\b/iu.test(scrubbed)
        ) {
          break;
        }
        continue;
      }

      let foundHolder: HolderName | null = null;
      let foundRole: string | null = null;

      if (cols.length >= 2) {
        const first = cols[0] ?? '';
        const second = cols[1] ?? '';
        if (MT_BOARD_TITLE_RE.test(second)) {
          foundHolder = parseMtPersonName(first);
          foundRole = /^(?:trustee|director|member|board\s+member)$/iu.test(second) ? null : second;
        } else if (MT_BOARD_TITLE_RE.test(first)) {
          foundHolder = parseMtPersonName(second);
          foundRole = /^(?:trustee|director|member|board\s+member)$/iu.test(first) ? null : first;
        }
      } else if (inBoardSection && cols.length === 1) {
        const solo = cols[0] ?? '';
        const titled =
          /^(Chair(?:man|woman|person)?|Vice[-\s]?Chair(?:man|woman|person)?|President|Vice[-\s]?President|Trustee|Director|Member)\s+(.+)$/iu.exec(
            solo,
          );
        if (titled?.[1] !== undefined && titled[2] !== undefined) {
          foundHolder = parseMtPersonName(titled[2]);
          foundRole = /^(?:trustee|director|member)$/iu.test(titled[1]) ? null : words(titled[1]);
        } else {
          foundHolder = parseMtPersonName(solo);
        }
      }

      if (foundHolder !== null) {
        const pKey =
          nameKey(foundHolder.first ?? '', foundHolder.last ?? '') ??
          foundHolder.full.toLowerCase();
        if (!seenKeys.has(pKey)) {
          seenKeys.add(pKey);
          pageMembers.push({
            holder: foundHolder,
            role: foundRole,
            quote: words(`${unitName} | ${foundRole ?? spec.officeTitle} | ${foundHolder.full}`),
          });
        }
      }
    }

    if (pageMembers.length > bestMembers.length) {
      bestMembers = pageMembers;
      bestPage = pIdx + 1;
    }
  }

  if (bestMembers.length === 0) {
    return {
      rows: [],
      matchedPage: bestPage,
      rejectedReason: sawAppointed ? 'appointed_board' : 'no_board_page',
      droppedStaff,
      piiTokensStripped,
    };
  }

  if (bestMembers.length > spec.maxBoardSize) {
    return {
      rows: [],
      matchedPage: bestPage,
      rejectedReason: 'board_overflow',
      droppedStaff,
      piiTokensStripped,
    };
  }

  const rawRows: DirectoryRow[] = [];
  for (const member of bestMembers) {
    const row = directoryRow({
      directory: MT_LGS_REPORTS_KEY,
      unit: {
        state: 'MT',
        name: unitName,
        kind: unitKind,
        county: opts.report.county,
      },
      officeTitle: spec.officeTitle,
      bodyName: spec.bodyName,
      holder: member.holder,
      role: member.role,
      selection: 'elected',
      asOf: opts.report.periodEnd,
      readOn: opts.today,
      sourceUrl: opts.sourceUrl,
      quote: member.quote,
    });
    if (!rowCarriesContact(row) && !containsAnyPii(row.quote)) {
      rawRows.push(row);
    }
  }

  const cleaned = cleanRows(rawRows);
  return {
    rows: cleaned.rows,
    matchedPage: bestPage,
    rejectedReason: cleaned.rows.length === 0 ? 'no_valid_members' : null,
    droppedStaff,
    piiTokensStripped,
  };
}

/**
 * Extracts text pages from a Montana LGS PDF using the embedded text layer first, falling back
 * to OCR ONLY when the PDF lacks a readable text layer.
 */
export async function extractMtLgsPdfPages(
  bytes: Uint8Array,
  opts: { readonly ocrFallback?: (pdfBytes: Uint8Array) => Promise<readonly string[]> } = {},
): Promise<readonly string[]> {
  let textPages: readonly string[] = [];
  let hasText = false;
  try {
    const extracted = await extractPdfLines(bytes);
    textPages = extracted.text.split('\f');
    hasText = extracted.hasTextLayer;
  } catch (error) {
    if (!(error instanceof PdfUnreadable)) {
      textPages = [];
    }
  }

  if (hasText && textPages.some((p) => p.trim().length > 0)) {
    return textPages;
  }

  const runOcr =
    opts.ocrFallback ??
    ((pdfBytes: Uint8Array) => ocrPdfPages(pdfBytes, { maxPages: MAX_SCAN_PAGES }));
  const ocrPages = await runOcr(bytes);
  return ocrPages.length > 0 ? ocrPages : textPages;
}

// --- Reconciliation with Montana OPI School Trustees ---------------------------------------------

export type MtSchoolAuditReconciliationResult = {
  readonly rows: readonly DirectoryRow[];
  readonly reelectedFromExpiredCount: number;
  readonly newReplacementCount: number;
  readonly keptActiveOpiCount: number;
  readonly skippedStaleAuditCount: number;
};

/**
 * Reconciles Montana school audits (period end June 2026 or later) against active and recently
 * expired Montana OPI school trustees:
 * - If an expired OPI trustee (e.g. term ended May 2026) stands on a June 2026+ audit page, they
 *   were re-elected (new 3-year term under MCA 20-3-301 -> `YYYY-05`, e.g. `2029-05`).
 * - If a new name stands on a June 2026+ audit page and is absent from the active OPI list, they
 *   filled the seat (`asOf` = audit period end).
 * - Active OPI trustees whose term ends in May 2027 keep their exact May 2027 `termEnd`.
 * - Audit rows dated before `2026-06-01` (such as June 2025 reports) are strictly ignored.
 */
export function reconcileMtOpiTrusteesWithJuneAudits(input: {
  readonly activeOpiRows: readonly DirectoryRow[];
  readonly expiredOpiTrustees: readonly MtOpiExpiredTrustee[];
  readonly auditRows: readonly DirectoryRow[];
  readonly minAuditPeriodEnd?: string;
}): MtSchoolAuditReconciliationResult {
  const minPeriodEnd = input.minAuditPeriodEnd ?? MT_AUDIT_MIN_PERIOD_END;
  let reelectedFromExpiredCount = 0;
  let newReplacementCount = 0;
  let skippedStaleAuditCount = 0;

  const expiredBySystem = new Map<string, Map<string, MtOpiExpiredTrustee>>();
  for (const exp of input.expiredOpiTrustees) {
    const sysKey = normalizeMtSchoolSystemName(exp.systemName).toLowerCase();
    const pKey =
      nameKey(exp.holder.first ?? '', exp.holder.last ?? '') ?? exp.holder.full.toLowerCase();
    const bucket = expiredBySystem.get(sysKey) ?? new Map<string, MtOpiExpiredTrustee>();
    bucket.set(pKey, exp);
    expiredBySystem.set(sysKey, bucket);
  }

  const activeBySystem = new Map<string, Map<string, DirectoryRow>>();
  for (const row of input.activeOpiRows) {
    if (row.holder === null) continue;
    const sysKey = normalizeMtSchoolSystemName(row.unit.name).toLowerCase();
    const pKey =
      nameKey(row.holder.first ?? '', row.holder.last ?? '') ?? row.holder.full.toLowerCase();
    if (expiredBySystem.get(sysKey)?.has(pKey) === true) continue;
    const bucket = activeBySystem.get(sysKey) ?? new Map<string, DirectoryRow>();
    bucket.set(pKey, row);
    activeBySystem.set(sysKey, bucket);
  }

  const keptActiveOpiCount = [...activeBySystem.values()].reduce((sum, b) => sum + b.size, 0);

  for (const auditRow of input.auditRows) {
    if (auditRow.unit.kind !== 'school_district' || auditRow.holder === null) continue;
    if (auditRow.asOf === null || auditRow.asOf < minPeriodEnd) {
      skippedStaleAuditCount += 1;
      continue;
    }

    const sysKey = normalizeMtSchoolSystemName(auditRow.unit.name).toLowerCase();
    const pKey =
      nameKey(auditRow.holder.first ?? '', auditRow.holder.last ?? '') ??
      auditRow.holder.full.toLowerCase();

    const activeBucket = activeBySystem.get(sysKey) ?? new Map<string, DirectoryRow>();
    activeBySystem.set(sysKey, activeBucket);

    // Active OPI trustee (e.g. term ending May 2027) already seated: never overwrite or extend!
    if (activeBucket.has(pKey)) continue;

    // Guard statutory maximum of 9 distinct trustees per Montana school system.
    if (activeBucket.size >= MT_MAX_TRUSTEES_PER_SYSTEM) continue;

    const expiredMatch = expiredBySystem.get(sysKey)?.get(pKey);
    if (expiredMatch !== undefined) {
      // Re-elected at the May election: extend by statutory 3-year Montana trustee term (MCA 20-3-301).
      const expiredYear = Number(expiredMatch.expiredTermEnd.slice(0, 4));
      const renewedTermEnd = Number.isInteger(expiredYear) ? `${String(expiredYear + 3)}-05` : null;
      activeBucket.set(pKey, {
        ...auditRow,
        termEnd: renewedTermEnd,
        quote: words(
          `${auditRow.quote} (re-elected after ${expiredMatch.expiredTermEnd}; confirmed by ${auditRow.asOf} audit)`,
        ),
      });
      reelectedFromExpiredCount += 1;
    } else {
      // New name on June 2026+ audit replaced an outgoing trustee.
      activeBucket.set(pKey, auditRow);
      newReplacementCount += 1;
    }
  }

  const mergedRows: DirectoryRow[] = [];
  for (const sysKey of [...activeBySystem.keys()].sort()) {
    const bucket = activeBySystem.get(sysKey);
    if (bucket === undefined) continue;
    const sorted = [...bucket.values()].sort((a, b) =>
      (a.holder?.full ?? '').localeCompare(b.holder?.full ?? ''),
    );
    mergedRows.push(...sorted);
  }

  return {
    rows: mergedRows,
    reelectedFromExpiredCount,
    newReplacementCount,
    keptActiveOpiCount,
    skippedStaleAuditCount,
  };
}

// --- Live Weekly Portal Reader -------------------------------------------------------------------

type StreamOutcome =
  | { readonly kind: 'ok'; readonly url: string; readonly bytes: Uint8Array }
  | { readonly kind: 'refused'; readonly url: string; readonly status: number | null }
  | { readonly kind: 'deferred' }
  | { readonly kind: 'fetch_error'; readonly url: string };

async function streamPortalBytes(
  ctx: RunContext,
  url: string,
  opts: {
    readonly method?: 'GET' | 'POST';
    readonly headers?: Readonly<Record<string, string>>;
    readonly body?: Uint8Array;
    readonly maxBytes: number;
  },
): Promise<StreamOutcome> {
  const chunks: Uint8Array[] = [];
  const res = await ctx.fetcher.stream(
    {
      url,
      class: 'adapter',
      state: 'MT',
      maxBytes: opts.maxBytes,
      transientStream: true,
      followRedirect: isAllowedMtLgsUrl,
      ...(opts.method !== undefined ? { method: opts.method } : {}),
      ...(opts.headers !== undefined ? { headers: opts.headers } : {}),
      ...(opts.body !== undefined ? { body: opts.body } : {}),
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

export type ReadMtLgsReportsOptions = {
  readonly objectType?: MtLgsObjectType;
  readonly entityTypes?: readonly string[];
  readonly minPeriodEnd?: string;
  readonly maxReports?: number;
  /** Optional counties to skip (e.g. when already covered by county school superintendent lists). */
  readonly excludeCounties?: ReadonlySet<string>;
  readonly extractPdfPages?: (bytes: Uint8Array) => Promise<readonly string[]>;
};

/**
 * Weekly reader for the Montana LGS portal (`https://mtlgsb.my.site.com/s/`):
 * fetches portal Aura bootstrap config, lists received audits with period end >= June 2026 for
 * school and special-district entity types, fetches `CombinedAttachments` in batches of 11,
 * streams each PDF/XLSX attachment strictly in memory, and extracts elected governing boards.
 */
export async function readMtLgsReports(
  ctx: RunContext,
  options: ReadMtLgsReportsOptions = {},
): Promise<DirectoryRead> {
  const directory = MT_LGS_REPORTS_KEY;
  const objectType = options.objectType ?? 'Audit_Report__c';
  const entityTypes = options.entityTypes ?? MT_LGS_DEFAULT_AUDIT_ENTITY_TYPES;
  const minPeriodEnd = options.minPeriodEnd ?? MT_AUDIT_MIN_PERIOD_END;
  const extractPages =
    options.extractPdfPages ?? ((bytes: Uint8Array) => extractMtLgsPdfPages(bytes));

  // Step 1: GET /s/ to read the current Aura `fwuid` and `loaded` hashes.
  const landing = await streamPortalBytes(ctx, MT_LGS_PORTAL_URL, { maxBytes: MAX_PORTAL_BYTES });
  if (landing.kind !== 'ok') return readFailure(directory, landing);

  const config = extractMtLgsAuraConfig(Buffer.from(landing.bytes).toString('utf8'));
  if (config === null) {
    return { kind: 'format', directory, url: MT_LGS_PORTAL_URL };
  }

  // Step 2: POST Aura getItems for newest reports.
  const listRes = await streamPortalBytes(ctx, `${MT_LGS_AURA_URL}?r=1`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' },
    body: buildMtLgsAuraFormBody(config, [buildMtLgsListAction({ objectType })]),
    maxBytes: MAX_PORTAL_BYTES,
  });
  if (listRes.kind !== 'ok') return readFailure(directory, listRes);

  let listJson: unknown;
  try {
    listJson = JSON.parse(Buffer.from(listRes.bytes).toString('utf8'));
  } catch {
    return { kind: 'format', directory, url: `${MT_LGS_AURA_URL}?r=1` };
  }

  const allReports = parseMtLgsReportListResponse(listJson, {
    entityTypes,
    minPeriodEnd,
    requireReceivedDate: true,
  });

  const excludedCounties =
    options.excludeCounties !== undefined
      ? new Set([...options.excludeCounties].map((c) => c.toLowerCase()))
      : null;

  const filteredReports =
    excludedCounties !== null
      ? allReports.filter((r) => r.county === null || !excludedCounties.has(r.county.toLowerCase()))
      : allReports;

  const limit = options.maxReports ?? filteredReports.length;
  const targets = filteredReports.slice(0, Math.max(0, limit));

  const rows: DirectoryRow[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  const unreadLines: string[] = [];
  let documents = 0;
  let droppedPii = 0;
  let reqSeq = 2;

  // Step 3: Batch CombinedAttachments lookups (up to 11 per POST) and stream attachments.
  for (let offset = 0; offset < targets.length; offset += MAX_ATTACHMENT_BATCH) {
    const batch = targets.slice(offset, offset + MAX_ATTACHMENT_BATCH);
    const batchIds = batch.map((r) => r.recordId);
    const attachUrl = `${MT_LGS_AURA_URL}?r=${String(reqSeq)}`;
    reqSeq += 1;

    const attachRes = await streamPortalBytes(ctx, attachUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' },
      body: buildMtLgsAuraFormBody(config, buildMtLgsAttachmentsActions(batchIds)),
      maxBytes: MAX_PORTAL_BYTES,
    });
    if (attachRes.kind !== 'ok') {
      if (attachRes.kind === 'refused') refused.push(attachUrl);
      else failed.push(attachUrl);
      continue;
    }

    let attachJson: unknown;
    try {
      attachJson = JSON.parse(Buffer.from(attachRes.bytes).toString('utf8'));
    } catch {
      failed.push(attachUrl);
      continue;
    }

    const docIdsByRecord = parseMtLgsAttachmentsResponse(attachJson, batchIds);

    for (const report of batch) {
      const docIds = docIdsByRecord.get(report.recordId) ?? [];
      const primaryDocId = docIds[0];
      if (primaryDocId === undefined) continue;

      const downloadUrl = `${MT_LGS_DOWNLOAD_PREFIX}${primaryDocId}`;
      const fileRes = await streamPortalBytes(ctx, downloadUrl, { maxBytes: MAX_FILE_BYTES });
      if (fileRes.kind !== 'ok') {
        if (fileRes.kind === 'refused') refused.push(downloadUrl);
        else failed.push(downloadUrl);
        continue;
      }

      documents += 1;
      const format = detectMtLgsFileFormat(fileRes.bytes);

      if (format === 'xlsx') {
        const unitKind = unitKindForEntityType(report.entityType);
        const unitName =
          unitKind === 'school_district'
            ? normalizeMtSchoolSystemName(report.entityName)
            : words(report.entityName);
        try {
          const xlsxOut = extractOfficersFromXlsxBytes(fileRes.bytes, {
            directory,
            unit: {
              state: 'MT',
              name: unitName,
              kind: unitKind,
              county: report.county,
            },
            sourceUrl: downloadUrl,
            today: ctx.today,
            asOfDate: report.periodEnd,
            lastElectionDate: minPeriodEnd,
            maxBoardSize:
              unitKind === 'school_district'
                ? MT_MAX_TRUSTEES_PER_SYSTEM
                : MAX_SPECIAL_DISTRICT_BOARD_SIZE,
          });
          droppedPii += xlsxOut.droppedPiiCount;
          rows.push(...xlsxOut.rows);
        } catch {
          unreadLines.push(`MT ${report.entityName}: unreadable XLSX attachment`);
        }
        continue;
      }

      if (format === 'pdf') {
        const pages = await extractPages(fileRes.bytes);
        const extracted = extractMtAuditBoardFromPages(pages, {
          report,
          sourceUrl: downloadUrl,
          today: ctx.today,
          minPeriodEnd,
        });
        if (extracted.rows.length > 0) {
          rows.push(...extracted.rows);
        } else if (extracted.rejectedReason !== null) {
          unreadLines.push(`MT ${report.entityName}: ${extracted.rejectedReason}`);
        }
      } else {
        unreadLines.push(`MT ${report.entityName}: unsupported attachment format`);
      }
    }
  }

  const cleaned = cleanRows(rows);
  return {
    kind: 'ok',
    directory,
    rows: cleaned.rows,
    counts: countsOf(
      cleaned.rows,
      documents,
      droppedPii + cleaned.droppedContact,
      unreadLines.length,
    ),
    refused,
    failed,
    unreadLines,
  };
}
