// Canonical official bulk-host route resolvers, public Google Drive/Docs export normalizers,
// Socrata paginated resource URL builders, and export row-parity verifiers.

export type BulkRouteArtifact = {
  readonly label: string;
  readonly url: string;
  readonly format: 'zip' | 'html' | 'pdf' | 'json';
};

export type CanonicalBulkRouteOptions = {
  /** Target year for session/annual bulk archives (e.g., 2026 -> CA odd-year 2025 session ZIP). */
  readonly year?: number;
  /** Optional statute title number (for Colorado OLLS CRS title files). */
  readonly title?: number;
  /** Optional statute document format for Colorado OLLS CRS (`'htm'` or `'pdf'`). */
  readonly format?: 'htm' | 'pdf';
  /** Optional two-letter state hint when disambiguating multi-state publishers like Lexis. */
  readonly state?: string;
};

export type CanonicalBulkRouteMatch = {
  readonly matched: true;
  readonly routeId:
    'ca-leginfo-bulk' | 'co-olls-crs' | 'hi-hrs-current' | 'hi-lrb-constitution' | 'in-iga-bulk';
  readonly jurisdiction: string;
  readonly originalUrl: string;
  readonly canonicalUrl: string;
  readonly bulkHost: string;
  readonly reason: string;
  readonly sessionYear?: number;
  readonly artifacts: readonly BulkRouteArtifact[];
};

export type CanonicalBulkRouteMiss = {
  readonly matched: false;
  readonly originalUrl: string;
  readonly canonicalUrl: string;
};

export type CanonicalBulkRouteResult = CanonicalBulkRouteMatch | CanonicalBulkRouteMiss;

export type DriveNormalizationResult =
  | {
      readonly normalized: true;
      readonly kind: 'drive_file' | 'google_doc' | 'google_sheet';
      readonly fileId: string;
      readonly originalUrl: string;
      readonly downloadUrl: string;
      readonly exportFormat?: string;
    }
  | {
      readonly normalized: false;
      readonly originalUrl: string;
      readonly url: string;
      readonly reason:
        | 'invalid_url'
        | 'not_google_drive'
        | 'auth_or_private_link'
        | 'folder_not_direct_file'
        | 'unrecognized_drive_path';
    };

export type SocrataParityResult = {
  readonly ok: boolean;
  readonly expectedCount: number;
  readonly assembledRows: number;
  readonly delta: number;
  readonly reason: string;
};

export type ExportRowParityInput = {
  /** Authoritative total rows reported by DataTables/API (`recordsTotal`). */
  readonly recordsTotal?: number | null;
  /** Number of data rows parsed from the table or JSON payload. */
  readonly parsedRows: number;
  /** Optional total worksheet rows in an accompanying XLSX export (including header rows). */
  readonly xlsxRows?: number | null;
  /** Number of header rows in the XLSX export (default: 1). */
  readonly headerRows?: number;
  /** Explicitly marks historical scopes where the official portal reports zero rows. */
  readonly officialZeroRowScope?: boolean;
  /** Marks HTTP 200 zero-byte responses, which are always treated as failures. */
  readonly emptyBody?: boolean;
};

export type ExportRowParityResult = {
  readonly ok: boolean;
  readonly status: 'matched' | 'official_zero_scope' | 'mismatch';
  readonly errors: readonly string[];
  readonly expectedXlsxRows?: number;
};

const SOCRATA_DATASET_ID = /^[a-z0-9]{4}-[a-z0-9]{4}$/iu;
const DRIVE_ID_PATTERN = /^[a-zA-Z0-9_-]{10,}$/u;
const AUTH_QUERY_PARAMS = new Set([
  'authuser',
  'access_token',
  'token',
  'oauth_token',
  'sid',
  'continue',
]);

function assertValidYear(year: number): number {
  if (!Number.isInteger(year) || year < 1900 || year > 2200) {
    throw new RangeError(`Invalid calendar year: ${String(year)}`);
  }
  return year;
}

/**
 * Maps a calendar year to the odd-year session archive published by California Leginfo
 * (`downloads.leginfo.legislature.ca.gov/pubinfo_YYYY.zip`). California legislative sessions span
 * two years starting on odd years, so even years (e.g., 2026) map to the preceding odd year (2025).
 */
export function californiaSessionZipYear(year: number): number {
  const valid = assertValidYear(year);
  return valid % 2 === 0 ? valid - 1 : valid;
}

/** Builds the official California Leginfo session ZIP URL for a given calendar year. */
export function californiaSessionZipUrl(year: number): string {
  return `https://downloads.leginfo.legislature.ca.gov/pubinfo_${String(californiaSessionZipYear(year))}.zip`;
}

/** Builds an official Colorado Office of Legislative Legal Services CRS title document URL. */
export function coloradoOllsTitleUrl(
  year: number,
  title: number,
  format: 'htm' | 'pdf' = 'htm',
): string {
  const validYear = assertValidYear(year);
  if (!Number.isInteger(title) || title < 0 || title > 99) {
    throw new RangeError(`Invalid Colorado Revised Statutes title number: ${String(title)}`);
  }
  const paddedTitle = String(title).padStart(2, '0');
  return `https://olls.info/crs/crs${String(validYear)}-title-${paddedTitle}.${format}`;
}

/** Builds the official Indiana General Assembly bulk HTML Code ZIP URL for a given year. */
export function indianaCodeHtmlZipUrl(year: number): string {
  const validYear = assertValidYear(year);
  return `https://iga.in.gov/ic/${String(validYear)}/${String(validYear)}-Indiana-Code-html.zip`;
}

/**
 * Resolves challenged or interactive government portal URLs to their official free published bulk
 * or open-data endpoints without bypassing access controls.
 */
export function resolveCanonicalBulkRoute(
  rawUrl: string,
  options: CanonicalBulkRouteOptions = {},
): CanonicalBulkRouteResult {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { matched: false, originalUrl: rawUrl, canonicalUrl: rawUrl };
  }

  const host = parsed.hostname.toLowerCase();

  // California Leginfo interactive portal -> official odd-year session ZIP host
  if (
    host === 'leginfo.legislature.ca.gov' ||
    host === 'www.leginfo.legislature.ca.gov' ||
    host === 'downloads.leginfo.legislature.ca.gov'
  ) {
    const bulkHost = 'https://downloads.leginfo.legislature.ca.gov/';
    const sessionYear =
      options.year !== undefined ? californiaSessionZipYear(options.year) : undefined;
    const canonicalUrl =
      sessionYear !== undefined ? `${bulkHost}pubinfo_${String(sessionYear)}.zip` : bulkHost;
    const artifacts: BulkRouteArtifact[] = [
      { label: 'Official Leginfo bulk downloads index', url: bulkHost, format: 'html' },
      ...(sessionYear !== undefined
        ? [
            {
              label: `California ${String(sessionYear)}-${String(sessionYear + 1)} session archive`,
              url: canonicalUrl,
              format: 'zip' as const,
            },
          ]
        : []),
    ];
    return {
      matched: true,
      routeId: 'ca-leginfo-bulk',
      jurisdiction: 'CA',
      originalUrl: rawUrl,
      canonicalUrl,
      bulkHost,
      reason:
        'Use official California Leginfo bulk downloads host with odd-year session ZIPs instead of the challenged interactive portal',
      ...(sessionYear !== undefined ? { sessionYear } : {}),
      artifacts,
    };
  }

  // Colorado statutes on advance.lexis.com -> official free Office of Legislative Legal Services
  const stateHint = options.state?.toLowerCase();
  if (
    (host === 'advance.lexis.com' || host === 'www.advance.lexis.com') &&
    (stateHint === undefined || stateHint === 'co')
  ) {
    const bulkHost = 'https://olls.info/crs/';
    const format = options.format ?? 'htm';
    const canonicalUrl =
      options.year !== undefined && options.title !== undefined
        ? coloradoOllsTitleUrl(options.year, options.title, format)
        : bulkHost;
    const artifacts: BulkRouteArtifact[] = [
      { label: 'Official Colorado OLLS CRS bulk directory', url: bulkHost, format: 'html' },
      ...(options.year !== undefined && options.title !== undefined
        ? [
            {
              label: `CRS ${String(options.year)} Title ${String(options.title).padStart(2, '0')} (${format.toUpperCase()})`,
              url: canonicalUrl,
              format: format === 'pdf' ? ('pdf' as const) : ('html' as const),
            },
          ]
        : []),
    ];
    return {
      matched: true,
      routeId: 'co-olls-crs',
      jurisdiction: 'CO',
      originalUrl: rawUrl,
      canonicalUrl,
      bulkHost,
      reason:
        'Use official free Colorado Office of Legislative Legal Services CRS files instead of restricted advance.lexis.com',
      artifacts,
    };
  }

  // Hawaii Revised Statutes direct current directory
  if (
    (host === 'data.capitol.hawaii.gov' ||
      host === 'capitol.hawaii.gov' ||
      host === 'www.capitol.hawaii.gov') &&
    parsed.pathname.toLowerCase().startsWith('/hrscurrent')
  ) {
    const bulkHost = 'https://data.capitol.hawaii.gov/hrscurrent/';
    const normalizedPath = parsed.pathname === '/hrscurrent' ? '/hrscurrent/' : parsed.pathname;
    const canonicalUrl = `https://data.capitol.hawaii.gov${normalizedPath}`;
    return {
      matched: true,
      routeId: 'hi-hrs-current',
      jurisdiction: 'HI',
      originalUrl: rawUrl,
      canonicalUrl,
      bulkHost,
      reason: 'Official direct Hawaii Revised Statutes current bulk directory route',
      artifacts: [
        { label: 'Hawaii Revised Statutes current directory', url: bulkHost, format: 'html' },
      ],
    };
  }

  // Hawaii State Constitution direct official Legislative Reference Bureau route
  if (
    (host === 'lrb.hawaii.gov' || host === 'www.lrb.hawaii.gov') &&
    parsed.pathname.toLowerCase().startsWith('/constitution')
  ) {
    const bulkHost = 'https://lrb.hawaii.gov/constitution/';
    const normalizedPath = parsed.pathname === '/constitution' ? '/constitution/' : parsed.pathname;
    const canonicalUrl = `https://lrb.hawaii.gov${normalizedPath}`;
    return {
      matched: true,
      routeId: 'hi-lrb-constitution',
      jurisdiction: 'HI',
      originalUrl: rawUrl,
      canonicalUrl,
      bulkHost,
      reason: 'Official direct Hawaii Legislative Reference Bureau State Constitution route',
      artifacts: [{ label: 'Hawaii State Constitution (LRB)', url: bulkHost, format: 'html' }],
    };
  }

  // Indiana General Assembly -> official Indiana Code HTML ZIP & Public OpenAPI specification
  if (
    host === 'iga.in.gov' ||
    host === 'www.iga.in.gov' ||
    host === 'docs.api.iga.in.gov' ||
    host === 'api.iga.in.gov'
  ) {
    const openApiUrl = 'https://docs.api.iga.in.gov/Public-API.json';
    const year = options.year !== undefined ? assertValidYear(options.year) : undefined;
    const htmlZipUrl =
      year !== undefined ? indianaCodeHtmlZipUrl(year) : 'https://iga.in.gov/laws/ic/downloads';
    const canonicalUrl = host === 'docs.api.iga.in.gov' ? openApiUrl : htmlZipUrl;
    const artifacts: BulkRouteArtifact[] = [
      ...(year !== undefined
        ? [
            {
              label: `Indiana Code ${String(year)} HTML bulk archive (Indiana-Code-html.zip)`,
              url: indianaCodeHtmlZipUrl(year),
              format: 'zip' as const,
            },
            {
              label: `Indiana Code ${String(year)} full bulk archive`,
              url: `https://iga.in.gov/ic/${String(year)}/${String(year)}-Indiana-Code.zip`,
              format: 'zip' as const,
            },
          ]
        : [
            {
              label: 'Indiana Code official bulk archive pattern (Indiana-Code-html.zip)',
              url: 'https://iga.in.gov/laws/ic/downloads',
              format: 'html' as const,
            },
          ]),
      {
        label: 'Indiana General Assembly OpenAPI specification (Public-API.json)',
        url: openApiUrl,
        format: 'json',
      },
    ];
    return {
      matched: true,
      routeId: 'in-iga-bulk',
      jurisdiction: 'IN',
      originalUrl: rawUrl,
      canonicalUrl,
      bulkHost: 'https://iga.in.gov/',
      reason:
        'Use official Indiana Code bulk HTML ZIP archives and public OpenAPI JSON specification instead of JS-only portal shells',
      artifacts,
    };
  }

  return { matched: false, originalUrl: rawUrl, canonicalUrl: rawUrl };
}

function hasGoogleAuthIndicators(parsed: URL): boolean {
  const host = parsed.hostname.toLowerCase();
  if (host === 'accounts.google.com') {
    return true;
  }
  const lowerPath = parsed.pathname.toLowerCase();
  if (
    lowerPath.includes('servicelogin') ||
    lowerPath.includes('/signin') ||
    lowerPath.includes('/oauth') ||
    /^\/a\/[^/]+\//u.test(lowerPath) ||
    /\/u\/\d+\//u.test(lowerPath)
  ) {
    return true;
  }
  for (const key of parsed.searchParams.keys()) {
    if (AUTH_QUERY_PARAMS.has(key.toLowerCase())) {
      return true;
    }
  }
  return false;
}

/**
 * Normalizes public Google Drive file links and public Google Docs/Sheets links into direct public
 * download/export URLs without touching authenticated, workspace-scoped, or private links.
 */
export function normalizePublicDriveUrl(
  rawUrl: string,
  options: { readonly docExportFormat?: 'docx' | 'pdf' | 'txt' } = {},
): DriveNormalizationResult {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { normalized: false, originalUrl: rawUrl, url: rawUrl, reason: 'invalid_url' };
  }

  const host = parsed.hostname.toLowerCase();
  if (host === 'accounts.google.com') {
    return {
      normalized: false,
      originalUrl: rawUrl,
      url: rawUrl,
      reason: 'auth_or_private_link',
    };
  }

  if (host !== 'drive.google.com' && host !== 'docs.google.com') {
    return { normalized: false, originalUrl: rawUrl, url: rawUrl, reason: 'not_google_drive' };
  }

  if (hasGoogleAuthIndicators(parsed)) {
    return {
      normalized: false,
      originalUrl: rawUrl,
      url: rawUrl,
      reason: 'auth_or_private_link',
    };
  }

  if (host === 'drive.google.com') {
    if (/^\/drive\/folders\//iu.test(parsed.pathname)) {
      return {
        normalized: false,
        originalUrl: rawUrl,
        url: rawUrl,
        reason: 'folder_not_direct_file',
      };
    }

    // /file/d/<id>/view|preview|edit or /file/d/<id>
    const fileMatch = /^\/file\/d\/([^/]+)(?:\/(?:view|preview|edit)?)?\/?$/u.exec(parsed.pathname);
    if (fileMatch?.[1] !== undefined && DRIVE_ID_PATTERN.test(fileMatch[1])) {
      const fileId = fileMatch[1];
      return {
        normalized: true,
        kind: 'drive_file',
        fileId,
        originalUrl: rawUrl,
        downloadUrl: `https://drive.google.com/uc?export=download&id=${encodeURIComponent(fileId)}`,
      };
    }

    // /open?id=<id> or /uc?id=<id>
    if (parsed.pathname === '/open' || parsed.pathname === '/uc') {
      const fileId = parsed.searchParams.get('id')?.trim() ?? '';
      if (DRIVE_ID_PATTERN.test(fileId)) {
        return {
          normalized: true,
          kind: 'drive_file',
          fileId,
          originalUrl: rawUrl,
          downloadUrl: `https://drive.google.com/uc?export=download&id=${encodeURIComponent(fileId)}`,
        };
      }
    }

    return {
      normalized: false,
      originalUrl: rawUrl,
      url: rawUrl,
      reason: 'unrecognized_drive_path',
    };
  }

  // docs.google.com/document/d/<id>/edit|view|preview
  const docMatch = /^\/document\/d\/([^/]+)(?:\/(?:edit|view|preview|export)?)?\/?$/u.exec(
    parsed.pathname,
  );
  if (docMatch?.[1] !== undefined && DRIVE_ID_PATTERN.test(docMatch[1])) {
    const fileId = docMatch[1];
    const format = options.docExportFormat ?? 'docx';
    return {
      normalized: true,
      kind: 'google_doc',
      fileId,
      originalUrl: rawUrl,
      downloadUrl: `https://docs.google.com/document/d/${encodeURIComponent(fileId)}/export?format=${format}`,
      exportFormat: format,
    };
  }

  // docs.google.com/spreadsheets/d/<id>/edit|view
  const sheetMatch = /^\/spreadsheets\/d\/([^/]+)(?:\/(?:edit|view|export)?)?\/?$/u.exec(
    parsed.pathname,
  );
  if (sheetMatch?.[1] !== undefined && DRIVE_ID_PATTERN.test(sheetMatch[1])) {
    const fileId = sheetMatch[1];
    return {
      normalized: true,
      kind: 'google_sheet',
      fileId,
      originalUrl: rawUrl,
      downloadUrl: `https://docs.google.com/spreadsheets/d/${encodeURIComponent(fileId)}/export?format=xlsx`,
      exportFormat: 'xlsx',
    };
  }

  return {
    normalized: false,
    originalUrl: rawUrl,
    url: rawUrl,
    reason: 'unrecognized_drive_path',
  };
}

function normalizeSocrataHost(host: string): string {
  const trimmed = host.trim();
  if (trimmed.length === 0) {
    throw new RangeError('Socrata host must not be empty');
  }
  const candidate = /^https?:\/\//iu.test(trimmed) ? trimmed : `https://${trimmed}`;
  const parsed = new URL(candidate);
  if (parsed.hostname.length === 0) {
    throw new RangeError(`Invalid Socrata host: ${host}`);
  }
  return parsed.hostname.toLowerCase();
}

function assertSocrataDatasetId(datasetId: string): string {
  const trimmed = datasetId.trim();
  if (!SOCRATA_DATASET_ID.test(trimmed)) {
    throw new RangeError(`Invalid Socrata dataset ID: "${datasetId}"`);
  }
  return trimmed;
}

/** Returns true when a URL uses the deprecated Socrata `rows.csv?accessType=DOWNLOAD` endpoint (HTTP 410). */
export function isDeprecatedSocrataDownloadUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return (
      /\/api\/views\/[a-z0-9]{4}-[a-z0-9]{4}\/rows\.csv$/iu.test(parsed.pathname) &&
      parsed.searchParams.get('accessType')?.toUpperCase() === 'DOWNLOAD'
    );
  } catch {
    return false;
  }
}

/** Builds the Socrata `count(*)` metadata query URL used for row-parity verification. */
export function buildSocrataCountUrl(host: string, datasetId: string): string {
  const cleanHost = normalizeSocrataHost(host);
  const cleanId = assertSocrataDatasetId(datasetId);
  return `https://${cleanHost}/resource/${cleanId}.json?$select=count(*)`;
}

/**
 * Builds paginated Socrata `/resource/{datasetId}.csv?$limit=...&$offset=...` URLs replacing the
 * HTTP 410 deprecated `rows.csv?accessType=DOWNLOAD` route.
 */
export function buildSocrataCsvPageUrls(
  host: string,
  datasetId: string,
  totalRows: number,
  pageSize = 50_000,
): string[] {
  const cleanHost = normalizeSocrataHost(host);
  const cleanId = assertSocrataDatasetId(datasetId);

  if (!Number.isInteger(totalRows) || totalRows < 0) {
    throw new RangeError(`totalRows must be a non-negative integer, got ${String(totalRows)}`);
  }
  if (!Number.isInteger(pageSize) || pageSize <= 0) {
    throw new RangeError(`pageSize must be a positive integer, got ${String(pageSize)}`);
  }

  if (totalRows === 0) {
    return [];
  }

  const urls: string[] = [];
  for (let offset = 0; offset < totalRows; offset += pageSize) {
    urls.push(
      `https://${cleanHost}/resource/${cleanId}.csv?$limit=${String(pageSize)}&$offset=${String(offset)}`,
    );
  }
  return urls;
}

/**
 * Verifies exact row parity between a Socrata `count(*)` response and the assembled CSV row count
 * so silent truncation or duplicate-page concatenation is caught immediately.
 */
export function verifySocrataParity(
  expectedCount: number,
  assembledRows: number,
): SocrataParityResult {
  if (!Number.isInteger(expectedCount) || expectedCount < 0) {
    return {
      ok: false,
      expectedCount,
      assembledRows,
      delta: Number.NaN,
      reason: `Invalid expectedCount: ${String(expectedCount)}`,
    };
  }
  if (!Number.isInteger(assembledRows) || assembledRows < 0) {
    return {
      ok: false,
      expectedCount,
      assembledRows,
      delta: Number.NaN,
      reason: `Invalid assembledRows: ${String(assembledRows)}`,
    };
  }
  const delta = assembledRows - expectedCount;
  if (delta === 0) {
    return {
      ok: true,
      expectedCount,
      assembledRows,
      delta: 0,
      reason: `Assembled row count matches Socrata count(*) (${String(expectedCount)})`,
    };
  }
  return {
    ok: false,
    expectedCount,
    assembledRows,
    delta,
    reason:
      delta < 0
        ? `Silent truncation detected: assembled ${String(assembledRows)} rows, expected ${String(expectedCount)} (missing ${String(-delta)})`
        : `Row overcount detected: assembled ${String(assembledRows)} rows, expected ${String(expectedCount)} (extra ${String(delta)})`,
  };
}

/**
 * Verifies DataTables/API `recordsTotal === parsedRows` and optional `xlsxRows === parsedRows + headerRows`,
 * distinguishing HTTP 200 empty-body failures from official zero-row historical scopes.
 */
export function verifyExportRowParity(input: ExportRowParityInput): ExportRowParityResult {
  const errors: string[] = [];

  if (input.emptyBody === true) {
    errors.push('HTTP 200 empty-body response is a failure, not an empty election scope');
    return { ok: false, status: 'mismatch', errors };
  }

  if (!Number.isInteger(input.parsedRows) || input.parsedRows < 0) {
    errors.push(`parsedRows must be a non-negative integer, got ${String(input.parsedRows)}`);
  }

  if (
    input.recordsTotal !== undefined &&
    input.recordsTotal !== null &&
    (!Number.isInteger(input.recordsTotal) || input.recordsTotal < 0)
  ) {
    errors.push(`recordsTotal must be a non-negative integer, got ${String(input.recordsTotal)}`);
  }

  const headerRows = input.headerRows ?? 1;
  if (!Number.isInteger(headerRows) || headerRows < 0) {
    errors.push(`headerRows must be a non-negative integer, got ${String(headerRows)}`);
  }

  if (
    input.xlsxRows !== undefined &&
    input.xlsxRows !== null &&
    (!Number.isInteger(input.xlsxRows) || input.xlsxRows < 0)
  ) {
    errors.push(`xlsxRows must be a non-negative integer, got ${String(input.xlsxRows)}`);
  }

  if (errors.length > 0) {
    return { ok: false, status: 'mismatch', errors };
  }

  if (
    input.recordsTotal !== undefined &&
    input.recordsTotal !== null &&
    input.recordsTotal !== input.parsedRows
  ) {
    errors.push(
      `Table/API recordsTotal (${String(input.recordsTotal)}) does not match parsedRows (${String(input.parsedRows)})`,
    );
  }

  let expectedXlsxRows: number | undefined;
  if (input.xlsxRows !== undefined && input.xlsxRows !== null) {
    expectedXlsxRows = input.parsedRows + headerRows;
    if (input.xlsxRows !== expectedXlsxRows) {
      errors.push(
        `XLSX row count (${String(input.xlsxRows)}) does not match parsedRows (${String(input.parsedRows)}) + headerRows (${String(headerRows)}) = ${String(expectedXlsxRows)}`,
      );
    }
  }

  const isZeroScope =
    input.parsedRows === 0 &&
    (input.recordsTotal === 0 || input.recordsTotal === undefined || input.recordsTotal === null);

  if (isZeroScope) {
    const confirmedZero =
      input.officialZeroRowScope === true ||
      (input.recordsTotal === 0 && input.officialZeroRowScope !== false);
    if (!confirmedZero) {
      errors.push(
        'Zero parsed rows without official recordsTotal=0 or officialZeroRowScope=true cannot be accepted as an empty scope',
      );
    }
  }

  if (errors.length > 0) {
    return {
      ok: false,
      status: 'mismatch',
      errors,
      ...(expectedXlsxRows !== undefined ? { expectedXlsxRows } : {}),
    };
  }

  return {
    ok: true,
    status: isZeroScope ? 'official_zero_scope' : 'matched',
    errors: [],
    ...(expectedXlsxRows !== undefined ? { expectedXlsxRows } : {}),
  };
}
