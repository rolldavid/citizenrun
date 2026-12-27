// Pennsylvania Democratic and Republican State Committee members elected at the May 19, 2026
// General Primary (25 P.S. §§ 2831(a), 2834; four-year term through May 21, 2030), read from the
// owner-saved Pennsylvania Department of State ElectionInfo candidate database export (election
// 116). The live host sits behind an interstitial challenge, so this reader never makes live HTTP
// requests and reads only verified owner-saved exports from the bucket.
//
// Zero personal data: drops candidate residence and contact columns (Municipality, Address,
// MailingAddress, HomeAddress, Email, Phone, Zip) strictly in memory before building any row or
// quote, and rejects any row carrying contact data via `rowCarriesContact`.
import { createHash } from 'node:crypto';
import { parse as parseCsv } from 'csv-parse/sync';
import { bucketKeys } from '../../lib/bucket.ts';
import type { RunContext } from '../../lib/runner.ts';
import { XlsxFormatError } from '../../lib/xlsx.ts';
import { readFirstSheetSync } from '../../lib/xlsx-sync.ts';
import { readOwnerSavesIndex } from '../../owner-saves/index-file.ts';
import { extOf, saveIdOf } from '../../owner-saves/match.ts';
import { cleanPartyHolder, partyPersonId, validIsoDay } from './clarity-party-shared.ts';
import { cleanRows, countsOf, directoryRow, rowCarriesContact, words } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, HolderName } from './types.ts';

export const SOURCE_IDS = ['pa-state-committee'] as const;

const DIRECTORY = SOURCE_IDS[0];
export const PA_DOS_CANDIDATE_DB_ITEM_ID = 'pa-dos-candidate-database';
export const PA_DOS_CANDIDATE_DB_URL =
  'https://www.pavoterservices.pa.gov/ElectionInfo/ElectionInfo.aspx';

const SEP = ' … ';
const MAX_SAVE_BYTES = 25_000_000;
const PRIMARY_DATE = '2026-05-19';
const NEXT_PRIMARY_DATE = '2030-05-21';

export const PA_STATE_COMMITTEE: DirectorySource = {
  key: DIRECTORY,
  state: 'PA',
  name: 'Pennsylvania State Committee Members Elected May 19, 2026',
  publisher: 'Pennsylvania Department of State',
  url: PA_DOS_CANDIDATE_DB_URL,
  hosts: ['www.pavoterservices.pa.gov'],
  form: 'json',
  cadence: 'monthly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-27',
  },
  fields: [
    'officeTitle',
    'bodyName',
    'seat',
    'holder',
    'party',
    'selection',
    'termStart',
    'termEnd',
    'asOf',
  ],
  notes:
    'Reads Democratic and Republican State Committee primary winners (May 19, 2026; election 116) from the owner-saved Pennsylvania Department of State ElectionInfo candidate database export. Never requests the live host and drops all residence and contact fields strictly in memory.',
};

export const PA_STATE_COMMITTEE_SOURCES: readonly DirectorySource[] = [PA_STATE_COMMITTEE] as const;

const PA_COUNTIES: ReadonlyMap<string, string> = new Map(
  [
    'Adams',
    'Allegheny',
    'Armstrong',
    'Beaver',
    'Bedford',
    'Berks',
    'Blair',
    'Bradford',
    'Bucks',
    'Butler',
    'Cambria',
    'Cameron',
    'Carbon',
    'Centre',
    'Chester',
    'Clarion',
    'Clearfield',
    'Clinton',
    'Columbia',
    'Crawford',
    'Cumberland',
    'Dauphin',
    'Delaware',
    'Elk',
    'Erie',
    'Fayette',
    'Forest',
    'Franklin',
    'Fulton',
    'Greene',
    'Huntingdon',
    'Indiana',
    'Jefferson',
    'Juniata',
    'Lackawanna',
    'Lancaster',
    'Lawrence',
    'Lebanon',
    'Lehigh',
    'Luzerne',
    'Lycoming',
    'McKean',
    'Mercer',
    'Mifflin',
    'Monroe',
    'Montgomery',
    'Montour',
    'Northampton',
    'Northumberland',
    'Perry',
    'Philadelphia',
    'Pike',
    'Potter',
    'Schuylkill',
    'Snyder',
    'Somerset',
    'Sullivan',
    'Susquehanna',
    'Tioga',
    'Union',
    'Venango',
    'Warren',
    'Washington',
    'Wayne',
    'Westmoreland',
    'Wyoming',
    'York',
  ].map((name) => [name.toLowerCase(), name]),
);

// Known spelling variant in the Pennsylvania Department of State candidate database export.
const COUNTY_ALIASES: Readonly<Record<string, string>> = {
  green: 'Greene',
  mckean: 'McKean',
};

// Berks County Republican State Committee seat 10 differs by 27 votes between the statewide
// candidate database and the county summary file; hold Berks Republican state committee winners
// until reconciled against the certified county canvass.
const HELD_COUNTY_PARTIES: ReadonlySet<string> = new Set(['Berks|republican']);

const INACTIVE_STATUS_RE = /\b(?:withdrawn|declined|inactive|disqualified|removed)\b/iu;
const STATE_COMMITTEE_RE = /\bSTATE\s+COMMITTEE\b/iu;

const TARGET_ELECTION_ID = '116';

type PartyKey = 'democratic' | 'republican';

type RawCandidateRecord = {
  readonly candidateName: string;
  readonly officeName: string;
  readonly partyName: string;
  readonly countyName: string;
  readonly primaryWin: boolean;
  readonly status: string;
  readonly electionName: string;
  readonly electionId: string;
};

/**
 * True ONLY when a record or file explicitly identifies the May 2026 Pennsylvania primary
 * (election 116 / 2026 Primary), refusing unlabeled spreadsheets and exports from 2002-2022 or
 * non-primary elections.
 */
export function isPa2026PrimaryElection(electionName: string, electionId: string): boolean {
  const name = words(electionName);
  const id = words(electionId);
  if (id !== '' && id !== TARGET_ELECTION_ID) return false;
  if (name !== '') {
    const years = [...name.matchAll(/\b(19\d{2}|20\d{2})\b/gu)].map((m) => m[1]);
    if (years.some((y) => y !== '2026')) return false;
    if (!/\b2026\b/u.test(name) || !/\bprimary\b/iu.test(name)) return false;
    return true;
  }
  return id === TARGET_ELECTION_ID;
}

function bannerElection2026Primary(bannerText: string): string {
  const cleaned = words(bannerText);
  if (!cleaned) return '';
  const years = [...cleaned.matchAll(/\b(19\d{2}|20\d{2})\b/gu)].map((m) => m[1]);
  if (years.some((y) => y !== '2026')) return '';
  if (/\b2026\b/u.test(cleaned) && /\bprimary\b/iu.test(cleaned)) {
    return cleaned;
  }
  if (/\belection(?:\s+(?:id|no\.?|number|#))?\s*[:#-]?\s*116\b/iu.test(cleaned)) {
    return '2026 General Primary (Election 116)';
  }
  return '';
}

function saveMatchesElection116Name(fileName: string): boolean {
  return (
    /(?:^|[-_.])116(?:[-_.]|$)/iu.test(fileName) ||
    /2026[-_.\s]*(?:general[-_.\s]*)?primary/iu.test(fileName)
  );
}

/** True while the May 19, 2026 four-year PA state committee term is active. */
export function paStateCommitteePeriod(day: string): boolean {
  return validIsoDay(day) && day >= '2026-05-20' && day < '2030-05-22';
}

function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function isZipBytes(raw: Uint8Array): boolean {
  return (
    raw.byteLength >= 4 && raw[0] === 0x50 && raw[1] === 0x4b && raw[2] === 0x03 && raw[3] === 0x04
  );
}

function cleanField(value: unknown): string {
  if (typeof value === 'string') return words(value);
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return '';
}

function isPrimaryWinnerFlag(value: unknown): boolean {
  if (value === true || value === 1) return true;
  if (typeof value !== 'string') return false;
  return /^(?:true|y|yes|won|winner|1)$/iu.test(words(value));
}

function normalizeParty(raw: string): PartyKey | null {
  const lowered = words(raw).toLowerCase();
  if (lowered === 'democratic' || lowered === 'democrat' || lowered === 'dem' || lowered === 'd') {
    return 'democratic';
  }
  if (lowered === 'republican' || lowered === 'rep' || lowered === 'r') {
    return 'republican';
  }
  return null;
}

export function normalizePaCounty(raw: string): string | null {
  const cleaned = words(raw)
    .replace(/\s+county$/iu, '')
    .trim();
  if (!cleaned) return null;
  const lowered = cleaned.toLowerCase();
  const aliased = COUNTY_ALIASES[lowered];
  if (aliased !== undefined) return aliased;
  return PA_COUNTIES.get(lowered) ?? null;
}

function parseCandidateName(raw: string): HolderName | null {
  const cleaned = words(raw.replaceAll('\u00a0', ' ').replace(/[‘’]/gu, "'"));
  if (!cleaned) return null;
  // ElectionInfo exports often format names as "LAST, FIRST M" or "LAST, JR., FIRST M".
  if (cleaned.includes(',')) {
    const parts = cleaned
      .split(',')
      .map((p) => words(p))
      .filter((p) => p !== '');
    if (parts.length === 2) {
      const [firstPart, secondPart] = parts as [string, string];
      if (/^(?:Jr\.?|Junior|Sr\.?|Senior|II|III|IV|V|VI)$/iu.test(secondPart)) {
        return cleanPartyHolder(cleaned);
      }
      return cleanPartyHolder(`${secondPart} ${firstPart}`);
    }
    if (parts.length === 3) {
      const [last, mid, rest] = parts as [string, string, string];
      if (/^(?:Jr\.?|Junior|Sr\.?|Senior|II|III|IV|V|VI)$/iu.test(mid)) {
        return cleanPartyHolder(`${rest} ${last}, ${mid}`);
      }
      if (/^(?:Jr\.?|Junior|Sr\.?|Senior|II|III|IV|V|VI)$/iu.test(rest)) {
        return cleanPartyHolder(`${mid} ${last}, ${rest}`);
      }
    }
    return null;
  }
  return cleanPartyHolder(cleaned);
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function extractJsonArrayRecords(parsed: unknown): RawCandidateRecord[] | null {
  const list = Array.isArray(parsed)
    ? parsed
    : isPlainRecord(parsed) && Array.isArray(parsed['data'])
      ? parsed['data']
      : isPlainRecord(parsed) && Array.isArray(parsed['d'])
        ? parsed['d']
        : null;
  if (list === null) return null;

  const out: RawCandidateRecord[] = [];
  for (const item of list) {
    if (!isPlainRecord(item)) return null;
    if (!('CandidateName' in item) || !('OfficeName' in item)) return null;
    out.push({
      candidateName: cleanField(item['CandidateName']),
      officeName: cleanField(item['OfficeName']),
      partyName: cleanField(item['PartyName'] ?? item['Party']),
      countyName: cleanField(item['CountyName'] ?? item['County']),
      primaryWin: isPrimaryWinnerFlag(
        item['PrimaryResult'] ?? item['PrimaryWin'] ?? item['Primary Win'],
      ),
      status: cleanField(item['CandidateStatusValue'] ?? item['Status']),
      electionName: cleanField(item['ElectionName'] ?? item['Election']),
      electionId: cleanField(item['ElectionId'] ?? item['ElectionID'] ?? item['ElectionNumber']),
    });
  }
  return out;
}

function extractEmbeddedJsonFromHtml(text: string): unknown {
  const m = /(?:var|let|const)?\s*dataJson\s*=\s*(\[[\s\S]*?\])\s*;/u.exec(text);
  if (!m?.[1]) return null;
  try {
    return JSON.parse(m[1]);
  } catch {
    return null;
  }
}

function extractXlsxRecords(bytes: Uint8Array): RawCandidateRecord[] | null {
  let rows: (string | null)[][];
  try {
    rows = readFirstSheetSync(bytes);
  } catch (error) {
    if (error instanceof XlsxFormatError) return null;
    throw error;
  }
  const headerIdx = rows.findIndex((row) => {
    const first = cleanField(row[0]).toLowerCase();
    const second = cleanField(row[1]).toLowerCase();
    return (
      (first === 'name' && second === 'office') ||
      (first === 'candidatename' && second === 'officename')
    );
  });
  if (headerIdx < 0) return null;
  const header = (rows[headerIdx] ?? []).map((c) => cleanField(c).toLowerCase());
  const idx = (names: readonly string[]): number =>
    names.map((n) => header.indexOf(n)).find((i) => i >= 0) ?? -1;

  const nameIdx = idx(['name', 'candidatename']);
  const officeIdx = idx(['office', 'officename']);
  const partyIdx = idx(['party', 'partyname']);
  const countyIdx = idx(['county', 'countyname']);
  const winIdx = idx(['primary win', 'primaryresult', 'primarywin']);
  const statusIdx = idx(['status', 'candidatestatusvalue']);
  const electionIdx = idx(['election', 'electionname']);
  const electionIdIdx = idx(['electionid', 'election id', 'electionnumber', 'election number']);
  if (nameIdx < 0 || officeIdx < 0 || partyIdx < 0 || countyIdx < 0 || winIdx < 0) return null;

  const bannerText = rows
    .slice(0, headerIdx)
    .flatMap((row) => row.map((cell) => cleanField(cell)))
    .filter((cell) => cell !== '')
    .join(' ');
  const bannerElection = bannerElection2026Primary(bannerText);

  const out: RawCandidateRecord[] = [];
  for (const row of rows.slice(headerIdx + 1)) {
    const candidateName = cleanField(row[nameIdx]);
    const officeName = cleanField(row[officeIdx]);
    if (!candidateName && !officeName) continue;
    const rowElectionName = electionIdx >= 0 ? cleanField(row[electionIdx]) : '';
    const rowElectionId = electionIdIdx >= 0 ? cleanField(row[electionIdIdx]) : '';
    out.push({
      candidateName,
      officeName,
      partyName: cleanField(row[partyIdx]),
      countyName: cleanField(row[countyIdx]),
      primaryWin: isPrimaryWinnerFlag(row[winIdx]),
      status: statusIdx >= 0 ? cleanField(row[statusIdx]) : '',
      electionName: rowElectionName || bannerElection,
      electionId: rowElectionId,
    });
  }
  return out;
}

function extractCsvRecords(text: string): RawCandidateRecord[] | null {
  let rows: string[][];
  try {
    rows = parseCsv(text, { skip_empty_lines: true, bom: true, relax_column_count: true });
  } catch {
    return null;
  }
  if (rows.length < 2) return null;
  const header = (rows[0] ?? []).map((c) => cleanField(c).toLowerCase());
  const idx = (names: readonly string[]): number =>
    names.map((n) => header.indexOf(n)).find((i) => i >= 0) ?? -1;

  const nameIdx = idx(['candidatename', 'name']);
  const officeIdx = idx(['officename', 'office']);
  const partyIdx = idx(['partyname', 'party']);
  const countyIdx = idx(['countyname', 'county']);
  const winIdx = idx(['primaryresult', 'primary win', 'primarywin']);
  const statusIdx = idx(['candidatestatusvalue', 'status']);
  const electionIdx = idx(['electionname', 'election']);
  const electionIdIdx = idx(['electionid', 'election id', 'electionnumber', 'election number']);
  if (nameIdx < 0 || officeIdx < 0 || partyIdx < 0 || countyIdx < 0 || winIdx < 0) return null;

  const out: RawCandidateRecord[] = [];
  for (const row of rows.slice(1)) {
    const candidateName = cleanField(row[nameIdx]);
    const officeName = cleanField(row[officeIdx]);
    if (!candidateName && !officeName) continue;
    out.push({
      candidateName,
      officeName,
      partyName: cleanField(row[partyIdx]),
      countyName: cleanField(row[countyIdx]),
      primaryWin: isPrimaryWinnerFlag(row[winIdx]),
      status: statusIdx >= 0 ? cleanField(row[statusIdx]) : '',
      electionName: electionIdx >= 0 ? cleanField(row[electionIdx]) : '',
      electionId: electionIdIdx >= 0 ? cleanField(row[electionIdIdx]) : '',
    });
  }
  return out;
}

function decodeRecords(bytes: Uint8Array): RawCandidateRecord[] | null {
  if (isZipBytes(bytes)) return extractXlsxRecords(bytes);
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
  const trimmed = text.replace(/^\uFEFF/u, '').trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
    try {
      return extractJsonArrayRecords(JSON.parse(trimmed));
    } catch {
      return null;
    }
  }
  if (trimmed.startsWith('<')) {
    const embedded = extractEmbeddedJsonFromHtml(trimmed);
    return embedded !== null ? extractJsonArrayRecords(embedded) : null;
  }
  return extractCsvRecords(trimmed);
}

export type ParsePaStateCommitteeOptions = {
  readonly readOn: string;
  readonly savedAt?: string;
};

/**
 * Pure: parses an owner-saved Pennsylvania Department of State ElectionInfo candidate database
 * export (JSON, XLSX, CSV, or HTML with embedded `dataJson`) into Democratic and Republican State
 * Committee member rows. Drops all residence and contact fields strictly in memory.
 */
export function parsePaStateCommitteeExport(
  bytes: Uint8Array,
  opts: ParsePaStateCommitteeOptions,
): DirectoryRead {
  const invalid = { kind: 'format', directory: DIRECTORY, url: PA_DOS_CANDIDATE_DB_URL } as const;
  if (!paStateCommitteePeriod(opts.readOn)) return invalid;
  const records = decodeRecords(bytes);
  if (records === null) return invalid;

  type WinnerItem = {
    readonly county: string;
    readonly party: PartyKey;
    readonly officeName: string;
    readonly electionName: string;
    readonly holder: HolderName;
  };

  const winners: WinnerItem[] = [];
  let unread = 0;

  for (const rec of records) {
    if (!STATE_COMMITTEE_RE.test(rec.officeName)) continue;
    if (!rec.primaryWin) continue;
    if (rec.status !== '' && INACTIVE_STATUS_RE.test(rec.status)) continue;
    if (!isPa2026PrimaryElection(rec.electionName, rec.electionId)) continue;

    const party = normalizeParty(rec.partyName);
    const county = normalizePaCounty(rec.countyName);
    if (party === null || county === null) {
      unread += 1;
      continue;
    }
    if (HELD_COUNTY_PARTIES.has(`${county}|${party}`)) {
      unread += 1;
      continue;
    }
    const holder = parseCandidateName(rec.candidateName);
    if (holder === null) {
      unread += 1;
      continue;
    }
    winners.push({
      county,
      party,
      officeName: rec.officeName,
      electionName: rec.electionName || '2026 General Primary',
      holder,
    });
  }

  // Deduplicate exact person within the same county+party; withhold ambiguous duplicates.
  const seenKey = new Set<string>();
  const duplicateKey = new Set<string>();
  for (const w of winners) {
    const k = `${w.county}|${w.party}|${partyPersonId(w.holder)}`;
    if (seenKey.has(k)) duplicateKey.add(k);
    seenKey.add(k);
  }

  const candidates: DirectoryRow[] = [];
  for (const w of winners) {
    const k = `${w.county}|${w.party}|${partyPersonId(w.holder)}`;
    if (duplicateKey.has(k)) {
      unread += 1;
      continue;
    }
    const partyLabel = w.party === 'democratic' ? 'Democratic' : 'Republican';
    const row = directoryRow({
      directory: DIRECTORY,
      unit: {
        state: 'PA',
        kind: null,
        name: `${w.county} County ${partyLabel} Party`,
        county: `${w.county} County`,
      },
      officeTitle: 'Member of State Committee',
      bodyName: `Pennsylvania ${partyLabel} State Committee`,
      seat: null,
      holder: w.holder,
      party: w.party,
      selection: 'elected',
      termStart: PRIMARY_DATE,
      termEnd: NEXT_PRIMARY_DATE,
      sourceUrl: PA_DOS_CANDIDATE_DB_URL,
      quote: [
        'Pennsylvania Department of State',
        w.electionName,
        `${w.county} County`,
        partyLabel,
        w.officeName,
        w.holder.full,
      ].join(SEP),
      readOn: opts.readOn,
      ...(opts.savedAt === undefined ? {} : { savedAt: opts.savedAt }),
      asOf: PRIMARY_DATE,
    });
    if (!rowCarriesContact(row)) candidates.push(row);
  }

  const { rows, droppedContact } = cleanRows(candidates);
  if (rows.length === 0) return invalid;
  return {
    kind: 'ok',
    directory: DIRECTORY,
    rows,
    counts: countsOf(rows, 1, droppedContact, unread),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

/**
 * Reads the verified owner-saved PA Department of State candidate database export for the May 2026
 * primary (election 116) from the bucket, selecting by election rather than upload timestamp. Never
 * makes a live HTTP request; returns `refused` when no verified save is uploaded yet.
 */
export async function readPaStateCommittee(ctx: RunContext): Promise<DirectoryRead> {
  if (!paStateCommitteePeriod(ctx.today)) {
    return { kind: 'not_found', directory: DIRECTORY, url: PA_DOS_CANDIDATE_DB_URL };
  }
  const index = await readOwnerSavesIndex(ctx);
  if (!index || Date.parse(index.generated_at) > ctx.now.getTime()) {
    return { kind: 'refused', directory: DIRECTORY, url: PA_DOS_CANDIDATE_DB_URL, status: null };
  }
  const matching = index.saves
    .filter((save) => save.item_id === PA_DOS_CANDIDATE_DB_ITEM_ID && save.folder === 'pa')
    .sort((a, b) => {
      const aPreferred = saveMatchesElection116Name(a.name) ? 1 : 0;
      const bPreferred = saveMatchesElection116Name(b.name) ? 1 : 0;
      if (bPreferred !== aPreferred) return bPreferred - aPreferred;
      return Date.parse(b.saved_at) - Date.parse(a.saved_at);
    });
  if (matching.length === 0) {
    return { kind: 'refused', directory: DIRECTORY, url: PA_DOS_CANDIDATE_DB_URL, status: null };
  }
  const invalid = { kind: 'format', directory: DIRECTORY, url: PA_DOS_CANDIDATE_DB_URL } as const;
  for (const candidate of matching) {
    if (
      candidate.bytes <= 0 ||
      candidate.bytes > MAX_SAVE_BYTES ||
      Date.parse(candidate.saved_at) > Date.parse(index.generated_at) ||
      (candidate.via === 'folder'
        ? candidate.save_id !== saveIdOf(candidate.sha256)
        : !candidate.save_id.startsWith('u-'))
    ) {
      continue;
    }
    const ext = extOf(candidate.name);
    const key = bucketKeys.ownerSave(candidate.folder, candidate.save_id, ext);
    if ((await ctx.bucket.head(key))?.size !== candidate.bytes) continue;
    const bytes = await ctx.bucket.getBytes(key);
    if (!bytes || bytes.length !== candidate.bytes || sha256(bytes) !== candidate.sha256) continue;
    const savedDay = candidate.saved_at.slice(0, 10);
    if (!paStateCommitteePeriod(savedDay)) continue;
    const parsed = parsePaStateCommitteeExport(bytes, {
      readOn: savedDay,
      savedAt: candidate.saved_at,
    });
    if (parsed.kind === 'ok') return parsed;
  }
  return invalid;
}
