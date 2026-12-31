// New Jersey School Boards Association (NJSBA) November 2026 unopposed school board candidate
// workbook reader.
//
// Reads the 21 county candidate sheets from NJSBA's public Excel workbook
// (`https://www.njsba.org/wp-content/uploads/2026/10/Nov.-2026-Candidate-Stats-county.xlsx`).
// Groups rows into contests by `(county, district, town, term)`. Whenever a contest has no more
// candidates than open seats, emits each candidate as elected without an opponent (marked
// association/unofficial until official county returns or board pages agree) and explicitly records
// any remaining empty seats as `nobody_filed` (never silently dropped or mislabeled as vacant).
//
// Drops all email, phone, and mailing-address columns strictly while streaming rows in memory so
// no contact detail is ever retained, returned, or logged.
import { Readable } from 'node:stream';
import { nameKey } from '@citizenrun/shared';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { readXlsxSheets } from '../../lib/xlsx.ts';
import type { XlsxValue } from '../../lib/xlsx.ts';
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

export const SOURCE_IDS = ['nj-njsba-unopposed'] as const;

export const NJ_NJSBA_WORKBOOK_URL =
  'https://www.njsba.org/wp-content/uploads/2026/10/Nov.-2026-Candidate-Stats-county.xlsx';

export const NJ_NJSBA_UNOPPOSED: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'NJ',
  name: 'New Jersey School Boards Association November 2026 Candidate Statistics Workbook',
  publisher: 'New Jersey School Boards Association',
  url: NJ_NJSBA_WORKBOOK_URL,
  hosts: ['www.njsba.org'],
  form: 'xlsx',
  cadence: 'on_publication',
  terms: {
    decision: 'allow',
    url: 'https://www.njsba.org/about/contact-us/',
    sentence:
      'Public NJSBA election candidate statistics workbook posted without login; email and contact columns are discarded in memory on read and only unopposed school board contests are retained as unofficial association records.',
    readOn: '2026-12-30',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'termYears', 'selection', 'asOf'],
  notes:
    'Reads the 21 New Jersey county candidate sheets, drops email/contact columns on read, emits unopposed winners as unofficial association records, and records unfilled chairs as nobody_filed.',
};

/** The 21 New Jersey counties represented in the NJSBA workbook. */
export const NJ_COUNTIES: readonly string[] = Object.freeze([
  'Atlantic',
  'Bergen',
  'Burlington',
  'Camden',
  'Cape May',
  'Cumberland',
  'Essex',
  'Gloucester',
  'Hudson',
  'Hunterdon',
  'Mercer',
  'Middlesex',
  'Monmouth',
  'Morris',
  'Ocean',
  'Passaic',
  'Salem',
  'Somerset',
  'Sussex',
  'Union',
  'Warren',
]);

const NJ_COUNTY_LOOKUP: ReadonlyMap<string, string> = new Map(
  NJ_COUNTIES.map((county) => [county.toLowerCase().replace(/[^a-z]+/gu, ''), county]),
);

const BLOCKED_NAME_RE =
  /\b(?:vacant|vacancy|unknown|unfilled|none|no\s+candidate|nobody\s+filed|write[- ]?in|tbd|pending|open\s+seat)\b/iu;

const NON_ELECTED_DISTRICT_RE =
  /\b(?:charter|vocational|vo-?tech|special\s+services|educational\s+services|jointure|county\s+college)\b/iu;

const CONTACT_HEADER_RE =
  /\b(?:e-?mail|mail(?:ing)?|address|street|city|state|zip|postal|phone|tel(?:ephone)?|cell|mobile|fax|contact)\b/iu;

const IsoDateSchema = z.iso.date();
const MAX_WORKBOOK_BYTES = 16_000_000;

export type NjUnopposedEmptySeat = {
  readonly county: string;
  readonly district: string;
  readonly normalizedDistrict: string;
  readonly town: string | null;
  readonly term: string;
  readonly seats: number;
  readonly filed: number;
  readonly unfilled: number;
  readonly status: 'nobody_filed';
};

export type NjNjsbaWorkbookParseResult = {
  readonly rows: readonly DirectoryRow[];
  readonly nobodyFiled: readonly NjUnopposedEmptySeat[];
  readonly contestedSkipped: number;
  readonly droppedContactColumns: number;
  readonly droppedContactRows: number;
  readonly countiesRead: number;
  readonly contestsTotal: number;
  readonly unopposedContests: number;
  readonly unreadLines: readonly string[];
};

export type NjBoardAgreementSummary = {
  readonly compared: number;
  readonly agreed: number;
  readonly agreementRate: number;
};

type CandidateColumnMap = {
  readonly district: number;
  readonly town: number | null;
  readonly term: number | null;
  readonly seats: number | null;
  readonly fullName: number | null;
  readonly firstName: number | null;
  readonly middleName: number | null;
  readonly lastName: number | null;
  readonly suffix: number | null;
  readonly incumbent: number | null;
  readonly droppedContactCols: number;
};

type ParsedContestCandidate = {
  readonly name: string;
  readonly incumbent: boolean;
};

type ContestBucket = {
  readonly county: string;
  readonly rawDistrict: string;
  readonly normalizedDistrict: string;
  readonly town: string | null;
  readonly termLabel: string;
  readonly termYears: number | null;
  seats: number;
  readonly candidates: ParsedContestCandidate[];
};

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function cellString(value: XlsxValue | undefined): string {
  if (value === null || value === undefined || typeof value === 'boolean') return '';
  return words(String(value));
}

/** Resolves a worksheet title (e.g. `Atlantic`, `Cape May Candidates`, `Morris - 2026`) to its NJ county name. */
export function resolveNjCountyFromSheet(sheetName: string): string | null {
  const cleaned = words(sheetName)
    .replace(/\b(?:county|candidates?|stats?|summary|sheet|tab|nov(?:ember)?|20\d{2})\b/giu, ' ')
    .replace(/[^A-Za-z]+/gu, '')
    .toLowerCase();
  if (cleaned === '') return null;
  const exact = NJ_COUNTY_LOOKUP.get(cleaned);
  if (exact !== undefined) return exact;
  for (const [key, county] of NJ_COUNTY_LOOKUP) {
    if (cleaned.startsWith(key)) return county;
  }
  return null;
}

/**
 * Normalizes a New Jersey school district label from NJSBA sheets to match standard Census /
 * NJ DOE board names (`Twp.` -> `Township`, `Boro` -> `Borough`, `Reg.` -> `Regional`,
 * `Cons.` -> `Consolidated`, directional prefixes, and `School District` suffix cleanup).
 */
export function normalizeNjSchoolDistrictName(raw: string): string {
  let text = words(raw)
    .replace(/^[A-Za-z ]+?\s+County\s*[-:]\s*/iu, '')
    .replace(/\s*\([^)]*\)\s*/gu, ' ')
    .replace(/\bBd\.?\s+of\s+Ed(?:uc(?:ation)?)?\.?(?!\w)/giu, '')
    .replace(/\bBoard\s+of\s+Education\b/giu, '')
    .replace(/\bBOE\b/giu, '')
    .replace(/\bTwp\.?(?!\w)/giu, 'Township')
    .replace(/\bBoro\.?(?!\w)/giu, 'Borough')
    .replace(/\bReg\.?(?!\w)/giu, 'Regional')
    .replace(/\bCons\.?(?!\w)/giu, 'Consolidated')
    .replace(/\bElem\.?(?!\w)/giu, 'Elementary')
    .replace(/\bH\.?\s*S\.?(?!\w)/giu, 'High School')
    .replace(/\bPub\.?\s*Sch(?:ools?)?\.?(?!\w)/giu, 'Public Schools')
    .replace(/\bP\.?S\.?D\.?(?!\w)/giu, 'School District')
    .replace(/\bSch\.?\s*Dist\.?(?!\w)/giu, 'School District')
    .replace(/\bS\.?D\.?(?!\w)/giu, 'School District')
    .replace(/\bSt\.?\s+/giu, 'Saint ')
    .replace(/\bMt\.?\s+/giu, 'Mount ')
    .replace(/\bFt\.?\s+/giu, 'Fort ')
    .replace(/^N\.?\s+/iu, 'North ')
    .replace(/^S\.?\s+/iu, 'South ')
    .replace(/^E\.?\s+/iu, 'East ')
    .replace(/^W\.?\s+/iu, 'West ')
    .replace(/\s*\/\s*/gu, '-')
    .replace(/\s+/gu, ' ')
    .trim();

  text = text.replace(/\s+(?:Public\s+Schools?|Schools?)$/iu, '').trim();
  if (text === '') return '';
  if (/\bSchool\s+District$/iu.test(text)) return text;
  if (/\bRegional(?:\s+High\s+School)?$/iu.test(text)) return `${text} District`;
  return `${text} School District`;
}

function canonicalDistrictMatchKey(name: string): string {
  return normalizeNjSchoolDistrictName(name)
    .toLowerCase()
    .replace(
      /\b(?:school|public|high|elementary|district|regional|consolidated|borough|township|city|town|village)\b/gu,
      ' ',
    )
    .replace(/[^a-z0-9]+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
}

function detectCandidateColumns(row: readonly XlsxValue[]): CandidateColumnMap | null {
  let district: number | null = null;
  let town: number | null = null;
  let term: number | null = null;
  let seats: number | null = null;
  let fullName: number | null = null;
  let firstName: number | null = null;
  let middleName: number | null = null;
  let lastName: number | null = null;
  let suffix: number | null = null;
  let incumbent: number | null = null;
  let droppedContactCols = 0;

  for (let i = 0; i < row.length; i += 1) {
    const header = cellString(row[i]).toLowerCase();
    if (header === '') continue;
    // Immediately identify and drop any email/address/phone columns before reading row values.
    if (CONTACT_HEADER_RE.test(header)) {
      droppedContactCols += 1;
      continue;
    }
    if (district === null && /\b(?:school\s+district|district|board|boe)\b/u.test(header)) {
      district = i;
    } else if (
      town === null &&
      /\b(?:town|municipality|muni|sending|constituent|borough|township|ward|locality)\b/u.test(
        header,
      )
    ) {
      town = i;
    } else if (term === null && /\b(?:term|length|unexpired|full\s+term)\b/u.test(header)) {
      term = i;
    } else if (
      seats === null &&
      /\b(?:seats?|openings?|positions?|vacancies|number\s+of\s+seats|to\s+be\s+elected|vote\s+for)\b/u.test(
        header,
      )
    ) {
      seats = i;
    } else if (firstName === null && /\bfirst\s*(?:name)?\b/u.test(header)) {
      firstName = i;
    } else if (middleName === null && /\bmiddle\s*(?:name|initial)?\b/u.test(header)) {
      middleName = i;
    } else if (lastName === null && /\blast\s*(?:name)?\b/u.test(header)) {
      lastName = i;
    } else if (suffix === null && /\bsuffix\b/u.test(header)) {
      suffix = i;
    } else if (
      fullName === null &&
      /\b(?:candidate(?:\s+name)?|name|filer|nominee)\b/u.test(header)
    ) {
      fullName = i;
    } else if (incumbent === null && /\b(?:incumbent|inc\.?|status|sitting)\b/u.test(header)) {
      incumbent = i;
    }
  }

  const hasName = fullName !== null || (firstName !== null && lastName !== null);
  if (district === null || !hasName) return null;

  return {
    district,
    town,
    term,
    seats,
    fullName,
    firstName,
    middleName,
    lastName,
    suffix,
    incumbent,
    droppedContactCols,
  };
}

function parseSeatCount(rawSeats: string, rawTerm: string): number {
  const direct = /^\s*(\d{1,2})\s*$/u.exec(rawSeats);
  if (direct?.[1] !== undefined) {
    const n = Number(direct[1]);
    if (n >= 1 && n <= 9) return n;
  }
  const fromText = /\b(?:(\d)\s*(?:seats?|openings?|positions?)|vote\s+for\s+(\d))\b/iu.exec(
    `${rawSeats} ${rawTerm}`,
  );
  const matched = fromText?.[1] ?? fromText?.[2];
  if (matched !== undefined) {
    const n = Number(matched);
    if (n >= 1 && n <= 9) return n;
  }
  return 1;
}

function parseTermYears(rawTerm: string): number | null {
  const m = /\b([123])[- ]?(?:year|yr)\b/iu.exec(rawTerm);
  if (m?.[1] !== undefined) return Number(m[1]);
  if (/\bfull\s+term\b/iu.test(rawTerm)) return 3;
  return null;
}

function normalizeTermLabel(rawTerm: string): string {
  const cleaned = words(rawTerm);
  if (cleaned === '') return 'Full Term (3-Year)';
  return cleaned;
}

function readCandidateName(row: readonly XlsxValue[], cols: CandidateColumnMap): string {
  if (cols.fullName !== null) {
    const direct = cellString(row[cols.fullName]);
    if (direct !== '') {
      const comma = /^([^,]+),\s*([^,]+)$/u.exec(direct);
      if (comma !== null && !/^(?:Jr\.?|Sr\.?|II|III|IV|V|VI)$/iu.test(comma[2] ?? '')) {
        return words(`${comma[2] ?? ''} ${comma[1] ?? ''}`);
      }
      return direct;
    }
  }
  const parts = [
    cols.firstName !== null ? cellString(row[cols.firstName]) : '',
    cols.middleName !== null ? cellString(row[cols.middleName]) : '',
    cols.lastName !== null ? cellString(row[cols.lastName]) : '',
    cols.suffix !== null ? cellString(row[cols.suffix]) : '',
  ].filter((part) => part !== '');
  return words(parts.join(' '));
}

function isSummarySheet(sheetName: string): boolean {
  return /\b(?:summary|totals?|overview|statewide|chart|stats?\s+only)\b/iu.test(sheetName);
}

/**
 * Parses the NJSBA November 2026 candidate workbook bytes strictly in memory.
 * Drops all email/address/phone columns on read, groups contests by `(county, district, town, term)`,
 * marks contests with `candidates <= seats` as elected without an opponent (unofficial association
 * record), and explicitly tracks unfilled chairs as `nobody_filed`.
 */
export async function parseNjNjsbaWorkbook(
  bytes: Uint8Array,
  opts: {
    readonly sourceUrl?: string;
    readonly readOn: string;
    readonly asOf?: string;
  },
): Promise<NjNjsbaWorkbookParseResult> {
  if (!IsoDateSchema.safeParse(opts.readOn).success) {
    return {
      rows: [],
      nobodyFiled: [],
      contestedSkipped: 0,
      droppedContactColumns: 0,
      droppedContactRows: 0,
      countiesRead: 0,
      contestsTotal: 0,
      unopposedContests: 0,
      unreadLines: [],
    };
  }
  const sourceUrl = opts.sourceUrl ?? NJ_NJSBA_WORKBOOK_URL;
  const asOf = opts.asOf ?? '2026-10-01';

  const sheetColumns = new Map<string, CandidateColumnMap | null>();
  const contests = new Map<string, ContestBucket>();
  const countiesSeen = new Set<string>();
  const unreadLines: string[] = [];
  let droppedContactColumns = 0;

  const stream = Readable.from([Buffer.from(bytes)]);
  for await (const { sheet, rowNumber, values } of readXlsxSheets(stream, {})) {
    if (isSummarySheet(sheet)) continue;
    const county = resolveNjCountyFromSheet(sheet);
    if (county === null) continue;

    let cols = sheetColumns.get(sheet);
    if (cols === undefined) {
      if (rowNumber > 15) continue;
      const detected = detectCandidateColumns(values);
      if (detected !== null) {
        cols = detected;
        sheetColumns.set(sheet, detected);
        droppedContactColumns += detected.droppedContactCols;
        countiesSeen.add(county);
      }
      continue;
    }
    if (cols === null) continue;

    const rawDistrict = cellString(values[cols.district]);
    if (rawDistrict === '' || /^total\b/iu.test(rawDistrict)) continue;
    if (NON_ELECTED_DISTRICT_RE.test(rawDistrict)) continue;

    const normalizedDistrict = normalizeNjSchoolDistrictName(rawDistrict);
    if (normalizedDistrict === '') continue;

    const rawTown = cols.town !== null ? cellString(values[cols.town]) : '';
    const town = rawTown === '' || /^(?:n\/a|all|at[- ]large|-)$/iu.test(rawTown) ? null : rawTown;
    const rawTerm = cols.term !== null ? cellString(values[cols.term]) : '';
    const termLabel = normalizeTermLabel(rawTerm);
    const termYears = parseTermYears(rawTerm);
    const rawSeats = cols.seats !== null ? cellString(values[cols.seats]) : '';
    const seats = parseSeatCount(rawSeats, rawTerm);

    const contestKey = [
      county.toLowerCase(),
      normalizedDistrict.toLowerCase(),
      (town ?? '').toLowerCase(),
      termLabel.toLowerCase(),
    ].join('|');

    let bucket = contests.get(contestKey);
    if (bucket === undefined) {
      bucket = {
        county,
        rawDistrict,
        normalizedDistrict,
        town,
        termLabel,
        termYears,
        seats,
        candidates: [],
      };
      contests.set(contestKey, bucket);
    } else if (seats > bucket.seats) {
      bucket.seats = seats;
    }

    const rawName = readCandidateName(values, cols);
    if (rawName === '' || BLOCKED_NAME_RE.test(rawName)) {
      continue;
    }
    const incumbentVal = cols.incumbent !== null ? cellString(values[cols.incumbent]) : '';
    const incumbent = /^(?:y|yes|true|1|inc|incumbent)$/iu.test(incumbentVal);
    bucket.candidates.push({ name: rawName, incumbent });
  }

  const rawRows: DirectoryRow[] = [];
  const nobodyFiled: NjUnopposedEmptySeat[] = [];
  let contestedSkipped = 0;
  let unopposedContests = 0;

  for (const contest of contests.values()) {
    // Deduplicate identical candidate entries within a single contest.
    const uniqueCandidates = new Map<
      string,
      { readonly holder: NonNullable<ReturnType<typeof holderName>>; readonly incumbent: boolean }
    >();
    for (const candidate of contest.candidates) {
      const parsed = holderName(candidate.name);
      if (
        parsed === null ||
        parsed.first === null ||
        parsed.last === null ||
        hasUnsafeComma(candidate.name, parsed)
      ) {
        unreadLines.push(
          `NJ ${contest.county} ${contest.normalizedDistrict}: unparsed candidate name`,
        );
        continue;
      }
      const personId = nameKey(parsed.first, parsed.last) ?? parsed.full.toLowerCase();
      if (!uniqueCandidates.has(personId)) {
        uniqueCandidates.set(personId, { holder: parsed, incumbent: candidate.incumbent });
      }
    }

    const filedCount = uniqueCandidates.size;
    if (filedCount > contest.seats) {
      contestedSkipped += 1;
      continue;
    }

    unopposedContests += 1;
    if (filedCount < contest.seats) {
      nobodyFiled.push({
        county: contest.county,
        district: contest.rawDistrict,
        normalizedDistrict: contest.normalizedDistrict,
        town: contest.town,
        term: contest.termLabel,
        seats: contest.seats,
        filed: filedCount,
        unfilled: contest.seats - filedCount,
        status: 'nobody_filed',
      });
    }

    for (const { holder } of uniqueCandidates.values()) {
      const quoteParts = [
        `${contest.normalizedDistrict} (${contest.county} County)`,
        ...(contest.town !== null ? [contest.town] : []),
        contest.termLabel,
        `${String(filedCount)} filed for ${String(contest.seats)} seat(s)`,
        holder.full,
        'Elected without an opponent (NJSBA association list, unofficial)',
      ];

      rawRows.push(
        directoryRow({
          directory: NJ_NJSBA_UNOPPOSED.key,
          unit: {
            state: 'NJ',
            name: contest.normalizedDistrict,
            kind: 'school_district',
            county: contest.county,
          },
          officeTitle: 'Board of Education Member',
          bodyName: 'Board of Education',
          seat: contest.town,
          holder,
          termStart: '2027-01',
          termYears: contest.termYears,
          selection: 'elected',
          electionMonth: 11,
          electionYears: [2026],
          seatsByYear: { '2026': contest.seats },
          sourceUrl,
          quote: words(quoteParts.join(' | ')),
          readOn: opts.readOn,
          asOf,
        }),
      );
    }
  }

  const cleaned = cleanRows(rawRows);
  const sortedRows = [...cleaned.rows].sort(
    (a, b) =>
      byteOrder(a.unit.county ?? '', b.unit.county ?? '') ||
      byteOrder(a.unit.name, b.unit.name) ||
      byteOrder(a.holder?.full ?? '', b.holder?.full ?? ''),
  );
  const sortedEmpty = [...nobodyFiled].sort(
    (a, b) =>
      byteOrder(a.county, b.county) ||
      byteOrder(a.normalizedDistrict, b.normalizedDistrict) ||
      byteOrder(a.town ?? '', b.town ?? '') ||
      byteOrder(a.term, b.term),
  );

  return {
    rows: sortedRows,
    nobodyFiled: sortedEmpty,
    contestedSkipped,
    droppedContactColumns,
    droppedContactRows: cleaned.droppedContact,
    countiesRead: countiesSeen.size,
    contestsTotal: contests.size,
    unopposedContests,
    unreadLines,
  };
}

/**
 * Compares unopposed association rows against official board-page or county-list rosters keyed by
 * `(county, normalizedDistrict)` and reports the share that agrees.
 */
export function computeNjBoardAgreement(
  unopposedRows: readonly DirectoryRow[],
  officialMembersByDistrict: ReadonlyMap<string, ReadonlySet<string>>,
): NjBoardAgreementSummary {
  let compared = 0;
  let agreed = 0;
  for (const row of unopposedRows) {
    if (row.holder === null || row.holder.first === null || row.holder.last === null) continue;
    const key = `${(row.unit.county ?? '').toLowerCase()}|${canonicalDistrictMatchKey(row.unit.name)}`;
    const officialSet = officialMembersByDistrict.get(key);
    if (officialSet === undefined || officialSet.size === 0) continue;
    compared += 1;
    const personKey = nameKey(row.holder.first, row.holder.last) ?? row.holder.full.toLowerCase();
    if (officialSet.has(personKey)) {
      agreed += 1;
    }
  }
  return {
    compared,
    agreed,
    agreementRate: compared === 0 ? 0 : agreed / compared,
  };
}

/** Fetches and parses the NJSBA November 2026 county candidate workbook. */
export async function readNjNjsbaUnopposed(
  ctx: RunContext,
  url: string = NJ_NJSBA_WORKBOOK_URL,
): Promise<DirectoryRead> {
  const res = await fetchBody(ctx, url, {
    class: 'dataset',
    maxBytes: MAX_WORKBOOK_BYTES,
    state: 'NJ',
  });
  if (res.kind !== 'ok') return readFailure(NJ_NJSBA_UNOPPOSED.key, res);

  try {
    const parsed = await parseNjNjsbaWorkbook(res.bytes, {
      sourceUrl: res.finalUrl,
      readOn: ctx.today,
    });
    if (parsed.rows.length === 0 && parsed.nobodyFiled.length === 0) {
      return { kind: 'format', directory: NJ_NJSBA_UNOPPOSED.key, url: res.finalUrl };
    }
    return {
      kind: 'ok',
      directory: NJ_NJSBA_UNOPPOSED.key,
      rows: parsed.rows,
      counts: countsOf(parsed.rows, 1, parsed.droppedContactRows, parsed.unreadLines.length),
      refused: [],
      failed: [],
      unreadLines: parsed.unreadLines,
    };
  } catch {
    return { kind: 'format', directory: NJ_NJSBA_UNOPPOSED.key, url: res.finalUrl };
  }
}
