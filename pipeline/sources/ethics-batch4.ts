// State Statement of Economic Interests (SEI) / Financial Disclosure Statement (FDS) open-portal
// index readers, fourth batch (`ethics-batch4`):
//
// 1. California Fair Political Practices Commission (`ca-fppc-form700`): Form 700 public filer index
// 2. Florida Commission on Ethics (`fl-ethics-sei`): Form 1 / Form 6 public filer lookup
// 3. Ohio Ethics Commission (`oh-ethics-fds`): Financial Disclosure Statement public filer index
// 4. Pennsylvania State Ethics Commission (`pa-ethics-sfi`): Statement of Financial Interests list
// 5. Massachusetts State Ethics Commission (`ma-ethics-sfi`): SFI public filer index
// 6. New Jersey ELEC (`nj-elec-pfds`): Personal Financial Disclosure Statement (PFDS) public index
//    (complements `nj-dca-fds` Local Finance Board and `nj-doe-school-ethics` school board filings)
// 7. Virginia Conflict of Interest & Ethics Advisory Council (`va-coia-sei`): SOEI public index
//
// Note: Washington State PDC F-1 (`wa-pdc-f1`, Socrata `data.wa.gov/d/ehbc-shxw`) is already
// implemented in `pipeline/sources/states/wa-pdc-ethics.ts`.
//
// Strict zero-PII & data-minimization rules:
// - Streams every index response transiently in memory (`transientStream: true`).
// - NEVER opens or downloads individual disclosure statement PDFs.
// - NEVER persists home addresses, personal emails, phones, SSNs, DOBs, family/spouse/dependent
//   names, or financial schedule contents (assets, income, gifts, liabilities, real property).
// - Emits ONLY filed public index metadata (`publisher`, `documentId`, `filerName` in memory,
//   optional structured `seats`, verbatim `title`, `year`, `filedOn`, `documentUrl`, `sourceUrl`)
//   plus structured `SeiIndexRecord` metadata for callers inspecting filing status and office.
import { createHash } from 'node:crypto';
import { load } from 'cheerio';
import { looksPersonal } from '@citizenrun/shared';
import type { RunContext } from '../lib/runner.ts';
import type { StatementSeat } from '../records/documents-match.ts';
import { TITLE_MAX, hostedUrl, urlPathId } from './house-ethics.ts';
import type { ListingCheck } from './house-ethics.ts';
import {
  containsAnyPii,
  isPiiColumnHeader,
  normalizeAuditDate,
} from './audit-rosters/officer-page-extract.ts';
import {
  extractJsonArray,
  isNonPersonDirectoryPhrase,
  parseAfrHolderName,
  parseCsvRows,
  parseFiscalYear,
  pickString,
  pickValue,
} from './audit-rosters/state-afr-shared.ts';
import { failureOf, words } from './state-local-rosters/types.ts';
import { STATEMENT_KIND, oneLine } from './states/ny-ethics.ts';
import type {
  StateReaderRow,
  StateStatementLink,
  StateStatementOptions,
  StateStatementReader,
  StateStatementsRead,
} from './states/ny-ethics.ts';

export const SOURCE_IDS = [
  'ca-fppc-form700',
  'fl-ethics-sei',
  'oh-ethics-fds',
  'pa-ethics-sfi',
  'ma-ethics-sfi',
  'nj-elec-pfds',
  'va-coia-sei',
] as const;

export type Batch4Publisher = (typeof SOURCE_IDS)[number];

export const BATCH4_STATES = ['CA', 'FL', 'OH', 'PA', 'MA', 'NJ', 'VA'] as const;
export type Batch4State = (typeof BATCH4_STATES)[number];

// ---- Portal Constants --------------------------------------------------------------------------

export const CA_FPPC_FORM700_URL =
  'https://www.fppc.ca.gov/transparency/form-700-filed-by-public-officials.html';
export const CA_FPPC_HOSTS: readonly string[] = [
  'www.fppc.ca.gov',
  'fppc.ca.gov',
  'efiling.fppc.ca.gov',
  'public.netfile.com',
];

export const FL_ETHICS_SEI_URL = 'https://disclosure.floridaethics.gov/PublicSearch/Filers';
export const FL_ETHICS_SEI_HOSTS: readonly string[] = [
  'disclosure.floridaethics.gov',
  'ethics.state.fl.us',
  'www.ethics.state.fl.us',
];

export const OH_ETHICS_FDS_URL = 'https://disclosure.ethics.ohio.gov/';
export const OH_ETHICS_FDS_HOSTS: readonly string[] = [
  'disclosure.ethics.ohio.gov',
  'ethics.ohio.gov',
  'www.ethics.ohio.gov',
];

export const PA_ETHICS_SFI_URL = 'https://www.ethics.pa.gov/Public-Disclosures/Pages/default.aspx';
export const PA_ETHICS_SFI_HOSTS: readonly string[] = [
  'www.ethics.pa.gov',
  'ethics.pa.gov',
  'www.pa.gov',
];

export const MA_ETHICS_SFI_URL = 'https://www.mass.gov/orgs/state-ethics-commission';
export const MA_ETHICS_SFI_HOSTS: readonly string[] = [
  'www.mass.gov',
  'mass.gov',
  'www.sec.state.ma.us',
];

export const NJ_ELEC_PFDS_URL = 'https://www.elec.nj.gov/publicinformation/pfds.htm';
export const NJ_ELEC_PFDS_HOSTS: readonly string[] = [
  'www.elec.nj.gov',
  'elec.nj.gov',
  'www.njelecefilesearch.com',
];

export const VA_COIA_SEI_URL = 'https://ethicssearch.dls.virginia.gov/';
export const VA_COIA_SEI_HOSTS: readonly string[] = [
  'ethicssearch.dls.virginia.gov',
  'ethics.dls.virginia.gov',
];

const MAX_BYTES = 10_000_000;

/**
 * Extended zero-PII column blocklist for SEI/FDS portals: blocks personal contact fields plus
 * family/spouse/dependent names and financial schedule contents (assets, income, gifts, debts).
 */
const SEI_SENSITIVE_HEADER_RE =
  /\b(?:spouse|partner|family|dependent|child|children|relative|beneficiary|home\s*addr|residential|residence|street|mailing|city_state_zip|zip|postal|email|e-?mail|phone|telephone|mobile|cell|fax|ssn|social\s*security|dob|birth|driver|license|account\s*no|asset|assets|income|salary|compensation|investment|stock|business\s*interest|real\s*property|property\s*addr|gift|gifts|honoraria|creditor|liability|liabilities|debt|loan|schedule\s*[a-z0-9]|signature)\b/iu;

const UNFILED_STATUS_RE =
  /\b(?:unfiled|not\s+filed|not\s+submitted|draft|incomplete|delinquent|overdue|missing|withdrawn|exempt|waived|not\s+required|pending\s+submission|no\s+filing)\b/iu;

const FILED_STATUS_RE =
  /\b(?:filed|submitted|received|complete|completed|amended|accepted|active|certified|on\s+file|timely|late\s+filed|filed\s+late)\b/iu;

/** Structured, zero-PII public disclosure index record returned alongside `StateStatementLink`. */
export type SeiIndexRecord = {
  readonly publisher: Batch4Publisher;
  readonly state: Batch4State;
  readonly filerName: string; // memory only
  readonly filingStatus: string;
  readonly filingYear: number | null;
  readonly filedOn: string | null;
  readonly formTitle: string;
  readonly officeTitle: string | null;
  readonly jurisdiction: string | null;
  readonly disclosureUrl: string;
  readonly sourceUrl: string;
  readonly documentId: string;
};

export type SeiIndexParseResult = {
  readonly statements: readonly StateStatementLink[];
  readonly records: readonly SeiIndexRecord[];
  readonly skippedUnfiled: number;
  readonly skippedInvalid: number;
};

type PortalSpec = {
  readonly id: Batch4Publisher;
  readonly state: Batch4State;
  readonly url: string;
  readonly hosts: readonly string[];
  readonly defaultFormTitle: string;
  readonly normalizeFormTitle?: (rawForm: string) => string;
};

function isSensitiveSeiKey(key: string): boolean {
  return isPiiColumnHeader(key) || SEI_SENSITIVE_HEADER_RE.test(key);
}

function stripSeiSensitiveFields(
  record: Readonly<Record<string, unknown>>,
): Readonly<Record<string, unknown>> {
  const safe: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(record)) {
    if (isSensitiveSeiKey(key)) continue;
    const norm = key
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/gu, '_')
      .replace(/^_|_$/gu, '');
    if (norm === '' || isSensitiveSeiKey(norm)) continue;
    safe[norm] = value;
  }
  return safe;
}

function sha256Hex(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

function cleanMetadataText(raw: string): string | null {
  const text = oneLine(raw);
  if (text === '' || containsAnyPii(text) || looksPersonal(text)) return null;
  return text;
}

/**
 * Classifies an SEI filing status string: returns normalized status when filed/submitted/amended,
 * or null when explicitly unfiled/draft/delinquent/not-required.
 */
export function normalizeSeiFilingStatus(raw: string | null | undefined): string | null {
  const text = oneLine(raw ?? '');
  if (text === '') return 'Filed';
  if (UNFILED_STATUS_RE.test(text)) return null;
  if (FILED_STATUS_RE.test(text)) {
    if (/\bamended\b/iu.test(text)) return 'Amended';
    if (/\blate\b/iu.test(text)) return 'Filed Late';
    return 'Filed';
  }
  return null;
}

function inferOfficeTypeId(officeTitle: string | null): string | null {
  if (officeTitle === null) return null;
  const lower = officeTitle.toLowerCase();
  if (/\bgovernor\b/u.test(lower) && !/\blieutenant|lt\./u.test(lower)) return 'governor';
  if (/\b(?:lieutenant|lt\.?)\s+governor\b/u.test(lower)) return 'lieutenant-governor';
  if (/\battorney\s+general\b/u.test(lower)) return 'attorney-general';
  if (/\bsecretary\s+of\s+(?:state|the\s+commonwealth)\b/u.test(lower)) return 'secretary-of-state';
  if (/\bstate\s+senat(?:or|e)\b|\bsenator\b/u.test(lower)) return 'state-senator';
  if (
    /\b(?:state\s+representative|assembly\s*(?:member|man|woman)|delegate|house\s+of\s+(?:representatives|delegates))\b/u.test(
      lower,
    )
  ) {
    return 'state-representative';
  }
  if (/\bmayor\b/u.test(lower)) return 'mayor';
  if (
    /\b(?:city\s+council|council\s*(?:member|man|woman|person)|alderperson|alderman)\b/u.test(lower)
  ) {
    return 'city-council';
  }
  if (
    /\b(?:county\s+commissioner|county\s+supervisor|board\s+of\s+supervisors|freeholder)\b/u.test(
      lower,
    )
  ) {
    return 'county-commission';
  }
  if (
    /\b(?:school\s+board|board\s+of\s+education|school\s+trustee|school\s+director)\b/u.test(lower)
  ) {
    return 'school-board';
  }
  if (/\b(?:sheriff)\b/u.test(lower)) return 'sheriff';
  if (/\b(?:judge|justice|magistrate)\b/u.test(lower)) return 'judge';
  if (/\b(?:supervisor|trustee|commissioner)\b/u.test(lower)) return 'local-board';
  return null;
}

function buildSeat(
  state: Batch4State,
  officeTitle: string | null,
  jurisdiction: string | null,
  county: string | null,
): readonly StatementSeat[] | undefined {
  const office = inferOfficeTypeId(officeTitle);
  if (office === null) return undefined;
  return [
    {
      state,
      officeTypeId: office,
      officeTitle,
      ...(jurisdiction !== null ? { jurisdictionName: jurisdiction } : {}),
      ...(county !== null ? { county } : {}),
    },
  ];
}

type RawSeiRow = {
  readonly filerName: string;
  readonly filingStatus: string;
  readonly filingYear: unknown;
  readonly filedOn: unknown;
  readonly formTitle: string;
  readonly officeTitle: string;
  readonly jurisdiction: string;
  readonly county: string;
  readonly disclosureUrl: string;
  readonly filingId: string;
};

function buildSeiParseResult(
  spec: PortalSpec,
  rawRows: readonly RawSeiRow[],
  sourceUrl: string,
): SeiIndexParseResult {
  const statements: StateStatementLink[] = [];
  const records: SeiIndexRecord[] = [];
  const seen = new Set<string>();
  let skippedUnfiled = 0;
  let skippedInvalid = 0;

  for (const raw of rawRows) {
    const status = normalizeSeiFilingStatus(raw.filingStatus);
    if (status === null) {
      skippedUnfiled += 1;
      continue;
    }

    const parsedName = parseAfrHolderName(raw.filerName);
    if (parsedName.holder === null || isNonPersonDirectoryPhrase(parsedName.holder.full)) {
      skippedInvalid += 1;
      continue;
    }

    const filedOnRaw =
      typeof raw.filedOn === 'string' && raw.filedOn.trim() !== ''
        ? normalizeAuditDate(raw.filedOn)
        : null;
    const filedOn =
      filedOnRaw !== null && /^\d{4}-\d{2}-\d{2}$/u.test(filedOnRaw) ? filedOnRaw : null;

    const filingYear =
      parseFiscalYear(raw.filingYear) ??
      (filedOn !== null ? parseFiscalYear(filedOn.slice(0, 4)) : null);

    const rawForm = cleanMetadataText(raw.formTitle) ?? '';
    const formTitle = (
      rawForm !== ''
        ? spec.normalizeFormTitle !== undefined
          ? spec.normalizeFormTitle(rawForm)
          : rawForm
        : spec.defaultFormTitle
    ).slice(0, TITLE_MAX);

    const officeTitle = cleanMetadataText(raw.officeTitle);
    const jurisdiction = cleanMetadataText(raw.jurisdiction);
    const county = cleanMetadataText(raw.county);

    const resolvedUrl =
      raw.disclosureUrl.trim() !== ''
        ? hostedUrl(raw.disclosureUrl, sourceUrl, spec.hosts)
        : hostedUrl(sourceUrl, sourceUrl, spec.hosts);
    if (resolvedUrl === null) {
      skippedInvalid += 1;
      continue;
    }

    const cleanId =
      raw.filingId.trim() !== '' && /^[A-Za-z0-9._:-]{1,120}$/u.test(raw.filingId.trim())
        ? raw.filingId.trim()
        : resolvedUrl !== sourceUrl
          ? urlPathId(resolvedUrl)
          : sha256Hex(
              `${spec.id}\n${parsedName.holder.full.toLowerCase()}\n${String(filingYear ?? '')}\n${formTitle.toLowerCase()}\n${officeTitle?.toLowerCase() ?? ''}`,
            ).slice(0, 40);

    const dedupeKey = `${cleanId}|${parsedName.holder.full.toLowerCase()}|${String(filingYear ?? '')}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    const seats = buildSeat(spec.state, officeTitle, jurisdiction, county);
    const link: StateStatementLink = {
      publisher: spec.id,
      kind: STATEMENT_KIND,
      documentId: cleanId,
      filerName: parsedName.holder.full,
      ...(seats !== undefined ? { seats } : {}),
      title: formTitle,
      year: filingYear,
      filedOn,
      documentUrl: resolvedUrl,
      sourceUrl,
    };

    statements.push(link);
    records.push({
      publisher: spec.id,
      state: spec.state,
      filerName: parsedName.holder.full,
      filingStatus: status,
      filingYear,
      filedOn,
      formTitle,
      officeTitle,
      jurisdiction,
      disclosureUrl: resolvedUrl,
      sourceUrl,
      documentId: cleanId,
    });
  }

  return { statements, records, skippedUnfiled, skippedInvalid };
}

function findSafeHeader(headers: readonly string[], pattern: RegExp): number {
  for (let i = 0; i < headers.length; i += 1) {
    const h = headers[i] ?? '';
    if (isSensitiveSeiKey(h)) continue;
    if (pattern.test(h)) return i;
  }
  return -1;
}

function parseSeiCsv(spec: PortalSpec, csvText: string, sourceUrl: string): SeiIndexParseResult {
  const grid = parseCsvRows(csvText);
  if (grid.length < 2) {
    return { statements: [], records: [], skippedUnfiled: 0, skippedInvalid: 0 };
  }
  const headers = (grid[0] ?? []).map((h) => words(h).toLowerCase());

  const nameCol = findSafeHeader(
    headers,
    /\b(?:filer\s*name|official\s*name|candidate\s*name|full\s*name|^filer$|^name$)\b/u,
  );
  const firstCol = findSafeHeader(headers, /\b(?:first\s*name|fname)\b/u);
  const lastCol = findSafeHeader(headers, /\b(?:last\s*name|lname)\b/u);
  const statusCol = findSafeHeader(
    headers,
    /\b(?:filing\s*status|^status$|compliance\s*status)\b/u,
  );
  const yearCol = findSafeHeader(
    headers,
    /\b(?:filing\s*year|report\s*year|calendar\s*year|form\s*year|^year$)\b/u,
  );
  const filedCol = findSafeHeader(
    headers,
    /\b(?:filed\s*date|date\s*filed|filing\s*date|received\s*date|submitted\s*date)\b/u,
  );
  const formCol = findSafeHeader(
    headers,
    /\b(?:form\s*type|form\s*name|statement\s*type|filing\s*type|^form$)\b/u,
  );
  const officeCol = findSafeHeader(headers, /\b(?:office\s*(?:held|sought)?|position|title)\b/u);
  const jurisCol = findSafeHeader(
    headers,
    /\b(?:jurisdiction|agency|municipality|organization|entity|district|department)\b/u,
  );
  const countyCol = findSafeHeader(headers, /\bcounty\b/u);
  const urlCol = findSafeHeader(
    headers,
    /\b(?:disclosure\s*url|statement\s*url|document\s*url|filing\s*url|^url$|link)\b/u,
  );
  const idCol = findSafeHeader(
    headers,
    /\b(?:filing\s*id|document\s*id|statement\s*id|submission\s*id|record\s*id|^id$)\b/u,
  );

  if (nameCol < 0 && (firstCol < 0 || lastCol < 0)) {
    return { statements: [], records: [], skippedUnfiled: 0, skippedInvalid: 0 };
  }

  const rawRows: RawSeiRow[] = [];
  for (const row of grid.slice(1)) {
    const cell = (idx: number): string =>
      idx >= 0 && idx < row.length ? words(row[idx] ?? '') : '';
    const filerName = nameCol >= 0 ? cell(nameCol) : words(`${cell(firstCol)} ${cell(lastCol)}`);
    rawRows.push({
      filerName,
      filingStatus: cell(statusCol),
      filingYear: cell(yearCol),
      filedOn: cell(filedCol),
      formTitle: cell(formCol),
      officeTitle: cell(officeCol),
      jurisdiction: cell(jurisCol),
      county: cell(countyCol),
      disclosureUrl: cell(urlCol),
      filingId: cell(idCol),
    });
  }

  return buildSeiParseResult(spec, rawRows, sourceUrl);
}

function parseSeiJson(spec: PortalSpec, jsonText: string, sourceUrl: string): SeiIndexParseResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    return { statements: [], records: [], skippedUnfiled: 0, skippedInvalid: 0 };
  }
  const items = extractJsonArray(parsed, ['filers', 'filings', 'results', 'data']);
  if (items.length === 0) {
    return { statements: [], records: [], skippedUnfiled: 0, skippedInvalid: 0 };
  }

  const rawRows: RawSeiRow[] = [];
  for (const item of items) {
    if (typeof item !== 'object' || item === null) continue;
    const safe = stripSeiSensitiveFields(item as Record<string, unknown>);
    const filerName =
      pickString(safe, [
        'filer_name',
        'official_name',
        'candidate_name',
        'full_name',
        'filer',
        'name',
      ]) ||
      words(
        `${pickString(safe, ['first_name', 'fname'])} ${pickString(safe, ['last_name', 'lname'])}`,
      );
    rawRows.push({
      filerName,
      filingStatus: pickString(safe, ['filing_status', 'status', 'compliance_status']),
      filingYear: pickValue(safe, [
        'filing_year',
        'report_year',
        'form_year',
        'calendar_year',
        'year',
      ]),
      filedOn: pickValue(safe, [
        'filed_date',
        'date_filed',
        'filing_date',
        'received_date',
        'submitted_date',
      ]),
      formTitle: pickString(safe, [
        'form_type',
        'form_name',
        'statement_type',
        'filing_type',
        'form',
      ]),
      officeTitle: pickString(safe, [
        'office',
        'office_title',
        'office_held',
        'office_sought',
        'position',
        'title',
      ]),
      jurisdiction: pickString(safe, [
        'jurisdiction',
        'agency',
        'municipality',
        'organization',
        'entity',
        'district',
      ]),
      county: pickString(safe, ['county', 'county_name']),
      disclosureUrl: pickString(safe, [
        'disclosure_url',
        'statement_url',
        'document_url',
        'filing_url',
        'url',
        'link',
      ]),
      filingId: pickString(safe, [
        'filing_id',
        'document_id',
        'statement_id',
        'submission_id',
        'record_id',
        'id',
      ]),
    });
  }

  return buildSeiParseResult(spec, rawRows, sourceUrl);
}

function parseSeiHtml(spec: PortalSpec, html: string, sourceUrl: string): SeiIndexParseResult {
  const $ = load(html);
  $('script, style, nav, footer').remove();

  const rawRows: RawSeiRow[] = [];
  $('table').each((_idx, table) => {
    const headers = $(table)
      .find('thead tr th, tr:first-child th')
      .toArray()
      .map((th) => words($(th).text()).toLowerCase());
    if (headers.length < 2) return;

    const nameCol = findSafeHeader(headers, /\b(?:filer|official|candidate|name)\b/u);
    const statusCol = findSafeHeader(headers, /\b(?:status|compliance)\b/u);
    const yearCol = findSafeHeader(headers, /\b(?:year|period)\b/u);
    const filedCol = findSafeHeader(headers, /\b(?:filed|date|received|submitted)\b/u);
    const formCol = findSafeHeader(headers, /\b(?:form|statement|type)\b/u);
    const officeCol = findSafeHeader(headers, /\b(?:office|position|title)\b/u);
    const jurisCol = findSafeHeader(
      headers,
      /\b(?:jurisdiction|agency|municipality|organization|entity|district)\b/u,
    );
    const countyCol = findSafeHeader(headers, /\bcounty\b/u);
    const urlCol = findSafeHeader(
      headers,
      /\b(?:disclosure|document|statement|filing|view|pdf|link|url)\b/u,
    );

    if (nameCol < 0) return;

    const bodyRows = $(table).find('tbody tr');
    const targetRows = bodyRows.length > 0 ? bodyRows : $(table).find('tr').slice(1);
    targetRows.each((_rIdx, tr) => {
      const cells = $(tr).children('td');
      if (cells.length === 0) return;
      const cellTextAt = (col: number): string => {
        if (col < 0 || col >= cells.length) return '';
        if (isSensitiveSeiKey(headers[col] ?? '')) return '';
        return words($(cells[col]).text());
      };

      const linkHref =
        (urlCol >= 0 ? $(cells[urlCol]).find('a[href]').first().attr('href') : undefined) ??
        $(cells[nameCol]).find('a[href]').first().attr('href') ??
        $(tr).find('a[href]').first().attr('href') ??
        '';

      rawRows.push({
        filerName: cellTextAt(nameCol),
        filingStatus: cellTextAt(statusCol),
        filingYear: cellTextAt(yearCol),
        filedOn: cellTextAt(filedCol),
        formTitle: cellTextAt(formCol),
        officeTitle: cellTextAt(officeCol),
        jurisdiction: cellTextAt(jurisCol),
        county: cellTextAt(countyCol),
        disclosureUrl: linkHref,
        filingId: '',
      });
    });
  });

  return buildSeiParseResult(spec, rawRows, sourceUrl);
}

function parseSeiDocument(spec: PortalSpec, body: string, sourceUrl: string): SeiIndexParseResult {
  const trimmed = body.trimStart();
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    return parseSeiJson(spec, body, sourceUrl);
  }
  if (/^<(?:!doctype|html|table|div|section|main|body)/iu.test(trimmed)) {
    return parseSeiHtml(spec, body, sourceUrl);
  }
  return parseSeiCsv(spec, body, sourceUrl);
}

async function readSeiPortal(
  ctx: RunContext,
  spec: PortalSpec,
  opts: StateStatementOptions = {},
): Promise<StateStatementsRead> {
  const now = ctx.now.toISOString();
  const priorHash = opts.prior?.find((c) => c.url === spec.url)?.textSha256 ?? null;
  const empty = (fault: string, changed = false): StateStatementsRead => ({
    statements: [],
    listings: [],
    changed,
    counts: { pages: 0, statements: 0, statementsSkipped: 0 },
    faults: [fault],
  });

  const chunks: Uint8Array[] = [];
  const res = await ctx.fetcher.stream(
    {
      url: spec.url,
      class: 'adapter',
      state: spec.state,
      maxBytes: MAX_BYTES,
      transientStream: true,
    },
    async (body) => {
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array)) return 'abort';
        chunks.push(chunk);
      }
      return 'done';
    },
  );

  if (res.kind !== 'streamed') {
    const failure = failureOf(spec.url, res);
    if (failure.kind === 'refused') return empty('refused');
    if (failure.kind === 'deferred') return empty('deferred');
    return empty(`listing_failed:${spec.id}`);
  }
  if (res.aborted || res.status !== 200) {
    return empty(`listing_failed:${spec.id}`);
  }

  const bodyText = Buffer.concat(chunks).toString('utf8');
  const hash = sha256Hex(bodyText);
  const changed = priorHash !== hash;
  const check: ListingCheck = {
    url: spec.url,
    etag: null,
    lastModified: null,
    textSha256: hash,
    rawKey: null,
    checkedAt: now,
  };

  const parsed = parseSeiDocument(spec, bodyText, res.finalUrl || spec.url);
  if (parsed.statements.length === 0 && parsed.skippedUnfiled === 0) {
    return {
      statements: [],
      listings: [check],
      changed,
      counts: { pages: 1, statements: 0, statementsSkipped: parsed.skippedInvalid },
      faults: [`layout_changed:${spec.id}`],
    };
  }

  return {
    statements: [...parsed.statements],
    listings: [check],
    changed,
    counts: {
      pages: 1,
      statements: parsed.statements.length,
      statementsSkipped: parsed.skippedUnfiled + parsed.skippedInvalid,
    },
    faults: [],
  };
}

// ---- Portal Specs ------------------------------------------------------------------------------

const CA_FPPC_SPEC: PortalSpec = {
  id: 'ca-fppc-form700',
  state: 'CA',
  url: CA_FPPC_FORM700_URL,
  hosts: CA_FPPC_HOSTS,
  defaultFormTitle: 'Form 700 Statement of Economic Interests',
  normalizeFormTitle: (raw) =>
    /form\s*700/iu.test(raw) ? raw : `Form 700 Statement of Economic Interests (${raw})`,
};

const FL_ETHICS_SEI_SPEC: PortalSpec = {
  id: 'fl-ethics-sei',
  state: 'FL',
  url: FL_ETHICS_SEI_URL,
  hosts: FL_ETHICS_SEI_HOSTS,
  defaultFormTitle: 'Form 1 Statement of Financial Interests',
  normalizeFormTitle: (raw) => {
    if (/\bform\s*6\b/iu.test(raw))
      return 'Form 6 Full and Public Disclosure of Financial Interests';
    if (/\bform\s*1\b/iu.test(raw)) return 'Form 1 Statement of Financial Interests';
    return raw;
  },
};

const OH_ETHICS_FDS_SPEC: PortalSpec = {
  id: 'oh-ethics-fds',
  state: 'OH',
  url: OH_ETHICS_FDS_URL,
  hosts: OH_ETHICS_FDS_HOSTS,
  defaultFormTitle: 'Financial Disclosure Statement',
};

const PA_ETHICS_SFI_SPEC: PortalSpec = {
  id: 'pa-ethics-sfi',
  state: 'PA',
  url: PA_ETHICS_SFI_URL,
  hosts: PA_ETHICS_SFI_HOSTS,
  defaultFormTitle: 'Statement of Financial Interests',
};

const MA_ETHICS_SFI_SPEC: PortalSpec = {
  id: 'ma-ethics-sfi',
  state: 'MA',
  url: MA_ETHICS_SFI_URL,
  hosts: MA_ETHICS_SFI_HOSTS,
  defaultFormTitle: 'Statement of Financial Interests',
};

const NJ_ELEC_PFDS_SPEC: PortalSpec = {
  id: 'nj-elec-pfds',
  state: 'NJ',
  url: NJ_ELEC_PFDS_URL,
  hosts: NJ_ELEC_PFDS_HOSTS,
  defaultFormTitle: 'Personal Financial Disclosure Statement',
};

const VA_COIA_SEI_SPEC: PortalSpec = {
  id: 'va-coia-sei',
  state: 'VA',
  url: VA_COIA_SEI_URL,
  hosts: VA_COIA_SEI_HOSTS,
  defaultFormTitle: 'Statement of Economic Interests',
};

// ---- Exported Parsers --------------------------------------------------------------------------

/** Parses CA FPPC Form 700 public filer index (HTML, CSV, or JSON). */
export function parseCaFppcForm700(
  body: string,
  sourceUrl = CA_FPPC_FORM700_URL,
): SeiIndexParseResult {
  return parseSeiDocument(CA_FPPC_SPEC, body, sourceUrl);
}

/** Parses FL Commission on Ethics Form 1 / Form 6 public filer lookup (JSON, HTML, or CSV). */
export function parseFlEthicsSei(body: string, sourceUrl = FL_ETHICS_SEI_URL): SeiIndexParseResult {
  return parseSeiDocument(FL_ETHICS_SEI_SPEC, body, sourceUrl);
}

/** Parses Ohio Ethics Commission Financial Disclosure Statement public filer index. */
export function parseOhEthicsFds(body: string, sourceUrl = OH_ETHICS_FDS_URL): SeiIndexParseResult {
  return parseSeiDocument(OH_ETHICS_FDS_SPEC, body, sourceUrl);
}

/** Parses Pennsylvania State Ethics Commission SFI public filer list. */
export function parsePaEthicsSfi(body: string, sourceUrl = PA_ETHICS_SFI_URL): SeiIndexParseResult {
  return parseSeiDocument(PA_ETHICS_SFI_SPEC, body, sourceUrl);
}

/** Parses Massachusetts State Ethics Commission SFI public filer index. */
export function parseMaEthicsSfi(body: string, sourceUrl = MA_ETHICS_SFI_URL): SeiIndexParseResult {
  return parseSeiDocument(MA_ETHICS_SFI_SPEC, body, sourceUrl);
}

/** Parses New Jersey ELEC Personal Financial Disclosure Statement (PFDS) public filer index. */
export function parseNjElecPfds(body: string, sourceUrl = NJ_ELEC_PFDS_URL): SeiIndexParseResult {
  return parseSeiDocument(NJ_ELEC_PFDS_SPEC, body, sourceUrl);
}

/** Parses Virginia COIA Statement of Economic Interests public filer index. */
export function parseVaCoiaSei(body: string, sourceUrl = VA_COIA_SEI_URL): SeiIndexParseResult {
  return parseSeiDocument(VA_COIA_SEI_SPEC, body, sourceUrl);
}

// ---- Exported Networked Readers ----------------------------------------------------------------

export function readCaFppcForm700(
  ctx: RunContext,
  opts: StateStatementOptions = {},
): Promise<StateStatementsRead> {
  return readSeiPortal(ctx, CA_FPPC_SPEC, opts);
}

export function readFlEthicsSei(
  ctx: RunContext,
  opts: StateStatementOptions = {},
): Promise<StateStatementsRead> {
  return readSeiPortal(ctx, FL_ETHICS_SEI_SPEC, opts);
}

export function readOhEthicsFds(
  ctx: RunContext,
  opts: StateStatementOptions = {},
): Promise<StateStatementsRead> {
  return readSeiPortal(ctx, OH_ETHICS_FDS_SPEC, opts);
}

export function readPaEthicsSfi(
  ctx: RunContext,
  opts: StateStatementOptions = {},
): Promise<StateStatementsRead> {
  return readSeiPortal(ctx, PA_ETHICS_SFI_SPEC, opts);
}

export function readMaEthicsSfi(
  ctx: RunContext,
  opts: StateStatementOptions = {},
): Promise<StateStatementsRead> {
  return readSeiPortal(ctx, MA_ETHICS_SFI_SPEC, opts);
}

export function readNjElecPfds(
  ctx: RunContext,
  opts: StateStatementOptions = {},
): Promise<StateStatementsRead> {
  return readSeiPortal(ctx, NJ_ELEC_PFDS_SPEC, opts);
}

export function readVaCoiaSei(
  ctx: RunContext,
  opts: StateStatementOptions = {},
): Promise<StateStatementsRead> {
  return readSeiPortal(ctx, VA_COIA_SEI_SPEC, opts);
}

// ---- Reader Table Rows for `s13-records-documents` ---------------------------------------------

export const CA_FPPC_STATEMENT_READER: StateStatementReader = {
  id: 'ca-fppc-form700',
  read: readCaFppcForm700,
};

export const FL_ETHICS_SEI_STATEMENT_READER: StateStatementReader = {
  id: 'fl-ethics-sei',
  read: readFlEthicsSei,
};

export const NJ_ELEC_PFDS_STATEMENT_READER: StateStatementReader = {
  id: 'nj-elec-pfds',
  read: readNjElecPfds,
};

export const OH_SEI_READERS: StateReaderRow = {
  statements: { id: 'oh-ethics-fds', read: readOhEthicsFds },
};

export const PA_SEI_READERS: StateReaderRow = {
  statements: { id: 'pa-ethics-sfi', read: readPaEthicsSfi },
};

export const MA_SEI_READERS: StateReaderRow = {
  statements: { id: 'ma-ethics-sfi', read: readMaEthicsSfi },
};

export const VA_SEI_READERS: StateReaderRow = {
  statements: { id: 'va-coia-sei', read: readVaCoiaSei },
};

export const ETHICS_BATCH4_STATEMENT_READERS: Readonly<Record<Batch4State, StateStatementReader>> =
  Object.freeze({
    CA: CA_FPPC_STATEMENT_READER,
    FL: FL_ETHICS_SEI_STATEMENT_READER,
    OH: { id: 'oh-ethics-fds', read: readOhEthicsFds },
    PA: { id: 'pa-ethics-sfi', read: readPaEthicsSfi },
    MA: { id: 'ma-ethics-sfi', read: readMaEthicsSfi },
    NJ: NJ_ELEC_PFDS_STATEMENT_READER,
    VA: { id: 'va-coia-sei', read: readVaCoiaSei },
  });
