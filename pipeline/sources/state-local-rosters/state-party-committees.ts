// Official state political party executive and central committee rosters for Alabama and
// Connecticut:
// 1. Alabama Republican State Executive Committee (2026–2030 term, Ala. Code §§ 17-13-44, 17-13-45):
//    Combines the Alabama Republican Party's 2026 qualified candidate table (212 county/place seats
//    across all 67 counties) with the Alabama Secretary of State's certified 2026 Primary Election
//    precinct-level results archive, seating each contested plurality winner and each sole
//    unopposed qualified candidate while tracking empty seats as vacancies.
// 2. Alabama Democratic State Executive Committee (2026–2030 term, Ala. Code § 17-13-45; Alabama
//    Democratic Party Bylaws):
//    Combines the Alabama Secretary of State's 2026 Democratic Primary Election Results workbook
//    (`SDEC` sheet, contested House-district female and male seats) with the verified sole-certified
//    unopposed candidates from pages 8–15 of the Amended 2026 Democratic Candidate Certification.
// 3. Connecticut Republican State Central Committee (Conn. Gen. Stat. § 9-374):
//    Reads the Connecticut Republican Party's current party officers and all 36 State Senate district
//    State Central Committee seats (two members per district), discarding biography prose and
//    mailto links at parse time.
// 4. Connecticut Democratic State Central Committee (Conn. Gen. Stat. § 9-374):
//    Reads the Connecticut Democratic Party's officers and all 36 State Senate district State
//    Central Committee seats (two members per district), streaming transiently and stripping all
//    personal email addresses before extracting names and quotes.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { IsoDateSchema, SafeUrlSchema, looksPersonal } from '@citizenrun/shared';
import { load } from 'cheerio';
import ExcelJS from 'exceljs';
import { z } from 'zod';
import { dataDir } from '../../lib/paths.ts';
import type { RunContext } from '../../lib/runner.ts';
import { parseYamlWith } from '../../lib/yaml.ts';
import { readBiffWorkbook } from '../state-results/al.ts';
import { withZip } from '../state-results/read.ts';
import {
  PARTY_SEP,
  cleanPartyHolder,
  finalizePartyRead,
  partyPersonId,
  validIsoDay,
} from './ess-party-shared.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  hasUnsafeComma,
  holderName,
  readFailure,
  rowCarriesContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, HolderName } from './types.ts';

export const SOURCE_IDS = [
  'al-republican-state-executive-committee',
  'al-democratic-state-executive-committee',
  'ct-republican-state-central-committee',
  'ct-democratic-state-central-committee',
] as const;

export const AL_GOP_SEC_QUALIFIED_URL = 'https://algop.org/qualified-2026-sec-candidates/';
export const AL_SOS_2026_PRIMARY_ZIP_URL =
  'https://www.sos.alabama.gov/sites/default/files/election-data/2026-07/2026_Primary_Election.zip';
export const AL_SOS_2026_DEM_PRIMARY_XLSX_URL =
  'https://www.sos.alabama.gov/sites/default/files/election-2026/2026%20Democratic%20Primary%20Election%20Results.xlsx';
export const AL_SOS_2026_DEM_CERT_PDF_URL =
  'https://www.sos.alabama.gov/sites/default/files/election-2026/Amended2026DemocratCertification.pdf';
export const AL_DEM_SEC_UNOPPOSED_FILE = 'al-democratic-sec-2026-unopposed.yaml';

export const CT_GOP_OFFICERS_URL = 'https://ct.gop/about-your-party/party-officers/';
export const CT_DEMS_DSCC_URL = 'https://www.ctdems.org/dscc';

const AL_TERM_START = '2026-05-19';
const AL_TERM_END = '2030-05-21';

const MAX_HTML_BYTES = 3_000_000;
const MAX_WORKBOOK_BYTES = 5_000_000;
const MAX_ZIP_BYTES = 15_000_000;

export const AL_REPUBLICAN_STATE_EXECUTIVE_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'AL',
  name: 'Alabama Republican State Executive Committee (2026–2030)',
  publisher: 'Alabama Republican Party and Alabama Secretary of State',
  url: AL_GOP_SEC_QUALIFIED_URL,
  hosts: ['algop.org', 'www.sos.alabama.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://algop.org/privacy-policy/',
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
    'termYears',
  ],
  notes:
    '2026–2030 Alabama Republican State Executive Committee winners across all 67 counties (212 places) combining the Alabama Republican Party qualified 2026 SEC candidate table with the Alabama Secretary of State 2026 Primary Election results archive. Zero personal contact fields.',
};

export const AL_DEMOCRATIC_STATE_EXECUTIVE_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[1],
  state: 'AL',
  name: 'Alabama Democratic State Executive Committee (2026–2030)',
  publisher: 'Alabama Secretary of State',
  url: AL_SOS_2026_DEM_PRIMARY_XLSX_URL,
  hosts: ['www.sos.alabama.gov'],
  form: 'xlsx',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: 'https://www.sos.alabama.gov/alabama-votes/voter/election-data',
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
    'termYears',
  ],
  notes:
    '2026–2030 Alabama State Democratic Executive Committee winners across Alabama House Districts 1–105 (one female and one male member per district) combining the certified 2026 Democratic Primary Election Results workbook (SDEC sheet) with sole-certified unopposed candidates from the Amended 2026 Democratic Candidate Certification. Zero personal contact fields.',
};

export const CT_REPUBLICAN_STATE_CENTRAL_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[2],
  state: 'CT',
  name: 'Connecticut Republican Party Officers and State Central Committee',
  publisher: 'Connecticut Republican Party',
  url: CT_GOP_OFFICERS_URL,
  hosts: ['ct.gop'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://ct.gop/privacy-policy/',
    sentence: null,
    readOn: '2026-12-27',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'party', 'asOf'],
  notes:
    'Current Connecticut Republican Party officers and 72 State Central Committee members across all 36 State Senate districts (Conn. Gen. Stat. § 9-374). Drops biography prose and mailto links at parse time.',
};

export const CT_DEMOCRATIC_STATE_CENTRAL_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[3],
  state: 'CT',
  name: 'Connecticut Democratic State Central Committee',
  publisher: 'Connecticut Democratic Party',
  url: CT_DEMS_DSCC_URL,
  hosts: ['www.ctdems.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: 'https://www.ctdems.org/privacy-policy',
    sentence: null,
    readOn: '2026-12-27',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'party'],
  notes:
    'Current Connecticut Democratic Party officers and 72 Democratic State Central Committee members across all 36 State Senate districts (Conn. Gen. Stat. § 9-374). Streams transiently and strips all personal email addresses at parse time.',
};

export const STATE_PARTY_COMMITTEE_SOURCES: readonly DirectorySource[] = [
  AL_REPUBLICAN_STATE_EXECUTIVE_COMMITTEE,
  AL_DEMOCRATIC_STATE_EXECUTIVE_COMMITTEE,
  CT_REPUBLICAN_STATE_CENTRAL_COMMITTEE,
  CT_DEMOCRATIC_STATE_CENTRAL_COMMITTEE,
] as const;

export function alStatePartyPeriod(day: string): boolean {
  return validIsoDay(day) && day >= AL_TERM_START && day < '2030-05-22';
}

export function ctStatePartyPeriod(day: string): boolean {
  return validIsoDay(day) && day >= '2025-01-01' && day < '2029-01-01';
}

// ---------------------------------------------------------------------------------------------
// Shared transient streaming helper

async function streamUrlBytes(
  ctx: RunContext,
  key: string,
  state: string,
  url: string,
  maxBytes: number,
): Promise<
  | { readonly ok: true; readonly bytes: Uint8Array }
  | { readonly ok: false; readonly read: DirectoryRead }
> {
  const parts: Uint8Array[] = [];
  let total = 0;
  const result = await ctx.fetcher.stream(
    {
      url,
      state,
      class: 'adapter',
      transientStream: true,
      maxBytes,
      followRedirect: () => false,
    },
    async (body) => {
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array)) return 'abort';
        total += chunk.byteLength;
        if (total > maxBytes) return 'abort';
        parts.push(chunk);
      }
      return 'done';
    },
  );
  if (result.kind !== 'streamed') {
    return { ok: false, read: readFailure(key, failureOf(url, result)) };
  }
  if (result.aborted || result.status !== 200 || result.finalUrl !== url) {
    return { ok: false, read: { kind: 'fetch_error', directory: key, url } };
  }
  return { ok: true, bytes: new Uint8Array(Buffer.concat(parts)) };
}

function cleanCommitteeHolder(raw: string): HolderName | null {
  const normalized = words(
    raw
      .replaceAll('\u00a0', ' ')
      .replace(/[‘’]/gu, "'")
      .replace(/[“”]/gu, '"')
      .replace(/^the\s+honorable\s+/iu, ''),
  );
  if (!normalized || looksPersonal(normalized)) return null;
  const fromParty = cleanPartyHolder(normalized);
  if (fromParty !== null) return fromParty;
  // Preserve ballot names with nicknames in quotes if cleanPartyHolder rejected quotes or formatting.
  const withoutNickname = words(normalized.replace(/"[^"]*"/gu, ' '));
  if (!withoutNickname || looksPersonal(withoutNickname)) return null;
  const holder = holderName(withoutNickname);
  if (holder === null || !holder.first || !holder.last || hasUnsafeComma(withoutNickname, holder)) {
    return null;
  }
  return holder;
}

// ---------------------------------------------------------------------------------------------
// 1. Alabama Republican State Executive Committee (ALGOP qualified table + AL SOS primary ZIP)

export type AlGopQualifiedPlace = {
  readonly position: string;
  readonly county: string;
  readonly seatLabel: string;
  readonly canonicalKey: string;
  readonly candidates: readonly string[];
};

export type AlSrecContestTally = {
  readonly rawContest: string;
  readonly votesByCandidate: ReadonlyMap<string, number>;
};

export function canonicalAlGopPlaceKey(raw: string): string {
  let s = raw
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/\bstate\s+rep(?:ublican)?\.?\s+exec(?:utive)?\.?\s+comm(?:ittee)?\.?\s*/gu, '')
    .replace(/\(rep\)/gu, '')
    .replace(/\bst\.?\s+clair\b/gu, 'saint clair')
    .replace(/\bpl\.?(?=\s|\d|$)/gu, 'place')
    .replace(/\bdist\.?(?=\s|\d|$)/gu, 'district')
    .replace(/\bno\.?\s*/gu, '')
    .replace(/[^a-z0-9&]+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
  // Jefferson County ballots invert District and Place (`Place 1 District 3` vs `District 3 Place 1`).
  s = s.replace(/\bplace\s+(\d+)\s+district\s+(\d+(?:\s*&\s*\d+)?)\b/u, 'district $2 place $1');
  return s;
}

function decodeBasicEntities(html: string): string {
  return html
    .replace(/&nbsp;/giu, ' ')
    .replace(/&amp;/giu, '&')
    .replace(/&#8217;|&#x2019;|&rsquo;/giu, "'")
    .replace(/&#8216;|&#x2018;|&lsquo;/giu, "'")
    .replace(/&#8220;|&#8221;|&#x201c;|&#x201d;|&ldquo;|&rdquo;/giu, '"')
    .replace(/&quot;/giu, '"');
}

function cleanAlGopSeatLabel(rawTail: string): string {
  return words(rawTail.replace(/\.+$/u, ''))
    .replace(/\b(District\s+\d+(?:\s*&\s*\d+)?)\s+(Place\s+\d+)\b/iu, '$1, $2')
    .replace(/\b(At\s+Large)\s+(Place\s+\d+)\b/iu, '$1, $2');
}

export function parseAlGopQualifiedTable(html: string): readonly AlGopQualifiedPlace[] | null {
  const $ = load(html);
  const title = words($('title').text());
  if (
    !/Qualified\s+2026\s+SEC/iu.test(title) &&
    !/Qualified\s+2026\s+SEC/iu.test(words($('h1').first().text()))
  ) {
    return null;
  }
  const table = $('table').first();
  if (table.length === 0) return null;

  const places: AlGopQualifiedPlace[] = [];
  table.find('tr').each((idx, tr) => {
    const tds = $(tr).find('td');
    if (tds.length < 2) return;
    if (idx === 0 && /position/iu.test(words($(tds[0]).text()))) return;

    const position = words($(tds[0]).text()).replace(/\.+$/u, '');
    const m = /^([A-Za-z. ]+?)\s+County\s+(.+)$/iu.exec(position);
    if (!m?.[1] || !m[2]) return;
    const county = words(m[1]);
    const seatLabel = cleanAlGopSeatLabel(m[2]);

    const cellHtml = $(tds[1]).html() ?? '';
    const candidates = decodeBasicEntities(
      cellHtml
        .replace(/<br\s*\/?>/giu, '\n')
        .replace(/<\/(?:p|div|li)>/giu, '\n')
        .replace(/<[^>]+>/gu, ''),
    )
      .split('\n')
      .map((line) => words(line))
      .filter((line) => line.length > 0 && !/^(?:no\s+qualified|none|n\/a|vacant)$/iu.test(line));

    places.push({
      position,
      county,
      seatLabel,
      canonicalKey: canonicalAlGopPlaceKey(position),
      candidates,
    });
  });

  return places.length >= 1 ? places : null;
}

export async function parseAlPrimaryZipSrecContests(
  zipBytes: Uint8Array,
): Promise<ReadonlyMap<string, AlSrecContestTally>> {
  const contests = new Map<string, { rawContest: string; votesByCandidate: Map<string, number> }>();
  await withZip('al-republican-state-executive-committee', zipBytes, async (zip) => {
    for (const entryName of zip.names) {
      if (!/\.xls$/iu.test(entryName)) continue;
      const workbookBytes = new Uint8Array(await zip.read(entryName));
      const sheets = readBiffWorkbook(workbookBytes);
      for (const sheet of sheets) {
        for (const row of sheet.rows) {
          const contest = words(String(row[0] ?? ''));
          if (!/state\s+rep(?:ublican)?\.?\s+exec(?:utive)?\.?\s+comm/iu.test(contest)) continue;
          const cand = words(String(row[2] ?? ''));
          if (!cand || /^(?:over votes|under votes|write-?in|total)$/iu.test(cand)) continue;
          let sum = 0;
          for (let i = 3; i < row.length; i++) {
            const n = Number(row[i]);
            if (Number.isFinite(n)) sum += n;
          }
          const key = canonicalAlGopPlaceKey(contest);
          let entry = contests.get(key);
          if (entry === undefined) {
            entry = { rawContest: contest, votesByCandidate: new Map() };
            contests.set(key, entry);
          }
          entry.votesByCandidate.set(cand, (entry.votesByCandidate.get(cand) ?? 0) + sum);
        }
      }
    }
  });
  return contests;
}

function pluralityWinner(
  votesByCandidate: ReadonlyMap<string, number>,
): { readonly winner: string; readonly votes: number } | null {
  const ranked = [...votesByCandidate.entries()].sort((a, b) => b[1] - a[1]);
  const top = ranked[0];
  if (top === undefined || top[1] <= 0) return null;
  const second = ranked[1];
  if (second !== undefined && second[1] === top[1]) return null;
  return { winner: top[0], votes: top[1] };
}

export function buildAlRepublicanStateExecutiveCommitteeRows(input: {
  readonly places: readonly AlGopQualifiedPlace[];
  readonly contests: ReadonlyMap<string, AlSrecContestTally>;
  readonly day: string;
}): DirectoryRead {
  const key = SOURCE_IDS[0];
  if (!alStatePartyPeriod(input.day) || input.places.length === 0) {
    return { kind: 'format', directory: key, url: AL_GOP_SEC_QUALIFIED_URL };
  }

  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();
  let vacantOrUnresolved = 0;

  for (const place of input.places) {
    const primaryContest = input.contests.get(place.canonicalKey);
    let rawWinner: string | null = null;
    let sourceUrl = AL_GOP_SEC_QUALIFIED_URL;
    let quote: string;

    if (primaryContest !== undefined) {
      const winner = pluralityWinner(primaryContest.votesByCandidate);
      if (winner === null) {
        vacantOrUnresolved++;
        continue;
      }
      rawWinner = winner.winner;
      sourceUrl = AL_SOS_2026_PRIMARY_ZIP_URL;
      quote = [
        'Alabama Secretary of State 2026 Primary',
        primaryContest.rawContest,
        `${winner.winner} (${String(winner.votes)} votes)`,
      ].join(PARTY_SEP);
    } else if (place.candidates.length === 1 && place.candidates[0] !== undefined) {
      rawWinner = place.candidates[0];
      quote = [
        'Alabama Republican Party Qualified 2026 SEC Candidates',
        `${place.county} County, ${place.seatLabel}`,
        `${rawWinner} (unopposed)`,
      ].join(PARTY_SEP);
    } else {
      vacantOrUnresolved++;
      continue;
    }

    const holder = cleanCommitteeHolder(rawWinner);
    if (holder === null) {
      vacantOrUnresolved++;
      continue;
    }

    const dedupe = `${place.county.toLowerCase()}|${place.seatLabel.toLowerCase()}|${partyPersonId(holder)}`;
    if (seen.has(dedupe)) continue;
    seen.add(dedupe);

    const row = directoryRow({
      directory: key,
      unit: {
        state: 'AL',
        kind: null,
        name: `${place.county} County Republican Party`,
        county: `${place.county} County`,
      },
      officeTitle: 'State Executive Committee Member',
      bodyName: 'Alabama Republican State Executive Committee',
      seat: place.seatLabel,
      holder,
      party: 'republican',
      selection: 'elected',
      termStart: AL_TERM_START,
      termEnd: AL_TERM_END,
      termYears: 4,
      bodyPage: AL_GOP_SEC_QUALIFIED_URL,
      sourceUrl,
      quote,
      readOn: input.day,
      asOf: AL_TERM_START,
    });
    if (!rowCarriesContact(row)) rows.push(row);
  }

  return finalizePartyRead(key, AL_GOP_SEC_QUALIFIED_URL, rows, vacantOrUnresolved);
}

export async function parseAlRepublicanStateExecutiveCommittee(
  html: string,
  zipBytes: Uint8Array,
  day: string,
): Promise<DirectoryRead> {
  const key = SOURCE_IDS[0];
  if (!alStatePartyPeriod(day)) {
    return { kind: 'format', directory: key, url: AL_GOP_SEC_QUALIFIED_URL };
  }
  const places = parseAlGopQualifiedTable(html);
  if (places === null) {
    return { kind: 'format', directory: key, url: AL_GOP_SEC_QUALIFIED_URL };
  }
  let contests: ReadonlyMap<string, AlSrecContestTally>;
  try {
    contests = await parseAlPrimaryZipSrecContests(zipBytes);
  } catch {
    return { kind: 'format', directory: key, url: AL_SOS_2026_PRIMARY_ZIP_URL };
  }
  return buildAlRepublicanStateExecutiveCommitteeRows({ places, contests, day });
}

export async function readAlRepublicanStateExecutiveCommittee(
  ctx: RunContext,
): Promise<DirectoryRead> {
  const key = SOURCE_IDS[0];
  if (!alStatePartyPeriod(ctx.today)) {
    return { kind: 'not_found', directory: key, url: AL_GOP_SEC_QUALIFIED_URL };
  }
  const htmlFetch = await streamUrlBytes(ctx, key, 'AL', AL_GOP_SEC_QUALIFIED_URL, MAX_HTML_BYTES);
  if (!htmlFetch.ok) return htmlFetch.read;
  const zipFetch = await streamUrlBytes(ctx, key, 'AL', AL_SOS_2026_PRIMARY_ZIP_URL, MAX_ZIP_BYTES);
  if (!zipFetch.ok) return zipFetch.read;

  const html = new TextDecoder().decode(htmlFetch.bytes);
  return parseAlRepublicanStateExecutiveCommittee(html, zipFetch.bytes, ctx.today);
}

// ---------------------------------------------------------------------------------------------
// 2. Alabama Democratic State Executive Committee (AL SOS SDEC workbook + certified unopposed YAML)

const AlDemUnopposedEntrySchema = z
  .strictObject({
    district: z.int().min(1).max(105),
    gender: z.enum(['female', 'male']),
    name: z.string().trim().min(2).max(160),
    page: z.int().min(8).max(15),
  })
  .superRefine((entry, ctx) => {
    if (looksPersonal(entry.name) || cleanCommitteeHolder(entry.name) === null) {
      ctx.addIssue({
        code: 'custom',
        path: ['name'],
        message: `invalid or personal SDEC candidate name: ${entry.name}`,
      });
    }
  });

export const AlDemSecUnopposedFileSchema = z
  .strictObject({
    schema_version: z.literal(1),
    state: z.literal('AL'),
    party: z.literal('democratic'),
    certification_date: IsoDateSchema,
    election_date: IsoDateSchema,
    term_start: IsoDateSchema,
    term_end: IsoDateSchema,
    term_years: z.literal(4),
    source_url: SafeUrlSchema,
    read_on: IsoDateSchema,
    unopposed: z.array(AlDemUnopposedEntrySchema).min(1),
  })
  .superRefine((file, ctx) => {
    const seen = new Set<string>();
    for (let i = 0; i < file.unopposed.length; i++) {
      const entry = file.unopposed[i];
      if (!entry) continue;
      const seatKey = `${String(entry.district)}:${entry.gender}`;
      if (seen.has(seatKey)) {
        ctx.addIssue({
          code: 'custom',
          path: ['unopposed', i],
          message: `duplicate unopposed seat ${seatKey}`,
        });
      }
      seen.add(seatKey);
    }
  });

export type AlDemSecUnopposedFile = z.infer<typeof AlDemSecUnopposedFileSchema>;

export async function loadAlDemSecUnopposed(
  filePath: string = join(dataDir(), AL_DEM_SEC_UNOPPOSED_FILE),
): Promise<AlDemSecUnopposedFile> {
  const raw = await readFile(filePath, 'utf8');
  return parseYamlWith(raw, filePath, AlDemSecUnopposedFileSchema);
}

export type AlDemContestedSeat = {
  readonly district: number;
  readonly gender: 'female' | 'male';
  readonly winner: string;
  readonly votes: number;
};

function numericExcelValue(value: unknown): number {
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  if (typeof value === 'object' && value !== null && 'result' in value) {
    const res = (value as { readonly result?: unknown }).result;
    return typeof res === 'number' && Number.isFinite(res) ? res : Number(res ?? 0) || 0;
  }
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? n : 0;
}

export async function parseAlDemPrimarySdecWorkbook(
  xlsxBytes: Uint8Array,
): Promise<readonly AlDemContestedSeat[] | null> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(Buffer.from(xlsxBytes) as unknown as ArrayBuffer);
  const ws = wb.getWorksheet('SDEC');
  if (ws === undefined || ws.rowCount < 2) return null;

  const headerRow = ws.getRow(1);
  let totalCol = -1;
  for (let c = 1; c <= headerRow.cellCount; c++) {
    if (words(headerRow.getCell(c).text).toUpperCase() === 'TOTAL') {
      totalCol = c;
      break;
    }
  }

  const bySeat = new Map<
    string,
    {
      readonly district: number;
      readonly gender: 'female' | 'male';
      readonly votes: Map<string, number>;
    }
  >();

  for (let r = 2; r <= ws.rowCount; r++) {
    const row = ws.getRow(r);
    const office = words(row.getCell(1).text);
    const distPlace = words(row.getCell(2).text);
    const cand = words(row.getCell(3).text);
    if (!/state\s+democratic\s+executive\s+committee/iu.test(office) || !distPlace || !cand) {
      continue;
    }
    const seatMatch = /^0*(\d{1,3})\s+(female|male)$/iu.exec(distPlace);
    if (!seatMatch?.[1] || !seatMatch[2]) continue;
    const district = Number(seatMatch[1]);
    if (district < 1 || district > 105) continue;
    const gender = seatMatch[2].toLowerCase() as 'female' | 'male';

    let votes = totalCol > 0 ? numericExcelValue(row.getCell(totalCol).value) : 0;
    if (votes <= 0) {
      const endCol = totalCol > 0 ? totalCol - 1 : Math.max(headerRow.cellCount, row.cellCount);
      let sum = 0;
      for (let c = 4; c <= endCol; c++) {
        sum += numericExcelValue(row.getCell(c).value);
      }
      votes = sum;
    }

    const seatKey = `${String(district)}:${gender}`;
    let entry = bySeat.get(seatKey);
    if (entry === undefined) {
      entry = { district, gender, votes: new Map() };
      bySeat.set(seatKey, entry);
    }
    entry.votes.set(cand, (entry.votes.get(cand) ?? 0) + votes);
  }

  if (bySeat.size === 0) return null;

  const winners: AlDemContestedSeat[] = [];
  for (const seat of bySeat.values()) {
    const win = pluralityWinner(seat.votes);
    if (win === null) continue;
    winners.push({
      district: seat.district,
      gender: seat.gender,
      winner: win.winner,
      votes: win.votes,
    });
  }
  return winners.sort((a, b) =>
    a.district !== b.district ? a.district - b.district : a.gender.localeCompare(b.gender),
  );
}

export async function parseAlDemocraticStateExecutiveCommittee(
  xlsxBytes: Uint8Array,
  unopposed: AlDemSecUnopposedFile | null,
  day: string,
): Promise<DirectoryRead> {
  const key = SOURCE_IDS[1];
  if (!alStatePartyPeriod(day)) {
    return { kind: 'format', directory: key, url: AL_SOS_2026_DEM_PRIMARY_XLSX_URL };
  }

  let contested: readonly AlDemContestedSeat[] | null;
  try {
    contested = await parseAlDemPrimarySdecWorkbook(xlsxBytes);
  } catch {
    return { kind: 'format', directory: key, url: AL_SOS_2026_DEM_PRIMARY_XLSX_URL };
  }
  if (contested === null || contested.length === 0) {
    return { kind: 'format', directory: key, url: AL_SOS_2026_DEM_PRIMARY_XLSX_URL };
  }

  const rows: DirectoryRow[] = [];
  const filledSeats = new Set<string>();
  const seen = new Set<string>();

  for (const seat of contested) {
    const holder = cleanCommitteeHolder(seat.winner);
    if (holder === null) continue;
    const seatKey = `${String(seat.district)}:${seat.gender}`;
    filledSeats.add(seatKey);
    const genderLabel = seat.gender === 'female' ? 'Female' : 'Male';
    const dedupe = `${seatKey}|${partyPersonId(holder)}`;
    if (seen.has(dedupe)) continue;
    seen.add(dedupe);

    const row = directoryRow({
      directory: key,
      unit: {
        state: 'AL',
        kind: null,
        name: 'Alabama Democratic Party',
        county: null,
      },
      officeTitle: `State Executive Committee Member, House District ${String(seat.district)}`,
      bodyName: 'Alabama State Democratic Executive Committee',
      seat: `House District ${String(seat.district)} (${genderLabel})`,
      holder,
      party: 'democratic',
      selection: 'elected',
      termStart: AL_TERM_START,
      termEnd: AL_TERM_END,
      termYears: 4,
      bodyPage: 'https://aldemocrats.org/bylaws',
      sourceUrl: AL_SOS_2026_DEM_PRIMARY_XLSX_URL,
      quote: [
        'Alabama Secretary of State 2026 Democratic Primary',
        `SDEC District ${String(seat.district)} ${genderLabel}`,
        `${seat.winner} (${String(seat.votes)} votes)`,
      ].join(PARTY_SEP),
      readOn: day,
      asOf: AL_TERM_START,
    });
    if (!rowCarriesContact(row)) rows.push(row);
  }

  if (unopposed !== null) {
    for (const entry of unopposed.unopposed) {
      const seatKey = `${String(entry.district)}:${entry.gender}`;
      // Primary election results always take precedence over pre-primary certification.
      if (filledSeats.has(seatKey)) continue;
      const holder = cleanCommitteeHolder(entry.name);
      if (holder === null) continue;
      filledSeats.add(seatKey);
      const genderLabel = entry.gender === 'female' ? 'Female' : 'Male';
      const dedupe = `${seatKey}|${partyPersonId(holder)}`;
      if (seen.has(dedupe)) continue;
      seen.add(dedupe);

      const row = directoryRow({
        directory: key,
        unit: {
          state: 'AL',
          kind: null,
          name: 'Alabama Democratic Party',
          county: null,
        },
        officeTitle: `State Executive Committee Member, House District ${String(entry.district)}`,
        bodyName: 'Alabama State Democratic Executive Committee',
        seat: `House District ${String(entry.district)} (${genderLabel})`,
        holder,
        party: 'democratic',
        selection: 'elected',
        termStart: unopposed.term_start,
        termEnd: unopposed.term_end,
        termYears: unopposed.term_years,
        bodyPage: 'https://aldemocrats.org/bylaws',
        sourceUrl: unopposed.source_url,
        quote: [
          'Alabama Secretary of State Amended 2026 Democratic Certification',
          `p. ${String(entry.page)}`,
          `SDEC District ${String(entry.district)} ${genderLabel}`,
          `${entry.name} (unopposed)`,
        ].join(PARTY_SEP),
        readOn: day,
        asOf: unopposed.certification_date,
      });
      if (!rowCarriesContact(row)) rows.push(row);
    }
  }

  const totalSeats = 105 * 2;
  const vacant = unopposed !== null ? Math.max(0, totalSeats - filledSeats.size) : 0;
  const { rows: clean, droppedContact } = cleanRows(rows);
  if (clean.length === 0) {
    return { kind: 'format', directory: key, url: AL_SOS_2026_DEM_PRIMARY_XLSX_URL };
  }
  return {
    kind: 'ok',
    directory: key,
    rows: clean,
    counts: countsOf(clean, unopposed !== null ? 2 : 1, droppedContact, vacant),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

export async function readAlDemocraticStateExecutiveCommittee(
  ctx: RunContext,
): Promise<DirectoryRead> {
  const key = SOURCE_IDS[1];
  if (!alStatePartyPeriod(ctx.today)) {
    return { kind: 'not_found', directory: key, url: AL_SOS_2026_DEM_PRIMARY_XLSX_URL };
  }
  const xlsxFetch = await streamUrlBytes(
    ctx,
    key,
    'AL',
    AL_SOS_2026_DEM_PRIMARY_XLSX_URL,
    MAX_WORKBOOK_BYTES,
  );
  if (!xlsxFetch.ok) return xlsxFetch.read;

  let unopposed: AlDemSecUnopposedFile | null = null;
  try {
    unopposed = await loadAlDemSecUnopposed();
  } catch {
    return { kind: 'format', directory: key, url: AL_SOS_2026_DEM_CERT_PDF_URL };
  }
  return parseAlDemocraticStateExecutiveCommittee(xlsxFetch.bytes, unopposed, ctx.today);
}

// ---------------------------------------------------------------------------------------------
// 3. Connecticut Republican State Central Committee (ct.gop/about-your-party/party-officers/)

const CT_GOP_OFFICER_ROLES: readonly (readonly [RegExp, string])[] = [
  [/^chairman$/iu, 'State Party Chair'],
  [/^vice[-\s]?chair(?:man|woman|person)?$/iu, 'Vice Chair'],
  [/^treasurer$/iu, 'Treasurer'],
  [/^secretary$/iu, 'Secretary'],
  [/^rnc\s+committeeman$/iu, 'RNC Committeeman'],
  [/^rnc\s+committeewoman$/iu, 'RNC Committeewoman'],
];

export function parseCtRepublicanStateCentralCommittee(html: string, day: string): DirectoryRead {
  const key = SOURCE_IDS[2];
  const invalid = { kind: 'format', directory: key, url: CT_GOP_OFFICERS_URL } as const;
  if (!ctStatePartyPeriod(day)) return invalid;

  const $ = load(html);
  const title = words($('title').text());
  if (
    !/Party Officers/iu.test(title) &&
    !/State Central Committee/iu.test(words($('body').text()))
  ) {
    return invalid;
  }

  // Freshness guard: when article:modified_time is present, reject stale pre-2025 captures.
  const modifiedMeta = $('meta[property="article:modified_time"]').attr('content')?.trim() ?? '';
  const modifiedDay = /^\d{4}-\d{2}-\d{2}/u.exec(modifiedMeta)?.[0] ?? null;
  if (modifiedDay !== null && modifiedDay < '2025-01-01') {
    return invalid;
  }

  const candidates: DirectoryRow[] = [];
  const seen = new Set<string>();
  let districtsParsed = 0;

  // 1. Officers above the State Central Committee heading (skipping biography paragraphs).
  $('h2, h3').each((_, el) => {
    const heading = words($(el).text());
    const commaIdx = heading.indexOf(',');
    if (commaIdx === -1) return;
    const rawRole = words(heading.slice(0, commaIdx));
    const rawName = words(heading.slice(commaIdx + 1));
    const roleEntry = CT_GOP_OFFICER_ROLES.find(([re]) => re.test(rawRole));
    if (roleEntry === undefined) return;
    const officeTitle = roleEntry[1];
    const holder = cleanCommitteeHolder(rawName);
    if (holder === null) return;

    const dedupe = `officer|${officeTitle.toLowerCase()}|${partyPersonId(holder)}`;
    if (seen.has(dedupe)) return;
    seen.add(dedupe);

    const row = directoryRow({
      directory: key,
      unit: {
        state: 'CT',
        kind: null,
        name: 'Connecticut Republican Party',
        county: null,
      },
      officeTitle,
      bodyName: 'Connecticut Republican State Central Committee',
      seat: officeTitle === 'State Party Chair' ? 'Chair' : officeTitle,
      holder,
      party: 'republican',
      selection: 'elected',
      termYears: 2,
      bodyPage: CT_GOP_OFFICERS_URL,
      sourceUrl: CT_GOP_OFFICERS_URL,
      quote: ['Connecticut Republican Party', officeTitle, holder.full].join(PARTY_SEP),
      readOn: day,
      asOf: modifiedDay,
    });
    if (!rowCarriesContact(row)) candidates.push(row);
  });

  // 2. State Central Committee members across all 36 State Senate districts (`#scc-district-1..36`).
  $('h3[id^="scc-district-"], h3').each((_, el) => {
    const heading = words($(el).text());
    const distMatch = /^District\s+0*(\d{1,2})$/iu.exec(heading);
    if (!distMatch?.[1]) return;
    const districtNum = Number(distMatch[1]);
    if (districtNum < 1 || districtNum > 36) return;

    const container = $(el).parent();
    const listItems = container.find('ul li');
    if (listItems.length === 0) return;

    let addedInDistrict = 0;
    listItems.each((__, li) => {
      const strongText = words($(li).find('strong').first().text());
      if (!strongText) return;
      const holder = cleanCommitteeHolder(strongText);
      if (holder === null) return;

      const dedupe = `district|${String(districtNum)}|${partyPersonId(holder)}`;
      if (seen.has(dedupe)) return;
      seen.add(dedupe);

      const row = directoryRow({
        directory: key,
        unit: {
          state: 'CT',
          kind: null,
          name: 'Connecticut Republican Party',
          county: null,
        },
        officeTitle: `State Central Committee Member, Senate District ${String(districtNum)}`,
        bodyName: 'Connecticut Republican State Central Committee',
        seat: `Senate District ${String(districtNum)}`,
        holder,
        party: 'republican',
        selection: 'elected',
        termYears: 2,
        bodyPage: CT_GOP_OFFICERS_URL,
        sourceUrl: CT_GOP_OFFICERS_URL,
        quote: [
          'Connecticut Republican State Central Committee',
          `District ${String(districtNum)}`,
          holder.full,
        ].join(PARTY_SEP),
        readOn: day,
        asOf: modifiedDay,
      });
      if (!rowCarriesContact(row)) {
        candidates.push(row);
        addedInDistrict++;
      }
    });
    if (addedInDistrict > 0) districtsParsed++;
  });

  if (districtsParsed < 1) return invalid;
  return finalizePartyRead(
    key,
    CT_GOP_OFFICERS_URL,
    candidates,
    Math.max(0, 72 - candidates.filter((r) => r.seat?.startsWith('Senate District ')).length),
  );
}

export async function readCtRepublicanStateCentralCommittee(
  ctx: RunContext,
): Promise<DirectoryRead> {
  const key = SOURCE_IDS[2];
  if (!ctStatePartyPeriod(ctx.today)) {
    return { kind: 'not_found', directory: key, url: CT_GOP_OFFICERS_URL };
  }
  const fetched = await streamUrlBytes(ctx, key, 'CT', CT_GOP_OFFICERS_URL, MAX_HTML_BYTES);
  if (!fetched.ok) return fetched.read;
  return parseCtRepublicanStateCentralCommittee(new TextDecoder().decode(fetched.bytes), ctx.today);
}

// ---------------------------------------------------------------------------------------------
// 4. Connecticut Democratic State Central Committee (ctdems.org/dscc)

const CT_DEM_OFFICER_ROLES: readonly (readonly [RegExp, string])[] = [
  [/^chair$/iu, 'State Party Chair'],
  [/^vice\s+chair$/iu, 'Vice Chair'],
  [/^secretary$/iu, 'Secretary'],
  [/^treasurer$/iu, 'Treasurer'],
  [/^dnc\s+member$/iu, 'DNC Member'],
];

const EMAIL_STRIP_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/gu;

export function parseCtDemocraticStateCentralCommittee(html: string, day: string): DirectoryRead {
  const key = SOURCE_IDS[3];
  const invalid = { kind: 'format', directory: key, url: CT_DEMS_DSCC_URL } as const;
  if (!ctStatePartyPeriod(day)) return invalid;

  const $ = load(html);
  const title = words($('title').text());
  if (
    !/State Central Committee/iu.test(title) &&
    !/Democratic State Central Committee/iu.test(words($('h1').first().text()))
  ) {
    return invalid;
  }

  const candidates: DirectoryRow[] = [];
  const seen = new Set<string>();

  // 1. State Party Officers (`Officers` section: alternating `h4`/`h5` name followed by `h6` role).
  const officersSection = $('h2')
    .filter((_, el) => /^Officers$/iu.test(words($(el).text())))
    .first()
    .closest('section');

  if (officersSection.length > 0) {
    let pendingName: string | null = null;
    officersSection.find('h4, h5, h6').each((_, el) => {
      const tag = el.tagName.toLowerCase();
      if (tag === 'h4' || tag === 'h5') {
        const nameHtml = ($(el).html() ?? '').replace(/<br\s*\/?>/giu, ' ');
        pendingName = words(load(`<span>${nameHtml}</span>`)('span').text());
        return;
      }
      if (tag === 'h6' && pendingName !== null) {
        const rawName = pendingName;
        pendingName = null;
        const rawRole = words($(el).text());
        const roleEntry = CT_DEM_OFFICER_ROLES.find(([re]) => re.test(rawRole));
        if (roleEntry === undefined) return;
        const officeTitle = roleEntry[1];
        const holder = cleanCommitteeHolder(rawName);
        if (holder === null) return;

        const dedupe = `officer|${officeTitle.toLowerCase()}|${partyPersonId(holder)}`;
        if (seen.has(dedupe)) return;
        seen.add(dedupe);

        const row = directoryRow({
          directory: key,
          unit: {
            state: 'CT',
            kind: null,
            name: 'Connecticut Democratic Party',
            county: null,
          },
          officeTitle,
          bodyName: 'Connecticut Democratic State Central Committee',
          seat: officeTitle === 'State Party Chair' ? 'Chair' : officeTitle,
          holder,
          party: 'democratic',
          selection: 'elected',
          termYears: 2,
          bodyPage: CT_DEMS_DSCC_URL,
          sourceUrl: CT_DEMS_DSCC_URL,
          quote: ['Connecticut Democratic Party', officeTitle, holder.full].join(PARTY_SEP),
          readOn: day,
        });
        if (!rowCarriesContact(row)) candidates.push(row);
      }
    });
  }

  // 2. State Central Committee Members across all 36 State Senate districts.
  const membersSection = $('h2')
    .filter((_, el) => /^Committee Members$/iu.test(words($(el).text())))
    .first()
    .closest('section');

  if (membersSection.length === 0) return invalid;

  let districtMemberCount = 0;
  membersSection.find('li').each((_, li) => {
    // Strip mailto links and replace <br> with line breaks BEFORE reading text so personal emails
    // never enter extracted strings or quotes.
    const clone = $(li).clone();
    clone.find('a[href^="mailto:"]').remove();
    const firstLineHtml = (clone.html() ?? '').split(/<br\s*\/?>/iu)[0] ?? '';
    const lineText = words(
      load(`<div>${firstLineHtml}</div>`)('div').text().replace(EMAIL_STRIP_RE, ' '),
    );
    const match = /^(.+?),\s*0*(\d{1,2})(?:st|nd|rd|th)(?:\s+District)?$/iu.exec(lineText);
    if (!match?.[1] || !match[2]) return;
    const districtNum = Number(match[2]);
    if (districtNum < 1 || districtNum > 36) return;

    const holder = cleanCommitteeHolder(match[1]);
    if (holder === null) return;

    const dedupe = `district|${String(districtNum)}|${partyPersonId(holder)}`;
    if (seen.has(dedupe)) return;
    seen.add(dedupe);

    const row = directoryRow({
      directory: key,
      unit: {
        state: 'CT',
        kind: null,
        name: 'Connecticut Democratic Party',
        county: null,
      },
      officeTitle: `State Central Committee Member, Senate District ${String(districtNum)}`,
      bodyName: 'Connecticut Democratic State Central Committee',
      seat: `Senate District ${String(districtNum)}`,
      holder,
      party: 'democratic',
      selection: 'elected',
      termYears: 2,
      bodyPage: CT_DEMS_DSCC_URL,
      sourceUrl: CT_DEMS_DSCC_URL,
      quote: [
        'Connecticut Democratic State Central Committee',
        `District ${String(districtNum)}`,
        holder.full,
      ].join(PARTY_SEP),
      readOn: day,
    });
    if (!rowCarriesContact(row)) {
      candidates.push(row);
      districtMemberCount++;
    }
  });

  if (districtMemberCount < 1) return invalid;
  return finalizePartyRead(
    key,
    CT_DEMS_DSCC_URL,
    candidates,
    Math.max(0, 72 - districtMemberCount),
  );
}

export async function readCtDemocraticStateCentralCommittee(
  ctx: RunContext,
): Promise<DirectoryRead> {
  const key = SOURCE_IDS[3];
  if (!ctStatePartyPeriod(ctx.today)) {
    return { kind: 'not_found', directory: key, url: CT_DEMS_DSCC_URL };
  }
  const fetched = await streamUrlBytes(ctx, key, 'CT', CT_DEMS_DSCC_URL, MAX_HTML_BYTES);
  if (!fetched.ok) return fetched.read;
  return parseCtDemocraticStateCentralCommittee(new TextDecoder().decode(fetched.bytes), ctx.today);
}
