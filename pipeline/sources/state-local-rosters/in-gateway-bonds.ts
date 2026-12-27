// Indiana Gateway Public Official Surety Bonds reader
// (`https://gateway.ifionline.org/report_builder/Default3a.aspx?rptType=afr&rpt=SuretyBondsUpload&rptName=Public+Official+Surety+Bonds`).
//
// Reads official surety bond filings under IC 5-4-1 for Indiana small-town Clerk-Treasurers
// (odd-year municipal cycle running through Dec 31, 2027) and, once post-2026-election bonds
// beginning on or after Jan 1, 2027 are filed, township trustees and county row officers.
//
// Strict staleness and safety guards:
// - Never emits a 2025 bond row (or any bond starting before 2027-01-01) for Sheriff, Assessor,
//   Township Trustee, county row officers, or cities/towns on the November 2026 ballot.
// - Never stores the annual bond expiration date as `termEnd` (annual surety bonds expire every
//   December 31 and do not indicate the end of an elected term).
// - Skips appointed staff (`Other`, `Controller`), blanket bonds without a named official, and
//   non-general-purpose units (`LIBRARY`, `SOLID WASTE DISTRICT`, etc.).
// - Treated as a fallback-only directory in `mergeRosterHolders`: corroborates matching sitting
//   holders and fills empty seats, while always yielding to newer directory entries or winners.
import { parse as parseCsvSync } from 'csv-parse/sync';
import { z } from 'zod';
import type { PipelineFetcher } from '../../lib/fetch/fetcher.ts';
import { FormExportError, openFormSession } from '../../lib/fetch/form-export.ts';
import type { FormSession } from '../../lib/fetch/form-export.ts';
import type { RunContext } from '../../lib/runner.ts';
import { normalizeInCountyName } from '../pay/in-gateway-budgets.ts';
import { inUnitKey } from './in-aim.ts';
import { cleanRows, countsOf, directoryRow, hasUnsafeComma, holderName, words } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, DirectoryUnit } from './types.ts';

export const SOURCE_IDS = ['in-gateway-bonds'] as const;

export const IN_GATEWAY_BONDS_URL =
  'https://gateway.ifionline.org/report_builder/Default3a.aspx?rptType=afr&rpt=SuretyBondsUpload&rptName=Public+Official+Surety+Bonds';

export const IN_GATEWAY_BONDS: DirectorySource = {
  key: 'in-gateway-bonds',
  state: 'IN',
  name: 'Indiana Gateway Public Official Surety Bonds',
  publisher: 'Indiana State Board of Accounts / Indiana Gateway',
  url: IN_GATEWAY_BONDS_URL,
  hosts: ['gateway.ifionline.org'],
  form: 'csv',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://gateway.ifionline.org/',
    sentence:
      'Public official surety bond filings published by Indiana Gateway under IC 5-4-1; no restriction on reading public official bond rosters.',
    readOn: '2026-12-27',
  },
  fields: ['officeTitle', 'holder', 'termStart', 'selection'],
  notes:
    'Public Official Surety Bonds CSV export from Indiana Gateway. Emits odd-year small-town Clerk-Treasurers from the latest available filing year and post-2026-election Township Trustees and county officers only when the bond begins on or after 2027-01-01.',
};

const MAX_BYTES = 15_000_000;
const IsoDateSchema = z.iso.date();

/** Bond start cutoff for seats elected on the November 3, 2026 general ballot. */
export const POST_2026_BOND_START = '2027-01-01';

// Cities and towns whose clerk / clerk-treasurer appeared on the November 2026 ballot
// (IC 3-10-7-2.7). Pre-2027 bond rows for these municipalities must never be emitted.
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

const COUNTY_OFFICE_TITLES: Readonly<Record<string, string>> = {
  assessor: 'County Assessor',
  auditor: 'County Auditor',
  clerk: 'Clerk of the Circuit Court',
  coroner: 'County Coroner',
  recorder: 'County Recorder',
  sheriff: 'County Sheriff',
  surveyor: 'County Surveyor',
  treasurer: 'County Treasurer',
};

const BLOCKED_NAME_RE =
  /\b(?:vacan(?:t|cy)|unfilled|unknown|interim|acting|none|n\/a|tbd|blanket|position|bond|office|pending|test)\b/iu;

function headerKey(cell: string): string {
  return cell
    .normalize('NFC')
    .toLowerCase()
    .replace(/[^a-z0-9]/gu, '');
}

/** Parses `MM/DD/YYYY` or `YYYY-MM-DD` into `YYYY-MM-DD`, or null when blank/unparseable. */
export function parseBondDate(raw: string): string | null {
  const trimmed = words(raw);
  if (trimmed === '') return null;
  if (/^\d{4}-\d{2}-\d{2}$/u.test(trimmed)) {
    return IsoDateSchema.safeParse(trimmed).success ? trimmed : null;
  }
  const mdy = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/u.exec(trimmed);
  if (mdy?.[1] === undefined || mdy[2] === undefined || mdy[3] === undefined) return null;
  const iso = `${mdy[3]}-${mdy[1].padStart(2, '0')}-${mdy[2].padStart(2, '0')}`;
  return IsoDateSchema.safeParse(iso).success ? iso : null;
}

function cleanGatewayUnitName(rawUnit: string, unitKind: DirectoryUnit['kind']): string {
  let cleaned = words(rawUnit);
  if (unitKind === 'city' || unitKind === 'town') {
    cleaned = cleaned
      .replace(/^(?:city|town)\s+of\s+/iu, '')
      .replace(/\s+civil\s+(?:city|town)$/iu, '')
      .trim();
  }
  return cleaned;
}

function composeBondHolderName(firstRaw: string, lastRaw: string): string | null {
  const first = words(firstRaw);
  const last = words(lastRaw);
  if (first === '' || last === '') return null;
  // Separate trailing generational suffix written inside the last-name column (`Bessesen, Jr.`).
  const suffixMatch = /^([^,]+),\s*(jr\.?|sr\.?|ii|iii|iv|v|vi)$/iu.exec(last);
  if (suffixMatch?.[1] !== undefined && suffixMatch[2] !== undefined) {
    return words(`${first} ${suffixMatch[1]} ${suffixMatch[2]}`);
  }
  // Reject malformed multi-person or comma-corrupted entries.
  if (first.includes(',') || last.includes(',')) return null;
  return words(`${first} ${last}`);
}

export type InGatewayBondsParseOptions = {
  readonly sourceUrl: string;
  readonly readOn: string;
  /** Optional explicit report year override when the CSV omits the leading title banner. */
  readonly reportYear?: number;
};

export type InGatewayBondsParseResult = {
  readonly rows: readonly DirectoryRow[];
  readonly reportYear: number | null;
  readonly skippedPre2027BallotSeat: number;
  readonly skippedNonElectedOrBlanket: number;
  readonly droppedContact: number;
  readonly unread: readonly string[];
};

type BondCandidate = {
  readonly row: DirectoryRow;
  readonly startDate: string;
};

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses an Indiana Gateway Public Official Surety Bonds CSV export into `DirectoryRow` entries.
 * Skips the leading SSRS title lines automatically until the column header row is found.
 */
export function parseInGatewayBondsCsv(
  csvText: string,
  opts: InGatewayBondsParseOptions,
): InGatewayBondsParseResult | null {
  if (!IsoDateSchema.safeParse(opts.readOn).success) return null;

  const parsed: string[][] = parseCsvSync(csvText, {
    columns: false,
    bom: true,
    relax_column_count: true,
    skip_empty_lines: false,
  });

  let reportYear: number | null = opts.reportYear ?? null;
  let headerIdx = -1;
  for (let i = 0; i < Math.min(parsed.length, 15); i += 1) {
    const row = parsed[i] ?? [];
    const joined = row.join(' ');
    if (reportYear === null) {
      const ym = /Public\s+Official\s+Surety\s+Bonds\s*[-–—]\s*(20\d{2})/iu.exec(joined);
      if (ym?.[1] !== undefined) reportYear = Number(ym[1]);
    }
    const keys = row.map(headerKey);
    if (
      keys.includes('cntydescription') &&
      keys.includes('unitname') &&
      keys.includes('title') &&
      keys.includes('lastname') &&
      keys.includes('firstname')
    ) {
      headerIdx = i;
      break;
    }
  }
  if (headerIdx === -1) return null;

  const headerKeys = (parsed[headerIdx] ?? []).map(headerKey);
  const col = (name: string): number => headerKeys.indexOf(name);
  const cCounty = col('cntydescription');
  const cUnit = col('unitname');
  const cUnitType = col('unittypedesc');
  const cTitle = col('title');
  const cBondType = col('type');
  const cLast = col('lastname');
  const cFirst = col('firstname');
  const cStart = col('start_date') !== -1 ? col('start_date') : col('startdate');

  if (
    cCounty === -1 ||
    cUnit === -1 ||
    cUnitType === -1 ||
    cTitle === -1 ||
    cLast === -1 ||
    cFirst === -1
  ) {
    return null;
  }

  const bestByKey = new Map<string, BondCandidate>();
  const unread: string[] = [];
  let skippedPre2027BallotSeat = 0;
  let skippedNonElectedOrBlanket = 0;

  for (let i = headerIdx + 1; i < parsed.length; i += 1) {
    const record = parsed[i];
    if (record === undefined || record.every((cell) => words(cell) === '')) continue;

    const rawCounty = words(record[cCounty] ?? '');
    const rawUnit = words(record[cUnit] ?? '');
    const rawUnitType = words(record[cUnitType] ?? '').toUpperCase();
    const rawTitle = words(record[cTitle] ?? '');
    const rawBondType = cBondType === -1 ? '' : words(record[cBondType] ?? '');
    const rawLast = words(record[cLast] ?? '');
    const rawFirst = words(record[cFirst] ?? '');
    const startDate = cStart === -1 ? null : parseBondDate(record[cStart] ?? '');

    if (rawCounty === '' || rawUnit === '' || rawTitle === '') continue;
    if (/blanket/iu.test(rawBondType)) {
      skippedNonElectedOrBlanket += 1;
      continue;
    }
    if (rawFirst === '' || rawLast === '') {
      skippedNonElectedOrBlanket += 1;
      continue;
    }

    const county = normalizeInCountyName(rawCounty);
    const titleLower = rawTitle.toLowerCase();

    let unitKind: DirectoryUnit['kind'] | null = null;
    let officeTitle: string | null = null;
    let requiresPost2026Start = false;

    if (rawUnitType === 'TOWN' || rawUnitType === 'CITY') {
      if (titleLower === 'clerk/treasurer' || titleLower === 'clerk-treasurer') {
        officeTitle = 'Clerk-Treasurer';
      } else if (titleLower === 'clerk') {
        officeTitle = rawUnitType === 'CITY' ? 'City Clerk' : 'Town Clerk';
      } else {
        // Skip appointed `Controller`, staff `Other`, and `Judge` rows.
        skippedNonElectedOrBlanket += 1;
        continue;
      }
      unitKind = rawUnitType === 'TOWN' ? 'town' : 'city';
      const cleanedPlace = cleanGatewayUnitName(rawUnit, unitKind);
      const normalizedPlaceKey = inUnitKey(cleanedPlace);
      if (
        (unitKind === 'town' && IN_2026_CLERK_TOWNS.has(normalizedPlaceKey)) ||
        (unitKind === 'city' && IN_2026_CITIES.has(normalizedPlaceKey))
      ) {
        requiresPost2026Start = true;
      }
    } else if (rawUnitType === 'TOWNSHIP') {
      if (titleLower !== 'trustee') {
        skippedNonElectedOrBlanket += 1;
        continue;
      }
      unitKind = 'township';
      officeTitle = 'Trustee';
      requiresPost2026Start = true;
    } else if (rawUnitType === 'COUNTY') {
      const mapped = COUNTY_OFFICE_TITLES[titleLower];
      if (mapped === undefined) {
        skippedNonElectedOrBlanket += 1;
        continue;
      }
      unitKind = 'county';
      officeTitle = mapped;
      // County row offices (especially sheriff and assessor, plus half of all county row seats)
      // were on the November 2026 ballot: never emit pre-2027 bond rows for county offices.
      requiresPost2026Start = true;
    } else {
      skippedNonElectedOrBlanket += 1;
      continue;
    }

    if (requiresPost2026Start) {
      if (
        (reportYear !== null && reportYear <= 2025) ||
        startDate === null ||
        startDate < POST_2026_BOND_START
      ) {
        skippedPre2027BallotSeat += 1;
        continue;
      }
    }

    const composed = composeBondHolderName(rawFirst, rawLast);
    if (composed === null || BLOCKED_NAME_RE.test(composed)) {
      unread.push(`${county} | ${rawUnit} | ${rawTitle} | ${rawFirst} ${rawLast}`);
      continue;
    }
    const holder = holderName(composed);
    if (
      holder === null ||
      holder.first === null ||
      holder.last === null ||
      hasUnsafeComma(composed, holder)
    ) {
      unread.push(`${county} | ${rawUnit} | ${rawTitle} | ${composed}`);
      continue;
    }

    const unitName = cleanGatewayUnitName(rawUnit, unitKind);
    const unit: DirectoryUnit = {
      state: 'IN',
      name: unitKind === 'county' ? `${county} County` : unitName,
      kind: unitKind,
      county: unitKind === 'county' ? null : `${county} County`,
    };

    // Never store the annual surety bond expiration date as `termEnd`.
    const termStart = startDate !== null && startDate >= POST_2026_BOND_START ? startDate : null;
    const yearLabel = reportYear !== null ? String(reportYear) : 'current';
    const quote = `Indiana Gateway Surety Bonds (${yearLabel}) | ${county} County | ${rawUnit} | ${rawTitle} | ${holder.full}${startDate !== null ? ` (bond start ${startDate})` : ''}`;

    const row = directoryRow({
      directory: IN_GATEWAY_BONDS.key,
      unit,
      officeTitle,
      holder,
      termStart,
      termEnd: null,
      selection: 'elected',
      sourceUrl: opts.sourceUrl,
      quote,
      readOn: opts.readOn,
    });

    const dedupKey = `${county.toLowerCase()}|${unit.name.toLowerCase()}|${unitKind}|${officeTitle.toLowerCase()}`;
    const cmpStart = startDate ?? '';
    const prev = bestByKey.get(dedupKey);
    if (prev === undefined || cmpStart >= prev.startDate) {
      bestByKey.set(dedupKey, { row, startDate: cmpStart });
    }
  }

  const rawRows = [...bestByKey.values()]
    .map((entry) => entry.row)
    .sort((a, b) => {
      const byCounty = byteOrder(a.unit.county ?? '', b.unit.county ?? '');
      if (byCounty !== 0) return byCounty;
      const byUnit = byteOrder(a.unit.name, b.unit.name);
      if (byUnit !== 0) return byUnit;
      return byteOrder(a.officeTitle ?? '', b.officeTitle ?? '');
    });

  const cleaned = cleanRows(rawRows);
  return {
    rows: cleaned.rows,
    reportYear,
    skippedPre2027BallotSeat,
    skippedNonElectedOrBlanket,
    droppedContact: cleaned.droppedContact,
    unread,
  };
}

/** Extracts the SSRS `ExportUrlBase` CSV export URL from a rendered ReportViewer HTML response. */
export function extractGatewayExportCsvUrl(html: string): string | null {
  const match = /"ExportUrlBase":"([^"]+)"/u.exec(html);
  if (match?.[1] === undefined) return null;
  const decoded = match[1].replace(/\\u0026/gu, '&');
  if (!decoded.startsWith('/')) return null;
  return `https://gateway.ifionline.org${decoded}CSV`;
}

export type InGatewayBondsReadOptions = {
  /** Target report years to read (newest first); defaults to current year and prior year. */
  readonly reportYears?: readonly number[];
  /** Injectable CSV fetcher for unit tests; defaults to a browser form export session. */
  readonly fetchCsv?: (
    ctx: RunContext,
    reportYear: number,
  ) => Promise<{ readonly csv: string; readonly url: string } | null>;
};

async function exportYearWithFormSession(
  session: FormSession,
  reportYear: number,
): Promise<{ readonly csv: string; readonly url: string } | null> {
  try {
    const { bytes, finalUrl } = await session.exportAfterForm({
      pageUrl: IN_GATEWAY_BONDS_URL,
      state: 'IN',
      steps: [
        {
          kind: 'fill',
          selector: '#ReportViewer1_ctl04_ctl03_ddValue',
          value: String(reportYear),
        },
        {
          kind: 'click',
          selector: '#ReportViewer1_ctl04_ctl05_ddDropDownButton',
          waitForUrl: null,
        },
        { kind: 'check', selector: '#ReportViewer1_ctl04_ctl05_divDropDown_ctl00' },
        { kind: 'click', selector: '#ReportViewer1_ctl04_ctl00', waitForUrl: null },
      ],
      exportSelector: 'a[title="CSV (comma delimited)"]',
      exportVisibleTimeoutMs: 45_000,
      downloadTimeoutMs: 60_000,
      maxBytes: MAX_BYTES,
    });
    return { csv: Buffer.from(bytes).toString('utf8'), url: finalUrl || IN_GATEWAY_BONDS_URL };
  } catch (error) {
    if (error instanceof FormExportError) return null;
    throw error;
  }
}

/**
 * Fetches and parses the Indiana Gateway Public Official Surety Bonds CSV export.
 * Reads the newest filing year first (for post-2026-election bonds starting on or after
 * 2027-01-01) and merges prior-year odd-cycle small-town Clerk-Treasurers when not yet replaced.
 */
export async function readInGatewayBonds(
  ctx: RunContext,
  opts: InGatewayBondsReadOptions = {},
): Promise<DirectoryRead> {
  const directory = IN_GATEWAY_BONDS.key;
  const todayYear = Number(ctx.today.slice(0, 4));
  const years = opts.reportYears ?? (todayYear >= 2026 ? [todayYear, todayYear - 1] : [todayYear]);

  const csvPayloads: { readonly year: number; readonly csv: string; readonly url: string }[] = [];

  if (opts.fetchCsv !== undefined) {
    for (const year of years) {
      const res = await opts.fetchCsv(ctx, year);
      if (res !== null) csvPayloads.push({ year, csv: res.csv, url: res.url });
    }
  } else {
    const fetcher = ctx.fetcher as Partial<PipelineFetcher>;
    if (
      !ctx.env.PIPELINE_BROWSER ||
      typeof fetcher.robotsFor !== 'function' ||
      typeof fetcher.acquireHostSlot !== 'function' ||
      typeof fetcher.reportChallenge !== 'function'
    ) {
      return { kind: 'deferred', directory };
    }
    const session = await openFormSession(ctx.fetcher as PipelineFetcher, ctx.log);
    try {
      for (const year of years) {
        const res = await exportYearWithFormSession(session, year);
        if (res !== null) csvPayloads.push({ year, csv: res.csv, url: res.url });
      }
    } finally {
      await session.close();
    }
  }

  if (csvPayloads.length === 0) {
    return { kind: 'fetch_error', directory, url: IN_GATEWAY_BONDS_URL };
  }

  // Merge newest filing year first so a newer year's filing always wins over an older year.
  const sortedPayloads = [...csvPayloads].sort((a, b) => b.year - a.year);
  const merged = new Map<string, DirectoryRow>();
  let droppedContact = 0;
  const unreadLines: string[] = [];

  for (const payload of sortedPayloads) {
    const parsed = parseInGatewayBondsCsv(payload.csv, {
      sourceUrl: payload.url,
      readOn: ctx.today,
      reportYear: payload.year,
    });
    if (parsed === null) continue;
    droppedContact += parsed.droppedContact;
    unreadLines.push(...parsed.unread);
    for (const row of parsed.rows) {
      const key = `${(row.unit.county ?? '').toLowerCase()}|${row.unit.name.toLowerCase()}|${row.unit.kind ?? ''}|${(row.officeTitle ?? '').toLowerCase()}`;
      if (!merged.has(key)) {
        merged.set(key, row);
      }
    }
  }

  const rows = [...merged.values()];
  if (rows.length === 0) {
    return { kind: 'format', directory, url: IN_GATEWAY_BONDS_URL };
  }

  return {
    kind: 'ok',
    directory,
    rows,
    counts: countsOf(rows, sortedPayloads.length, droppedContact, unreadLines.length),
    refused: [],
    failed: [],
    unreadLines,
  };
}
