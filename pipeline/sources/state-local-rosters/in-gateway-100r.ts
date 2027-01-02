// Indiana Gateway Form 100R (Employee Compensation) township reader:
// Reads elected township officials (Township Board, Township Trustee, Township Assessor) and
// uniform elected-office annual pay from Indiana Gateway's tested ReportViewer endpoint while
// explicitly excluding all non-elected staff and employee rows (both names and pay).
//
// Winners-first seating invariant: Form 100R names are NEVER emitted as a normal directory that
// overrides or clashes with certified winners. They are converted to `FallbackHolderCandidate`
// entries evaluated strictly after certified election winners inside `deriveHolders`, filling only
// boards with no contest or unambiguous remaining open seats under IC 3-13-10-6.5.
import { parse as parseCsvSync } from 'csv-parse/sync';
import { looksPersonal } from '@citizenrun/shared';
import type { BJurisdiction, BOffice } from '@citizenrun/shared';
import type { RunContext } from '../../lib/runner.ts';
import type { RegisterRecord } from '../../pay/register.ts';
import type { FallbackHolderCandidate } from '../../stages/derive/holders.ts';
import { cleanRows, countsOf, directoryRow, holderName, words } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, HolderName } from './types.ts';

export const SOURCE_IDS = ['in-gateway-100r'] as const;
export const IN_GATEWAY_100R_DATASET = 'in-gateway-100r';
export const IN_GATEWAY_100R_BASE = 'https://gateway.ifionline.org';
export const IN_GATEWAY_100R_URL =
  'https://gateway.ifionline.org/report_builder/Default3a.aspx?rptType=employComp&rpt=EmployComp&rptName=Employee%20Compensation';

export const IN_GATEWAY_100R_SOURCE: DirectorySource = {
  key: IN_GATEWAY_100R_DATASET,
  state: 'IN',
  name: 'Indiana Gateway Form 100R Township Elected Officials',
  publisher: 'Indiana State Board of Accounts / Indiana Gateway',
  url: IN_GATEWAY_100R_URL,
  hosts: ['gateway.ifionline.org'],
  form: 'csv',
  cadence: 'monthly',
  terms: {
    decision: 'allow',
    url: 'https://gateway.ifionline.org/',
    sentence:
      'Public Indiana Gateway Form 100R Employee Compensation filings published by the Indiana State Board of Accounts.',
    readOn: '2026-12-31',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'selection'],
  notes:
    'Fallback-only township elected-official reader (Township Trustee, Township Board, Township Assessor) from saved Indiana Gateway Form 100R exports; excludes all non-elected staff and always yields to certified election winners.',
};

export const IN_GATEWAY_100R_FIELDS = Object.freeze({
  year: 'ReportViewer1$ctl04$ctl03$ddValue',
  county: 'ReportViewer1$ctl04$ctl05$ddValue',
  unit: 'ReportViewer1$ctl04$ctl07$ddValue',
  submit: 'ReportViewer1$ctl04$ctl00',
});

export type In100ROffice = 'trustee' | 'township_board' | 'assessor';

const OFFICE_LABELS: Readonly<Record<In100ROffice, string>> = {
  trustee: 'Township Trustee',
  township_board: 'Township Board',
  assessor: 'Township Assessor',
};

export type In100ROfficialRow = {
  readonly state: 'IN';
  readonly year: number;
  readonly county: string;
  readonly township: string;
  readonly office: In100ROffice;
  readonly officeLabel: string;
  readonly title: string;
  readonly department: string;
  readonly rawName: string;
  readonly holder: HolderName;
  readonly compensationCents: number | null;
  readonly sourceUrl: string;
  readonly quote: string;
  readonly readOn: string;
};

export type In100RParseResult = {
  readonly officials: readonly In100ROfficialRow[];
  readonly excludedStaffCount: number;
  readonly droppedInvalidCount: number;
};

export type In100RPayRecord = {
  readonly state: 'IN';
  readonly year: number;
  readonly county: string;
  readonly township: string;
  readonly office: In100ROffice;
  readonly officeLabel: string;
  readonly amountCents: number;
  readonly memberCount: number;
  readonly sourceUrl: string;
  readonly quote: string;
};

export type In100RPaySummary = {
  readonly records: readonly In100RPayRecord[];
  readonly skippedMixedPay: number;
  readonly skippedSplitSingleSeat: number;
  readonly skippedZeroOrMissing: number;
};

function decodeHtml(value: string): string {
  return value
    .replace(/&nbsp;/giu, ' ')
    .replace(/&amp;/giu, '&')
    .replace(/&lt;/giu, '<')
    .replace(/&gt;/giu, '>')
    .replace(/&quot;/giu, '"')
    .replace(/&#39;/giu, "'")
    .replace(/&#x([0-9a-f]+);/giu, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/gu, (_, dec: string) => String.fromCodePoint(Number(dec)));
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}

/** Extracts hidden/text `<input>` fields and selected `<select>` values from ReportViewer HTML. */
export function extractReportViewerFields(html: string): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const input of html.match(/<input\b[^>]*>/giu) ?? []) {
    const name = /\bname="([^"]+)"/iu.exec(input)?.[1];
    if (name === undefined) continue;
    const type = /\btype="(\w+)"/iu.exec(input)?.[1]?.toLowerCase();
    if (type !== undefined && type !== 'hidden' && type !== 'text') continue;
    const val = /\bvalue="([^"]*)"/iu.exec(input)?.[1];
    fields[name] = val === undefined ? '' : decodeHtml(val);
  }
  const selectRe = /<select\b[^>]*\bname="([^"]+)"[^>]*>([\s\S]*?)<\/select>/giu;
  for (const match of html.matchAll(selectRe)) {
    const name = match[1];
    const body = match[2] ?? '';
    if (name === undefined) continue;
    let selectedValue = '';
    for (const opt of body.match(/<option\b[^>]*>/giu) ?? []) {
      if (!/\bselected\b/iu.test(opt)) continue;
      const val = /\bvalue="([^"]*)"/iu.exec(opt)?.[1];
      if (val !== undefined) {
        selectedValue = decodeHtml(val);
        break;
      }
    }
    fields[name] = selectedValue;
  }
  return fields;
}

/** Extracts `{ label -> value }` dropdown options for a ReportViewer `<select>` control. */
export function extractReportViewerOptions(
  html: string,
  controlName: string,
): Record<string, string> {
  const re = new RegExp(
    `<select\\b[^>]*\\bname="${escapeRegExp(controlName)}"[^>]*>([\\s\\S]*?)<\\/select>`,
    'iu',
  );
  const body = re.exec(html)?.[1];
  if (body === undefined) return {};
  const options: Record<string, string> = {};
  for (const match of body.matchAll(/<option\b[^>]*\bvalue="([^"]*)"[^>]*>([^<]*)/giu)) {
    const value = match[1];
    const rawLabel = match[2];
    if (value === undefined || rawLabel === undefined) continue;
    const label = decodeHtml(rawLabel).replace(/\s+/gu, ' ').trim();
    if (label !== '') options[label] = decodeHtml(value);
  }
  return options;
}

/** Filters ReportViewer unit dropdown options down to Indiana townships only. */
export function extractTownshipOptions(html: string): readonly {
  readonly name: string;
  readonly value: string;
}[] {
  const opts = extractReportViewerOptions(html, IN_GATEWAY_100R_FIELDS.unit);
  return Object.entries(opts)
    .filter(([label]) => /\btownship$/iu.test(label))
    .map(([name, value]) => ({ name, value }))
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

/** Extracts the SSRS CSV export URL from ReportViewer response HTML, or null when absent. */
export function extractReportViewerCsvExportUrl(html: string): string | null {
  const raw = /"ExportUrlBase"\s*:\s*"([^"]+)"/u.exec(html)?.[1];
  if (raw === undefined) return null;
  const unescaped = raw.replace(/\\u0026/giu, '&').replace(/\\\//gu, '/');
  if (!unescaped.startsWith('/')) return null;
  return `${IN_GATEWAY_100R_BASE}${unescaped}CSV`;
}

// Non-elected employee / staff keywords that MUST exclude a row from elected township officials
// and elected pay, even when paired with words like "Trustee" or "Board".
const STAFF_TITLE_RE =
  /\b(?:clerk|clerical|deputy|deputies|assistant|assistants|admin(?:istrat(?:ive|or))?|investigator|caseworker|attorney|counsel|legal|fire(?:fighter|man|men)?|emt|paramedic|chief|captain|lieutenant|battalion|maintenance|janitor|custodian|cemetery|sexton|laborer|mower|mowing|groundskeeper|grounds|driver|inspector|bookkeeper|accountant|treasurer|payroll|office\s+(?:help|manager|staff|assistant)|staff|librarian|library|superintendent|director|manager|coordinator|receptionist|intern|temp(?:orary)?|seasonal|park|recreation|police|marshal|dispatch(?:er)?|shelter|poor\s+relief|assistance|appraiser|field\s+rep|school|hospital|utilities?|water|sewer|highway|road|bus|custodial|security|engineer|consultant|contractor)\b/iu;

const STAFF_DEPT_RE =
  /\b(?:fire|ems|ambulance|cemetery|park|recreation|library|assistance|poor\s+relief|maintenance|highway|road|water|sewer|police|school)\b/iu;

const TRUSTEE_TITLE_RE = /\b(?:township\s+|twp\.?\s+)?trustee\b/iu;
const BOARD_EXPLICIT_RE =
  /\b(?:township\s+board|twp\.?\s+board|advisory\s+board|board\s+member|member\s+of\s+(?:the\s+)?(?:township\s+|advisory\s+)?board|board\s+(?:president|chair(?:man|person)?|secretary)|(?:president|chair(?:man|person)?|secretary)\s+of\s+(?:the\s+)?(?:township\s+|advisory\s+)?board)\b/iu;
const BOARD_OFFICER_BARE_RE =
  /^(?:board|member|chair(?:man|person)?|president|vice\s+president|secretary)$/iu;
const ASSESSOR_TITLE_RE = /^(?:township\s+|twp\.?\s+)?assessor$/iu;

/**
 * Classifies a Form 100R job title (and optional department) into an elected Indiana township
 * office, or returns `null` for non-elected employees / staff so staff names and staff pay are
 * strictly excluded.
 */
export function classifyIn100ROffice(
  jobTitle: string,
  department?: string | null,
): In100ROffice | null {
  const title = words(jobTitle);
  const dept = words(department ?? '');
  if (title === '') return null;
  if (STAFF_TITLE_RE.test(title)) return null;
  if (BOARD_EXPLICIT_RE.test(title)) return 'township_board';
  if (TRUSTEE_TITLE_RE.test(title)) return 'trustee';
  if (ASSESSOR_TITLE_RE.test(title)) return 'assessor';
  if (BOARD_OFFICER_BARE_RE.test(title)) {
    if (dept !== '' && STAFF_DEPT_RE.test(dept)) return null;
    if (/\btrustee\b/iu.test(dept) && !/\bboard\b/iu.test(dept)) return null;
    return 'township_board';
  }
  return null;
}

/** Parses a Form 100R compensation string (e.g. `"$1,500.00"` or `"1500"`) into integer cents. */
export function parseIn100RCents(raw: string | undefined): number | null {
  const cleaned = words(raw ?? '')
    .replace(/^\$/u, '')
    .replace(/,/gu, '');
  if (cleaned === '' || !/^-?\d+(?:\.\d{1,2})?$/u.test(cleaned)) return null;
  const amount = Number.parseFloat(cleaned);
  if (!Number.isFinite(amount)) return null;
  return Math.round(amount * 100);
}

/** Normalizes a Form 100R employee name (`"Last, First M"` or `"First Last"`) into `HolderName`. */
export function parseIn100RName(raw: string): HolderName | null {
  const cleaned = words(raw);
  if (cleaned === '' || looksPersonal(cleaned)) return null;
  if (cleaned.includes(',')) {
    const [lastPart = '', ...restParts] = cleaned.split(',');
    const last = words(lastPart);
    const first = words(restParts.join(' '));
    if (last === '' || first === '') return null;
    return holderName(`${first} ${last}`);
  }
  return holderName(cleaned);
}

function headerKey(cell: string): string {
  return cell
    .normalize('NFC')
    .toLowerCase()
    .replace(/[^a-z0-9]/gu, '');
}

type NamedColumns = {
  readonly name: number;
  readonly department: number | null;
  readonly title: number;
  readonly compensation: number | null;
};

function detectNamedColumns(header: readonly string[]): NamedColumns | null {
  const keys = header.map(headerKey);
  const find = (aliases: readonly string[]): number | null => {
    const idx = keys.findIndex((k) => aliases.includes(k));
    return idx === -1 ? null : idx;
  };
  const name = find(['employeename', 'name', 'officialname']);
  const title = find(['jobtitle', 'title', 'position', 'office']);
  if (name === null || title === null) return null;
  return {
    name,
    department: find(['department', 'dept', 'departmentname']),
    title,
    compensation: find([
      'totalcompensation',
      'employeecompensation',
      'compensation',
      'pay',
      'wages',
    ]),
  };
}

function formatDollars(cents: number): string {
  const dollars = Math.floor(cents / 100);
  const rem = cents % 100;
  return rem === 0
    ? `$${dollars.toLocaleString('en-US')}`
    : `$${dollars.toLocaleString('en-US')}.${String(rem).padStart(2, '0')}`;
}

/**
 * Parses one Indiana Gateway Form 100R CSV export (either the 6-column SSRS ReportViewer export
 * where column 0 starts with `Comp`, or a header-named CSV). Explicitly leaves out all non-elected
 * staff / employee rows and counts them in `excludedStaffCount`.
 */
export function parseIn100RCsv(
  csvText: string,
  opts: {
    readonly county: string;
    readonly township: string;
    readonly year: number;
    readonly readOn: string;
    readonly sourceUrl?: string;
  },
): In100RParseResult {
  const sourceUrl = opts.sourceUrl ?? IN_GATEWAY_100R_URL;
  const parsed: string[][] = parseCsvSync(csvText, {
    bom: true,
    relax_column_count: true,
    skip_empty_lines: true,
  });

  const officials: In100ROfficialRow[] = [];
  let excludedStaffCount = 0;
  let droppedInvalidCount = 0;

  // Check if the CSV uses SSRS 6-column `Comp*` data rows or standard named headers.
  const ssrsRows = parsed.filter((row) => row.length >= 5 && /^Comp/i.test(words(row[0] ?? '')));
  if (ssrsRows.length > 0) {
    for (const row of ssrsRows) {
      const rawName = words(row[1] ?? '');
      const department = words(row[2] ?? '');
      const title = words(row[3] ?? '');
      const compCandidate4 = parseIn100RCents(row[4]);
      const compCandidate5 = parseIn100RCents(row[5]);
      const compensationCents = compCandidate4 ?? compCandidate5;

      if (rawName === '' || looksPersonal(rawName) || looksPersonal(title)) {
        droppedInvalidCount += 1;
        continue;
      }
      const office = classifyIn100ROffice(title, department);
      if (office === null) {
        excludedStaffCount += 1;
        continue;
      }
      const holder = parseIn100RName(rawName);
      if (holder === null || !holder.first || !holder.last) {
        droppedInvalidCount += 1;
        continue;
      }
      const payText =
        compensationCents !== null && compensationCents > 0
          ? `, ${formatDollars(compensationCents)}`
          : '';
      officials.push({
        state: 'IN',
        year: opts.year,
        county: words(opts.county),
        township: words(opts.township),
        office,
        officeLabel: OFFICE_LABELS[office],
        title,
        department,
        rawName,
        holder,
        compensationCents,
        sourceUrl,
        quote: `Indiana Gateway Form 100R (${String(opts.year)}), ${words(opts.township)} (${words(opts.county)} County), ${title}: ${holder.full}${payText}`,
        readOn: opts.readOn,
      });
    }
    return { officials, excludedStaffCount, droppedInvalidCount };
  }

  // Fallback: standard header-named Form 100R CSV.
  const headerIdx = parsed.findIndex((row) => detectNamedColumns(row) !== null);
  if (headerIdx === -1) {
    return { officials: [], excludedStaffCount: 0, droppedInvalidCount: parsed.length };
  }
  const cols = detectNamedColumns(parsed[headerIdx] ?? []);
  if (cols === null) {
    return { officials: [], excludedStaffCount: 0, droppedInvalidCount: parsed.length };
  }

  for (let i = headerIdx + 1; i < parsed.length; i += 1) {
    const row = parsed[i];
    if (row === undefined || row.every((cell) => words(cell) === '')) continue;
    const rawName = words(row[cols.name] ?? '');
    const department = cols.department !== null ? words(row[cols.department] ?? '') : '';
    const title = words(row[cols.title] ?? '');
    const compensationCents =
      cols.compensation !== null ? parseIn100RCents(row[cols.compensation]) : null;
    if (rawName === '' || looksPersonal(rawName) || looksPersonal(title)) {
      droppedInvalidCount += 1;
      continue;
    }
    const office = classifyIn100ROffice(title, department);
    if (office === null) {
      excludedStaffCount += 1;
      continue;
    }
    const holder = parseIn100RName(rawName);
    if (holder === null || !holder.first || !holder.last) {
      droppedInvalidCount += 1;
      continue;
    }
    const payText =
      compensationCents !== null && compensationCents > 0
        ? `, ${formatDollars(compensationCents)}`
        : '';
    officials.push({
      state: 'IN',
      year: opts.year,
      county: words(opts.county),
      township: words(opts.township),
      office,
      officeLabel: OFFICE_LABELS[office],
      title,
      department,
      rawName,
      holder,
      compensationCents,
      sourceUrl,
      quote: `Indiana Gateway Form 100R (${String(opts.year)}), ${words(opts.township)} (${words(opts.county)} County), ${title}: ${holder.full}${payText}`,
      readOn: opts.readOn,
    });
  }

  return { officials, excludedStaffCount, droppedInvalidCount };
}

function normUnit(value: string): string {
  return value
    .normalize('NFC')
    .toLowerCase()
    .replace(/\b(?:county|township|twp\.?)\b/gu, '')
    .replace(/[^a-z0-9]/gu, '');
}

/**
 * Extracts uniform annual pay per elected township office & year from parsed Form 100R officials.
 * Staff rows are never accepted. When board members show differing amounts (for example, partial
 * year service or an extra officer stipend), pay is withheld rather than averaged or guessed;
 * single-seat offices (Trustee, Assessor) with multiple split-year payees are also withheld.
 */
export function extractIn100RPayRecords(officials: readonly In100ROfficialRow[]): In100RPaySummary {
  const groups = new Map<string, In100ROfficialRow[]>();
  for (const row of officials) {
    const key = `${String(row.year)}|${normUnit(row.county)}|${normUnit(row.township)}|${row.office}`;
    const list = groups.get(key) ?? [];
    list.push(row);
    groups.set(key, list);
  }
  const records: In100RPayRecord[] = [];
  let skippedMixedPay = 0;
  let skippedSplitSingleSeat = 0;
  let skippedZeroOrMissing = 0;

  for (const group of groups.values()) {
    const first = group[0];
    if (first === undefined) continue;
    const amounts = group.map((row) => row.compensationCents);
    if (amounts.some((cents) => cents === null || cents <= 0)) {
      skippedZeroOrMissing += 1;
      continue;
    }
    if (first.office !== 'township_board' && group.length !== 1) {
      skippedSplitSingleSeat += 1;
      continue;
    }
    const distinct = new Set(amounts as number[]);
    if (distinct.size !== 1) {
      skippedMixedPay += 1;
      continue;
    }
    const amountCents = amounts[0] as number;
    records.push({
      state: 'IN',
      year: first.year,
      county: first.county,
      township: first.township,
      office: first.office,
      officeLabel: first.officeLabel,
      amountCents,
      memberCount: group.length,
      sourceUrl: first.sourceUrl,
      quote: `Indiana Gateway Form 100R (${String(first.year)}), ${first.township} (${first.county} County), ${first.officeLabel}: ${formatDollars(amountCents)} per seat (${String(group.length)} official${group.length === 1 ? '' : 's'})`,
    });
  }
  records.sort((a, b) =>
    `${String(a.year)}|${a.county}|${a.township}|${a.office}`.localeCompare(
      `${String(b.year)}|${b.county}|${b.township}|${b.office}`,
    ),
  );
  return { records, skippedMixedPay, skippedSplitSingleSeat, skippedZeroOrMissing };
}

/** Converts uniform elected Form 100R pay records into `RegisterRecord` entries for `s03-pay`. */
export function toIn100RPayRegisterRecords(records: readonly In100RPayRecord[]): RegisterRecord[] {
  return records.map((record) => ({
    year: record.year,
    unit: {
      name: record.township,
      county: record.county,
      kind: 'township',
    },
    position: record.officeLabel,
    annual_observed: true,
    rate: {
      kind: 'salary',
      amount_cents: record.amountCents,
      period: 'year',
    },
    paid_cents: record.amountCents,
    health_cents: null,
    retirement_cents: null,
    source_url: record.sourceUrl,
  }));
}

/**
 * Maps elected Indiana Form 100R officials onto Indiana township `BOffice` records by exact
 * `(county, township)` pair (never by township name alone) and emits `FallbackHolderCandidate`
 * entries for winners-first seating in `deriveHolders`.
 */
export function buildIn100RFallbackHolders(input: {
  readonly officials: readonly In100ROfficialRow[];
  readonly units: readonly Pick<
    BJurisdiction,
    'source_key' | 'kind' | 'name' | 'state' | 'parent_key'
  >[];
  readonly offices: readonly Pick<
    BOffice,
    'slug' | 'jurisdiction_key' | 'office_type_id' | 'title' | 'placeholder'
  >[];
  readonly checkedAt: string;
}): {
  readonly candidates: readonly FallbackHolderCandidate[];
  readonly unmatchedUnits: number;
  readonly skippedDistricted: number;
} {
  const countyNames = new Map<string, string>();
  for (const unit of input.units) {
    if (unit.state === 'IN' && unit.kind === 'county') {
      countyNames.set(unit.source_key, normUnit(unit.name));
    }
  }
  // Index Indiana townships uniquely by `(normalized county, normalized township)`.
  const townshipKeyByPair = new Map<string, string | null>();
  for (const unit of input.units) {
    if (unit.state !== 'IN' || unit.kind !== 'township' || unit.parent_key === null) continue;
    const county = countyNames.get(unit.parent_key);
    if (county === undefined || county === '') continue;
    const pair = `${county}|${normUnit(unit.name)}`;
    townshipKeyByPair.set(pair, townshipKeyByPair.has(pair) ? null : unit.source_key);
  }

  const officesByUnit = new Map<
    string,
    Pick<BOffice, 'slug' | 'jurisdiction_key' | 'office_type_id' | 'title' | 'placeholder'>[]
  >();
  for (const office of input.offices) {
    if (office.placeholder) continue;
    const list = officesByUnit.get(office.jurisdiction_key) ?? [];
    list.push(office);
    officesByUnit.set(office.jurisdiction_key, list);
  }

  const candidates: FallbackHolderCandidate[] = [];
  let unmatchedUnits = 0;
  let skippedDistricted = 0;

  for (const row of input.officials) {
    const pair = `${normUnit(row.county)}|${normUnit(row.township)}`;
    const unitKey = townshipKeyByPair.get(pair);
    if (unitKey === undefined || unitKey === null) {
      unmatchedUnits += 1;
      continue;
    }
    const unitOffices = officesByUnit.get(unitKey) ?? [];
    const matched = unitOffices.filter((office) => {
      if (row.office === 'township_board') {
        return office.office_type_id === 'township-board';
      }
      if (row.office === 'trustee') {
        return office.office_type_id === 'township-officer' && /\btrustee\b/iu.test(office.title);
      }
      return office.office_type_id === 'township-officer' && /\bassessor\b/iu.test(office.title);
    });
    // Skip districted boards (e.g., Marion County's 5 single-member township board districts)
    // because Form 100R does not state which district a board member represents.
    if (matched.length !== 1) {
      if (matched.length > 1) skippedDistricted += 1;
      else unmatchedUnits += 1;
      continue;
    }
    const target = matched[0];
    if (target === undefined) continue;
    candidates.push({
      officeKey: target.slug,
      sourceKey: `${IN_GATEWAY_100R_DATASET}:${String(row.year)}:${normUnit(row.county)}:${normUnit(row.township)}:${row.office}`,
      name: row.holder.full,
      dataset: IN_GATEWAY_100R_DATASET,
      sourceUrl: row.sourceUrl,
      quote: row.quote,
      checkedAt: input.checkedAt,
      confidence: 'low',
      ...(row.office === 'township_board'
        ? {
            ruleCitation:
              'IC 3-13-10-6.5 (Indiana township board holdover fallback; applied only when no contest or unambiguous open seats remain after certified winners)',
          }
        : {}),
    });
  }

  return { candidates, unmatchedUnits, skippedDistricted };
}

type SavedIn100RManifestEntry = {
  readonly file: string;
  readonly year: number;
  readonly county: string;
  readonly township: string;
  readonly sourceUrl?: string;
};

/**
 * Standard `DirectoryRead` entrypoint for saved Indiana Gateway Form 100R township CSV exports
 * indexed at `datasets/in-gateway-100r/index.json`. Emits strictly elected township offices
 * (never non-elected staff) and runs as a fallback-only directory so certified winners always win.
 */
export async function readInGateway100R(ctx: RunContext): Promise<DirectoryRead> {
  const manifestBytes = await ctx.bucket.getBytes(`datasets/${IN_GATEWAY_100R_DATASET}/index.json`);
  if (manifestBytes === null) {
    return { kind: 'not_found', directory: IN_GATEWAY_100R_DATASET, url: IN_GATEWAY_100R_URL };
  }
  let entries: SavedIn100RManifestEntry[];
  try {
    const parsed: unknown = JSON.parse(new TextDecoder('utf-8').decode(manifestBytes));
    if (!Array.isArray(parsed)) {
      return { kind: 'not_found', directory: IN_GATEWAY_100R_DATASET, url: IN_GATEWAY_100R_URL };
    }
    entries = parsed.filter(
      (item): item is SavedIn100RManifestEntry =>
        typeof item === 'object' &&
        item !== null &&
        typeof (item as Record<string, unknown>)['file'] === 'string' &&
        typeof (item as Record<string, unknown>)['year'] === 'number' &&
        typeof (item as Record<string, unknown>)['county'] === 'string' &&
        typeof (item as Record<string, unknown>)['township'] === 'string',
    );
  } catch {
    return { kind: 'not_found', directory: IN_GATEWAY_100R_DATASET, url: IN_GATEWAY_100R_URL };
  }

  const rawRows: DirectoryRow[] = [];
  let documents = 0;

  for (const entry of entries) {
    const csvBytes = await ctx.bucket.getBytes(`datasets/${IN_GATEWAY_100R_DATASET}/${entry.file}`);
    if (csvBytes === null) continue;
    documents += 1;
    const parsed = parseIn100RCsv(new TextDecoder('utf-8').decode(csvBytes), {
      year: entry.year,
      county: entry.county,
      township: entry.township,
      sourceUrl: entry.sourceUrl ?? IN_GATEWAY_100R_URL,
      readOn: ctx.today,
    });
    for (const row of parsed.officials) {
      rawRows.push(
        directoryRow({
          directory: IN_GATEWAY_100R_DATASET,
          unit: {
            state: 'IN',
            name: row.township,
            kind: 'township',
            county: row.county,
          },
          officeTitle: row.officeLabel,
          bodyName: row.office === 'township_board' ? 'Township Board' : row.officeLabel,
          holder: row.holder,
          selection: 'elected',
          sourceUrl: row.sourceUrl,
          quote: row.quote,
          readOn: ctx.today,
        }),
      );
    }
  }

  if (documents === 0 || rawRows.length === 0) {
    return { kind: 'not_found', directory: IN_GATEWAY_100R_DATASET, url: IN_GATEWAY_100R_URL };
  }
  const clean = cleanRows(rawRows);
  return {
    kind: 'ok',
    directory: IN_GATEWAY_100R_DATASET,
    rows: clean.rows,
    counts: countsOf(clean.rows, documents, clean.droppedContact, 0),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}
