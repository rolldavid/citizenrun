// Washington sitting local elected officials from the Washington State Public Disclosure
// Commission's Financial Affairs Disclosures dataset (`data.wa.gov`, dataset `ehbc-shxw`, already
// vetted Public Domain in `data/sources.yaml` as `wa-pdc-f1`).
//
// Strict incumbent-only and zero-PII safeguards:
// 1. NEVER requests `candidacies`, `json`, `certification_name`, `certification_email`,
//    `certification_phone`, `certification`, or `history` — only `id`, `person_id`, `name`,
//    `receipt_date`, `period_start`, `period_end`, `url`, and `offices`.
// 2. Drops `address`, `city`, `state`, and `postcode` inside `offices` at parse; every output
//    row passes `cleanRows` (`looksPersonal` personal-data guard).
// 3. Restricts to the active annual F-1 reporting window (checks BOTH `receipt_date` AND
//    `period_end`, so late historical filings never masquerade as current incumbents).
// 4. Deduplicates by `person_id` keeping ONLY the latest filing (so an exit filing with
//    `end_date` supersedes an earlier annual filing).
// 5. Excludes past `end_date`, future `start_date`, expired `appointed_until`, and all
//    non-elected/staff/state/judicial offices via an explicit local elected office allowlist.
// 6. Resolves single-seat conflicts conservatively: keeps a newer holder only on an unambiguous
//    term handover (`newer.startDate > older.periodEnd`), otherwise drops conflicting claims.
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  holderName,
  readFailure,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, DirectoryUnitKind } from './types.ts';

export const WA_PDC_F1_DATASET = 'ehbc-shxw';
export const WA_PDC_F1_RESOURCE_URL = `https://data.wa.gov/resource/${WA_PDC_F1_DATASET}.json`;
export const WA_PDC_F1_SOURCE_PAGE = `https://data.wa.gov/d/${WA_PDC_F1_DATASET}`;
export const WA_PDC_PAGE_ROWS = 10_000;

export const WA_PDC_OFFICIALS: DirectorySource = {
  key: 'wa-pdc-officials',
  state: 'WA',
  name: 'Washington PDC Financial Affairs Disclosures (Sitting Local Elected Officials)',
  publisher: 'Washington State Public Disclosure Commission',
  url: WA_PDC_F1_RESOURCE_URL,
  hosts: ['data.wa.gov'],
  form: 'json',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: WA_PDC_F1_SOURCE_PAGE,
    sentence: 'The dataset licence in the portal catalog metadata is Public Domain.',
    readOn: '2026-12-21',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'termStart', 'termEnd', 'asOf'],
  notes:
    'Sitting local elected officeholders only from the WA PDC F-1 offices column within the active annual filing cycle; candidacies, financial schedules, addresses, phones and emails are never requested or retained.',
};

const SELECT_COLUMNS = [
  'id',
  'person_id',
  'name',
  'receipt_date',
  'period_start',
  'period_end',
  'url',
  'offices',
] as const;

const MAX_PAGE_BYTES = 40_000_000;
const MAX_PAGES = 20;
const STATEMENT_HOST = 'my.pdc.wa.gov';

type LocalOfficeSpec = {
  readonly officeTitle: string;
  readonly bodyName: string | null;
  readonly singleSeat: boolean;
  readonly allowedKinds: readonly DirectoryUnitKind[];
};

/**
 * Explicit allowlist of Washington local elected offices in WA PDC F-1 `offices`.
 * Non-elected roles (`PROFESSIONAL STAFF`, `STATE BOARD/COMMISSION MEMBER`, `REGENT/TRUSTEE`,
 * `CHARTER SCHOOL DIRECTOR`, `COLLEGE/UNIVERSITY PRESIDENT`, `COUNTY CHARTER REVIEW COMMISSIONER`,
 * state executive/legislative and judicial entries) are intentionally excluded.
 */
export const WA_LOCAL_ELECTED_OFFICES: Readonly<Record<string, LocalOfficeSpec>> = Object.freeze({
  MAYOR: {
    officeTitle: 'Mayor',
    bodyName: null,
    singleSeat: true,
    allowedKinds: ['city', 'town'],
  },
  'CITY COUNCIL MEMBER': {
    officeTitle: 'City Council Member',
    bodyName: 'City Council',
    singleSeat: false,
    allowedKinds: ['city', 'town'],
  },
  'TOWN COUNCIL MEMBER': {
    officeTitle: 'Town Council Member',
    bodyName: 'Town Council',
    singleSeat: false,
    allowedKinds: ['town', 'city'],
  },
  'COUNTY COMMISSIONER': {
    officeTitle: 'County Commissioner',
    bodyName: 'Board of County Commissioners',
    singleSeat: false,
    allowedKinds: ['county'],
  },
  'COUNTY COUNCIL MEMBER': {
    officeTitle: 'County Council Member',
    bodyName: 'County Council',
    singleSeat: false,
    allowedKinds: ['county'],
  },
  'COUNTY EXECUTIVE': {
    officeTitle: 'County Executive',
    bodyName: null,
    singleSeat: true,
    allowedKinds: ['county'],
  },
  'COUNTY ASSESSOR': {
    officeTitle: 'County Assessor',
    bodyName: null,
    singleSeat: true,
    allowedKinds: ['county'],
  },
  'COUNTY AUDITOR': {
    officeTitle: 'County Auditor',
    bodyName: null,
    singleSeat: true,
    allowedKinds: ['county'],
  },
  'COUNTY CLERK': {
    officeTitle: 'County Clerk',
    bodyName: null,
    singleSeat: true,
    allowedKinds: ['county'],
  },
  'COUNTY CORONER': {
    officeTitle: 'County Coroner',
    bodyName: null,
    singleSeat: true,
    allowedKinds: ['county'],
  },
  'COUNTY PROSECUTOR': {
    officeTitle: 'County Prosecutor',
    bodyName: null,
    singleSeat: true,
    allowedKinds: ['county'],
  },
  'COUNTY SHERIFF': {
    officeTitle: 'County Sheriff',
    bodyName: null,
    singleSeat: true,
    allowedKinds: ['county'],
  },
  'COUNTY TREASURER': {
    officeTitle: 'County Treasurer',
    bodyName: null,
    singleSeat: true,
    allowedKinds: ['county'],
  },
  'SCHOOL DIRECTOR': {
    officeTitle: 'School Director',
    bodyName: 'School Board',
    singleSeat: false,
    allowedKinds: ['school_district'],
  },
  'FIRE COMMISSIONER': {
    officeTitle: 'Fire Commissioner',
    bodyName: 'Board of Fire Commissioners',
    singleSeat: false,
    allowedKinds: ['special_district'],
  },
  'PORT COMMISSIONER': {
    officeTitle: 'Port Commissioner',
    bodyName: 'Port Commission',
    singleSeat: false,
    allowedKinds: ['special_district'],
  },
  'PUBLIC UTILITY COMMISSIONER': {
    officeTitle: 'Public Utility Commissioner',
    bodyName: 'Board of Commissioners',
    singleSeat: false,
    allowedKinds: ['special_district'],
  },
  'HOSPITAL COMMISSIONER': {
    officeTitle: 'Hospital Commissioner',
    bodyName: 'Board of Commissioners',
    singleSeat: false,
    allowedKinds: ['special_district'],
  },
  'WATER & SEWER COMMISSIONER': {
    officeTitle: 'Water & Sewer Commissioner',
    bodyName: 'Board of Commissioners',
    singleSeat: false,
    allowedKinds: ['special_district'],
  },
  'PARK & RECREATION COMMISSIONER': {
    officeTitle: 'Park & Recreation Commissioner',
    bodyName: 'Board of Commissioners',
    singleSeat: false,
    allowedKinds: ['special_district'],
  },
  'CEMETERY COMMISSIONER': {
    officeTitle: 'Cemetery Commissioner',
    bodyName: 'Board of Commissioners',
    singleSeat: false,
    allowedKinds: ['special_district'],
  },
  'LIBRARY TRUSTEE': {
    officeTitle: 'Library Trustee',
    bodyName: 'Board of Trustees',
    singleSeat: false,
    allowedKinds: ['special_district'],
  },
});

const UrlFieldSchema = z.union([z.string(), z.object({ url: z.string() })]).nullish();

const F1RowSchema = z.object({
  id: z.string().regex(/^\d{1,20}$/u),
  person_id: z.string().optional(),
  name: z.string().optional(),
  receipt_date: z.string().optional(),
  period_start: z.string().optional(),
  period_end: z.string().optional(),
  url: UrlFieldSchema,
  offices: z.string().optional(),
});

// Only non-PII office fields are parsed; `address`, `city`, `state`, `postcode` are ignored.
const OfficeEntrySchema = z.object({
  office: z.string().optional(),
  jurisdiction: z.string().optional(),
  position: z.string().optional(),
  start_date: z.string().optional(),
  end_date: z.string().optional(),
  appointed_until: z.string().optional(),
});

/** Valid ISO calendar date (`YYYY-MM-DD`) from a Socrata floating timestamp or date string; null otherwise. */
export function parseIsoDate(value: string | undefined): string | null {
  const text = (value ?? '').trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:T|$)/u.exec(text);
  if (match === null) return null;
  const iso = `${match[1] ?? ''}-${match[2] ?? ''}-${match[3] ?? ''}`;
  if (iso < '1900-01-01' || iso > '2100-12-31') return null;
  const parsed = new Date(`${iso}T00:00:00.000Z`);
  return Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== iso ? null : iso;
}

/**
 * The active annual F-1 filing window for `today`. Washington annual F-1 reports are due April 15
 * covering the prior calendar year (RCW 42.17A.700):
 * - On or after April 16 of year Y: require `receipt_date >= Y-01-01` and `period_end >= (Y-1)-12-31`.
 * - Before April 16 of year Y: require `receipt_date >= (Y-1)-01-01` and `period_end >= (Y-2)-12-31`.
 */
export function waPdcFilingWindow(today: string): {
  readonly minReceiptDate: string;
  readonly minPeriodEnd: string;
} {
  const year = Number(today.slice(0, 4));
  const afterDeadline = today.slice(5, 10) >= '04-16';
  const receiptYear = afterDeadline ? year : year - 1;
  const periodYear = afterDeadline ? year - 1 : year - 2;
  return {
    minReceiptDate: `${String(receiptYear)}-01-01`,
    minPeriodEnd: `${String(periodYear)}-12-31`,
  };
}

/** Builds a SoQL page URL for sitting F-1 filings, selecting only non-PII public fields. */
export function waPdcOfficialsUrl(today: string, offset: number): string {
  const { minReceiptDate, minPeriodEnd } = waPdcFilingWindow(today);
  const where = `offices != '[]' AND receipt_date >= '${minReceiptDate}T00:00:00.000' AND period_end >= '${minPeriodEnd}T00:00:00.000'`;
  const params = [
    `$select=${encodeURIComponent(SELECT_COLUMNS.join(','))}`,
    `$where=${encodeURIComponent(where)}`,
    `$order=${encodeURIComponent(':id')}`,
    `$limit=${String(WA_PDC_PAGE_ROWS)}`,
    `$offset=${String(offset)}`,
  ];
  return `${WA_PDC_F1_RESOURCE_URL}?${params.join('&')}`;
}

function statementUrlOf(field: z.infer<typeof UrlFieldSchema>): string {
  const raw = typeof field === 'string' ? field : field?.url;
  if (raw === undefined) return WA_PDC_F1_SOURCE_PAGE;
  try {
    const parsed = new URL(raw.trim());
    return parsed.protocol === 'https:' && parsed.hostname.toLowerCase() === STATEMENT_HOST
      ? parsed.href
      : WA_PDC_F1_SOURCE_PAGE;
  } catch {
    return WA_PDC_F1_SOURCE_PAGE;
  }
}

function titleCasePlace(raw: string): string {
  return raw
    .toLowerCase()
    .split(/\s+/u)
    .map((word, idx) => {
      const upper = word.toUpperCase();
      if (idx > 0 && (upper === 'OF' || upper === 'AND' || upper === 'THE' || upper === 'FOR')) {
        return word;
      }
      if (upper === 'SD' || upper === 'PUD') return upper;
      return word.replace(/(?:^|[-/'])([a-z])/gu, (m) => m.toUpperCase());
    })
    .join(' ');
}

/** Parses a WA PDC `jurisdiction` string into a normalized `(name, kind)` pair, stripping multi-county `*`. */
export function parseWaJurisdiction(
  raw: string,
  allowedKinds: readonly DirectoryUnitKind[],
): { readonly name: string; readonly kind: DirectoryUnitKind } | null {
  const cleaned = words(raw)
    .replace(/\s*\*+$/u, '')
    .trim();
  if (cleaned === '') return null;

  const cityMatch = /^CITY\s+OF\s+(.+)$/iu.exec(cleaned);
  if (cityMatch !== null && allowedKinds.includes('city')) {
    return { name: titleCasePlace(cityMatch[1] ?? ''), kind: 'city' };
  }
  const townMatch = /^TOWN\s+OF\s+(.+)$/iu.exec(cleaned);
  if (townMatch !== null && allowedKinds.includes('town')) {
    return { name: titleCasePlace(townMatch[1] ?? ''), kind: 'town' };
  }
  const countyMatch = /^(.+?)\s+(?:COUNTY|CO\.?)$/iu.exec(cleaned);
  if (countyMatch !== null && allowedKinds.includes('county')) {
    const countyName = words(countyMatch[1] ?? '');
    if (countyName !== '' && !/\b(?:HOSP|FIRE|WATER|SEWER|PORT|PARK|PUD|SD)\b/iu.test(countyName)) {
      return { name: titleCasePlace(countyName), kind: 'county' };
    }
  }
  if (
    allowedKinds.includes('school_district') &&
    /\b(?:SD|SCHOOL\s+DIST|PUBLIC\s+SCHOOLS?|SCHOOLS?)\b/iu.test(cleaned)
  ) {
    return { name: titleCasePlace(cleaned), kind: 'school_district' };
  }
  if (allowedKinds.includes('special_district')) {
    return { name: titleCasePlace(cleaned), kind: 'special_district' };
  }
  return null;
}

const WA_COUNTY_ROW_TITLES: Readonly<Record<string, string>> = Object.freeze({
  'County Assessor': 'Assessor',
  'County Assessor-Treasurer': 'Assessor-Treasurer',
  'County Auditor': 'Auditor',
  'County Clerk': 'Clerk',
  'County Coroner': 'Coroner',
  'County Prosecutor': 'Prosecuting Attorney',
  'County Sheriff': 'Sheriff',
  'County Treasurer': 'Treasurer',
});

/** Maps a Washington PDC county row-officer entry to its canonical county office title. */
export function waPdcRowOfficeTitle(unitName: string, officeTitle: string): string | null {
  const suffix = WA_COUNTY_ROW_TITLES[officeTitle];
  if (suffix === undefined) return null;
  const trimmed = words(unitName);
  if (trimmed === '') return null;
  const county = /\s+County$/iu.test(trimmed) ? trimmed : `${trimmed} County`;
  return `${county} ${suffix}`;
}

const SEAT_KIND_MAP: Readonly<Record<string, string>> = Object.freeze({
  position: 'Position',
  pos: 'Position',
  district: 'District',
  dist: 'District',
  subdistrict: 'District',
  'sub-district': 'District',
  ward: 'Ward',
  seat: 'Seat',
  place: 'Place',
  division: 'Division',
  zone: 'Zone',
  post: 'Post',
});

const SEAT_PATTERN =
  /\b(Position|Pos\.?|Sub-?District|District|Dist\.?|Ward|Seat|Place|Division|Zone|Post)\s*(?:No\.?\s*|Number\s*|#\s*)?(\d{1,3}[A-Z]?|[A-Z])\b/iu;
const ROLE_NUMBER_SEAT =
  /^(?:(?:City|Town|County|Fire|Port|Hospital|Water|Sewer|Park|Cemetery|School|Public\s+Utility)\s+){0,2}(?:Commissioner|Council\s*Member|Councilmember|Director|Supervisor|Trustee)\s*(?:No\.?\s*|#\s*)?0*([1-9]\d{0,2}[A-Z]?)$/iu;
const BARE_NUMBER_SEAT = /^0*([1-9]\d{0,1})$/u;

/** Extracts a concise seat label (`Position 4`, `District 2`, `At Large`) from a WA PDC `position` string. */
export function parseWaSeat(raw: string | undefined): string | null {
  const text = words(raw ?? '');
  if (text === '') return null;
  const match = SEAT_PATTERN.exec(text);
  if (match !== null) {
    const rawKind = (match[1] ?? '').toLowerCase().replace(/\.$/u, '');
    const normalizedLabel = SEAT_KIND_MAP[rawKind];
    const rawId = (match[2] ?? '').toUpperCase();
    const id = /^\d+[A-Z]?$/u.test(rawId) ? rawId.replace(/^0+(?=\d)/u, '') : rawId;
    if (normalizedLabel !== undefined && id !== '' && id !== '0') {
      return `${normalizedLabel} ${id}`;
    }
  }
  if (/\bat[-\s]?large\b/iu.test(text)) return 'At Large';
  const roleNum = ROLE_NUMBER_SEAT.exec(text);
  if (roleNum?.[1] !== undefined) {
    return `Position ${roleNum[1].toUpperCase()}`;
  }
  const bareNum = BARE_NUMBER_SEAT.exec(text);
  if (bareNum?.[1] !== undefined) {
    return `Position ${bareNum[1]}`;
  }
  return null;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

type CandidateClaim = {
  readonly personId: string;
  readonly singleSeatKey: string | null;
  readonly startDate: string | null;
  readonly filingPeriodEnd: string;
  readonly row: DirectoryRow;
};

type LatestFiling = {
  readonly id: string;
  readonly personId: string;
  readonly name: string;
  readonly receiptDate: string;
  readonly periodEnd: string;
  readonly sourceUrl: string;
  readonly officesJson: string;
};

function compareFilingsDesc(a: LatestFiling, b: LatestFiling): number {
  return (
    byteOrder(b.periodEnd, a.periodEnd) ||
    byteOrder(b.receiptDate, a.receiptDate) ||
    b.id.length - a.id.length ||
    byteOrder(b.id, a.id)
  );
}

/**
 * Parses WA PDC F-1 JSON rows into verified sitting local elected official `DirectoryRow` entries.
 * Returns `null` when the payload is not an array or fails schema validation.
 */
export function parseWaPdcOfficials(
  json: unknown,
  source: { readonly readOn: string },
): {
  readonly rows: readonly DirectoryRow[];
  readonly unread: readonly string[];
  readonly droppedConflicts: number;
} | null {
  if (!Array.isArray(json)) return null;
  const { minReceiptDate, minPeriodEnd } = waPdcFilingWindow(source.readOn);
  const latestByPerson = new Map<string, LatestFiling>();
  const unread: string[] = [];

  for (const item of json) {
    const parsed = F1RowSchema.safeParse(item);
    if (!parsed.success) return null;
    const raw = parsed.data;
    const personId = words(raw.person_id ?? '');
    const name = words(raw.name ?? '');
    const receiptDate = parseIsoDate(raw.receipt_date);
    const periodEnd = parseIsoDate(raw.period_end);
    const officesJson = raw.offices ?? '';
    if (
      personId === '' ||
      name === '' ||
      receiptDate === null ||
      periodEnd === null ||
      officesJson.trim() === '' ||
      officesJson.trim() === '[]'
    ) {
      continue;
    }
    // Enforce active annual filing window on BOTH receipt_date and period_end.
    if (receiptDate < minReceiptDate || periodEnd < minPeriodEnd || receiptDate > source.readOn) {
      continue;
    }
    const filing: LatestFiling = {
      id: raw.id,
      personId,
      name,
      receiptDate,
      periodEnd,
      sourceUrl: statementUrlOf(raw.url),
      officesJson,
    };
    const existing = latestByPerson.get(personId);
    if (existing === undefined || compareFilingsDesc(filing, existing) < 0) {
      latestByPerson.set(personId, filing);
    }
  }

  const claims: CandidateClaim[] = [];
  const seenPersonOffice = new Set<string>();

  for (const filing of latestByPerson.values()) {
    const holder = holderName(filing.name);
    if (holder === null) {
      unread.push(`unparsed_name:filing:${filing.id}`);
      continue;
    }
    let rawOffices: unknown;
    try {
      rawOffices = JSON.parse(filing.officesJson);
    } catch {
      unread.push(`invalid_offices_json:filing:${filing.id}`);
      continue;
    }
    if (!Array.isArray(rawOffices)) {
      unread.push(`non_array_offices:filing:${filing.id}`);
      continue;
    }
    for (const entry of rawOffices) {
      const parsedEntry = OfficeEntrySchema.safeParse(entry);
      if (!parsedEntry.success) continue;
      const officeData = parsedEntry.data;
      const rawOffice = words(officeData.office ?? '').toUpperCase();
      const spec = WA_LOCAL_ELECTED_OFFICES[rawOffice];
      if (spec === undefined) continue;

      // Strict sitting-incumbent date checks.
      const rawEnd = words(officeData.end_date ?? '');
      const endDate = rawEnd === '' ? null : parseIsoDate(rawEnd);
      if (rawEnd !== '' && (endDate === null || endDate < source.readOn)) continue;

      const rawStart = words(officeData.start_date ?? '');
      const startDate = rawStart === '' ? null : parseIsoDate(rawStart);
      if (rawStart !== '' && (startDate === null || startDate > source.readOn)) continue;

      const rawAppointed = words(officeData.appointed_until ?? '');
      const appointedUntil = rawAppointed === '' ? null : parseIsoDate(rawAppointed);
      if (
        appointedUntil !== null &&
        appointedUntil > filing.periodEnd &&
        appointedUntil < source.readOn
      ) {
        continue;
      }

      const unit = parseWaJurisdiction(officeData.jurisdiction ?? '', spec.allowedKinds);
      if (unit === null) continue;
      const seat = parseWaSeat(officeData.position);
      const dedupeKey = `${filing.personId}|${unit.kind}|${unit.name.toLowerCase()}|${spec.officeTitle}|${seat ?? ''}`;
      if (seenPersonOffice.has(dedupeKey)) continue;
      seenPersonOffice.add(dedupeKey);

      const singleSeatKey =
        spec.singleSeat || seat !== null
          ? `${unit.kind}|${unit.name.toLowerCase()}|${spec.officeTitle.toLowerCase()}|${(seat ?? '').toLowerCase()}`
          : null;
      const quoteParts = [
        `F-1 #${filing.id}`,
        spec.officeTitle,
        unit.name,
        ...(seat === null ? [] : [seat]),
        holder.full,
        `period_end ${filing.periodEnd}`,
      ];
      const row = directoryRow({
        directory: WA_PDC_OFFICIALS.key,
        unit: { state: 'WA', name: unit.name, kind: unit.kind, county: null },
        officeTitle: spec.officeTitle,
        bodyName: spec.bodyName,
        seat,
        holder,
        termStart: startDate,
        termEnd: endDate,
        sourceUrl: filing.sourceUrl,
        quote: words(quoteParts.join(' | ')),
        readOn: source.readOn,
        asOf: filing.receiptDate,
      });
      claims.push({
        personId: filing.personId,
        singleSeatKey,
        startDate,
        filingPeriodEnd: filing.periodEnd,
        row,
      });
    }
  }

  // Resolve single-seat conflicts conservatively: never emit two different people for one seat.
  const bySingleSeat = new Map<string, CandidateClaim[]>();
  const kept: DirectoryRow[] = [];
  let droppedConflicts = 0;

  for (const claim of claims) {
    if (claim.singleSeatKey === null) {
      kept.push(claim.row);
      continue;
    }
    const list = bySingleSeat.get(claim.singleSeatKey) ?? [];
    list.push(claim);
    bySingleSeat.set(claim.singleSeatKey, list);
  }

  for (const group of bySingleSeat.values()) {
    if (group.length === 1) {
      const [only] = group;
      if (only !== undefined) kept.push(only.row);
      continue;
    }
    // Check for an unambiguous handover: one claimant started strictly after every other
    // claimant's filing period ended.
    const sorted = [...group].sort((a, b) => byteOrder(b.startDate ?? '', a.startDate ?? ''));
    const [newest, ...others] = sorted;
    if (
      newest !== undefined &&
      newest.startDate !== null &&
      others.every((other) => other.filingPeriodEnd < (newest.startDate ?? ''))
    ) {
      kept.push(newest.row);
      droppedConflicts += others.length;
    } else {
      // Ambiguous conflict: withhold every claim on this seat.
      droppedConflicts += group.length;
    }
  }

  kept.sort(
    (a, b) =>
      byteOrder(a.unit.name, b.unit.name) ||
      byteOrder(a.officeTitle ?? '', b.officeTitle ?? '') ||
      byteOrder(a.seat ?? '', b.seat ?? '') ||
      byteOrder(a.holder?.full ?? '', b.holder?.full ?? ''),
  );
  return { rows: kept, unread, droppedConflicts };
}

/** Reads Washington PDC F-1 sitting local elected officials through the fetcher. */
export async function readWaPdcOfficials(ctx: RunContext): Promise<DirectoryRead> {
  const key = WA_PDC_OFFICIALS.key;
  const allRaw: unknown[] = [];
  let documents = 0;
  for (let pageIndex = 0; pageIndex < MAX_PAGES; pageIndex += 1) {
    const url = waPdcOfficialsUrl(ctx.today, pageIndex * WA_PDC_PAGE_ROWS);
    const page = await fetchBody(ctx, url, {
      class: 'api',
      maxBytes: MAX_PAGE_BYTES,
      state: 'WA',
    });
    if (page.kind !== 'ok') {
      return readFailure(key, page);
    }
    documents += 1;
    let decoded: unknown;
    try {
      decoded = JSON.parse(Buffer.from(page.bytes).toString('utf8'));
    } catch {
      return { kind: 'format', directory: key, url: page.finalUrl };
    }
    if (!Array.isArray(decoded)) {
      return { kind: 'format', directory: key, url: page.finalUrl };
    }
    allRaw.push(...(decoded as unknown[]));
    if (decoded.length < WA_PDC_PAGE_ROWS) break;
  }
  const parsed = parseWaPdcOfficials(allRaw, { readOn: ctx.today });
  if (parsed === null) {
    return { kind: 'format', directory: key, url: WA_PDC_F1_RESOURCE_URL };
  }
  if (parsed.rows.length === 0) {
    return { kind: 'not_found', directory: key, url: WA_PDC_F1_RESOURCE_URL };
  }
  const clean = cleanRows(parsed.rows);
  return {
    kind: 'ok',
    directory: key,
    rows: clean.rows,
    counts: countsOf(
      clean.rows,
      documents,
      clean.droppedContact,
      parsed.unread.length + parsed.droppedConflicts,
    ),
    refused: [],
    failed: [],
    unreadLines: [...parsed.unread],
  };
}
