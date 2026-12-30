// Texas Secretary of State unopposed general election county winners (`tx-sos-unopposed`):
// reads the official qualified county candidate list published at
// `candidate.texas-election.com/Elections/getQualifiedCandidatesInfo.do` (`cdOfficeType=C`) across
// all 254 Texas counties, covering County Commissioners (Precincts 1 & 3 in presidential years,
// Precincts 2 & 4 in gubernatorial years with terms beginning January 1) and county row offices.
//
// Under Texas Election Code §§ 146.022, 146.023, and 146.025, write-in votes in the general
// election for state and county officers count only for declared write-in candidates, who are
// included on the Secretary of State's qualified candidate list. When a single-seat county contest
// has exactly one accepted candidate (party or declared write-in) and zero opponents, that
// candidate is recorded as an unopposed winner with `total_votes: null` and `contested: false`
// (never fabricating vote counts). Non-county district boards (such as Brazoria Drainage
// District 4) are excluded, and all personal contact fields (street/mailing addresses, phone/fax
// numbers, emails, voter IDs) are dropped immediately on read.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { novemberElectionDay } from '@citizenrun/rules';
import { looksPersonal } from '@citizenrun/shared';
import { load } from 'cheerio';
import { parse as parseCsv } from 'csv-parse/sync';
import { extractAllowListedCivixCandidate } from '../../filings/adapters/tx-sos/civix.ts';
import type { RunContext } from '../../lib/runner.ts';
import { containsPii } from '../state-local-rosters/unopposed-winners.ts';
import { parseTxElectionDate } from './tx.ts';
import { cleanCell, decodeText, sortTallies, stripBom } from './read.ts';
import { ExportSidecarSchema, exportKey, storedFileName } from './store.ts';
import { ResultsFetchError, ResultsFormatError } from './types.ts';
import type { ContestTally, StateResultsSource, StoredExport } from './types.ts';
import { suspiciousWinnerReason } from './winner-guard.ts';

const SOURCE_ID = 'tx-sos-unopposed' as const;
export const SOURCE_IDS = [SOURCE_ID] as const;

export const TX_SOS_QUALIFIED_URL =
  'https://candidate.texas-election.com/Elections/getQualifiedCandidatesInfo.do';

/** Earliest even-year general election covered by this reader. */
export const TX_SOS_UNOPPOSED_FIRST_YEAR = 2022;

/** Verified Texas Secretary of State general election IDs keyed by ISO election date. */
export const TX_KNOWN_GENERAL_ELECTION_IDS: Readonly<Record<string, string>> = Object.freeze({
  '2022-11-08': '47009',
  '2024-11-05': '49664',
  '2026-11-03': '53815',
});

/**
 * Optional environment variable pointing to a local saved Civix qualified-candidate JSON file
 * or a directory containing `*-<electionId>.json` snapshots (for environments where the live
 * host refuses plain HTTP clients). Never commit saved files or personal contact details.
 */
export const TX_SOS_UNOPPOSED_SNAPSHOT_ENV = 'TX_SOS_UNOPPOSED_SNAPSHOT_PATH' as const;

export type TxQualifiedElectionOption = {
  readonly electionId: string;
  readonly label: string;
  readonly date: string;
};

export type TxQualifiedCandidate = {
  readonly county: string;
  readonly office: string;
  readonly name: string;
  readonly party: string | null;
  readonly writeIn: boolean;
  readonly active: boolean;
};

const INACTIVE_STATUS_RE =
  /\b(?:withdrew|withdrawn|rejected|disqualified|ineligible|removed|deceased|cancelled|canceled|inactive)\b/iu;

const INACTIVE_STATUS_CODES = new Set([
  'W',
  'WD',
  'WDE',
  'R',
  'RJ',
  'D',
  'DI',
  'DQ',
  'I',
  'IN',
  'X',
]);

/** Special-district board offices that appear in county lists but are not county commissioners. */
const EXCLUDED_DISTRICT_BOARD_RE = /\b(?:brazoria\s+(?:county\s+)?)?drainage\s+district\b/iu;

/** True when a contest belongs to a non-county district board (such as Brazoria Drainage District 4). */
export function isExcludedTxCountyContest(county: string, office: string): boolean {
  if (EXCLUDED_DISTRICT_BOARD_RE.test(office)) return true;
  if (/\bbrazoria\b/iu.test(county) && /\bdrainage\b/iu.test(office)) return true;
  return false;
}

const WRITE_IN_RE = /\bwrite[\s-]*in\b/iu;

const PARTY_CODE_MAP: Readonly<Record<string, string>> = Object.freeze({
  D: 'Democratic',
  DEM: 'Democratic',
  DEMOCRAT: 'Democratic',
  DEMOCRATIC: 'Democratic',
  R: 'Republican',
  REP: 'Republican',
  REPUBLICAN: 'Republican',
  L: 'Libertarian',
  LIB: 'Libertarian',
  LIBERTARIAN: 'Libertarian',
  G: 'Green',
  GRN: 'Green',
  GREEN: 'Green',
  I: 'Independent',
  IND: 'Independent',
  INDEPENDENT: 'Independent',
});

const UNEXPIRED_MARKER_RE = /\b(?:unexpired(?:\s+term)?|partial\s+term)\b/iu;

function normalizeWhitespace(raw: string): string {
  return raw.replace(/\s+/gu, ' ').trim();
}

function stripIncumbentTag(name: string): string {
  return normalizeWhitespace(name.replace(/\s*\(\s*I\s*\)\s*$/iu, ''));
}

function normalizePartyText(raw: string | null | undefined): {
  readonly party: string | null;
  readonly writeIn: boolean;
} {
  const cleaned = normalizeWhitespace(raw ?? '');
  if (cleaned === '' || cleaned === '-' || cleaned.toUpperCase() === 'N/A') {
    return { party: null, writeIn: false };
  }
  const upper = cleaned.toUpperCase();
  if (upper === 'W' || upper === 'WI' || upper === 'W/I' || WRITE_IN_RE.test(cleaned)) {
    return { party: null, writeIn: true };
  }
  return { party: PARTY_CODE_MAP[upper] ?? cleaned, writeIn: false };
}

function isStatusActive(
  filingStatus: string | null | undefined,
  declarationStatus?: string | null,
): boolean {
  for (const raw of [filingStatus, declarationStatus]) {
    const cleaned = normalizeWhitespace(raw ?? '');
    if (cleaned === '') continue;
    if (INACTIVE_STATUS_CODES.has(cleaned.toUpperCase())) return false;
    if (INACTIVE_STATUS_RE.test(cleaned)) return false;
  }
  return true;
}

function isWriteInMarker(
  partyRaw: string | null | undefined,
  statusRaw: string | null | undefined,
  officeRaw: string,
): boolean {
  const partyCheck = normalizePartyText(partyRaw);
  if (partyCheck.writeIn) return true;
  if (statusRaw !== null && statusRaw !== undefined && WRITE_IN_RE.test(statusRaw)) return true;
  if (WRITE_IN_RE.test(officeRaw)) return true;
  return false;
}

function titleCaseCountyBase(raw: string): string {
  const base = normalizeWhitespace(raw.replace(/\s+county$/iu, ''));
  if (/^de\s*witt$/iu.test(base)) return 'DeWitt';
  if (/^mc\s*culloch$/iu.test(base)) return 'McCulloch';
  if (/^mc\s*lennan$/iu.test(base)) return 'McLennan';
  if (/^mc\s*mullen$/iu.test(base)) return 'McMullen';
  if (/^la\s*salle$/iu.test(base)) return 'La Salle';
  if (base === base.toUpperCase() || base === base.toLowerCase()) {
    return base
      .toLowerCase()
      .replace(/(^|[\s-])(\p{L})/gu, (_, sep: string, ch: string) => `${sep}${ch.toUpperCase()}`);
  }
  return base;
}

function normalizeCountyName(raw: string): string {
  const cleaned = normalizeWhitespace(raw)
    .replace(/^county\s*[:=-]\s*/iu, '')
    .trim();
  if (cleaned === '') return '';
  const base = titleCaseCountyBase(cleaned);
  return base === '' ? '' : `${base} County`;
}

function normalizeContestGroupingKey(
  county: string,
  office: string,
): {
  readonly key: string;
  readonly unexpired: boolean;
} {
  const unexpired = UNEXPIRED_MARKER_RE.test(office);
  const isLaSalle = /^la\s*salle\s+county$/iu.test(county);
  let folded = office
    .normalize('NFKC')
    .toUpperCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\bUNEXPIRED(?: TERM)?\b/gu, ' ')
    .replace(/\bPARTIAL TERM\b/gu, ' ')
    .replace(/\bPCT\b/gu, 'PRECINCT')
    .replace(/\bPRECINCT\s+NO\s+0*(\d+)\b/gu, 'PRECINCT $1')
    .replace(/\bPRECINCT\s+0*(\d+)\b/gu, 'PRECINCT $1')
    .replace(/\bPRECINCT\s+0*(\d+)\s*([A-Z])\b/gu, 'PRECINCT $1$2')
    .replace(/\bCO COMM\b/gu, 'COUNTY COMMISSIONER')
    .replace(/\bCOUNTY COMM\b/gu, 'COUNTY COMMISSIONER')
    .replace(/^COMMISSIONER PRECINCT ([1-4])$/u, 'COUNTY COMMISSIONER PRECINCT $1')
    .replace(/\s+/gu, ' ')
    .trim();
  // La Salle County numbers some justice/constable precincts with county-specific sub-precinct
  // labels (e.g. Precinct 1 vs Precinct 2/3/4 or Precinct 4A); normalize Commissioner Precinct
  // variants cleanly while keeping distinct La Salle precinct labels separate.
  if (isLaSalle) {
    folded = folded
      .replace(/^COMMISSIONER\s+0*([1-4])$/u, 'COUNTY COMMISSIONER PRECINCT $1')
      .replace(/^COUNTY COMMISSIONER\s+0*([1-4])$/u, 'COUNTY COMMISSIONER PRECINCT $1')
      .replace(/\bPRECINCT\s+NO\s+0*([1-9]\d*[A-Z]?)\b/gu, 'PRECINCT $1');
  }
  return { key: `${folded}|${unexpired ? 'unexpired' : 'regular'}`, unexpired };
}

function isSafeCandidateName(name: string): boolean {
  const cleaned = stripIncumbentTag(name);
  if (cleaned === '') return false;
  if (looksPersonal(cleaned) || containsPii(cleaned)) return false;
  if (suspiciousWinnerReason(cleaned) !== null) return false;
  return true;
}

/**
 * Extracts November general election options (`<option value="...">...</option>`) from a
 * `getQualifiedCandidatesInfo.do` election-selector HTML response.
 */
export function parseTxQualifiedElectionIds(
  html: string,
  year: number,
): readonly TxQualifiedElectionOption[] {
  const $ = load(html);
  const expectedDate = novemberElectionDay(year);
  const found = new Map<string, TxQualifiedElectionOption>();
  $('option[value]').each((_, el) => {
    const value = normalizeWhitespace($(el).attr('value') ?? '');
    const label = normalizeWhitespace($(el).text());
    if (!/^\d{1,10}$/u.test(value) || label === '') return;
    if (!/\bgeneral\b/iu.test(label) || /\bprimary\b/iu.test(label)) return;
    const parsedDate = parseTxElectionDate(label, String(year));
    const date =
      parsedDate ??
      (label.includes(String(year)) && /\bnov(?:ember)?\b/iu.test(label) ? expectedDate : null);
    if (date !== expectedDate) return;
    if (!found.has(value)) {
      found.set(value, { electionId: value, label, date });
    }
  });
  return [...found.values()].sort((a, b) => a.electionId.localeCompare(b.electionId));
}

/** Allow-listed header matchers for tabular HTML and CSV candidate lists; never reads PII columns. */
type ColumnMap = {
  readonly county: number;
  readonly office: number;
  readonly name: number;
  readonly party: number;
  readonly status: number;
  readonly writeIn: number;
};

function matchColumnMap(headers: readonly string[]): ColumnMap | null {
  const norm = headers.map((h) =>
    h
      .replace(/^\uFEFF/u, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/gu, ' ')
      .trim(),
  );
  const find = (patterns: readonly RegExp[]): number =>
    norm.findIndex((h) => patterns.some((re) => re.test(h)));

  const name = find([
    /^(?:candidate|ballot)\s+name$/u,
    /^name(?:\s+on\s+ballot)?$/u,
    /^full\s+name$/u,
    /^candidate$/u,
  ]);
  const office = find([
    /^office(?:\s+name|\s+title|\s+sought)?$/u,
    /^race(?:\s+name|\s+title)?$/u,
    /^contest(?:\s+name|\s+title)?$/u,
  ]);
  if (name === -1 || office === -1) return null;

  const county = find([/^county(?:\s+name)?$/u, /^jurisdiction$/u]);
  const party = find([/^party(?:\s+code|\s+affiliation|\s+name)?$/u]);
  const status = find([
    /^(?:filing\s+|candidate\s+|ballot\s+)?status$/u,
    /^declaration\s+status$/u,
  ]);
  const writeIn = find([/^write\s*in$/u, /^is\s+write\s*in$/u, /^candidate\s+type$/u]);
  return { county, office, name, party, status, writeIn };
}

/**
 * Parses a tabular CSV export from Texas Secretary of State Qualified Candidate Information.
 * Reads ONLY allow-listed columns (`county`, `office`, `name`, `party`, `status`, `writeIn`),
 * ignoring street/mailing addresses, phone/fax numbers, emails, and occupation columns.
 */
export function parseTxQualifiedCandidatesCsv(csvText: string): readonly TxQualifiedCandidate[] {
  let records: string[][];
  try {
    records = parseCsv(stripBom(csvText), {
      bom: true,
      relax_column_count: true,
      skip_empty_lines: true,
    });
  } catch {
    throw new ResultsFormatError(SOURCE_ID, 'candidate CSV is malformed');
  }
  const [header, ...body] = records;
  if (header === undefined || header.length === 0) {
    throw new ResultsFormatError(SOURCE_ID, 'candidate CSV has no header');
  }
  const cols = matchColumnMap(header);
  if (cols === null) {
    throw new ResultsFormatError(SOURCE_ID, 'candidate CSV lacks office or candidate name columns');
  }

  const out: TxQualifiedCandidate[] = [];
  for (const row of body) {
    const rawName = cleanCell(row[cols.name]);
    const rawOffice = cleanCell(row[cols.office]);
    if (rawName === '' || rawOffice === '') continue;
    const rawCounty = cols.county >= 0 ? cleanCell(row[cols.county]) : '';
    const rawParty = cols.party >= 0 ? cleanCell(row[cols.party]) : '';
    const rawStatus = cols.status >= 0 ? cleanCell(row[cols.status]) : '';
    const rawWriteIn = cols.writeIn >= 0 ? cleanCell(row[cols.writeIn]) : '';
    const partyInfo = normalizePartyText(rawParty);
    const writeIn =
      isWriteInMarker(rawParty, rawStatus, rawOffice) ||
      /^(?:y|yes|true|1|write[\s-]*in)$/iu.test(rawWriteIn);
    const county = normalizeCountyName(rawCounty);
    if (county === '') continue;
    out.push({
      county,
      office: normalizeWhitespace(rawOffice),
      name: stripIncumbentTag(rawName),
      party: writeIn ? null : partyInfo.party,
      writeIn,
      active: isStatusActive(rawStatus),
    });
  }
  return out;
}

/**
 * Parses a Texas Secretary of State Civix JSON array or NDJSON qualified candidate payload.
 * Reads ONLY allow-listed fields (`txCountyName`, `txOfficeName`, `txFullNameBallot`, `cdParty`,
 * `cdFilingStatus`, `cdDeclarationStatus`, `cdStatus`, `flActive`), never mailingAddress or email.
 */
export function parseTxQualifiedCandidatesJson(jsonText: string): readonly TxQualifiedCandidate[] {
  const trimmed = stripBom(jsonText).trim();
  if (trimmed === '') {
    throw new ResultsFormatError(SOURCE_ID, 'candidate JSON is empty');
  }
  let entries: unknown[];
  if (trimmed.startsWith('[')) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (!Array.isArray(parsed)) {
        throw new ResultsFormatError(SOURCE_ID, 'candidate JSON root is not an array');
      }
      entries = parsed;
    } catch (error) {
      if (error instanceof ResultsFormatError) throw error;
      throw new ResultsFormatError(SOURCE_ID, 'candidate JSON is invalid');
    }
  } else {
    entries = [];
    for (const line of trimmed.split(/\r?\n/u)) {
      const s = line.trim();
      if (s === '') continue;
      let parsed: unknown;
      try {
        parsed = JSON.parse(s);
      } catch {
        throw new ResultsFormatError(SOURCE_ID, 'candidate NDJSON line is invalid');
      }
      if (typeof parsed === 'object' && parsed !== null && 'candidate' in parsed) {
        entries.push(parsed.candidate);
      } else {
        entries.push(parsed);
      }
    }
  }

  const out: TxQualifiedCandidate[] = [];
  for (const item of entries) {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) continue;
    const rec = item as Record<string, unknown>;
    const allowed = extractAllowListedCivixCandidate(rec);
    const office = allowed.office ?? '';
    const name = allowed.name === null ? '' : stripIncumbentTag(allowed.name);
    const county = normalizeCountyName(allowed.county ?? '');
    if (office === '' || name === '' || county === '') continue;
    const partyRaw = allowed.party ?? '';
    const filingStatus = allowed.filingStatus ?? '';
    const declStatus = allowed.declarationStatus ?? '';
    const partyInfo = normalizePartyText(partyRaw);
    const writeIn =
      isWriteInMarker(partyRaw, filingStatus, office) ||
      isWriteInMarker(partyRaw, declStatus, office);
    const active = allowed.activeFlag !== false && isStatusActive(filingStatus, declStatus);
    out.push({
      county,
      office,
      name,
      party: writeIn ? null : partyInfo.party,
      writeIn,
      active,
    });
  }
  return out;
}

/**
 * Serializes parsed qualified candidates into a minimal, contact-free JSON array containing only
 * county, office, ballot name, party, status, and active flag so no address, phone, email, or
 * other private contact detail is ever retained or stored.
 */
export function sanitizeTxQualifiedCandidatesToJsonBytes(raw: Uint8Array): Uint8Array {
  const candidates = parseTxQualifiedCandidates(raw);
  const minimal = candidates.map((c) => ({
    txCountyName: c.county.replace(/\s+County$/iu, ''),
    txOfficeName: c.office,
    txFullNameBallot: c.name,
    cdParty: c.writeIn ? 'W' : (c.party ?? ''),
    cdFilingStatus: c.active ? 'A' : 'W',
    flActive: c.active,
  }));
  return new TextEncoder().encode(JSON.stringify(minimal));
}

/**
 * Resolves an optional local saved Civix snapshot file path for `electionId` from a direct file
 * path or a directory containing `*-<electionId>.json` files. Returns null when absent.
 */
export function resolveTxLocalSnapshotPath(
  electionId: string,
  configuredPath: string | null | undefined,
): string | null {
  const trimmed = configuredPath?.trim() ?? '';
  if (trimmed === '' || !existsSync(trimmed)) return null;
  const stat = statSync(trimmed);
  if (stat.isFile()) return trimmed;
  if (!stat.isDirectory()) return null;
  const suffix = `-${electionId}.json`;
  const match = readdirSync(trimmed)
    .filter((name) => name.endsWith(suffix) || name === `${electionId}.json`)
    .sort()[0];
  return match === undefined ? null : join(trimmed, match);
}

const COUNTY_HEADING_RE = /^(?:county\s*[:=-]\s*)?([A-Za-z][A-Za-z .'-]{1,40})\s+county$/iu;
const OFFICE_HEADING_RE =
  /\b(?:county\s+commissioner|commissioner,?\s*(?:pct|precinct)|county\s+judge|county\s+clerk|district\s+clerk|sheriff|tax\s+assessor|county\s+treasurer|county\s+attorney|criminal\s+district\s+attorney|county\s+surveyor|constable|justice\s+of\s+the\s+peace|county\s+court\s+at\s+law|probate\s+court)\b/iu;

const CARD_HEADING_COUNTY_OFFICE_RE = /^(.+?)\s+county\s*[-–—]\s*(.+)$/iu;

function extractCardField(cardHtml: string, label: string): string {
  const re = new RegExp(`(?:^|[>\\r\\n\\s])${label}:\\s*([^<\\r\\n]*)`, 'iu');
  const match = re.exec(cardHtml);
  return match?.[1] !== undefined ? normalizeWhitespace(match[1]) : '';
}

function parseBootstrapCandidateCards(html: string): readonly TxQualifiedCandidate[] {
  const stripped = html.replace(/<!--[\s\S]*?-->/gu, '');
  const sections = stripped.split(/<h3\b[^>]*>/iu);
  if (sections.length <= 1) return [];

  const out: TxQualifiedCandidate[] = [];
  for (const section of sections.slice(1)) {
    const closeH3 = section.search(/<\/h3>/iu);
    if (closeH3 === -1) continue;
    const headingHtml = section.slice(0, closeH3);
    const headingText = normalizeWhitespace(load(`<div>${headingHtml}</div>`).text());
    const headingMatch = CARD_HEADING_COUNTY_OFFICE_RE.exec(headingText);
    if (headingMatch?.[1] === undefined || headingMatch[2] === undefined) continue;
    const county = normalizeCountyName(headingMatch[1]);
    const office = normalizeWhitespace(headingMatch[2]);
    if (county === '' || office === '') continue;

    const bodyHtml = section.slice(closeH3 + 5);
    const blocks = bodyHtml.split(/<div\b[^>]*class="[^"]*\brow\b[^"]*\bmb-3\b[^"]*"[^>]*>/iu);
    for (const block of blocks.slice(1)) {
      const strongMatch = /<strong\b[^>]*>([\s\S]*?)<\/strong>/iu.exec(block);
      if (strongMatch?.[1] === undefined) continue;
      const rawName = normalizeWhitespace(load(`<span>${strongMatch[1]}</span>`).text());
      if (rawName === '') continue;
      const rawParty = extractCardField(block, 'PARTY');
      const rawStatus = extractCardField(block, 'STATUS');
      const partyInfo = normalizePartyText(rawParty);
      const writeIn = isWriteInMarker(rawParty, rawStatus, office);
      out.push({
        county,
        office,
        name: stripIncumbentTag(rawName),
        party: writeIn ? null : partyInfo.party,
        writeIn,
        active: isStatusActive(rawStatus),
      });
    }
  }
  return out;
}

/**
 * Parses the HTML response returned by `POST getQualifiedCandidatesInfo.do`
 * (`cdOfficeType=C&cdFlow=S&results=R`). Supports Bootstrap card layouts (`<h3><span>COUNTY -
 * OFFICE</span></h3>` with `<div class="row mb-3">` candidate cards), flat tabular layouts with
 * column headers, and heading-grouped report tables. Reads ONLY allow-listed office, county,
 * candidate name, party, and status fields; all address, phone, email, and occupation fields are
 * ignored.
 */
export function parseTxQualifiedCandidatesHtml(html: string): readonly TxQualifiedCandidate[] {
  const cardCandidates = parseBootstrapCandidateCards(html);
  if (cardCandidates.length > 0) {
    return cardCandidates;
  }

  const $ = load(html);
  const tables = $('table').toArray();
  if (tables.length === 0) {
    throw new ResultsFormatError(SOURCE_ID, 'candidate HTML holds no table');
  }

  const out: TxQualifiedCandidate[] = [];

  for (const table of tables) {
    const rows = $(table).find('tr').toArray();
    if (rows.length === 0) continue;

    // First try structured column-header table matching.
    let headerIdx = -1;
    let cols: ColumnMap | null = null;
    for (let i = 0; i < Math.min(rows.length, 5); i += 1) {
      const cells = $(rows[i])
        .children('th,td')
        .toArray()
        .map((c) => normalizeWhitespace($(c).text()));
      const matched = matchColumnMap(cells);
      if (matched !== null) {
        headerIdx = i;
        cols = matched;
        break;
      }
    }

    if (cols !== null && headerIdx >= 0) {
      let currentCounty = '';
      for (let i = headerIdx + 1; i < rows.length; i += 1) {
        const cells = $(rows[i])
          .children('th,td')
          .toArray()
          .map((c) => normalizeWhitespace($(c).text()));
        if (cells.length === 1 && cells[0] !== undefined) {
          const countyHeading = COUNTY_HEADING_RE.exec(cells[0]);
          if (countyHeading !== null) {
            currentCounty = normalizeCountyName(cells[0]);
          }
          continue;
        }
        const rawName = cells[cols.name] ?? '';
        const rawOffice = cells[cols.office] ?? '';
        if (rawName === '' || rawOffice === '') continue;
        const rawCounty = cols.county >= 0 ? (cells[cols.county] ?? '') : currentCounty;
        const county = normalizeCountyName(rawCounty || currentCounty);
        if (county === '') continue;
        const rawParty = cols.party >= 0 ? (cells[cols.party] ?? '') : '';
        const rawStatus = cols.status >= 0 ? (cells[cols.status] ?? '') : '';
        const rawWriteIn = cols.writeIn >= 0 ? (cells[cols.writeIn] ?? '') : '';
        const partyInfo = normalizePartyText(rawParty);
        const writeIn =
          isWriteInMarker(rawParty, rawStatus, rawOffice) ||
          /^(?:y|yes|true|1|write[\s-]*in)$/iu.test(rawWriteIn);
        out.push({
          county,
          office: rawOffice,
          name: stripIncumbentTag(rawName),
          party: writeIn ? null : partyInfo.party,
          writeIn,
          active: isStatusActive(rawStatus),
        });
      }
      continue;
    }

    // Fallback: grouped report table where full-width rows name County and Office headings
    // (as printed by `getQualifiedCandidatesInfo.do` with `cdFlow=S&results=R`).
    let currentCounty = '';
    let currentOffice = '';
    let subCols: { name: number; party: number; status: number; writeIn: number } | null = null;
    for (const tr of rows) {
      const cellEls = $(tr).children('th,td').toArray();
      const cells = cellEls.map((c) => normalizeWhitespace($(c).text()));
      const nonEmpty = cells.filter((c) => c !== '');
      if (nonEmpty.length === 0) continue;

      const isSingleHeading =
        cellEls.length === 1 ||
        nonEmpty.length === 1 ||
        cellEls.every((el) => el.tagName.toLowerCase() === 'th');

      if (isSingleHeading && nonEmpty.length === 1 && nonEmpty[0] !== undefined) {
        const heading = nonEmpty[0];
        if (COUNTY_HEADING_RE.test(heading)) {
          currentCounty = normalizeCountyName(heading);
          currentOffice = '';
          continue;
        }
        // Combined `<COUNTY> COUNTY - <OFFICE>` or `<OFFICE> - <COUNTY> COUNTY` heading.
        const dashParts = heading.split(/\s+[-–—]\s+/u);
        if (dashParts.length >= 2) {
          const first = dashParts[0] ?? '';
          const rest = dashParts.slice(1).join(' - ');
          if (COUNTY_HEADING_RE.test(first) && OFFICE_HEADING_RE.test(rest)) {
            currentCounty = normalizeCountyName(first);
            currentOffice = rest;
            continue;
          }
          const last = dashParts[dashParts.length - 1] ?? '';
          const head = dashParts.slice(0, -1).join(' - ');
          if (COUNTY_HEADING_RE.test(last) && OFFICE_HEADING_RE.test(head)) {
            currentCounty = normalizeCountyName(last);
            currentOffice = head;
            continue;
          }
        }
        if (OFFICE_HEADING_RE.test(heading)) {
          currentOffice = heading;
          continue;
        }
      }

      // Check for a candidate sub-table header row inside a grouped report.
      const lower = cells.map((c) =>
        c
          .toLowerCase()
          .replace(/[^a-z0-9]+/gu, ' ')
          .trim(),
      );
      const nameCol = lower.findIndex((h) => /^(?:candidate|ballot)?\s*name$|^candidate$/u.test(h));
      if (nameCol !== -1) {
        subCols = {
          name: nameCol,
          party: lower.findIndex((h) => /^party(?:\s+code|\s+affiliation)?$/u.test(h)),
          status: lower.findIndex((h) => /status/u.test(h)),
          writeIn: lower.findIndex((h) => /write\s*in/u.test(h)),
        };
        continue;
      }

      if (currentCounty === '' || currentOffice === '' || subCols === null) continue;
      const rawName = cells[subCols.name] ?? '';
      if (rawName === '') continue;
      const rawParty = subCols.party >= 0 ? (cells[subCols.party] ?? '') : '';
      const rawStatus = subCols.status >= 0 ? (cells[subCols.status] ?? '') : '';
      const rawWriteIn = subCols.writeIn >= 0 ? (cells[subCols.writeIn] ?? '') : '';
      const partyInfo = normalizePartyText(rawParty);
      const writeIn =
        isWriteInMarker(rawParty, rawStatus, currentOffice) ||
        /^(?:y|yes|true|1|write[\s-]*in)$/iu.test(rawWriteIn);
      out.push({
        county: currentCounty,
        office: currentOffice,
        name: stripIncumbentTag(rawName),
        party: writeIn ? null : partyInfo.party,
        writeIn,
        active: isStatusActive(rawStatus),
      });
    }
  }

  return out;
}

/**
 * Derives unopposed general election county tallies from a parsed list of qualified Texas SOS
 * candidates under Tex. Elec. Code §§ 146.022–146.025:
 * - Drops inactive/withdrawn/rejected candidates and non-county district boards (such as Brazoria
 *   Drainage District 4).
 * - Groups remaining accepted candidates by county, normalized office, and regular vs unexpired.
 * - Counts declared write-ins as accepted candidates (1 party candidate + 1 declared write-in =
 *   contested -> excluded; 1 sole accepted party or declared write-in candidate with no second
 *   accepted candidate = unopposed winner without a vote).
 * - Emits one unopposed no-votes `ContestTally` (`unopposedNoVotes: true`, `votes: 0`,
 *   `isWinner: true`) for each unopposed contest; votes stay empty/null downstream.
 */
export function deriveTxUnopposedCountyTallies(
  candidates: readonly TxQualifiedCandidate[],
  electionLabel: string | null,
): readonly ContestTally[] {
  type Group = {
    readonly county: string;
    readonly office: string;
    readonly members: Map<string, TxQualifiedCandidate>;
  };

  const groups = new Map<string, Group>();
  for (const candidate of candidates) {
    if (!candidate.active) continue;
    const county = normalizeCountyName(candidate.county);
    const office = normalizeWhitespace(candidate.office);
    const name = stripIncumbentTag(candidate.name);
    if (county === '' || office === '' || name === '') continue;
    if (isExcludedTxCountyContest(county, office)) continue;

    const { key } = normalizeContestGroupingKey(county, office);
    const groupKey = `${county.toUpperCase()}|${key}`;
    let group = groups.get(groupKey);
    if (group === undefined) {
      group = { county, office, members: new Map() };
      groups.set(groupKey, group);
    }
    const memberKey = `${name.toUpperCase()}|${candidate.writeIn ? 'W' : 'B'}`;
    if (!group.members.has(memberKey)) {
      group.members.set(memberKey, { ...candidate, county, office, name });
    }
  }

  const tallies: ContestTally[] = [];
  for (const group of groups.values()) {
    const qualified = [...group.members.values()];
    if (qualified.length !== 1) continue;
    const sole = qualified[0];
    if (sole === undefined) continue;
    if (!isSafeCandidateName(sole.name)) continue;
    tallies.push({
      contestName: group.office,
      jurisdictionText: group.county,
      districtText: null,
      partyText: null,
      electionLabel,
      magnitude: 1,
      candidates: [
        {
          name: sole.name,
          partyText: sole.party,
          votes: 0,
          writeIn: sole.writeIn,
          isWinner: true,
        },
      ],
      writeInTotal: 0,
      unopposedNoVotes: true,
    });
  }

  return sortTallies(tallies);
}

/**
 * Parses a stored Texas Secretary of State qualified county candidates export (Bootstrap card HTML,
 * tabular HTML, CSV, or Civix JSON/NDJSON) into all parsed `TxQualifiedCandidate[]` rows (including
 * both contested and unopposed races) while dropping all personal contact fields.
 */
export function parseTxQualifiedCandidates(raw: Uint8Array): readonly TxQualifiedCandidate[] {
  const text = stripBom(decodeText(raw)).trim();
  if (text === '') {
    throw new ResultsFormatError(SOURCE_ID, 'empty qualified candidate export');
  }
  if (text.startsWith('[') || text.startsWith('{')) {
    return parseTxQualifiedCandidatesJson(text);
  }
  if (text.startsWith('<') || /<(?:table|h3)\b/iu.test(text)) {
    return parseTxQualifiedCandidatesHtml(text);
  }
  return parseTxQualifiedCandidatesCsv(text);
}

/**
 * Parses a stored Texas Secretary of State qualified county candidates export (HTML report, CSV
 * export, or Civix JSON/NDJSON) into unopposed `ContestTally[]` rows.
 */
export function parseTxSosUnopposed(raw: Uint8Array, date: string): readonly ContestTally[] {
  const year = date.slice(0, 4);
  const label = /^\d{4}$/u.test(year) ? `${year} General Election` : 'General Election';
  const candidates = parseTxQualifiedCandidates(raw);

  if (candidates.length === 0) {
    throw new ResultsFormatError(
      SOURCE_ID,
      'qualified candidate export holds no county candidates',
    );
  }
  return deriveTxUnopposedCountyTallies(candidates, label);
}

/** Builds the URL-encoded POST body for `getQualifiedCandidatesInfo.do` county candidate query. */
export function buildTxQualifiedCountyPostBody(electionId: string): Uint8Array {
  const params = new URLSearchParams({
    idElection: electionId,
    cdOfficeType: 'C',
    cdFlow: 'S',
    results: 'R',
  });
  return new TextEncoder().encode(params.toString());
}

/** Builds the URL-encoded POST body to list elections for a year on `getQualifiedCandidatesInfo.do`. */
export function buildTxQualifiedYearPostBody(year: number): Uint8Array {
  const params = new URLSearchParams({
    electionYear: String(year),
    cdFlow: 'S',
  });
  return new TextEncoder().encode(params.toString());
}

async function resolveGeneralElectionId(ctx: RunContext, date: string): Promise<string | null> {
  const known = TX_KNOWN_GENERAL_ELECTION_IDS[date];
  if (known !== undefined) return known;

  const year = Number(date.slice(0, 4));
  if (!Number.isInteger(year) || year < TX_SOS_UNOPPOSED_FIRST_YEAR || year % 2 !== 0) return null;
  if (novemberElectionDay(year) !== date) return null;

  const listed = await ctx.fetcher.fetch({
    url: TX_SOS_QUALIFIED_URL,
    class: 'adapter',
    method: 'POST',
    body: buildTxQualifiedYearPostBody(year),
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    state: 'TX',
  });
  if (listed.kind === 'error' && listed.status === 404) return null;
  if (listed.kind !== 'ok') {
    throw new ResultsFetchError(
      SOURCE_ID,
      listed.kind === 'error' || listed.kind === 'disallowed' ? listed.reason : listed.kind,
    );
  }
  const bytes = await ctx.bucket.getBytes(listed.cacheKey);
  if (bytes === null) {
    throw new ResultsFetchError(SOURCE_ID, 'not_cached');
  }
  const options = parseTxQualifiedElectionIds(decodeText(bytes), year);
  return options[0]?.electionId ?? null;
}

export const SOURCE: StateResultsSource = {
  id: SOURCE_ID,
  state: 'TX',
  status: 'export',
  resolver: 'filing_map',
  certifiedLabel: null,
  parserVersion: 1,

  listDates(ctx: RunContext): Promise<readonly string[] | null> {
    const currentYear = Number(ctx.today.slice(0, 4));
    if (!Number.isInteger(currentYear)) return Promise.resolve(null);
    const dates: string[] = [];
    for (let year = TX_SOS_UNOPPOSED_FIRST_YEAR; year <= currentYear; year += 2) {
      const electionDate = novemberElectionDay(year);
      if (electionDate < ctx.today) {
        dates.push(electionDate);
      }
    }
    return Promise.resolve(dates.length > 0 ? dates : null);
  },

  async fetchDate(
    ctx: RunContext,
    date: string,
    previous: StoredExport | null,
  ): Promise<StoredExport | null> {
    const year = Number(date.slice(0, 4));
    if (
      !Number.isInteger(year) ||
      year < TX_SOS_UNOPPOSED_FIRST_YEAR ||
      year % 2 !== 0 ||
      novemberElectionDay(year) !== date
    ) {
      return null;
    }

    const electionId = await resolveGeneralElectionId(ctx, date);
    if (electionId === null) return null;

    const sourceUrl = `${TX_SOS_QUALIFIED_URL}#idElection=${electionId}&cdOfficeType=C`;
    const localSnapshotPath =
      resolveTxLocalSnapshotPath(electionId, ctx.env.TX_SOS_UNOPPOSED_SNAPSHOT_PATH) ??
      resolveTxLocalSnapshotPath(electionId, ctx.env.OWNER_SAVES_DIR);
    if (localSnapshotPath !== null) {
      const rawDiskBytes = new Uint8Array(readFileSync(localSnapshotPath));
      // Strip all addresses, phone numbers, emails, and private contact details before storing.
      const sanitizedBytes = sanitizeTxQualifiedCandidatesToJsonBytes(rawDiskBytes);
      const key = exportKey(
        SOURCE,
        date,
        ctx.today,
        storedFileName(`${electionId}-county-candidates.json`),
      );
      const written = await ctx.bucket.putBytes(key, sanitizedBytes, 'application/json');
      if (previous !== null && previous.sha256 === written.sha256) {
        const verifiedAt = ctx.now.toISOString();
        const sidecarKey = `${previous.objectKey}.json`;
        const existingSidecar = await ctx.bucket.getJson(sidecarKey, ExportSidecarSchema);
        if (existingSidecar !== null) {
          await ctx.bucket.putJson(
            sidecarKey,
            { ...existingSidecar, verified_at: verifiedAt },
            ExportSidecarSchema,
          );
        }
        return null;
      }
      const fetchedAt = ctx.now.toISOString();
      await ctx.bucket.putJson(
        `${key}.json`,
        {
          url: sourceUrl,
          fetched_at: fetchedAt,
          sha256: written.sha256,
          etag: null,
          last_modified: null,
          bytes: written.bytes,
        },
        ExportSidecarSchema,
      );
      return {
        date,
        objectKey: key,
        url: sourceUrl,
        sha256: written.sha256,
        etag: null,
        lastModified: null,
        fetchedAt,
      };
    }

    const fetched = await ctx.fetcher.fetch({
      url: TX_SOS_QUALIFIED_URL,
      class: 'adapter',
      method: 'POST',
      body: buildTxQualifiedCountyPostBody(electionId),
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      state: 'TX',
    });
    if (fetched.kind === 'error' && fetched.status === 404) return null;
    if (fetched.kind !== 'ok') {
      throw new ResultsFetchError(
        SOURCE_ID,
        fetched.kind === 'error' || fetched.kind === 'disallowed' ? fetched.reason : fetched.kind,
      );
    }
    const bytes = await ctx.bucket.getBytes(fetched.cacheKey);
    if (bytes === null) {
      throw new ResultsFetchError(SOURCE_ID, 'not_cached');
    }

    if (previous !== null && previous.sha256 === fetched.sha256) {
      const verifiedAt = ctx.now.toISOString();
      const sidecarKey = `${previous.objectKey}.json`;
      const existingSidecar = await ctx.bucket.getJson(sidecarKey, ExportSidecarSchema);
      if (existingSidecar !== null) {
        await ctx.bucket.putJson(
          sidecarKey,
          { ...existingSidecar, verified_at: verifiedAt },
          ExportSidecarSchema,
        );
      }
      return null;
    }

    const key = exportKey(
      SOURCE,
      date,
      ctx.today,
      storedFileName(`${electionId}-county-candidates.html`),
    );
    const written = await ctx.bucket.putBytes(key, bytes, fetched.contentType ?? 'text/html');
    const fetchedAt = ctx.now.toISOString();
    await ctx.bucket.putJson(
      `${key}.json`,
      {
        url: sourceUrl,
        fetched_at: fetchedAt,
        sha256: written.sha256,
        etag: fetched.etag,
        last_modified: fetched.lastModified,
        bytes: written.bytes,
      },
      ExportSidecarSchema,
    );
    return {
      date,
      objectKey: key,
      url: sourceUrl,
      sha256: written.sha256,
      etag: fetched.etag,
      lastModified: fetched.lastModified,
      fetchedAt,
    };
  },

  parse(raw: Uint8Array, date: string): Promise<readonly ContestTally[]> {
    return Promise.resolve().then(() => parseTxSosUnopposed(raw, date));
  },
};
