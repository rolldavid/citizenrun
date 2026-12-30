// Michigan Department of Treasury F-65 Annual Local Unit Fiscal Report & Local Audit and
// Finance / Community Financial Dashboard reader (~1,850 MI townships, cities, villages, counties,
// and public authorities).
//
// Parses public Michigan Treasury F-65 / Munetrix / Community Financial Dashboard CSV, JSON, and
// HTML elected-official and fiscal exports (`https://www.michigan.gov/treasury/local/local-audit-and-finance`),
// keeping elected township officers (Supervisor, Clerk, Treasurer, Trustee under MCL § 41.70),
// municipal Mayors/Presidents/Council Members/Trustees, and County Commissioners while strictly
// excluding appointed managers, finance directors, hired CPAs, F-65 preparers, and private contact PII.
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

export const SOURCE_IDS = ['mi-treasury-f65'] as const;

export const MI_TREASURY_F65_KEY = SOURCE_IDS[0];
export const MI_TREASURY_F65_URL =
  'https://www.michigan.gov/treasury/local/local-audit-and-finance';
export const MI_TREASURY_F65_HOSTS: readonly string[] = [
  'www.michigan.gov',
  'michigan.gov',
  'micommunityfinancials.michigan.gov',
  'www.munetrix.com',
  'app.munetrix.com',
];

const ALLOWED_HOSTS: ReadonlySet<string> = new Set(MI_TREASURY_F65_HOSTS);

export const MI_TREASURY_F65: DirectorySource = {
  key: MI_TREASURY_F65_KEY,
  state: 'MI',
  name: 'Michigan Department of Treasury F-65 Local Audit & Finance Reports',
  publisher: 'Michigan Department of Treasury',
  url: MI_TREASURY_F65_URL,
  hosts: MI_TREASURY_F65_HOSTS,
  form: 'csv',
  cadence: 'monthly',
  terms: {
    decision: 'allow',
    url: 'https://www.michigan.gov/minewswire/policies',
    sentence:
      'Public Michigan F-65 Annual Local Unit Fiscal Reports published under the Uniform Budgeting and Accounting Act (MCL § 141.424); reads elected municipal/township officers and fiscal summaries while stripping private contact PII in memory.',
    readOn: '2026-12-30',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'role', 'selection', 'unitSite', 'asOf'],
  notes:
    'Parses public Michigan Treasury F-65 and Community Financial Dashboard CSV, JSON, and HTML officer and fiscal exports (~1,850 MI townships, cities, villages, and authorities), retaining elected Supervisors, Clerks, Treasurers, Trustees, Mayors, and Council Members while excluding appointed managers, CPAs, and F-65 preparers.',
};

type MiTitleSpec = {
  readonly officeTitle: string;
  readonly bodyName: string | null;
  readonly role: string | null;
};

/** Classifies a Michigan local government unit into a canonical `DirectoryUnitKind`. */
export function classifyMiUnitKind(unitName: string, rawType?: string | null): DirectoryUnitKind {
  const combined = `${rawType ?? ''} ${unitName}`.toLowerCase();
  if (/\b(?:charter\s+township|township|twp\.?)\b/u.test(combined)) return 'township';
  if (/\bvillage\b/u.test(combined)) return 'village';
  if (/\bcity\b/u.test(combined)) return 'city';
  if (/\b(?:school\s+district|public\s+schools|isd)\b/u.test(combined)) return 'school_district';
  if (
    /\b(?:authority|library\s+district|fire\s+authority|drainage|sewer|water\s+authority|transit\s+authority|special\s+district)\b/u.test(
      combined,
    )
  ) {
    return 'special_district';
  }
  if (/\bcounty\b/u.test((rawType ?? '').toLowerCase())) return 'county';
  return 'municipality';
}

/**
 * Classifies a Michigan F-65 officer title, keeping elected township/municipal/county officers
 * and excluding hired CPAs, appointed managers, finance directors, and F-65 preparers.
 */
export function classifyMiF65Title(
  rawTitle: string,
  unitKind: DirectoryUnitKind,
  rawSelection?: string | null,
): MiTitleSpec | null {
  const title = words(rawTitle);
  if (title === '') return null;
  if (rawSelection && /\b(?:appointed|hired|contract|staff|preparer)\b/iu.test(rawSelection)) {
    return null;
  }
  if (EXCLUDED_PREPARER_STAFF_RE.test(title)) return null;

  if (/\b(?:township\s+)?supervisor\b/iu.test(title) && unitKind === 'township') {
    return { officeTitle: 'Supervisor', bodyName: 'Township Board', role: 'Supervisor' };
  }
  if (/\bmayor\s+pro\s*tem\b/iu.test(title)) {
    return { officeTitle: 'Council Member', bodyName: 'City Council', role: 'Mayor Pro Tem' };
  }
  if (/\bmayor\b/iu.test(title)) {
    return { officeTitle: 'Mayor', bodyName: 'City Council', role: 'Mayor' };
  }
  if (/\b(?:village\s+)?president\s+pro\s*tem(?:pore)?\b/iu.test(title) && unitKind === 'village') {
    return { officeTitle: 'Trustee', bodyName: 'Village Council', role: 'President Pro Tem' };
  }
  if (/\bvillage\s+president\b|\bpresident\b/iu.test(title) && unitKind === 'village') {
    return { officeTitle: 'Village President', bodyName: 'Village Council', role: 'President' };
  }
  if (
    /\b(?:township\s+)?clerk\b/iu.test(title) &&
    (unitKind === 'township' ||
      unitKind === 'village' ||
      unitKind === 'city' ||
      unitKind === 'county')
  ) {
    return {
      officeTitle:
        unitKind === 'township'
          ? 'Township Clerk'
          : unitKind === 'county'
            ? 'County Clerk'
            : unitKind === 'village'
              ? 'Village Clerk'
              : 'City Clerk',
      bodyName: unitKind === 'township' ? 'Township Board' : null,
      role: unitKind === 'township' ? 'Clerk' : null,
    };
  }
  if (/\b(?:township\s+|city\s+|village\s+|county\s+)?treasurer\b/iu.test(title)) {
    if (
      unitKind === 'township' ||
      unitKind === 'village' ||
      unitKind === 'city' ||
      unitKind === 'county'
    ) {
      return {
        officeTitle:
          unitKind === 'township'
            ? 'Township Treasurer'
            : unitKind === 'county'
              ? 'County Treasurer'
              : unitKind === 'village'
                ? 'Village Treasurer'
                : 'City Treasurer',
        bodyName: unitKind === 'township' ? 'Township Board' : null,
        role: unitKind === 'township' ? 'Treasurer' : null,
      };
    }
  }
  if (/\b(?:township\s+|village\s+)?trustee\b/iu.test(title)) {
    return {
      officeTitle: unitKind === 'township' ? 'Township Trustee' : 'Trustee',
      bodyName:
        unitKind === 'township'
          ? 'Township Board'
          : unitKind === 'village'
            ? 'Village Council'
            : 'Board of Trustees',
      role: null,
    };
  }
  if (
    /\b(?:(?:city\s+|village\s+)?council\s*(?:member|man|woman|person)?|councilmember|council(?:l)?or|alder(?:man|woman|person))\b/iu.test(
      title,
    )
  ) {
    return {
      officeTitle: 'Council Member',
      bodyName: unitKind === 'village' ? 'Village Council' : 'City Council',
      role: null,
    };
  }
  if (/\b(?:county\s+|city\s+)?commissioner\b/iu.test(title)) {
    if (unitKind === 'county') {
      return { officeTitle: 'County Commissioner', bodyName: 'Board of Commissioners', role: null };
    }
    if (unitKind === 'city' || unitKind === 'municipality') {
      return { officeTitle: 'City Commissioner', bodyName: 'City Commission', role: null };
    }
  }
  if (/\bdrain\s+commissioner\b/iu.test(title)) {
    return { officeTitle: 'Drain Commissioner', bodyName: null, role: null };
  }
  if (/\bboard\s+member\b/iu.test(title) && unitKind === 'special_district') {
    return { officeTitle: 'Board Member', bodyName: 'Governing Board', role: null };
  }
  return null;
}

type RawMiF65Record = {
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

function buildMiF65Output(
  records: readonly RawMiF65Record[],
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
    const unitKind = classifyMiUnitKind(unitName, rec.rawType);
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
        state: 'MI',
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

    const titleSpec = classifyMiF65Title(rec.officerTitle, unitKind, rec.selection);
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
      `MI Treasury F-65${fiscalYear ? ` FY${String(fiscalYear)}` : ''} | ${unitName}${county ? ` (${county} County)` : ''} | ${titleSpec.officeTitle}${titleSpec.role ? ` (${titleSpec.role})` : ''} | ${parsedName.holder ? parsedName.holder.full : 'Vacant'}`,
    );

    const row = directoryRow({
      directory: MI_TREASURY_F65_KEY,
      unit: { state: 'MI', name: unitName, kind: unitKind, county },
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

/** Parses a Michigan Treasury F-65 / Munetrix CSV export. */
export function parseMiTreasuryF65Csv(
  csvText: string,
  options: { readonly sourceUrl?: string; readonly readOn: string },
): AfrParseOutput {
  const sourceUrl = options.sourceUrl ?? MI_TREASURY_F65_URL;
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
    /\b(?:local\s*unit|municipality|unit\s*name|entity\s*name|government\s*name)\b/u,
  );
  const typeCol = findHeaderIndex(
    headers,
    /\b(?:unit\s*type|munitype|government\s*type|entity\s*type|^type$)\b/u,
  );
  const countyCol = findHeaderIndex(headers, /\bcounty\b/u);
  const codeCol = findHeaderIndex(
    headers,
    /\b(?:muni\s*code|local\s*unit\s*code|municode|code)\b/u,
  );
  const fullNameCol = findHeaderIndex(
    headers,
    /\b(?:official\s*name|officer\s*name|full\s*name|^name$)\b/u,
  );
  const firstCol = findHeaderIndex(headers, /\b(?:first\s*name|fname)\b/u);
  const lastCol = findHeaderIndex(headers, /\b(?:last\s*name|lname)\b/u);
  const titleCol = findHeaderIndex(headers, /\b(?:title|office|position|role)\b/u);
  const selCol = findHeaderIndex(headers, /\b(?:selection|elected|appointed)\b/u);
  const seatCol = findHeaderIndex(headers, /\b(?:seat|ward|district)\b/u);
  const fyCol = findHeaderIndex(headers, /\b(?:fiscal\s*year|^fy$|report\s*year|^year$)\b/u);
  const filedCol = findHeaderIndex(headers, /\b(?:filed\s*date|filing\s*date|fy\s*end|as\s*of)\b/u);
  const revCol = findHeaderIndex(
    headers,
    /\b(?:total\s*revenue|general\s*fund\s*revenue|revenues?)\b/u,
  );
  const expCol = findHeaderIndex(
    headers,
    /\b(?:total\s*expenditure|general\s*fund\s*expenditure|expenditures?|budget)\b/u,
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

  const records: RawMiF65Record[] = [];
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

  return buildMiF65Output(records, { sourceUrl, readOn: options.readOn });
}

/** Parses a Michigan Treasury F-65 / Community Financial Dashboard JSON payload. */
export function parseMiTreasuryF65Json(
  jsonText: string,
  options: { readonly sourceUrl?: string; readonly readOn: string },
): AfrParseOutput {
  const sourceUrl = options.sourceUrl ?? MI_TREASURY_F65_URL;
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

  const items = extractJsonArray(parsed, ['municipalities', 'units', 'data']);
  if (items.length === 0) {
    return {
      rows: [],
      budgets: [],
      unreadLines: [],
      excludedStaffCount: 0,
      droppedContactCount: 0,
    };
  }

  const records: RawMiF65Record[] = [];
  for (const item of items) {
    if (typeof item !== 'object' || item === null) continue;
    const safe = stripPiiRecordFields(item as Record<string, unknown>);
    const unitName = pickString(safe, [
      'local_unit',
      'municipality',
      'unit_name',
      'entity_name',
      'name',
    ]);
    const rawType = pickString(safe, ['unit_type', 'munitype', 'government_type', 'type']);
    const county = pickString(safe, ['county', 'county_name']);
    const entityCode = pickString(safe, ['muni_code', 'municode', 'local_unit_code', 'code']);
    const fiscalYear = pickValue(safe, ['fiscal_year', 'fy', 'report_year', 'year']);
    const filedDate = pickValue(safe, ['filed_date', 'filing_date', 'fy_end', 'as_of']);
    const totalRevenue = pickValue(safe, ['total_revenue', 'general_fund_revenue', 'revenues']);
    const totalExpenditure = pickValue(safe, [
      'total_expenditure',
      'general_fund_expenditure',
      'expenditures',
    ]);
    const compensationTotal = pickValue(safe, ['compensation_total', 'compensation']);
    const unitSite = pickValue(safe, ['website', 'unit_site', 'official_url', 'url']);

    const nested = safe['officials'] ?? safe['officers'] ?? safe['board'];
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
        pickString(safe, ['official_name', 'officer_name', 'full_name']) ||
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

  return buildMiF65Output(records, { sourceUrl, readOn: options.readOn });
}

/** Parses a Michigan Treasury F-65 HTML officer table. */
export function parseMiTreasuryF65Html(
  html: string,
  options: { readonly sourceUrl?: string; readonly readOn: string },
): AfrParseOutput {
  const sourceUrl = options.sourceUrl ?? MI_TREASURY_F65_URL;
  const $ = load(html);
  $('script, style, nav, footer').remove();

  const records: RawMiF65Record[] = [];
  const pageTitle = words($('h1, h2').first().text());

  $('table').each((_idx, table) => {
    const headers = $(table)
      .find('thead tr th, tr:first-child th')
      .toArray()
      .map((th) => words($(th).text()).toLowerCase());
    if (headers.length < 2) return;

    const unitCol = findHeaderIndex(headers, /\b(?:local\s*unit|municipality|entity|unit)\b/u);
    const typeCol = findHeaderIndex(headers, /\b(?:type|class|category)\b/u);
    const countyCol = findHeaderIndex(headers, /\bcounty\b/u);
    const nameCol = findHeaderIndex(headers, /\b(?:official|officer|name)\b/u);
    const titleCol = findHeaderIndex(headers, /\b(?:title|office|position|role)\b/u);
    const fyCol = findHeaderIndex(headers, /\b(?:fy|fiscal\s*year|year)\b/u);
    const expCol = findHeaderIndex(headers, /\b(?:expenditure|budget)\b/u);
    const revCol = findHeaderIndex(headers, /\b(?:revenue)\b/u);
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

  return buildMiF65Output(records, { sourceUrl, readOn: options.readOn });
}

/** Auto-detects CSV, JSON, or HTML and parses a Michigan Treasury F-65 document. */
export function parseMiTreasuryF65Document(
  body: string,
  options: { readonly sourceUrl?: string; readonly readOn: string },
): AfrParseOutput {
  const trimmed = body.trimStart();
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    return parseMiTreasuryF65Json(body, options);
  }
  if (/^<(?:!doctype|html|table|div|section|main|body)/iu.test(trimmed)) {
    return parseMiTreasuryF65Html(body, options);
  }
  return parseMiTreasuryF65Csv(body, options);
}

/** Networked reader for the Michigan Treasury F-65 Local Audit & Finance directory. */
export async function readMiTreasuryF65(
  ctx: RunContext,
  options: { readonly url?: string } = {},
): Promise<DirectoryRead> {
  const url = options.url ?? MI_TREASURY_F65_URL;
  const fetched = await streamAfrDocument(ctx, url, 'MI', ALLOWED_HOSTS);
  if (fetched.kind !== 'ok') return readFailure(MI_TREASURY_F65_KEY, fetched);
  const parsed = parseMiTreasuryF65Document(fetched.text, {
    sourceUrl: fetched.finalUrl,
    readOn: ctx.today,
  });
  return finalizeAfrDirectoryRead(MI_TREASURY_F65_KEY, fetched.finalUrl, parsed, 1);
}
