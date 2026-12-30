// New York City Department of Education Community Education Councils (CECs) and
// Citywide Education Councils (CCECs) public member roster parser.
//
// Reads the single public citywide CSV (`ccecmembers.csv`) discovered behind the
// client-rendered council pages via `ccec.js`, covering all 36 parent-elected councils:
// - 32 Community Education Councils (10 parent-elected seats each = 320)
// - Citywide Council on High Schools (2 per borough across 5 boroughs = 10)
// - Citywide Council on Special Education (9)
// - Citywide Council on English Language Learners (9)
// - Citywide Council for District 75 (9)
// Total: 357 parent-elected positions.
//
// Strict scope and privacy guards:
// - Strips UTF-8 BOM and verifies the exact required columns before reading rows.
// - Retains ONLY rows with `Type === 'MEMBER'` — drops STUDENT rows and appointee rows
//   before any identity processing so appointed/student members never leak into elected sets.
// - Preserves explicit Vacant rows separately and detects whole-council drops.
// - Preserves explicit restricted-electorate metadata (`restrictedElectorate: 'parent_elected'`,
//   `electionMethod: 'parent_elected'`, `electedFrom: 'NYC public-school parent electorate'`) on
//   every emitted row so parent-elected seats stay clearly distinguished from universal
//   general-electorate municipal wards or PEP.
// - Never retains student/child/family eligibility details or personal contact info;
//   passes every emitted row through `cleanRows` and enforces `isTermEndBeyondReaderFloor`.
import { parse } from 'csv-parse/sync';
import { looksPersonal } from '@citizenrun/shared';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  holderName,
  isTermEndBeyondReaderFloor,
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['nyc-education-councils'] as const;

/**
 * Owner-approved restricted-electorate gate: lifted (`false`) for NYC Community and Citywide
 * Education Councils (357 parent-elected positions across 36 councils), while preserving explicit
 * `parent_elected` restricted-electorate metadata on every emitted row.
 */
export const NYC_CEC_RESTRICTED_ELECTORATE_OWNER_GATE: boolean = false;

export const NYC_CCEC_CSV_URL =
  'https://www.schools.nyc.gov/docs/default-source/data/ccec/ccecmembers.csv';
export const NYC_CCEC_SCRIPT_URL =
  'https://www.schools.nyc.gov/docs/default-source/sections/ccec/js/ccec.js';
export const NYC_CCEC_INDEX_URL =
  'https://www.schools.nyc.gov/get-involved/families/education-councils/community-education-councils';
export const NYC_CCEC_ELECTIONS_URL =
  'https://www.schools.nyc.gov/get-involved/families/education-councils/elections';

export const NYC_EDUCATION_COUNCILS: DirectorySource = {
  key: 'nyc-education-councils',
  state: 'NY',
  name: 'New York City Community and Citywide Education Councils Roster',
  publisher: 'New York City Department of Education',
  url: NYC_CCEC_CSV_URL,
  hosts: ['www.schools.nyc.gov'],
  form: 'csv',
  cadence: 'daily',
  terms: {
    decision: 'allow',
    url: 'https://www.schools.nyc.gov/robots.txt',
    sentence: 'robots.txt allows /docs/default-source/data/ccec/ccecmembers.csv',
    readOn: '2026-12-30',
  },
  fields: [
    'holder',
    'role',
    'seat',
    'termEnd',
    'selection',
    'electionMethod',
    'electedFrom',
    'restrictedElectorate',
  ],
  notes:
    'Public citywide CSV covering all 32 Community Education Councils and 4 Citywide Education Councils (357 parent-elected seats); filters strictly to Type=MEMBER, drops STUDENT and appointee rows before identity processing, preserves explicit vacancies, and tags restricted NYC public-school parent electorate metadata on emitted rows.',
};

/** 2027 NYC Community and Citywide Education Council regular election calendar. */
export const NYC_CCEC_2027_CALENDAR = Object.freeze({
  applicationOpens: '2027-01-11',
  applicationCloses: '2027-02-08',
  forumsStart: '2027-02-24',
  forumsEnd: '2027-04-08',
  votingOpens: '2027-04-16',
  votingCloses: '2027-05-11',
  resultsPublished: '2027-06-11',
  currentTermEnds: '2027-06-30',
  nextTermBegins: '2027-07-01',
  nextTermEnds: '2029-06-30',
});

const CSV_MAX_BYTES = 2_000_000;
const REQUIRED_HEADERS = ['CEC', 'Seat', 'Type', 'Name'] as const;
const VACANT_RE = /\bvacan(?:t|cy)\b|^open(?:\s+seat)?$/iu;
const EXPECTED_CCHS_BOROUGHS: ReadonlySet<string> = new Set([
  'Bronx',
  'Brooklyn',
  'Manhattan',
  'Queens',
  'Staten Island',
]);

export type NycCcecElectorateScope = {
  readonly restrictedElectorate: 'parent_elected';
  readonly councilCode: string;
  readonly borough: string | null;
  readonly capacity: number;
};

export type NycCcecMemberObservation = {
  readonly council: string;
  readonly borough: string | null;
  readonly sourceRecord: number;
  readonly observation: 'listed' | 'vacancy';
  readonly publicName: string | null;
  readonly restrictedElectorate: 'parent_elected';
};

export type NycCcecCouncilSummary = {
  readonly council: string;
  readonly borough: string | null;
  readonly capacity: number;
  readonly named: number;
  readonly vacancies: number;
  readonly observedTotal: number;
  readonly capacityMismatch: boolean;
};

export type ParsedNycCcecResult = {
  readonly rows: readonly DirectoryRow[];
  readonly observations: readonly NycCcecMemberObservation[];
  readonly councils: readonly NycCcecCouncilSummary[];
  readonly droppedStudents: number;
  readonly droppedAppointees: number;
  readonly droppedOtherTypes: number;
  readonly unread: readonly string[];
};

/**
 * Expected parent-elected seat capacity for one NYC education council pool:
 * - 32 Community Education Councils (`CEC 1`..`CEC 32`): 10 seats each
 * - Citywide Council on High Schools (`CCHS`): 2 seats per borough (5 pools = 10 seats)
 * - CCSE, CCELL, CCD75: 9 seats each
 */
export function expectedCcecCapacity(council: string): number | null {
  const norm = words(council).toUpperCase();
  const cecMatch = /^CEC\s+(\d{1,2})$/u.exec(norm);
  if (cecMatch?.[1] !== undefined) {
    const n = Number(cecMatch[1]);
    return n >= 1 && n <= 32 ? 10 : null;
  }
  if (norm === 'CCHS') return 2;
  if (norm === 'CCSE' || norm === 'CCELL' || norm === 'CCD75') return 9;
  return null;
}

/**
 * Extracts the data CSV URL declared inside NYC DOE's public `ccec.js` loader script so the
 * reader can detect data-link drift if the published CSV path moves.
 */
export function extractCcecCsvUrlFromScript(js: string): string | null {
  const absolute = /https:\/\/www\.schools\.nyc\.gov\/[^\s"'`]+?\.csv/iu.exec(js);
  if (absolute?.[0] !== undefined) return absolute[0];
  const relative = /["'`](\/docs\/default-source\/[^"'`\s]+?\.csv)["'`]/iu.exec(js);
  if (relative?.[1] !== undefined) return `https://www.schools.nyc.gov${relative[1]}`;
  return null;
}

/**
 * Compares a freshly parsed council summary set against a previous confirmed snapshot.
 * If any previously confirmed council disappears or changes capacity without a rule change,
 * reports it as quarantined so prior confirmed rows for that council are preserved.
 */
export function detectMissingOrShiftedCcecCouncils(
  previous: readonly NycCcecCouncilSummary[],
  current: readonly NycCcecCouncilSummary[],
): readonly { readonly poolKey: string; readonly reason: 'missing_council' | 'capacity_shift' }[] {
  const currentByKey = new Map<string, NycCcecCouncilSummary>();
  for (const c of current) {
    currentByKey.set(`${c.council}|${c.borough ?? ''}`, c);
  }
  const alerts: {
    readonly poolKey: string;
    readonly reason: 'missing_council' | 'capacity_shift';
  }[] = [];
  for (const prev of previous) {
    const key = `${prev.council}|${prev.borough ?? ''}`;
    const next = currentByKey.get(key);
    if (next === undefined) {
      alerts.push({ poolKey: key, reason: 'missing_council' });
    } else if (next.observedTotal !== prev.capacity) {
      alerts.push({ poolKey: key, reason: 'capacity_shift' });
    }
  }
  return alerts;
}

function normalizeCchsBorough(rawSeat: string): string | null {
  const stripped = words(rawSeat.replace(/\s+Representative$/iu, ''));
  for (const boro of EXPECTED_CCHS_BOROUGHS) {
    if (boro.toLowerCase() === stripped.toLowerCase()) return boro;
  }
  return null;
}

function defaultCurrentTermEnd(readOn: string): string {
  // NYC CCEC terms run July 1 of odd years through June 30 of the following odd year.
  const year = Number(readOn.slice(0, 4));
  const month = Number(readOn.slice(5, 7));
  if (!Number.isFinite(year) || !Number.isFinite(month)) {
    return NYC_CCEC_2027_CALENDAR.currentTermEnds;
  }
  const isOdd = year % 2 === 1;
  if (isOdd) {
    return month <= 6 ? `${String(year)}-06-30` : `${String(year + 2)}-06-30`;
  }
  return `${String(year + 1)}-06-30`;
}

/**
 * Parses NYC DOE's `ccecmembers.csv` file into parent-elected `DirectoryRow` records,
 * council-level capacity summaries, and explicit vacancy observations.
 */
export function parseNycCcecCsv(
  csv: string,
  source: { readonly sourceUrl: string; readonly readOn: string; readonly termEnd?: string },
): ParsedNycCcecResult | null {
  let rawRecords: string[][];
  try {
    rawRecords = parse(csv, { bom: true, skip_empty_lines: true, relax_column_count: true });
  } catch {
    return null;
  }
  if (rawRecords.length < 2) return null;

  const header = (rawRecords.shift() ?? []).map((cell) => words(cell));
  const colIdx = new Map<string, number>();
  for (const req of REQUIRED_HEADERS) {
    const idx = header.indexOf(req);
    if (idx < 0 || header.lastIndexOf(req) !== idx) return null;
    colIdx.set(req, idx);
  }

  const at = (row: readonly string[], col: (typeof REQUIRED_HEADERS)[number]): string =>
    words(row[colIdx.get(col) ?? -1] ?? '');

  const termEnd = source.termEnd ?? defaultCurrentTermEnd(source.readOn);
  const observations: NycCcecMemberObservation[] = [];
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const poolCounts = new Map<
    string,
    { council: string; borough: string | null; capacity: number; named: number; vacancies: number }
  >();
  const seenNamesByPool = new Map<string, Set<string>>();

  let droppedStudents = 0;
  let droppedAppointees = 0;
  let droppedOtherTypes = 0;

  for (const [idx, record] of rawRecords.entries()) {
    const sourceRecord = idx + 2; // 1-based header = row 1
    const memberType = at(record, 'Type').toUpperCase();

    // Drop STUDENT and appointee rows BEFORE any identity processing.
    if (memberType === 'STUDENT') {
      droppedStudents++;
      continue;
    }
    if (
      memberType.includes('APPOINT') ||
      memberType === 'BOROUGH PRESIDENT' ||
      memberType === 'PUBLIC ADVOCATE'
    ) {
      droppedAppointees++;
      continue;
    }
    if (memberType !== 'MEMBER') {
      droppedOtherTypes++;
      continue;
    }

    const council = at(record, 'CEC');
    const capacity = expectedCcecCapacity(council);
    if (capacity === null) {
      unread.push(`row ${String(sourceRecord)}: unrecognized council ${council}`);
      continue;
    }

    const seatText = at(record, 'Seat');
    const borough = council.toUpperCase() === 'CCHS' ? normalizeCchsBorough(seatText) : null;
    if (council.toUpperCase() === 'CCHS' && borough === null) {
      unread.push(`row ${String(sourceRecord)}: unrecognized CCHS borough seat`);
      continue;
    }

    const poolKey = `${council}|${borough ?? ''}`;
    const pool = poolCounts.get(poolKey) ?? {
      council,
      borough,
      capacity,
      named: 0,
      vacancies: 0,
    };
    poolCounts.set(poolKey, pool);

    const rawName = at(record, 'Name');
    const compactName = rawName.replace(/\s+/gu, '');
    const isVacancy = compactName === '' || VACANT_RE.test(rawName) || /vacant/iu.test(compactName);

    if (isVacancy) {
      pool.vacancies++;
      observations.push({
        council,
        borough,
        sourceRecord,
        observation: 'vacancy',
        publicName: null,
        restrictedElectorate: 'parent_elected',
      });
      continue;
    }

    if (looksPersonal(rawName) || /[@\d]|https?:/iu.test(rawName)) {
      unread.push(`row ${String(sourceRecord)}: dropped unsafe or contact-bearing name`);
      continue;
    }

    const parsedHolder = holderName(rawName);
    if (parsedHolder === null) {
      unread.push(`row ${String(sourceRecord)}: unparseable member name`);
      continue;
    }

    const poolSeen = seenNamesByPool.get(poolKey) ?? new Set<string>();
    const folded = parsedHolder.full.toLowerCase();
    if (poolSeen.has(folded)) {
      unread.push(`row ${String(sourceRecord)}: duplicate member in ${poolKey}`);
      continue;
    }
    poolSeen.add(folded);
    seenNamesByPool.set(poolKey, poolSeen);

    pool.named++;
    observations.push({
      council,
      borough,
      sourceRecord,
      observation: 'listed',
      publicName: parsedHolder.full,
      restrictedElectorate: 'parent_elected',
    });

    if (isTermEndBeyondReaderFloor(termEnd, source.readOn)) continue;

    const unitName = council.toUpperCase().startsWith('CEC ')
      ? `New York City Community Education Council ${council.slice(4).trim()}`
      : `New York City ${council}`;
    const seatLabel = borough !== null ? `${borough} Representative` : null;
    const roleLabel = 'Parent-Elected Council Member';

    rows.push(
      directoryRow({
        directory: NYC_EDUCATION_COUNCILS.key,
        unit: {
          state: 'NY',
          name: unitName,
          kind: 'school_district',
          county: null,
        },
        officeTitle: roleLabel,
        bodyName: unitName,
        role: roleLabel,
        holder: parsedHolder,
        seat: seatLabel,
        termEnd,
        selection: 'elected',
        electionMethod: 'parent_elected',
        electedFrom: 'NYC public-school parent electorate',
        restrictedElectorate: 'parent_elected',
        sourceUrl: source.sourceUrl,
        quote: `${council}${borough ? ` (${borough})` : ''} [parent-elected MEMBER]: ${parsedHolder.full} (row ${String(sourceRecord)})`,
        readOn: source.readOn,
      }),
    );
  }

  const councils: NycCcecCouncilSummary[] = [...poolCounts.values()]
    .sort((a, b) =>
      `${a.council}|${a.borough ?? ''}`.localeCompare(`${b.council}|${b.borough ?? ''}`),
    )
    .map((p) => ({
      council: p.council,
      borough: p.borough,
      capacity: p.capacity,
      named: p.named,
      vacancies: p.vacancies,
      observedTotal: p.named + p.vacancies,
      capacityMismatch: p.named + p.vacancies !== p.capacity,
    }));

  return {
    rows,
    observations,
    councils,
    droppedStudents,
    droppedAppointees,
    droppedOtherTypes,
    unread,
  };
}

/**
 * Reads the NYC DOE citywide Community & Citywide Education Councils CSV and emits parent-elected
 * member rows tagged with explicit restricted-electorate metadata (`parent_elected`).
 */
export async function readNycEducationCouncils(ctx: RunContext): Promise<DirectoryRead> {
  const key = NYC_EDUCATION_COUNCILS.key;
  if (NYC_CEC_RESTRICTED_ELECTORATE_OWNER_GATE) {
    return {
      kind: 'terms_refused',
      directory: key,
      sentence:
        'Owner hold active: NYC parent-elected education councils remain dormant pending approval of a restricted-electorate lane.',
    };
  }
  const file = await fetchBody(ctx, NYC_CCEC_CSV_URL, {
    class: 'adapter',
    maxBytes: CSV_MAX_BYTES,
    state: 'NY',
  });
  if (file.kind !== 'ok') return readFailure(key, file);

  const csv = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseNycCcecCsv(csv, { sourceUrl: file.finalUrl, readOn: ctx.today });
  if (parsed === null) return { kind: 'format', directory: key, url: file.finalUrl };
  if (parsed.rows.length === 0) return { kind: 'not_found', directory: key, url: file.finalUrl };

  const clean = cleanRows(parsed.rows);
  const unreadLines = withoutContact([...parsed.unread]);
  return {
    kind: 'ok',
    directory: key,
    rows: clean.rows,
    counts: countsOf(clean.rows, 1, clean.droppedContact, unreadLines.length),
    refused: [],
    failed: [],
    unreadLines,
  };
}
