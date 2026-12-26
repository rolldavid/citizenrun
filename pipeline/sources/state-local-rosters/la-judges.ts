// Louisiana sitting judges from the Louisiana Secretary of State Elected Officials Office CSV
// export (`voterportal.sos.la.gov/ElectedOfficials/Office/Export?officeId=210_0`), reconciled
// against November/December certified election results and `Outcome = Unopposed` candidate
// inquiry exports.
//
// Each CSV is streamed in memory (`transientStream: true`). Personal contact and demographic
// columns (`Address`, `City`, `State`, `Zip`, `Address Mismatch`, `Phone`, `Email Address`,
// `Race`, `Gender`) are never read or stored. Rows whose `ExpDate` recently passed (such as
// `12/31/2026`) stay active during the 60-day handover hold until replaced by the division's
// certified or unopposed winner. For the 19th Judicial District (Act 243 of 2025, La. R.S.
// 13:621.19: Divisions L and M in Election Section 1, Division B at-large), stale section labels
// from the register are never trusted when the ballot or candidate export supplies the section.
import { gunzipSync } from 'node:zlib';
import { BOfficeSchema, BResultSchema, type BOffice, type BResult } from '@citizenrun/shared';
import { parse } from 'csv-parse/sync';
import { indexRawFilings, readRawBody, snapshotsOfDay } from '../../filings/raw-snapshot.ts';
import type { RunContext } from '../../lib/runner.ts';
import { loadStageRows } from '../../stages/shared/stage-io.ts';
import { laResults, laWorkbookUrl } from '../state-results/la.ts';
import { listReadableExports, readDateTallies, TalliesFileSchema } from '../state-results/store.ts';
import type { ContestTally } from '../state-results/types.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  holderName,
  readFailure,
  words,
  type DirectoryRead,
  type DirectoryRow,
  type DirectorySource,
  type HolderName,
} from './types.ts';

export const LA_DISTRICT_JUDGES_URL =
  'https://voterportal.sos.la.gov/ElectedOfficials/Office/Export?officeId=210_0';

export const LA_JUDGES_HOLD_DAYS = 60;
export const LA_JUDGES_HANDOVER_DATE = '2027-01-01';

export const LA_JUDGES: DirectorySource = {
  key: 'la-sos-judges',
  state: 'LA',
  name: 'Louisiana Secretary of State Elected Officials Export (District Judges)',
  publisher: 'Louisiana Secretary of State',
  url: LA_DISTRICT_JUDGES_URL,
  hosts: ['voterportal.sos.la.gov'],
  form: 'csv',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://voterportal.sos.la.gov/Disclaimer',
    sentence:
      'The Voter Portal disclaimer states no restriction on reuse of public officeholder data.',
    readOn: '2026-12-26',
  },
  fields: ['officeTitle', 'seat', 'holder', 'party', 'termEnd'],
  notes:
    'Sitting Louisiana district court judges from voterportal.sos.la.gov; streamed in memory with all contact and demographic columns discarded at parse, 60-day handover hold past ExpDate, and certified/unopposed winner replacement by district and division.',
};

const EXPECTED_REGISTER_HEADER = [
  'OfficeTitle',
  'OfficeTitleDescription',
  'FirstName',
  'LastName',
  'Suffix',
  'Address',
  'City',
  'State',
  'Zip',
  'Phone',
  'Party',
  'Race',
  'Gender',
  'ExpDate',
  'Parish',
] as const;

const ORDINAL_WORDS: readonly string[] = [
  '',
  'First',
  'Second',
  'Third',
  'Fourth',
  'Fifth',
  'Sixth',
  'Seventh',
  'Eighth',
  'Ninth',
  'Tenth',
  'Eleventh',
  'Twelfth',
  'Thirteenth',
  'Fourteenth',
  'Fifteenth',
  'Sixteenth',
  'Seventeenth',
  'Eighteenth',
  'Nineteenth',
  'Twentieth',
  'Twenty-First',
  'Twenty-Second',
  'Twenty-Third',
  'Twenty-Fourth',
  'Twenty-Fifth',
  'Twenty-Sixth',
  'Twenty-Seventh',
  'Twenty-Eighth',
  'Twenty-Ninth',
  'Thirtieth',
  'Thirty-First',
  'Thirty-Second',
  'Thirty-Third',
  'Thirty-Fourth',
  'Thirty-Fifth',
  'Thirty-Sixth',
  'Thirty-Seventh',
  'Thirty-Eighth',
  'Thirty-Ninth',
  'Fortieth',
  'Forty-First',
  'Forty-Second',
];

const WORD_TO_ORDINAL: Readonly<Record<string, number>> = Object.fromEntries(
  ORDINAL_WORDS.slice(1).map((word, index) => [word.toLowerCase(), index + 1]),
);

// Act 243 of 2025 (La. R.S. 13:621.19): 19th Judicial District election sections.
const LA_19TH_SECTION_1 = new Set(['A', 'D', 'J', 'K', 'L', 'M', 'O']);
const LA_19TH_SECTION_2 = new Set(['C', 'E', 'F', 'G', 'H', 'I', 'N']);

export type La19thSection = 'at-large' | 'Election Section 1' | 'Election Section 2';

function normalizeSectionValue(raw: string | null | undefined): La19thSection | null {
  if (!raw) return null;
  const cleaned = words(raw).toLowerCase();
  if (cleaned === 'at-large' || cleaned === 'at large') return 'at-large';
  if (/^(?:es|election\s+section|section|sec\.?)\s*1$/iu.test(cleaned) || cleaned === '1') {
    return 'Election Section 1';
  }
  if (/^(?:es|election\s+section|section|sec\.?)\s*2$/iu.test(cleaned) || cleaned === '2') {
    return 'Election Section 2';
  }
  return null;
}

/**
 * Resolves the authoritative election section for a 19th Judicial District division under
 * Act 243 of 2025 (La. R.S. 13:621.19: Divisions A, D, J, K, L, M, O in Election Section 1;
 * Divisions C, E, F, G, H, I, N in Election Section 2; Division B at-large).
 * When the ballot or candidate export supplies a section, it always takes precedence over any
 * stale section column printed in the elected-officials register.
 */
export function la19thElectionSection(
  division: string,
  ballotOrCandidateSection?: string | null,
): La19thSection | null {
  const fromExport = normalizeSectionValue(ballotOrCandidateSection);
  if (fromExport !== null) return fromExport;
  const div = words(division).toUpperCase();
  if (div === 'B') return 'at-large';
  if (LA_19TH_SECTION_1.has(div)) return 'Election Section 1';
  if (LA_19TH_SECTION_2.has(div)) return 'Election Section 2';
  return null;
}

export type LaJudicialSeatInfo = {
  readonly districtNumber: number;
  readonly division: string | null;
  readonly isMagistrate: boolean;
  /** Canonical key `district|division` (or `district|magistrate`), independent of stale sections. */
  readonly divisionKey: string;
  /** Canonical `BOffice.title` matching Louisiana's court templates. */
  readonly officeTitle: string;
  /** Seat/division label (e.g. `Division B`), never embedding stale register sections. */
  readonly seat: string | null;
  /** Authoritative section (for 19th JDC, Act 243 of 2025 or ballot/candidate export section). */
  readonly section: string | null;
};

function parseJudicialDistrictNumber(raw: string): number | null {
  const cleaned = words(raw).toLowerCase();
  if (cleaned in WORD_TO_ORDINAL) return WORD_TO_ORDINAL[cleaned] ?? null;
  const m = /^0*(\d{1,2})(?:st|nd|rd|th)?$/u.exec(cleaned);
  if (!m?.[1]) return null;
  const n = Number(m[1]);
  return Number.isInteger(n) && n >= 1 && n <= 42 ? n : null;
}

/** Extracts any election section printed in a ballot/candidate export description. */
export function extractLaExportSection(description: string): string | null {
  const cleaned = words(description);
  if (/\bat[- ]large\b/iu.test(cleaned)) return 'at-large';
  const m = /\b(?:es|election\s+section)\s*([12])\b/iu.exec(cleaned);
  return m?.[1] ? `Election Section ${m[1]}` : null;
}

/**
 * Parses a Louisiana judicial office title + description into canonical district, division,
 * divisionKey, officeTitle, seat, and authoritative section.
 *
 * When `trustDescriptionSection` is false (the elected-officials register), any stale section
 * column in `description` for the 19th Judicial District is ignored in favor of Act 243 of 2025
 * (or `overrideSection` from the ballot/candidate export).
 */
export function parseLaJudicialSeat(
  officeTitleRaw: string,
  descriptionRaw: string,
  options?: {
    readonly trustDescriptionSection?: boolean;
    readonly overrideSection?: string | null;
  },
): LaJudicialSeatInfo | null {
  const title = words(officeTitleRaw);
  const desc = words(descriptionRaw);
  const combined = [title, desc].filter(Boolean).join(', ');
  if (combined === '') return null;

  const isMagistrate = /\bmagistrate\b/iu.test(combined);
  const isDistrictJudge =
    isMagistrate ||
    /\b(?:district\s+(?:court\s+)?judge|judge\s*,?\s*.*judicial\s+district)\b/iu.test(combined);
  if (!isDistrictJudge) return null;

  const jdMatch =
    /\b(\d{1,2}(?:st|nd|rd|th)|[a-z]+(?:-[a-z]+)?)\s+(?:judicial\s+district(?:\s+court)?|jdc)\b/iu.exec(
      combined,
    ) ?? /\b(?:judicial\s+district(?:\s+court)?|jdc)\s+(\d{1,2})\b/iu.exec(combined);
  const districtNumber = jdMatch?.[1] ? parseJudicialDistrictNumber(jdMatch[1]) : null;
  if (districtNumber === null) return null;

  const ordinalWord = ORDINAL_WORDS[districtNumber];
  if (!ordinalWord) return null;

  if (isMagistrate) {
    return {
      districtNumber,
      division: null,
      isMagistrate: true,
      divisionKey: `${String(districtNumber)}|magistrate`,
      officeTitle: `Magistrate Judge, ${ordinalWord} Judicial District Court`,
      seat: null,
      section: null,
    };
  }

  const divMatch = /\b(?:division|div\.?)\s+([a-z0-9]+)\b/iu.exec(combined);
  const division = divMatch?.[1] ? divMatch[1].toUpperCase() : null;
  const divisionKey = `${String(districtNumber)}|${division ?? ''}`;
  const seat = division !== null ? `Division ${division}` : null;

  let section: string | null = null;
  if (districtNumber === 19 && division !== null) {
    const ballotSection =
      options?.overrideSection ??
      (options?.trustDescriptionSection === true ? extractLaExportSection(desc) : null);
    section = la19thElectionSection(division, ballotSection);
  } else if (options?.trustDescriptionSection === true) {
    section = options.overrideSection ?? extractLaExportSection(desc);
  }

  const baseTitle = `Judge, ${ordinalWord} Judicial District Court`;
  const officeTitle =
    districtNumber === 19 && division !== null ? `${baseTitle}, Division ${division}` : baseTitle;

  return {
    districtNumber,
    division,
    isMagistrate: false,
    divisionKey,
    officeTitle,
    seat,
    section,
  };
}

/** Parses `MM/DD/YYYY` into strict ISO `YYYY-MM-DD`, or null when blank or invalid. */
export function parseLaJudgeExpDate(raw: string): string | null {
  const cleaned = words(raw);
  const match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/u.exec(cleaned);
  if (!match) return null;
  const month = Number(match[1]);
  const day = Number(match[2]);
  const year = Number(match[3]);
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (
    year < 2000 ||
    year > 2100 ||
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() !== month - 1 ||
    dt.getUTCDate() !== day
  ) {
    return null;
  }
  return dt.toISOString().slice(0, 10);
}

const NON_INCUMBENT_NAME =
  /\b(?:vacant|vacancy|vacancies|tbd|pending|unknown|interim|acting|pro\s+tem|deceased|resigned|retired|none|unfilled|open\s+seat)\b/iu;

const SUFFIX_PATTERN = /^(?:|Jr\.?|Sr\.?|II|III|IV|V|VI)$/iu;

function parseLaJudgeHolder(
  firstRaw: string,
  lastRaw: string,
  suffixRaw: string,
): HolderName | null {
  const first = words(firstRaw);
  const last = words(lastRaw);
  const suffix = words(suffixRaw);
  if (first === '' || last === '' || !SUFFIX_PATTERN.test(suffix)) return null;
  const full = [first, last, suffix].filter(Boolean).join(' ');
  if (NON_INCUMBENT_NAME.test(full)) return null;
  const firstForParse = /^['‘]([\p{L}'’.-]+)['’]$/u.test(first)
    ? first.slice(1, -1)
    : first
        .replace(/ ['‘]([\p{L}.-]+)['’](?= |$)/gu, ' "$1"')
        .replace(/ ['‘][^'’]+['’](?= |$)/gu, '');
  const normalized = words([firstForParse, last, suffix].filter(Boolean).join(' '));
  const parsed = holderName(normalized);
  if (!parsed?.first || !parsed.last) return null;
  return { ...parsed, full };
}

function parseLaCandidateName(raw: string): HolderName | null {
  const full = words(raw);
  if (full === '' || NON_INCUMBENT_NAME.test(full)) return null;
  const normalized = words(
    full.replace(/ ['‘]([\p{L}.-]+)['’](?= |$)/gu, ' "$1"').replace(/ ['‘][^'’]+['’](?= |$)/gu, ''),
  );
  const parsed = holderName(normalized);
  if (!parsed?.first || !parsed.last) return null;
  return { ...parsed, full };
}

function normalizeParty(raw: string): string | null {
  const value = words(raw);
  if (value === '') return null;
  const lower = value.toLowerCase();
  if (lower === 'democrat' || lower === 'democratic' || lower === 'dem' || lower === 'd') {
    return 'Democrat';
  }
  if (lower === 'republican' || lower === 'rep' || lower === 'r') return 'Republican';
  if (lower === 'independent' || lower === 'ind' || lower === 'i') return 'Independent';
  if (lower === 'no party' || lower === 'other' || lower === 'libertarian' || lower === 'green') {
    return value;
  }
  return null;
}

function laJudgeHoldFloor(today: string, holdDays = LA_JUDGES_HOLD_DAYS): string {
  const ms = Date.parse(`${today}T00:00:00.000Z`);
  if (!Number.isFinite(ms)) return today;
  return new Date(ms - holdDays * 86_400_000).toISOString().slice(0, 10);
}

export type LaJudgeWinner = {
  readonly divisionKey: string;
  readonly districtNumber: number;
  readonly division: string | null;
  readonly officeTitle: string;
  readonly seat: string | null;
  readonly section: string | null;
  readonly holder: HolderName;
  readonly party: string | null;
  readonly sourceKind: 'certified_result' | 'unopposed_inquiry';
  readonly electionDate: string;
  /** Date the winner takes office (e.g. `2027-01-01`). */
  readonly termStart: string;
  /** New 6-year term end when known (e.g. `2032-12-31`), or null. */
  readonly termEnd: string | null;
  readonly sourceUrl: string;
  readonly quote: string;
};

/**
 * Parses a Louisiana Secretary of State Candidate Inquiry CSV export (raw or combined archive)
 * for judicial winners carrying `Outcome = Unopposed` (La. R.S. 18:511(B)).
 * Never reads or retains `Address`, `City`, `State`, `Zip`, `Address Mismatch`, `Phone`,
 * `Email Address`, `Race`, or `Gender`.
 */
export function parseLaJudgeUnopposedCsv(input: {
  readonly csv: string;
  readonly electionDate?: string;
  readonly termStart?: string;
  readonly termEnd?: string | null;
  readonly sourceUrl: string;
}): readonly LaJudgeWinner[] {
  let records: string[][];
  try {
    records = parse(input.csv, {
      bom: true,
      rtrim: true,
      skip_empty_lines: true,
      relax_column_count: true,
      max_record_size: 4096,
    });
  } catch {
    return [];
  }

  const headerRow = records.shift();
  if (!headerRow) return [];
  const colIndex = new Map<string, number>();
  for (const [i, col] of headerRow.entries()) {
    colIndex.set(words(col).toLowerCase(), i);
  }
  const idxOffice = colIndex.get('officetitle');
  const idxDesc = colIndex.get('officetitledescription');
  const idxFirst = colIndex.get('ballotfirstname');
  const idxLast = colIndex.get('ballotlastname');
  const idxSuffix = colIndex.get('ballotsuffix');
  const idxParty = colIndex.get('party');
  const idxOutcome = colIndex.get('outcome');
  const idxElection = colIndex.get('election');
  const idxPartLabel = colIndex.get('partlabel');
  const idxPartUrl = colIndex.get('parturl');
  if (
    idxOffice === undefined ||
    idxDesc === undefined ||
    idxFirst === undefined ||
    idxLast === undefined ||
    idxOutcome === undefined
  ) {
    return [];
  }

  // Group by `(divisionKey, electionDate)` so ambiguous duplicates in the same election fail
  // closed, then pick the newest election date per `divisionKey`.
  const byDivisionAndDate = new Map<string, LaJudgeWinner | null>();

  for (const cells of records) {
    // Allow-listed columns only; never read Address, City, State, Zip, Phone, Email, Race, Gender.
    const outcome = words(cells[idxOutcome] ?? '');
    if (!/\bunopposed\b/iu.test(outcome)) continue;
    if (/\b(?:withdrawn|withdrew|disqualified|deceased|removed)\b/iu.test(outcome)) continue;

    const rowDateFromCol =
      (idxElection !== undefined ? parseLaJudgeExpDate(cells[idxElection] ?? '') : null) ??
      (idxPartLabel !== undefined ? parseLaJudgeExpDate(cells[idxPartLabel] ?? '') : null);
    if (
      input.electionDate !== undefined &&
      rowDateFromCol !== null &&
      rowDateFromCol !== input.electionDate
    ) {
      continue;
    }
    const electionDate = input.electionDate ?? rowDateFromCol;
    if (!electionDate) continue;

    const yearMatch = /^(\d{4})-(?:11|12)-\d{2}$/u.exec(electionDate);
    if (!yearMatch?.[1] && input.termStart === undefined) continue;
    const electYear = yearMatch?.[1] ? Number(yearMatch[1]) : null;
    const termStart =
      input.termStart ??
      (electYear !== null ? `${String(electYear + 1)}-01-01` : LA_JUDGES_HANDOVER_DATE);
    const termEnd =
      input.termEnd !== undefined
        ? input.termEnd
        : electYear !== null
          ? `${String(electYear + 6)}-12-31`
          : null;

    const officeRaw = words(cells[idxOffice] ?? '');
    const descRaw = words(cells[idxDesc] ?? '');
    const seatInfo = parseLaJudicialSeat(officeRaw, descRaw, { trustDescriptionSection: true });
    if (!seatInfo || (seatInfo.division === null && !seatInfo.isMagistrate)) continue;

    const firstRaw = words(cells[idxFirst] ?? '');
    const lastRaw = words(cells[idxLast] ?? '');
    const suffixRaw = idxSuffix !== undefined ? words(cells[idxSuffix] ?? '') : '';
    const holder = parseLaJudgeHolder(firstRaw, lastRaw, suffixRaw);
    if (!holder) continue;

    const partyRaw = idxParty !== undefined ? words(cells[idxParty] ?? '') : '';
    const party = normalizeParty(partyRaw);

    const rawPartUrl = idxPartUrl !== undefined ? words(cells[idxPartUrl] ?? '') : '';
    const sourceUrl = rawPartUrl.startsWith('https://voterportal.sos.la.gov/')
      ? rawPartUrl
      : input.sourceUrl;

    const quoteParts = [
      officeRaw,
      descRaw,
      holder.full,
      partyRaw,
      `Outcome: ${outcome}`,
      electionDate,
    ].filter(Boolean);

    const winner: LaJudgeWinner = {
      divisionKey: seatInfo.divisionKey,
      districtNumber: seatInfo.districtNumber,
      division: seatInfo.division,
      officeTitle: seatInfo.officeTitle,
      seat: seatInfo.seat,
      section: seatInfo.section,
      holder,
      party,
      sourceKind: 'unopposed_inquiry',
      electionDate,
      termStart,
      termEnd,
      sourceUrl,
      quote: quoteParts.join(' … '),
    };

    const dedupKey = `${seatInfo.divisionKey}|${electionDate}`;
    if (byDivisionAndDate.has(dedupKey)) {
      const prior = byDivisionAndDate.get(dedupKey);
      if (prior && prior.holder.full.toLowerCase() === holder.full.toLowerCase()) continue;
      // Ambiguous multiple unopposed winners for the same division and election fail closed.
      byDivisionAndDate.set(dedupKey, null);
    } else {
      byDivisionAndDate.set(dedupKey, winner);
    }
  }

  const latestByDivision = new Map<string, LaJudgeWinner>();
  for (const winner of byDivisionAndDate.values()) {
    if (winner === null) continue;
    const existing = latestByDivision.get(winner.divisionKey);
    if (existing === undefined || winner.electionDate > existing.electionDate) {
      latestByDivision.set(winner.divisionKey, winner);
    }
  }
  return [...latestByDivision.values()];
}

export type ParseLaJudgesOptions = {
  readonly csv: string;
  readonly today: string;
  readonly winners?: readonly LaJudgeWinner[];
  readonly sourceUrl?: string;
  readonly holdDays?: number;
};

export type ParsedLaJudgesResult = {
  readonly rows: readonly DirectoryRow[];
  readonly sectionsByDivision: ReadonlyMap<string, string>;
  readonly droppedContact: number;
  readonly unread: number;
  readonly replacedByWinner: number;
};

type RegisterCandidate = {
  readonly divisionKey: string;
  readonly seatInfo: LaJudicialSeatInfo;
  readonly row: DirectoryRow;
  readonly termEnd: string;
};

/**
 * Parses the Louisiana Secretary of State judicial Elected Officials CSV export, discarding all
 * contact and demographic columns at parse time (`Address`, `City`, `State`, `Zip`, `Phone`,
 * `Race`, `Gender`).
 *
 * Rows whose `ExpDate` passed within `holdDays` (default 60) are retained rather than dropped
 * so `stateJudgeSeats` keeps each judge in a 60-day handover hold (`termEndedOn: '2026-12-31'`)
 * until a certified or unopposed winner for that district + division replaces them cleanly.
 */
export function parseLaJudgesCsv(options: ParseLaJudgesOptions): ParsedLaJudgesResult | null {
  let records: string[][];
  try {
    records = parse(options.csv, {
      bom: true,
      rtrim: true,
      skip_empty_lines: true,
      max_record_size: 4096,
    });
  } catch {
    return null;
  }

  const headerRow = records.shift();
  if (
    !headerRow ||
    headerRow.length !== EXPECTED_REGISTER_HEADER.length ||
    EXPECTED_REGISTER_HEADER.some((col, i) => words(headerRow[i] ?? '') !== col)
  ) {
    return null;
  }

  const sourceUrl = options.sourceUrl ?? LA_DISTRICT_JUDGES_URL;
  const holdFloor = laJudgeHoldFloor(options.today, options.holdDays ?? LA_JUDGES_HOLD_DAYS);

  const winnersByDivision = new Map<string, LaJudgeWinner>();
  for (const w of options.winners ?? []) {
    winnersByDivision.set(w.divisionKey, w);
  }

  const groups = new Map<string, RegisterCandidate[]>();
  const sectionsByDivision = new Map<string, string>();
  let unread = 0;

  for (const cells of records) {
    // Allow-listed non-PII columns ONLY:
    // 0=OfficeTitle, 1=OfficeTitleDescription, 2=FirstName, 3=LastName, 4=Suffix,
    // 10=Party, 13=ExpDate, 14=Parish.
    // Columns 5..9 (Address, City, State, Zip, Phone) and 11..12 (Race, Gender) are never read.
    const officeTitleRaw = words(cells[0] ?? '');
    const descRaw = words(cells[1] ?? '');
    const firstRaw = words(cells[2] ?? '');
    const lastRaw = words(cells[3] ?? '');
    const suffixRaw = words(cells[4] ?? '');
    const partyRaw = words(cells[10] ?? '');
    const expRaw = words(cells[13] ?? '');
    const parishRaw = words(cells[14] ?? '');

    const termEnd = parseLaJudgeExpDate(expRaw);
    if (termEnd === null || termEnd < holdFloor) {
      unread += 1;
      continue;
    }

    const holder = parseLaJudgeHolder(firstRaw, lastRaw, suffixRaw);
    if (!holder) {
      unread += 1;
      continue;
    }

    const preliminary = parseLaJudicialSeat(officeTitleRaw, descRaw, {
      trustDescriptionSection: false,
    });
    if (!preliminary) {
      unread += 1;
      continue;
    }

    const exportWinner = winnersByDivision.get(preliminary.divisionKey);
    const seatInfo =
      exportWinner?.section !== undefined && exportWinner.section !== null
        ? (parseLaJudicialSeat(officeTitleRaw, descRaw, {
            trustDescriptionSection: false,
            overrideSection: exportWinner.section,
          }) ?? preliminary)
        : preliminary;

    if (seatInfo.section !== null) {
      sectionsByDivision.set(seatInfo.divisionKey, seatInfo.section);
    }

    const quoteParts = [
      officeTitleRaw,
      seatInfo.districtNumber === 19 && seatInfo.seat
        ? `19th Judicial District Court, ${seatInfo.seat}`
        : descRaw,
      holder.full,
      partyRaw,
      expRaw,
      parishRaw,
    ].filter(Boolean);

    const row = directoryRow({
      directory: LA_JUDGES.key,
      unit: { state: 'LA', name: 'Louisiana', kind: null, county: null },
      officeTitle: seatInfo.officeTitle,
      bodyName: null,
      seat: seatInfo.seat,
      holder,
      party: normalizeParty(partyRaw),
      termEnd,
      sourceUrl,
      quote: quoteParts.join(' … '),
      readOn: options.today,
    });

    const list = groups.get(seatInfo.divisionKey) ?? [];
    list.push({ divisionKey: seatInfo.divisionKey, seatInfo, row, termEnd });
    groups.set(seatInfo.divisionKey, list);
  }

  const allDivisionKeys = new Set<string>([...groups.keys(), ...winnersByDivision.keys()]);
  const resolved: DirectoryRow[] = [];
  let replacedByWinner = 0;

  for (const divisionKey of [...allDivisionKeys].sort()) {
    const list = groups.get(divisionKey) ?? [];
    const winner = winnersByDivision.get(divisionKey);

    if (winner?.section) {
      sectionsByDivision.set(divisionKey, winner.section);
    }

    // If a certified or unopposed winner for this district + division has taken office
    // (`today >= winner.termStart`), replace the held incumbent cleanly unless the live
    // register already lists a current row (`termEnd >= today`) for the new term.
    const currentRegister = list.filter((item) => item.termEnd >= options.today);
    if (
      winner !== undefined &&
      options.today >= winner.termStart &&
      (winner.termEnd === null || winner.termEnd >= options.today) &&
      currentRegister.length === 0
    ) {
      resolved.push(
        directoryRow({
          directory: LA_JUDGES.key,
          unit: { state: 'LA', name: 'Louisiana', kind: null, county: null },
          officeTitle: winner.officeTitle,
          bodyName: null,
          seat: winner.seat,
          holder: winner.holder,
          party: winner.party,
          termStart: winner.termStart,
          termEnd: winner.termEnd,
          sourceUrl: winner.sourceUrl,
          quote: winner.quote,
          readOn: options.today,
        }),
      );
      replacedByWinner += 1;
      continue;
    }

    if (list.length === 0) continue;

    // Prefer a current register row (earliest non-expired `termEnd` first); fall back to the
    // most recently ended row within the 60-day hold when no current row exists yet.
    const pool = currentRegister.length > 0 ? currentRegister : list;
    pool.sort((a, b) =>
      currentRegister.length > 0
        ? a.termEnd.localeCompare(b.termEnd)
        : b.termEnd.localeCompare(a.termEnd),
    );
    const chosen = pool[0];
    if (!chosen) continue;
    const sameEnd = pool.filter((item) => item.termEnd === chosen.termEnd);
    if (sameEnd.length === 1) {
      resolved.push(chosen.row);
    } else {
      unread += sameEnd.length;
    }
    unread += list.length - sameEnd.length;
  }

  const cleaned = cleanRows(resolved);
  return {
    rows: cleaned.rows,
    sectionsByDivision,
    droppedContact: cleaned.droppedContact,
    unread,
    replacedByWinner,
  };
}

function bucketOf(ctx: RunContext): RunContext['bucket'] | undefined {
  return (ctx as Partial<RunContext>).bucket;
}

const LA_CANDIDATE_INQUIRY_URL = 'https://voterportal.sos.la.gov/candidateinquiry';
const LA_INQUIRY_FILING_SOURCES = ['la-sos', 'la-parish'] as const;

/**
 * Returns the winning candidate of a certified Louisiana judicial result when it elects outright:
 * either a `general` / `general_runoff` winner, or a non-party (`party === null`) `primary` winner
 * with strictly more than half of the votes (`winner.votes * 2 > totalVotes`).
 */
export function isCertifiedLaJudgeWinningResult(
  result: Pick<BResult, 'certified' | 'kind' | 'party' | 'candidates' | 'total_votes'>,
): { readonly name: string; readonly party: string | null } | null {
  if (!result.certified || result.party !== null || !result.candidates) return null;
  const winners = result.candidates.filter((c) => c.winner && c.name);
  if (winners.length !== 1 || !winners[0]?.name) return null;
  const [winner] = winners;

  if (result.kind === 'general' || result.kind === 'general_runoff') {
    return { name: winner.name, party: normalizeParty(winner.party ?? '') };
  }
  if (result.kind === 'primary') {
    const totalVotes = result.total_votes ?? result.candidates.reduce((sum, c) => sum + c.votes, 0);
    if (totalVotes <= 0 || winner.votes * 2 <= totalVotes) return null;
    return { name: winner.name, party: normalizeParty(winner.party ?? '') };
  }
  return null;
}

/**
 * Extracts Louisiana district-court winners from parsed results workbook tallies by parsing
 * district AND division directly from each contest's text (`contestName` + `districtText`).
 * For November open primaries (`kind: 'primary'`), requires strictly `> 50%` of total votes.
 */
export function extractLaJudgeWinnersFromTallies(input: {
  readonly tallies: readonly ContestTally[];
  readonly electionDate: string;
  readonly sourceUrl: string;
  readonly kind: 'primary' | 'general' | 'general_runoff';
}): readonly LaJudgeWinner[] {
  const yearMatch = /^(\d{4})-(?:11|12)-\d{2}$/u.exec(input.electionDate);
  if (!yearMatch?.[1]) return [];
  const electYear = Number(yearMatch[1]);
  const termStart = `${String(electYear + 1)}-01-01`;
  const termEnd = `${String(electYear + 6)}-12-31`;

  const byDivision = new Map<string, LaJudgeWinner | null>();
  for (const tally of input.tallies) {
    // Closed party primaries nominate party candidates rather than electing judges outright.
    if (tally.partyText !== null) continue;
    const seatInfo = parseLaJudicialSeat(tally.contestName, tally.districtText ?? '', {
      trustDescriptionSection: true,
    });
    if (seatInfo === null || (seatInfo.division === null && !seatInfo.isMagistrate)) continue;

    const totalVotes = tally.candidates.reduce((sum, c) => sum + c.votes, 0) + tally.writeInTotal;
    if (totalVotes <= 0) continue;

    const ranked = tally.candidates
      .filter((c) => !c.writeIn && words(c.name) !== '')
      .sort((a, b) => b.votes - a.votes);
    const top = ranked[0];
    const second = ranked[1];
    if (!top || top.votes <= 0) continue;
    if (second !== undefined && top.votes <= second.votes) continue;
    if (input.kind === 'primary' && top.votes * 2 <= totalVotes) continue;

    const holder = parseLaCandidateName(top.name);
    if (!holder) continue;

    const quoteParts = [
      seatInfo.officeTitle,
      seatInfo.seat && !seatInfo.officeTitle.includes(seatInfo.seat) ? seatInfo.seat : null,
      holder.full,
      `certified ${input.electionDate}`,
    ].filter((part): part is string => part !== null);

    const winner: LaJudgeWinner = {
      divisionKey: seatInfo.divisionKey,
      districtNumber: seatInfo.districtNumber,
      division: seatInfo.division,
      officeTitle: seatInfo.officeTitle,
      seat: seatInfo.seat,
      section: seatInfo.section,
      holder,
      party: normalizeParty(top.partyText ?? ''),
      sourceKind: 'certified_result',
      electionDate: input.electionDate,
      termStart,
      termEnd,
      sourceUrl: input.sourceUrl,
      quote: quoteParts.join(' … '),
    };

    if (byDivision.has(seatInfo.divisionKey)) {
      const prior = byDivision.get(seatInfo.divisionKey);
      if (prior && prior.holder.full.toLowerCase() === holder.full.toLowerCase()) continue;
      byDivision.set(seatInfo.divisionKey, null);
    } else {
      byDivision.set(seatInfo.divisionKey, winner);
    }
  }

  return [...byDivision.values()].filter((w): w is LaJudgeWinner => w !== null);
}

/**
 * Extracts Louisiana district-court winners from stage-7 `BResult` rows whose `BOffice.title`
 * names a specific division or magistrate, accepting both `general` / `general_runoff` results
 * and certified Louisiana `primary` results won with strictly `> 50%` of votes.
 */
export function extractLaJudgeWinnersFromResults(
  offices: readonly BOffice[],
  results: readonly BResult[],
): readonly LaJudgeWinner[] {
  const seatBySlug = new Map<string, LaJudicialSeatInfo>();
  for (const office of offices) {
    if (office.placeholder || office.office_type_id !== 'trial-judge') continue;
    const parsed = parseLaJudicialSeat(office.title, '', { trustDescriptionSection: true });
    if (parsed !== null && (parsed.division !== null || parsed.isMagistrate)) {
      seatBySlug.set(office.slug, parsed);
    }
  }

  const byDivision = new Map<string, LaJudgeWinner>();
  for (const r of results) {
    if (!r.source_url) continue;
    const winning = isCertifiedLaJudgeWinningResult(r);
    if (!winning) continue;
    const seatInfo = seatBySlug.get(r.office_key);
    if (!seatInfo) continue;
    const yearMatch = /^(\d{4})-(?:11|12)-\d{2}$/u.exec(r.election_date);
    if (!yearMatch?.[1]) continue;
    const electYear = Number(yearMatch[1]);
    const holder = parseLaCandidateName(winning.name);
    if (!holder) continue;

    const existing = byDivision.get(seatInfo.divisionKey);
    if (existing !== undefined && existing.electionDate >= r.election_date) continue;

    const termStart = `${String(electYear + 1)}-01-01`;
    const termEnd = `${String(electYear + 6)}-12-31`;
    byDivision.set(seatInfo.divisionKey, {
      divisionKey: seatInfo.divisionKey,
      districtNumber: seatInfo.districtNumber,
      division: seatInfo.division,
      officeTitle: seatInfo.officeTitle,
      seat: seatInfo.seat,
      section: seatInfo.section,
      holder,
      party: winning.party,
      sourceKind: 'certified_result',
      electionDate: r.election_date,
      termStart,
      termEnd,
      sourceUrl: r.source_url,
      quote: [seatInfo.officeTitle, holder.full, `certified ${r.election_date}`].join(' … '),
    });
  }
  return [...byDivision.values()];
}

function laAutumnElectionKind(electionDate: string): 'primary' | 'general' | null {
  const month = electionDate.slice(5, 7);
  if (month === '11') return 'primary';
  if (month === '12') return 'general';
  return null;
}

function mergeLaJudgeWinners(
  ...groups: readonly (readonly LaJudgeWinner[])[]
): readonly LaJudgeWinner[] {
  const byDivision = new Map<string, LaJudgeWinner>();
  for (const group of groups) {
    for (const winner of group) {
      const existing = byDivision.get(winner.divisionKey);
      if (existing === undefined) {
        byDivision.set(winner.divisionKey, winner);
        continue;
      }
      if (winner.electionDate > existing.electionDate) {
        byDivision.set(winner.divisionKey, winner);
        continue;
      }
      if (
        winner.electionDate === existing.electionDate &&
        winner.sourceKind === 'certified_result' &&
        existing.sourceKind !== 'certified_result'
      ) {
        byDivision.set(winner.divisionKey, winner);
      }
    }
  }
  return [...byDivision.values()];
}

/**
 * Loads unopposed Louisiana judicial winners (`Outcome = Unopposed`) from archived candidate
 * inquiry exports (`la-sos` and `la-parish`) across all saved days so autumn elections are
 * retained even after they age off the portal's rolling 7-day window.
 */
export async function loadUnopposedLaJudgeWinners(
  ctx: RunContext,
): Promise<readonly LaJudgeWinner[]> {
  const bucket = bucketOf(ctx);
  if (bucket === undefined) return [];

  const byDivision = new Map<string, LaJudgeWinner>();
  const seenSha = new Set<string>();

  for (const source of LA_INQUIRY_FILING_SOURCES) {
    const index = await indexRawFilings(bucket, 'LA', source).catch(() => null);
    if (!index || index.size === 0) continue;
    const daysDesc = [...index.keys()].sort().reverse();
    for (const day of daysDesc) {
      const snapshots = await snapshotsOfDay(bucket, index, day).catch(() => []);
      const newest = snapshots[0];
      if (!newest || seenSha.has(newest.sha256)) continue;
      seenSha.add(newest.sha256);

      const bytes = await readRawBody(bucket, newest.bodyKey).catch(() => null);
      if (!bytes) continue;
      const csv = Buffer.from(bytes).toString('utf8');
      const parsed = parseLaJudgeUnopposedCsv({
        csv,
        sourceUrl: newest.url || LA_CANDIDATE_INQUIRY_URL,
      });
      for (const winner of parsed) {
        const existing = byDivision.get(winner.divisionKey);
        if (existing === undefined || winner.electionDate > existing.electionDate) {
          byDivision.set(winner.divisionKey, winner);
        }
      }
    }
  }

  return [...byDivision.values()];
}

async function loadCertifiedLaJudgeWinners(ctx: RunContext): Promise<readonly LaJudgeWinner[]> {
  const bucket = bucketOf(ctx);
  if (bucket === undefined) return [];
  const [offices, results] = await Promise.all([
    loadStageRows(ctx, 's04-expand', 'LA', 'offices', BOfficeSchema).catch(() => null),
    loadStageRows(ctx, 's07-results', 'LA', 'results', BResultSchema).catch(() => null),
  ]);

  const certifiedDates = new Set<string>();
  for (const r of results ?? []) {
    if (r.certified) certifiedDates.add(r.election_date);
  }

  const fromResults = offices && results ? extractLaJudgeWinnersFromResults(offices, results) : [];

  // Read stored LA workbook tallies so every multi-seat district court matches certified winners
  // by both district number AND division from the full contest text.
  const fromTallies: LaJudgeWinner[] = [];
  const coveredDates = new Set<string>();

  const storedExports = await listReadableExports(ctx, laResults).catch(() => []);
  for (const stored of storedExports) {
    const kind = laAutumnElectionKind(stored.date);
    if (kind === null) continue;
    const batch = await readDateTallies(ctx, laResults, stored.date, [stored], false).catch(
      () => null,
    );
    const tallyRead = batch?.read[0];
    if (!tallyRead) continue;
    if (!tallyRead.certifiedStated && !certifiedDates.has(stored.date)) continue;
    coveredDates.add(stored.date);
    fromTallies.push(
      ...extractLaJudgeWinnersFromTallies({
        tallies: tallyRead.tallies,
        electionDate: stored.date,
        sourceUrl: stored.url,
        kind,
      }),
    );
  }

  // Fallback for cached tallies stored under `pipeline-state/results/LA/<YYYY-MM-DD>.json.gz`
  // when the raw workbook object is not present beside them.
  const cachedPrefix = 'pipeline-state/results/LA/';
  try {
    for await (const obj of bucket.list(cachedPrefix)) {
      const m = /^pipeline-state\/results\/LA\/(\d{4}-\d{2}-\d{2})\.json\.gz$/u.exec(obj.key);
      const date = m?.[1];
      if (!date || coveredDates.has(date)) continue;
      const kind = laAutumnElectionKind(date);
      if (kind === null) continue;
      const bytes = await bucket.getBytes(obj.key);
      if (!bytes) continue;
      let parsedFile: ReturnType<typeof TalliesFileSchema.parse>;
      try {
        parsedFile = TalliesFileSchema.parse(JSON.parse(gunzipSync(bytes).toString('utf8')));
      } catch {
        continue;
      }
      for (const entry of parsedFile.exports) {
        if (entry.source_id !== laResults.id) continue;
        if (!entry.certified_stated && !certifiedDates.has(date)) continue;
        fromTallies.push(
          ...extractLaJudgeWinnersFromTallies({
            tallies: entry.tallies,
            electionDate: date,
            sourceUrl: laWorkbookUrl(date),
            kind,
          }),
        );
      }
    }
  } catch {
    // Ignore optional cache listing errors.
  }

  // Prefer tally-derived division winners over office-title-only result rows on equal election dates.
  return mergeLaJudgeWinners(fromResults, fromTallies);
}

/** Loads and merges certified election winners and unopposed candidate inquiry winners for LA judges. */
export async function loadLaJudgeWinners(ctx: RunContext): Promise<readonly LaJudgeWinner[]> {
  const [certified, unopposed] = await Promise.all([
    loadCertifiedLaJudgeWinners(ctx),
    loadUnopposedLaJudgeWinners(ctx),
  ]);
  return mergeLaJudgeWinners(unopposed, certified);
}

/** Fetches and parses the Louisiana Secretary of State District Judges CSV export in memory. */
export async function readLaJudges(
  ctx: RunContext,
  options?: { readonly winners?: readonly LaJudgeWinner[] },
): Promise<DirectoryRead> {
  const directory = LA_JUDGES.key;
  const url = LA_DISTRICT_JUDGES_URL;
  const chunks: Uint8Array[] = [];
  const response = await ctx.fetcher.stream(
    {
      url,
      class: 'adapter',
      state: 'LA',
      maxBytes: 1_000_000,
      followRedirect: () => false,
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
  if (response.kind !== 'streamed') {
    return readFailure(directory, failureOf(url, response));
  }
  if (response.aborted || response.status !== 200 || response.finalUrl !== url) {
    return { kind: 'fetch_error', directory, url };
  }

  const winners = options?.winners ?? (await loadLaJudgeWinners(ctx));
  const parsed = parseLaJudgesCsv({
    csv: Buffer.concat(chunks).toString('utf8'),
    today: ctx.today,
    winners,
    sourceUrl: url,
  });
  if (parsed === null || parsed.rows.length === 0) {
    return { kind: 'format', directory, url };
  }

  return {
    kind: 'ok',
    directory,
    rows: [...parsed.rows],
    counts: countsOf(parsed.rows, 1, parsed.droppedContact, parsed.unread),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}
