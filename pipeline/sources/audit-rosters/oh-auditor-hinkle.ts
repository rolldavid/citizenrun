// Ohio Auditor of State Hinkle Annual Financial Data Reporting System / Local Government
// Directory reader (~3,900 OH townships, villages, cities, school districts, and special districts).
//
// Parses public Ohio Auditor of State CSV, JSON, and HTML entity and fiscal-officer/trustee
// rosters (`https://www.ohioauditor.gov/financialreporting/`). In Ohio townships (ORC § 507.01)
// and statutory villages (ORC § 733.262), the Fiscal Officer is an elected office alongside
// Township Trustees and Village Council members; in Ohio school districts (ORC § 3313.22), the
// Treasurer is appointed by the board and is strictly excluded alongside IPAs, CPAs, preparers,
// and clerical contacts. All personal contact fields are stripped in memory.
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  directoryRow,
  readFailure,
  rowCarriesContact,
  withoutContact,
  words,
  type DirectoryRead,
  type DirectoryRow,
  type DirectorySource,
  type DirectoryUnitKind,
} from '../state-local-rosters/types.ts';
import { isPiiColumnHeader } from './officer-page-extract.ts';
import {
  EXCLUDED_PREPARER_STAFF_RE,
  cleanCountyName,
  cleanOfficialSite,
  cleanUnitLabel,
  extractJsonArray,
  finalizeAfrDirectoryRead,
  findHeaderIndex,
  parseAfrAmount,
  parseAfrAsOf,
  parseAfrHolderName,
  parseCsvRows,
  parseFiscalYear,
  pickString,
  pickValue,
  streamAfrDocument,
  stripPiiRecordFields,
  type AfrBudgetSummary,
  type AfrParseOutput,
} from './state-afr-shared.ts';

export const SOURCE_IDS = ['oh-auditor-hinkle'] as const;

export const OH_AUDITOR_HINKLE_KEY = SOURCE_IDS[0];
export const OH_AUDITOR_HINKLE_URL = 'https://www.ohioauditor.gov/financialreporting/';
export const OH_AUDITOR_HINKLE_HOSTS: readonly string[] = [
  'www.ohioauditor.gov',
  'ohioauditor.gov',
  'hinkle.ohioauditor.gov',
];

const ALLOWED_HOSTS: ReadonlySet<string> = new Set(OH_AUDITOR_HINKLE_HOSTS);

export const OH_AUDITOR_HINKLE: DirectorySource = {
  key: OH_AUDITOR_HINKLE_KEY,
  state: 'OH',
  name: 'Ohio Auditor of State Hinkle System & Local Government Directory',
  publisher: 'Ohio Auditor of State',
  url: OH_AUDITOR_HINKLE_URL,
  hosts: OH_AUDITOR_HINKLE_HOSTS,
  form: 'csv',
  cadence: 'monthly',
  terms: {
    decision: 'allow',
    url: 'https://www.ohioauditor.gov/',
    sentence:
      'Public local government financial reporting and entity filings submitted to the Ohio Auditor of State Hinkle System under ORC § 117.38; reads elected trustees, council members, and township/village fiscal officers while stripping contact PII in memory.',
    readOn: '2026-12-30',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'role', 'selection', 'unitSite', 'asOf'],
  notes:
    'Parses public Ohio Auditor of State Hinkle System entity and elected-official CSV, JSON, and HTML rosters (~3,900 OH townships, villages, cities, school districts, and special districts), keeping elected Township Trustees, Village/Township Fiscal Officers, Mayors, Council Members, and Board Members while excluding appointed school treasurers, CPAs/IPAs, and preparers.',
};

type OhTitleSpec = {
  readonly officeTitle: string;
  readonly bodyName: string | null;
  readonly role: string | null;
};

/** Classifies an Ohio local government entity type into a canonical `DirectoryUnitKind`. */
export function classifyOhUnitKind(unitName: string, rawType?: string | null): DirectoryUnitKind {
  const combined = `${rawType ?? ''} ${unitName}`.toLowerCase();
  if (
    /\b(?:school\s+district|local\s+school|exempted\s+village|city\s+school|joint\s+vocational|educational\s+service\s+center)\b/u.test(
      combined,
    )
  ) {
    return 'school_district';
  }
  if (
    /\b(?:fire\s+district|joint\s+fire|ambulance|ems\s+district|water\s+district|sewer\s+district|park\s+district|library\s+district|public\s+library|conservancy|regional\s+transit|port\s+authority|special\s+district|cemetery\s+district)\b/u.test(
      combined,
    )
  ) {
    return 'special_district';
  }
  if (/\btownship\b/u.test(combined)) return 'township';
  if (/\bvillage\b/u.test(combined)) return 'village';
  if (/\bcity\b/u.test(combined)) return 'city';
  if (/\bcounty\b/u.test((rawType ?? '').toLowerCase())) return 'county';
  if (/\bmunicipal(?:ity)?\b/u.test(combined)) return 'municipality';
  return 'special_district';
}

/**
 * Classifies an Ohio Hinkle officer title into a canonical elected office, excluding hired IPAs,
 * CPAs, preparers, school treasurers (appointed under ORC § 3313.22), and clerical contacts.
 */
export function classifyOhHinkleTitle(
  rawTitle: string,
  unitKind: DirectoryUnitKind,
  rawSelection?: string | null,
): OhTitleSpec | null {
  const title = words(rawTitle);
  if (title === '') return null;
  if (rawSelection && /\b(?:appointed|hired|contract|staff|preparer)\b/iu.test(rawSelection)) {
    return null;
  }
  if (EXCLUDED_PREPARER_STAFF_RE.test(title)) return null;

  // School district treasurers and fiscal officers are appointed in Ohio (ORC § 3313.22).
  if (unitKind === 'school_district' && /\b(?:treasurer|fiscal\s+officer|cfo)\b/iu.test(title)) {
    return null;
  }

  if (/\b(?:township\s+)?fiscal\s+officer\b|\bclerk[-/\s]*treasurer\b/iu.test(title)) {
    if (unitKind === 'township' || unitKind === 'village') {
      return { officeTitle: 'Fiscal Officer', bodyName: null, role: null };
    }
    return null;
  }
  if (/\b(?:township\s+)?trustee\b/iu.test(title)) {
    if (unitKind === 'township') {
      const role = /\b(?:chair|president)\b/iu.test(title) ? 'Chair' : null;
      return { officeTitle: 'Township Trustee', bodyName: 'Board of Trustees', role };
    }
    if (unitKind === 'special_district') {
      return { officeTitle: 'Trustee', bodyName: 'Board of Trustees', role: null };
    }
  }
  if (
    /\b(?:vice\s+mayor|mayor\s+pro\s*tem(?:pore)?)\b/iu.test(title) &&
    (unitKind === 'city' || unitKind === 'village' || unitKind === 'municipality')
  ) {
    return {
      officeTitle: 'Council Member',
      bodyName: unitKind === 'village' ? 'Village Council' : 'City Council',
      role: /\bvice\b/iu.test(title) ? 'Vice Mayor' : 'Mayor Pro Tem',
    };
  }
  if (
    /\bmayor\b/iu.test(title) &&
    (unitKind === 'city' || unitKind === 'village' || unitKind === 'municipality')
  ) {
    return {
      officeTitle: 'Mayor',
      bodyName: unitKind === 'village' ? 'Village Council' : 'City Council',
      role: 'Mayor',
    };
  }
  if (/\bpresident\s+pro\s*tem(?:pore)?\b/iu.test(title)) {
    return {
      officeTitle: 'Council Member',
      bodyName: unitKind === 'village' ? 'Village Council' : 'City Council',
      role: 'President Pro Tem',
    };
  }
  if (/\bcouncil\s+president\b|\bpresident\s+of\s+council\b/iu.test(title)) {
    return {
      officeTitle: 'Council Member',
      bodyName: unitKind === 'village' ? 'Village Council' : 'City Council',
      role: 'President',
    };
  }
  if (
    /\b(?:(?:city\s+|village\s+)?council\s*(?:member|man|woman|person)?|councilmember|council(?:l)?or)\b/iu.test(
      title,
    )
  ) {
    return {
      officeTitle: 'Council Member',
      bodyName: unitKind === 'village' ? 'Village Council' : 'City Council',
      role: null,
    };
  }
  if (
    /\b(?:city\s+|county\s+)?auditor\b/iu.test(title) &&
    (unitKind === 'city' || unitKind === 'county')
  ) {
    return {
      officeTitle: unitKind === 'county' ? 'County Auditor' : 'City Auditor',
      bodyName: null,
      role: null,
    };
  }
  if (
    /\b(?:city\s+|county\s+)?treasurer\b/iu.test(title) &&
    (unitKind === 'city' || unitKind === 'county')
  ) {
    return {
      officeTitle: unitKind === 'county' ? 'County Treasurer' : 'City Treasurer',
      bodyName: null,
      role: null,
    };
  }
  if (/\bcounty\s+commissioner\b/iu.test(title)) {
    return {
      officeTitle: 'County Commissioner',
      bodyName: 'Board of County Commissioners',
      role: null,
    };
  }
  if (
    /\b(?:board\s+president|president\s+of\s+(?:the\s+)?board|vice[\s-]*president|board\s+member)\b/iu.test(
      title,
    )
  ) {
    const role = /\bvice[\s-]*president\b/iu.test(title)
      ? 'Vice President'
      : /\bpresident\b/iu.test(title)
        ? 'President'
        : null;
    return {
      officeTitle: 'Board Member',
      bodyName: unitKind === 'school_district' ? 'Board of Education' : 'Governing Board',
      role,
    };
  }
  return null;
}

type RawOhHinkleRecord = {
  readonly unitName: string;
  readonly rawType: string;
  readonly county: string;
  readonly entityCode: string;
  readonly officerName: string;
  readonly officerTitle: string;
  readonly selection: string;
  readonly seat: string;
  readonly fiscalYear: unknown;
  readonly filedDate: unknown;
  readonly totalRevenue: unknown;
  readonly totalExpenditure: unknown;
  readonly compensationTotal: unknown;
  readonly unitSite: unknown;
};

function buildOhHinkleOutput(
  records: readonly RawOhHinkleRecord[],
  options: { readonly sourceUrl: string; readonly readOn: string },
): AfrParseOutput {
  const rows: DirectoryRow[] = [];
  const budgets: AfrBudgetSummary[] = [];
  const unreadLines: string[] = [];
  const seenRow = new Set<string>();
  const seenBudget = new Set<string>();
  let excludedStaffCount = 0;
  let droppedContactCount = 0;

  for (const rec of records) {
    const unitName = cleanUnitLabel(rec.unitName);
    if (unitName === null) continue;
    const unitKind = classifyOhUnitKind(unitName, rec.rawType);
    const county = cleanCountyName(rec.county);
    const fiscalYear = parseFiscalYear(rec.fiscalYear);
    const asOf = parseAfrAsOf(rec.filedDate, fiscalYear);
    const unitSite = cleanOfficialSite(rec.unitSite);
    const entityCode = rec.entityCode.trim() !== '' ? rec.entityCode.trim() : null;

    const totalRevenue = parseAfrAmount(rec.totalRevenue);
    const totalExpenditure = parseAfrAmount(rec.totalExpenditure);
    const compensationTotal = parseAfrAmount(rec.compensationTotal);
    const budgetKey = `${unitName.toLowerCase()}|${county?.toLowerCase() ?? ''}|${String(fiscalYear ?? '')}`;
    if (
      !seenBudget.has(budgetKey) &&
      (totalRevenue !== null ||
        totalExpenditure !== null ||
        compensationTotal !== null ||
        unitSite !== null)
    ) {
      seenBudget.add(budgetKey);
      budgets.push({
        state: 'OH',
        unitName,
        unitKind,
        county,
        entityCode,
        fiscalYear,
        totalRevenue,
        totalExpenditure,
        compensationTotal,
        unitSite,
        sourceUrl: options.sourceUrl,
      });
    }

    const titleSpec = classifyOhHinkleTitle(rec.officerTitle, unitKind, rec.selection);
    if (titleSpec === null) {
      if (rec.officerTitle.trim() !== '') excludedStaffCount += 1;
      continue;
    }

    const parsedName = parseAfrHolderName(rec.officerName);
    if (parsedName.holder === null && !parsedName.vacant) {
      if (rec.officerName.trim() !== '') {
        unreadLines.push(`${unitName} | ${rec.officerTitle} | ${rec.officerName}`);
      }
      continue;
    }

    const seat = rec.seat.trim() !== '' ? cleanUnitLabel(rec.seat) : null;
    const dedupeKey = [
      unitName.toLowerCase(),
      county?.toLowerCase() ?? '',
      titleSpec.officeTitle.toLowerCase(),
      seat?.toLowerCase() ?? '',
      parsedName.holder?.full.toLowerCase() ?? 'vacant',
    ].join('|');
    if (seenRow.has(dedupeKey)) continue;

    const quote = words(
      `OH Auditor Hinkle${fiscalYear ? ` FY${String(fiscalYear)}` : ''} | ${unitName}${county ? ` (${county} County)` : ''} | ${titleSpec.officeTitle}${titleSpec.role ? ` (${titleSpec.role})` : ''} | ${parsedName.holder ? parsedName.holder.full : 'Vacant'}`,
    );

    const row = directoryRow({
      directory: OH_AUDITOR_HINKLE_KEY,
      unit: { state: 'OH', name: unitName, kind: unitKind, county },
      officeTitle: titleSpec.officeTitle,
      bodyName: titleSpec.bodyName,
      seat,
      holder: parsedName.holder,
      role: titleSpec.role,
      selection: 'elected',
      unitSite,
      asOf,
      sourceUrl: options.sourceUrl,
      quote,
      readOn: options.readOn,
      ...(parsedName.vacant ? { vacant: true } : {}),
    });

    if (rowCarriesContact(row)) {
      droppedContactCount += 1;
      continue;
    }
    seenRow.add(dedupeKey);
    rows.push(row);
  }

  const cleaned = cleanRows(rows);
  return {
    rows: cleaned.rows,
    budgets,
    unreadLines: withoutContact(unreadLines),
    excludedStaffCount,
    droppedContactCount: droppedContactCount + cleaned.droppedContact,
  };
}

/** Parses an Ohio Auditor of State Hinkle CSV export. */
export function parseOhAuditorHinkleCsv(
  csvText: string,
  options: { readonly sourceUrl?: string; readonly readOn: string },
): AfrParseOutput {
  const sourceUrl = options.sourceUrl ?? OH_AUDITOR_HINKLE_URL;
  const grid = parseCsvRows(csvText);
  if (grid.length < 2) {
    return {
      rows: [],
      budgets: [],
      unreadLines: [],
      excludedStaffCount: 0,
      droppedContactCount: 0,
    };
  }
  const headers = (grid[0] ?? []).map((h) => words(h).toLowerCase());

  const unitCol = findHeaderIndex(
    headers,
    /\b(?:entity\s*name|government\s*name|unit\s*name|subdivision|jurisdiction)\b/u,
  );
  const typeCol = findHeaderIndex(
    headers,
    /\b(?:entity\s*type|entity\s*class|government\s*type|subdivision\s*type|^type$)\b/u,
  );
  const countyCol = findHeaderIndex(headers, /\bcounty\b/u);
  const codeCol = findHeaderIndex(headers, /\b(?:entity\s*id|entity\s*number|aos\s*id|code)\b/u);
  const fullNameCol = findHeaderIndex(
    headers,
    /\b(?:official\s*name|officer\s*name|fiscal\s*officer|trustee\s*name|full\s*name|^name$)\b/u,
  );
  const firstCol = findHeaderIndex(headers, /\b(?:first\s*name|fname)\b/u);
  const lastCol = findHeaderIndex(headers, /\b(?:last\s*name|lname)\b/u);
  const titleCol = findHeaderIndex(headers, /\b(?:title|office|position|role)\b/u);
  const selCol = findHeaderIndex(headers, /\b(?:selection|elected|appointed)\b/u);
  const seatCol = findHeaderIndex(headers, /\b(?:seat|ward|district)\b/u);
  const fyCol = findHeaderIndex(headers, /\b(?:fiscal\s*year|^fy$|filing\s*year|^year$)\b/u);
  const filedCol = findHeaderIndex(
    headers,
    /\b(?:filed\s*date|filing\s*date|submitted\s*date|fy\s*end)\b/u,
  );
  const revCol = findHeaderIndex(headers, /\b(?:total\s*revenue|revenues?)\b/u);
  const expCol = findHeaderIndex(
    headers,
    /\b(?:total\s*expenditure|expenditures?|disbursements?|budget)\b/u,
  );
  const compCol = findHeaderIndex(headers, /\b(?:compensation|payroll|salaries)\b/u);
  const siteCol = findHeaderIndex(headers, /\b(?:website|web\s*site|official\s*url|^url$)\b/u);

  if (unitCol < 0 || titleCol < 0 || (fullNameCol < 0 && (firstCol < 0 || lastCol < 0))) {
    return {
      rows: [],
      budgets: [],
      unreadLines: [],
      excludedStaffCount: 0,
      droppedContactCount: 0,
    };
  }

  const records: RawOhHinkleRecord[] = [];
  for (const row of grid.slice(1)) {
    const cell = (idx: number): string =>
      idx >= 0 && idx < row.length ? words(row[idx] ?? '') : '';
    const officerName =
      fullNameCol >= 0 ? cell(fullNameCol) : words(`${cell(firstCol)} ${cell(lastCol)}`);
    records.push({
      unitName: cell(unitCol),
      rawType: cell(typeCol),
      county: cell(countyCol),
      entityCode: cell(codeCol),
      officerName,
      officerTitle: cell(titleCol),
      selection: cell(selCol),
      seat: cell(seatCol),
      fiscalYear: cell(fyCol),
      filedDate: cell(filedCol),
      totalRevenue: cell(revCol),
      totalExpenditure: cell(expCol),
      compensationTotal: cell(compCol),
      unitSite: cell(siteCol),
    });
  }

  return buildOhHinkleOutput(records, { sourceUrl, readOn: options.readOn });
}

/** Parses an Ohio Auditor of State Hinkle JSON directory export. */
export function parseOhAuditorHinkleJson(
  jsonText: string,
  options: { readonly sourceUrl?: string; readonly readOn: string },
): AfrParseOutput {
  const sourceUrl = options.sourceUrl ?? OH_AUDITOR_HINKLE_URL;
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    return {
      rows: [],
      budgets: [],
      unreadLines: [],
      excludedStaffCount: 0,
      droppedContactCount: 0,
    };
  }

  const items = extractJsonArray(parsed, ['entities', 'records', 'data']);
  if (items.length === 0) {
    return {
      rows: [],
      budgets: [],
      unreadLines: [],
      excludedStaffCount: 0,
      droppedContactCount: 0,
    };
  }

  const records: RawOhHinkleRecord[] = [];
  for (const item of items) {
    if (typeof item !== 'object' || item === null) continue;
    const safe = stripPiiRecordFields(item as Record<string, unknown>);
    const unitName = pickString(safe, ['entity_name', 'government_name', 'unit_name', 'name']);
    const rawType = pickString(safe, ['entity_type', 'entity_class', 'government_type', 'type']);
    const county = pickString(safe, ['county', 'county_name']);
    const entityCode = pickString(safe, ['entity_id', 'entity_number', 'aos_id', 'code']);
    const fiscalYear = pickValue(safe, ['fiscal_year', 'fy', 'filing_year', 'year']);
    const filedDate = pickValue(safe, ['filed_date', 'filing_date', 'submitted_date', 'fy_end']);
    const totalRevenue = pickValue(safe, ['total_revenue', 'revenue', 'receipts']);
    const totalExpenditure = pickValue(safe, [
      'total_expenditure',
      'expenditures',
      'disbursements',
    ]);
    const compensationTotal = pickValue(safe, ['compensation_total', 'compensation']);
    const unitSite = pickValue(safe, ['website', 'unit_site', 'official_url', 'url']);

    const nested = safe['officials'] ?? safe['officers'] ?? safe['trustees'];
    if (Array.isArray(nested)) {
      for (const off of nested) {
        if (typeof off !== 'object' || off === null) continue;
        const safeOff = stripPiiRecordFields(off as Record<string, unknown>);
        const officerName =
          pickString(safeOff, ['name', 'full_name', 'official_name']) ||
          words(
            `${pickString(safeOff, ['first_name', 'first'])} ${pickString(safeOff, ['last_name', 'last'])}`,
          );
        records.push({
          unitName,
          rawType,
          county,
          entityCode,
          officerName,
          officerTitle: pickString(safeOff, ['title', 'office', 'position', 'role']),
          selection: pickString(safeOff, ['selection', 'elected_status']),
          seat: pickString(safeOff, ['seat', 'ward', 'district']),
          fiscalYear,
          filedDate,
          totalRevenue,
          totalExpenditure,
          compensationTotal,
          unitSite,
        });
      }
    } else {
      const officerName =
        pickString(safe, ['official_name', 'officer_name', 'fiscal_officer', 'full_name']) ||
        words(
          `${pickString(safe, ['first_name', 'fname'])} ${pickString(safe, ['last_name', 'lname'])}`,
        );
      records.push({
        unitName,
        rawType,
        county,
        entityCode,
        officerName,
        officerTitle: pickString(safe, ['title', 'office_title', 'position', 'role']),
        selection: pickString(safe, ['selection', 'elected_status']),
        seat: pickString(safe, ['seat', 'ward', 'district']),
        fiscalYear,
        filedDate,
        totalRevenue,
        totalExpenditure,
        compensationTotal,
        unitSite,
      });
    }
  }

  return buildOhHinkleOutput(records, { sourceUrl, readOn: options.readOn });
}

/** Parses an Ohio Auditor of State Hinkle HTML directory table. */
export function parseOhAuditorHinkleHtml(
  html: string,
  options: { readonly sourceUrl?: string; readonly readOn: string },
): AfrParseOutput {
  const sourceUrl = options.sourceUrl ?? OH_AUDITOR_HINKLE_URL;
  const $ = load(html);
  $('script, style, nav, footer').remove();

  const records: RawOhHinkleRecord[] = [];
  const pageTitle = words($('h1, h2').first().text());

  $('table').each((_idx, table) => {
    const headers = $(table)
      .find('thead tr th, tr:first-child th')
      .toArray()
      .map((th) => words($(th).text()).toLowerCase());
    if (headers.length < 2) return;

    const unitCol = findHeaderIndex(headers, /\b(?:entity|government|subdivision|unit)\b/u);
    const typeCol = findHeaderIndex(headers, /\b(?:type|class|category)\b/u);
    const countyCol = findHeaderIndex(headers, /\bcounty\b/u);
    const nameCol = findHeaderIndex(headers, /\b(?:official|officer|trustee|name)\b/u);
    const titleCol = findHeaderIndex(headers, /\b(?:title|office|position|role)\b/u);
    const fyCol = findHeaderIndex(headers, /\b(?:fy|fiscal\s*year|year)\b/u);
    const expCol = findHeaderIndex(headers, /\b(?:expenditure|disbursement|budget)\b/u);
    const revCol = findHeaderIndex(headers, /\b(?:revenue|receipt)\b/u);
    const siteCol = findHeaderIndex(headers, /\b(?:website|url)\b/u);

    if (nameCol < 0 || titleCol < 0) return;

    const bodyRows = $(table).find('tbody tr');
    const targetRows = bodyRows.length > 0 ? bodyRows : $(table).find('tr').slice(1);
    targetRows.each((_rIdx, tr) => {
      const cells = $(tr).children('td');
      if (cells.length === 0) return;
      const cell = (col: number): string => {
        if (col < 0 || col >= cells.length) return '';
        if (isPiiColumnHeader(headers[col] ?? '')) return '';
        return words($(cells[col]).text());
      };
      const unitSite =
        siteCol >= 0
          ? ($(cells[siteCol]).find('a[href]').first().attr('href') ?? cell(siteCol))
          : '';
      records.push({
        unitName: unitCol >= 0 ? cell(unitCol) : pageTitle,
        rawType: cell(typeCol),
        county: cell(countyCol),
        entityCode: '',
        officerName: cell(nameCol),
        officerTitle: cell(titleCol),
        selection: '',
        seat: '',
        fiscalYear: cell(fyCol),
        filedDate: '',
        totalRevenue: cell(revCol),
        totalExpenditure: cell(expCol),
        compensationTotal: '',
        unitSite,
      });
    });
  });

  return buildOhHinkleOutput(records, { sourceUrl, readOn: options.readOn });
}

/** Auto-detects CSV, JSON, or HTML and parses an Ohio Auditor Hinkle document. */
export function parseOhAuditorHinkleDocument(
  body: string,
  options: { readonly sourceUrl?: string; readonly readOn: string },
): AfrParseOutput {
  const trimmed = body.trimStart();
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    return parseOhAuditorHinkleJson(body, options);
  }
  if (/^<(?:!doctype|html|table|div|section|main|body)/iu.test(trimmed)) {
    return parseOhAuditorHinkleHtml(body, options);
  }
  return parseOhAuditorHinkleCsv(body, options);
}

/** Networked reader for the Ohio Auditor of State Hinkle System directory. */
export async function readOhAuditorHinkle(
  ctx: RunContext,
  options: { readonly url?: string } = {},
): Promise<DirectoryRead> {
  const url = options.url ?? OH_AUDITOR_HINKLE_URL;
  const fetched = await streamAfrDocument(ctx, url, 'OH', ALLOWED_HOSTS);
  if (fetched.kind !== 'ok') return readFailure(OH_AUDITOR_HINKLE_KEY, fetched);
  const parsed = parseOhAuditorHinkleDocument(fetched.text, {
    sourceUrl: fetched.finalUrl,
    readOn: ctx.today,
  });
  return finalizeAfrDirectoryRead(OH_AUDITOR_HINKLE_KEY, fetched.finalUrl, parsed, 1);
}
