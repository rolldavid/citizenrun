// Wisconsin sitting elected county sheriffs and district attorneys from the Wisconsin Department
// of Justice (DOJ) Training and Standards Bureau's quarterly Wisconsin Law Enforcement Directory
// CSV published on WILENET (`wilenet.widoj.gov/training-standards/wi-law-enforcement-directory`).
// Under Wisconsin Constitution Article VI, Section 4 and Wis. Stat. §§ 59.20(2)(b), 978.01(1),
// each of Wisconsin's 72 counties elects a Sheriff (2023-2027 term ends before Jan 4, 2027) and
// 71 prosecutorial units elect a District Attorney (2025-2029 term runs to Jan 1, 2029; Shawano
// and Menominee counties share one combined two-county prosecutorial unit).
//
// Discovers the current quarterly CSV link from the WILENET directory page, restricts strictly to:
// - `<County> County Sheriff's Office` entries with `ContactType` exactly `Sheriff` (excluding
//   Chief Deputies, Administrators, Interim/Acting officials, and Sheriff's Academies); and
// - `<County> County District Attorney` entries with `ContactType` exactly `District Atty`
//   (collapsing Shawano and Menominee into one two-county prosecutorial unit row).
// Reads only agency name, county, and officer name; street addresses, PO boxes, ZIP codes,
// phones, and faxes are never retained.
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { evaluateRosterTurnover } from '../../stages/local/roster-retention.ts';
import type { RosterTurnoverDecision } from '../../stages/local/roster-retention.ts';
import { parseCsvRows } from './id-sos-clerks.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  hasUnsafeComma,
  holderName,
  readFailure,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['wi-doj-county-sheriffs'] as const;

export const WI_DOJ_DIRECTORY_PAGE_URL =
  'https://wilenet.widoj.gov/training-standards/wi-law-enforcement-directory';
export const WI_DOJ_HOST = 'wilenet.widoj.gov';

/** Statutory start of the 2027-2031 Wisconsin county sheriff term (first Monday in January 2027). */
export const WI_SHERIFF_TURNOVER_DATE = '2027-01-04';
/** Last day of the 2023-2027 Wisconsin county sheriff term before January 4, 2027 handover. */
export const WI_SHERIFF_TERM_END = '2027-01-03';
/** Statutory end of the 2025-2029 Wisconsin district attorney term (Wis. Stat. § 978.01(1)). */
export const WI_DA_TERM_END = '2029-01-01';
/** Canonical unit label for the combined Shawano and Menominee two-county prosecutorial unit. */
export const WI_SHAWANO_MENOMINEE_UNIT = 'Shawano and Menominee Counties';
export const WI_SHAWANO_MENOMINEE_DA_TITLE = 'District Attorney, Shawano and Menominee Counties';

export const WI_DOJ_SHERIFFS: DirectorySource = {
  key: 'wi-doj-county-sheriffs',
  state: 'WI',
  name: 'Wisconsin Law Enforcement Directory (County Sheriffs and District Attorneys)',
  publisher: 'Wisconsin Department of Justice, Training and Standards Bureau (WILENET)',
  url: WI_DOJ_DIRECTORY_PAGE_URL,
  hosts: [WI_DOJ_HOST],
  form: 'csv',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://wilenet.widoj.gov/sites/default/files/public_files-2023-06/privacy-policy.pdf',
    sentence:
      'The WILENET Privacy Policy addresses site privacy and Wisconsin Public Records Law disclosures with no restriction on reading, downloading, or reusing the published directory CSV.',
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'holder', 'selection', 'asOf'],
  notes:
    'Quarterly Wisconsin DOJ WILENET Law Enforcement Directory CSV filtered strictly to county sheriff offices (ContactType Sheriff) and county district attorneys (ContactType District Atty, combining Shawano and Menominee into one prosecutorial unit). Applies the January 4, 2027 turnover gate to pre-turnover sheriff editions while keeping 2025-2029 prosecutors current. Street addresses, PO boxes, phones and faxes are dropped at parse.',
};

const MAX_HTML_BYTES = 500_000;
const MAX_CSV_BYTES = 2_000_000;
const MIN_EXPECTED_SHERIFFS = 50;

const SHERIFF_OFFICE_RE = /^([A-Za-z][A-Za-z .'-]{1,40})\s+County\s+Sheriff['’]s\s+Office$/iu;
const DA_OFFICE_RE =
  /^([A-Za-z][A-Za-z .'-]{1,40})\s+County\s+District\s+Attorney(?:['’]s\s+Office)?$/iu;
const BLOCKED_NAME =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|appointed|pending|none|tbd|open|office|sheriff|chief\s+deputy|deputy|administrator|county|district\s+attorney)\b/iu;

const IsoDateSchema = z.iso.date();

/**
 * Evaluates statutory term turnover for a Wisconsin DOJ directory row:
 * - County Sheriffs turn over on January 4, 2027 (Wis. Stat. § 59.20(2)(b)): when `today >= 2027-01-04`
 *   and the CSV filename edition date `asOf` predates `2027-01-04`, the sheriff is held over as
 *   unconfirmed (`termEndedOn: '2027-01-03'`) until a post-handover edition (`asOf >= 2027-01-04`)
 *   is published, or expires after the hold window.
 * - District Attorneys serve four-year terms running to January 2029 (Wis. Stat. § 978.01(1)), so
 *   the October 2026 edition remains current through the 2027 turnover.
 */
export function evaluateWiDojRowTurnover(input: {
  readonly officeTitle: string | null;
  readonly asOf: string | null | undefined;
  readonly today: string;
}): RosterTurnoverDecision {
  if (input.officeTitle === 'District Attorney') {
    return evaluateRosterTurnover({
      termEnd: WI_DA_TERM_END,
      today: input.today,
      asOf: input.asOf ?? null,
    });
  }
  if (input.officeTitle === 'Sheriff') {
    return evaluateRosterTurnover({
      termEnd: WI_SHERIFF_TERM_END,
      today: input.today,
      asOf: input.asOf ?? null,
    });
  }
  return { status: 'current', reason: 'in_term' };
}

/** Maps a Wisconsin DOJ WILENET Sheriff or District Attorney row to its canonical template title. */
export function wiDojSheriffTitle(unitName: string, role: string): string | null {
  if (role === 'Sheriff') {
    if (!/^[A-Za-z][A-Za-z .'-]{1,40} County$/u.test(unitName)) return null;
    return `${unitName} Sheriff`;
  }
  if (role === 'District Attorney') {
    if (unitName === WI_SHAWANO_MENOMINEE_UNIT) return WI_SHAWANO_MENOMINEE_DA_TITLE;
    if (unitName === 'Shawano County' || unitName === 'Menominee County') return null;
    if (!/^[A-Za-z][A-Za-z .'-]{1,40} County$/u.test(unitName)) return null;
    return `${unitName} District Attorney`;
  }
  return null;
}

/** Extracts the live CSV download URL and YYYY-MM-DD publication date (when encoded) from the WILENET page. */
export function findWiDojCsvLink(
  html: string,
  pageUrl: string,
): { readonly url: string; readonly asOf: string | null } | null {
  const $ = load(html);
  for (const el of $('a[href]').toArray()) {
    const href = ($(el).attr('href') ?? '').trim();
    if (!/wi_law_enforcement_directory[^"']*\.csv(?:$|\?)/iu.test(href)) continue;
    let resolved: URL;
    try {
      resolved = new URL(href, pageUrl);
    } catch {
      continue;
    }
    if (resolved.protocol !== 'https:' || resolved.hostname.toLowerCase() !== WI_DOJ_HOST) {
      continue;
    }
    const dateMatch = /_(\d{4})(\d{2})(\d{2})\.csv/iu.exec(resolved.pathname);
    let asOf: string | null = null;
    if (dateMatch !== null) {
      const year = dateMatch[1] ?? '';
      const month = dateMatch[2] ?? '';
      const day = dateMatch[3] ?? '';
      const candidate = `${year}-${month}-${day}`;
      if (IsoDateSchema.safeParse(candidate).success) asOf = candidate;
    }
    return { url: resolved.href, asOf };
  }
  return null;
}

function buildPersonName(first: string, middle: string, last: string): string {
  const f = words(first);
  const m = words(middle);
  const l = words(last);
  if (f === '' || l === '') return '';
  const mid = m === '' ? '' : /^[A-Za-z]$/u.test(m) ? `${m}.` : m;
  return words([f, mid, l].filter(Boolean).join(' '));
}

function normalizeCountyKey(raw: string): string {
  return words(raw)
    .toLowerCase()
    .replace(/\./gu, '')
    .replace(/\s+county$/u, '');
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses the Wisconsin DOJ WILENET Law Enforcement Directory CSV into sitting County Sheriff and
 * District Attorney `DirectoryRow` entries. Collapses the two-county Shawano/Menominee District
 * Attorney rows into one canonical prosecutorial unit row. Returns null on missing required
 * headers, invalid dates, or duplicate entries for the same county and office.
 */
export function parseWiDojSheriffsCsv(
  csvText: string,
  source: { readonly sourceUrl: string; readonly readOn: string; readonly asOf: string | null },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  if (source.asOf !== null && !IsoDateSchema.safeParse(source.asOf).success) return null;

  const table = parseCsvRows(csvText);
  const header = table[0]?.map((cell) => words(cell).toLowerCase());
  if (header === undefined) return null;

  const orgIdx = header.indexOf('organization');
  const lastIdx = header.indexOf('primarycontactlastname');
  const firstIdx = header.indexOf('primarycontactfirstname');
  const midIdx = header.indexOf('primarycontactmiddlename');
  const typeIdx = header.indexOf('contacttype');
  const countyIdx = header.indexOf('primarycounty');
  if (orgIdx < 0 || lastIdx < 0 || firstIdx < 0 || typeIdx < 0 || countyIdx < 0) return null;

  const seen = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const combinedDa = new Map<
    'shawano' | 'menominee',
    { readonly rawName: string; readonly holder: NonNullable<ReturnType<typeof holderName>> }
  >();

  for (const record of table.slice(1)) {
    const org = words(record[orgIdx] ?? '');
    const contactType = words(record[typeIdx] ?? '');
    const contactTypeLower = contactType.toLowerCase();

    const sheriffMatch = SHERIFF_OFFICE_RE.exec(org);
    const daMatch = DA_OFFICE_RE.exec(org);

    let officeTitle: 'Sheriff' | 'District Attorney';
    let orgCounty: string;

    if (sheriffMatch !== null) {
      if (contactTypeLower !== 'sheriff') {
        // Deliberately skip Chief Deputy, Administrator, and other non-elected contacts.
        continue;
      }
      officeTitle = 'Sheriff';
      orgCounty = words(sheriffMatch[1] ?? '');
    } else if (contactTypeLower === 'district atty') {
      officeTitle = 'District Attorney';
      orgCounty =
        daMatch !== null
          ? words(daMatch[1] ?? '')
          : words(record[countyIdx] ?? '').replace(/\s+County$/iu, '');
      if (orgCounty === '') {
        unread.push(`${org} | missing_county`);
        continue;
      }
    } else {
      continue;
    }

    const primaryCounty = words(record[countyIdx] ?? '');
    if (
      primaryCounty !== '' &&
      normalizeCountyKey(primaryCounty) !== normalizeCountyKey(orgCounty)
    ) {
      unread.push(`${org} | county_mismatch:${primaryCounty}`);
      continue;
    }

    const rawName = buildPersonName(
      record[firstIdx] ?? '',
      midIdx >= 0 ? (record[midIdx] ?? '') : '',
      record[lastIdx] ?? '',
    );
    if (rawName === '' || BLOCKED_NAME.test(rawName)) {
      unread.push(`${orgCounty} County ${officeTitle} | ${rawName}`);
      continue;
    }
    const holder = holderName(rawName);
    if (holder === null || hasUnsafeComma(rawName, holder)) {
      unread.push(`${orgCounty} County ${officeTitle} | ${rawName}`);
      continue;
    }

    const countyKey = normalizeCountyKey(orgCounty);
    if (
      officeTitle === 'District Attorney' &&
      (countyKey === 'shawano' || countyKey === 'menominee')
    ) {
      if (combinedDa.has(countyKey)) return null;
      combinedDa.set(countyKey, { rawName, holder });
      continue;
    }

    const countyName = `${orgCounty} County`;
    const key = `${countyName.toLowerCase()}|${officeTitle.toLowerCase()}`;
    if (seen.has(key)) return null;
    seen.add(key);

    rows.push(
      directoryRow({
        directory: WI_DOJ_SHERIFFS.key,
        unit: { state: 'WI', name: countyName, kind: 'county', county: null },
        officeTitle,
        holder,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: `${org} | ${contactType} | ${rawName}`,
        readOn: source.readOn,
        asOf: source.asOf,
      }),
    );
  }

  if (combinedDa.size > 0) {
    const shawano = combinedDa.get('shawano');
    const menominee = combinedDa.get('menominee');
    if (
      shawano !== undefined &&
      menominee !== undefined &&
      shawano.holder.full.toLowerCase() !== menominee.holder.full.toLowerCase()
    ) {
      unread.push(
        `${WI_SHAWANO_MENOMINEE_UNIT} District Attorney | mismatch:${shawano.rawName}/${menominee.rawName}`,
      );
    } else {
      const agreed = shawano ?? menominee;
      if (agreed !== undefined) {
        rows.push(
          directoryRow({
            directory: WI_DOJ_SHERIFFS.key,
            unit: { state: 'WI', name: WI_SHAWANO_MENOMINEE_UNIT, kind: 'county', county: null },
            officeTitle: 'District Attorney',
            holder: agreed.holder,
            selection: 'elected',
            sourceUrl: source.sourceUrl,
            quote: `${WI_SHAWANO_MENOMINEE_UNIT} District Attorney | District Atty | ${agreed.rawName}`,
            readOn: source.readOn,
            asOf: source.asOf,
          }),
        );
      }
    }
  }

  rows.sort(
    (a, b) =>
      byteOrder(a.unit.name.toLowerCase(), b.unit.name.toLowerCase()) ||
      byteOrder((a.officeTitle ?? '').toLowerCase(), (b.officeTitle ?? '').toLowerCase()),
  );
  return { rows, unread };
}

/** Reads the WILENET directory page and latest quarterly Law Enforcement Directory CSV. */
export async function readWiDojSheriffs(ctx: RunContext): Promise<DirectoryRead> {
  const directory = WI_DOJ_SHERIFFS.key;
  const pageFile = await fetchBody(ctx, WI_DOJ_DIRECTORY_PAGE_URL, {
    class: 'adapter',
    maxBytes: MAX_HTML_BYTES,
    state: 'WI',
  });
  if (pageFile.kind !== 'ok') return readFailure(directory, pageFile);

  const html = new TextDecoder('utf-8').decode(pageFile.bytes);
  const link = findWiDojCsvLink(html, pageFile.finalUrl);
  if (link === null) {
    return { kind: 'format', directory, url: pageFile.finalUrl };
  }

  const csvFile = await fetchBody(ctx, link.url, {
    class: 'adapter',
    maxBytes: MAX_CSV_BYTES,
    state: 'WI',
  });
  if (csvFile.kind !== 'ok') return readFailure(directory, csvFile);

  const csvText = new TextDecoder('utf-8').decode(csvFile.bytes);
  const parsed = parseWiDojSheriffsCsv(csvText, {
    sourceUrl: csvFile.finalUrl,
    readOn: ctx.today,
    asOf: link.asOf,
  });
  const sheriffCount = parsed?.rows.filter((r) => r.officeTitle === 'Sheriff').length ?? 0;
  if (parsed === null || sheriffCount < MIN_EXPECTED_SHERIFFS) {
    return { kind: 'format', directory, url: csvFile.finalUrl };
  }
  const clean = cleanRows(parsed.rows);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, 2, clean.droppedContact, parsed.unread.length),
    refused: [],
    failed: [],
    unreadLines: [...parsed.unread],
  };
}
