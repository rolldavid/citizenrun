// Los Angeles County Registrar-Recorder/County Clerk (RR/CC) 2024 & 2026 local elections reader:
// joins the official candidate filing lists (`id=4348` for Nov 2026 and `id=4324` for Nov 2024)
// against the certified Statement of Votes Cast Excel zips (`4348_scv_excelv2.zip` and
// `4324_final_svc_excel_v2.zip`, legacy BIFF5 `.xls` workbooks).
//
// - Any local contest on the official filing list (`4348` or `4324`) that is absent from the
//   corresponding certified result zip had no election under Cal. Elec. Code § 10515 / § 10229
//   and Cal. Educ. Code §§ 5326, 5328 — its qualified non-write-in filers are seated, subject to
//   an exact seat-count / over-filed guard (never seating extra names).
// - Contested local races in the certified result zips yield their top `Vote For` winners from
//   precinct `TOTAL` rows, including Los Angeles County Charter offices (e.g. Sheriff) whose
//   2026 terms began December 7, 2026 (first Monday in December).
// - Both election cohorts (2024 and 2026) are merged under one single directory key
//   (`ca-la-county-elections`) so staggered 4-year school, community college, and special
//   district boards arrive complete; expired 2024 unexpired-term seats are dropped and no row is
//   ever seated before its statutory term start.
// - Filing-list HTML pages are streamed transiently in memory (`transientStream: true`); all
//   candidate emails, phone numbers, street/mailing addresses, and occupations inside
//   `td[headers="last_name"]` are discarded immediately at parse time and verified by `cleanRows`.
import { Readable } from 'node:stream';
import { load } from 'cheerio';
import { looksPersonal } from '@citizenrun/shared';
import { CfbUnreadable, parseCfb } from '../../crawlers/text-cfb.ts';
import type { RunContext } from '../../lib/runner.ts';
import { listZip, openZipEntry, toTempFile } from '../../lib/zip.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  hasUnsafeComma,
  holderName,
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type {
  DirectoryRead,
  DirectoryRow,
  DirectorySource,
  DirectoryUnitKind,
  HolderName,
} from './types.ts';

export const SOURCE_IDS = ['ca-la-county-elections'] as const;

export const LA_FILING_LIST_2026_URL = 'https://www.lavote.gov/Apps/CandidateList/Index?id=4348';
export const LA_FILING_LIST_2024_URL = 'https://www.lavote.gov/Apps/CandidateList/Index?id=4324';
export const LA_RESULTS_ZIP_2026_URL =
  'https://content.lavote.gov/docs/rrcc/svc/4348_scv_excelv2.zip';
export const LA_RESULTS_ZIP_2024_URL =
  'https://content.lavote.gov/docs/rrcc/svc/4324_final_svc_excel_v2.zip';
export const LA_TEXT_RESULTS_2026_JUNE_URL = 'https://results.lavote.gov/text-results/4338';
export const LA_TEXT_RESULTS_2026_NOV_URL = 'https://results.lavote.gov/text-results/4348';

export const CA_LA_COUNTY_ELECTIONS: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'CA',
  name: 'Los Angeles County RR/CC — 2024 & 2026 Unopposed Filers and Certified Winners',
  publisher: 'Los Angeles County Registrar-Recorder/County Clerk',
  url: LA_FILING_LIST_2026_URL,
  hosts: ['www.lavote.gov', 'content.lavote.gov', 'results.lavote.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://lacounty.gov/disclaimer/',
    sentence: null,
    readOn: '2026-12-05',
  },
  fields: [
    'officeTitle',
    'bodyName',
    'seat',
    'holder',
    'termStart',
    'termEnd',
    'termYears',
    'selection',
    'electionYears',
  ],
  notes:
    'Joins Los Angeles County RR/CC November 2024 (4324), June 2026 (4338), and November 2026 (4348) candidate filing lists, certified BIFF5 .xls Statement of Votes Cast zips, and results.lavote.gov text-results pages under one directory key while discarding all candidate contact fields.',
};

const MAX_HTML_BYTES = 4_000_000;
const MAX_ZIP_BYTES = 30_000_000;
const MAX_UNOPPOSED_AT_LARGE_SEATS = 3;
const MAX_BIFF_ROWS = 50_000;
const MAX_BIFF_COLS = 256;

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/u;

export type ElectionYear = 2024 | 2026;

export type LaFiler = {
  readonly name: string;
  readonly nomFile: string;
  readonly writeIn: boolean;
  readonly incumbent: string;
};

export type LaFilingContest = {
  readonly electionYear: ElectionYear;
  readonly contestId: string;
  readonly title: string;
  readonly qualifiedFilers: readonly LaFiler[];
  readonly totalRows: number;
};

export type LaResultCandidate = {
  readonly name: string;
  readonly votes: number;
};

export type LaResultContest = {
  readonly contestId: string;
  readonly shortTitle: string;
  readonly voteFor: number;
  readonly candidates: readonly LaResultCandidate[];
  readonly totalRows: number;
};

export type LaTextResultContest = {
  readonly title: string;
  readonly voteFor: number;
  readonly isPrimaryNominating: boolean;
  readonly candidates: readonly LaResultCandidate[];
};

export type ParsedLaContest = {
  readonly unitName: string;
  readonly unitKind: DirectoryUnitKind;
  readonly officeTitle: string;
  readonly bodyName: string | null;
  readonly seat: string | null;
  readonly isSingleSeat: boolean;
  readonly unexpiredTermEnd: string | null;
};

export type LaCountyElectionsInput = {
  readonly filing2026: readonly LaFilingContest[];
  readonly results2026: ReadonlyMap<string, LaResultContest>;
  readonly filing2024: readonly LaFilingContest[];
  readonly results2024: ReadonlyMap<string, LaResultContest>;
  /** Optional parsed contests from `results.lavote.gov/text-results/4348` (November 2026). */
  readonly textResults2026Nov?: readonly LaTextResultContest[];
  /** Optional parsed contests from `results.lavote.gov/text-results/4338` (June 2026). */
  readonly textResults2026June?: readonly LaTextResultContest[];
  readonly readOn: string;
  /** Optional explicit seat-count map by contest id (`"10721" -> 3`) for strict over-filed checks. */
  readonly seatCounts?: Readonly<Record<string, number>>;
};

export type LaCountyElectionsResult = {
  readonly rows: readonly DirectoryRow[];
  readonly unopposed2026Contests: number;
  readonly unopposed2024Contests: number;
  readonly contested2026Contests: number;
  readonly contested2024Contests: number;
  readonly heldOverFiled: number;
  readonly heldBeforeTermStart: number;
  readonly heldTiedCutoff: number;
  readonly droppedContact: number;
  readonly unreadLines: readonly string[];
};

// --- Legacy BIFF5 / BIFF8 (.xls) worksheet parser ----------------------------------------------

const REC_EOF = 0x000a;
const REC_CONTINUE = 0x003c;
const REC_CODEPAGE = 0x0042;
const REC_MULRK = 0x00bd;
const REC_SST = 0x00fc;
const REC_LABELSST = 0x00fd;
const REC_FORMULA = 0x0006;
const REC_NUMBER = 0x0203;
const REC_LABEL = 0x0204;
const REC_STRING = 0x0207;
const REC_RK = 0x027e;
const REC_BOF = 0x0809;

const BOF_GLOBALS = 0x0005;
const BOF_WORKSHEET = 0x0010;
const BIFF8_VERSION = 0x0600;

function decodeRk(rk: number): number {
  let value: number;
  if ((rk & 0x02) !== 0) {
    value = rk >> 2;
  } else {
    const buf = new ArrayBuffer(8);
    const dv = new DataView(buf);
    dv.setUint32(4, rk & 0xfffffffc, true);
    value = dv.getFloat64(0, true);
  }
  return (rk & 0x01) !== 0 ? value / 100 : value;
}

function biffDecoder(codepage: number): TextDecoder {
  const label = codepage === 65001 ? 'utf-8' : 'windows-1252';
  return new TextDecoder(label);
}

function readBiff8String(
  data: Uint8Array,
  offset: number,
  end: number,
  decoder: TextDecoder,
): string {
  if (offset + 3 > end) return '';
  const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const charCount = dv.getUint16(offset, true);
  const flags = data[offset + 2] ?? 0;
  let pos = offset + 3;
  if ((flags & 0x08) !== 0) pos += 2; // rich-text formatting runs count
  if ((flags & 0x04) !== 0) pos += 4; // Asian phonetic data size
  const isUtf16 = (flags & 0x01) !== 0;
  const byteLen = charCount * (isUtf16 ? 2 : 1);
  if (pos > end) return '';
  const slice = data.subarray(pos, Math.min(end, pos + byteLen));
  return isUtf16 ? new TextDecoder('utf-16le').decode(slice) : decoder.decode(slice);
}

function parseBiff8Sst(
  stream: Uint8Array,
  records: readonly { readonly id: number; readonly dataOffset: number; readonly length: number }[],
  sstIndex: number,
  decoder: TextDecoder,
): string[] {
  const segments: Uint8Array[] = [];
  const first = records[sstIndex];
  if (first === undefined) return [];
  segments.push(stream.subarray(first.dataOffset, first.dataOffset + first.length));
  for (let i = sstIndex + 1; i < records.length; i += 1) {
    const rec = records[i];
    if (rec?.id !== REC_CONTINUE) break;
    segments.push(stream.subarray(rec.dataOffset, rec.dataOffset + rec.length));
  }
  const head = segments[0];
  if (head === undefined || head.byteLength < 8) return [];
  const uniqueCount = new DataView(head.buffer, head.byteOffset, head.byteLength).getUint32(
    4,
    true,
  );
  let segIdx = 0;
  let segPos = 8;

  const ensureBytes = (n: number): Uint8Array | null => {
    const out = new Uint8Array(n);
    let filled = 0;
    while (filled < n) {
      const seg = segments[segIdx];
      if (seg === undefined) return null;
      const avail = seg.byteLength - segPos;
      if (avail <= 0) {
        segIdx += 1;
        segPos = 0;
        continue;
      }
      const take = Math.min(avail, n - filled);
      out.set(seg.subarray(segPos, segPos + take), filled);
      segPos += take;
      filled += take;
    }
    return out;
  };

  const strings: string[] = [];
  for (let s = 0; s < uniqueCount && segIdx < segments.length; s += 1) {
    const hdr = ensureBytes(3);
    if (hdr === null) break;
    let remaining = (hdr[0] ?? 0) | ((hdr[1] ?? 0) << 8);
    const flags = hdr[2] ?? 0;
    let isUtf16 = (flags & 0x01) !== 0;
    let richRuns = 0;
    let extBytes = 0;
    if ((flags & 0x08) !== 0) {
      const rb = ensureBytes(2);
      if (rb === null) break;
      richRuns = (rb[0] ?? 0) | ((rb[1] ?? 0) << 8);
    }
    if ((flags & 0x04) !== 0) {
      const eb = ensureBytes(4);
      if (eb === null) break;
      extBytes = new DataView(eb.buffer).getUint32(0, true);
    }
    let text = '';
    while (remaining > 0) {
      const seg = segments[segIdx];
      if (seg === undefined) break;
      if (segPos >= seg.byteLength) {
        segIdx += 1;
        segPos = 0;
        const nextSeg = segments[segIdx];
        if (nextSeg === undefined || nextSeg.byteLength === 0) break;
        isUtf16 = ((nextSeg[0] ?? 0) & 0x01) !== 0;
        segPos = 1;
        continue;
      }
      const stride = isUtf16 ? 2 : 1;
      const availChars = Math.floor((seg.byteLength - segPos) / stride);
      if (availChars <= 0) {
        segIdx += 1;
        segPos = 0;
        continue;
      }
      const take = Math.min(availChars, remaining);
      const slice = seg.subarray(segPos, segPos + take * stride);
      text += isUtf16 ? new TextDecoder('utf-16le').decode(slice) : decoder.decode(slice);
      segPos += take * stride;
      remaining -= take;
    }
    if (richRuns > 0) ensureBytes(richRuns * 4);
    if (extBytes > 0) ensureBytes(extBytes);
    strings.push(text.normalize('NFC'));
  }
  return strings;
}

/**
 * Extracts the first worksheet of a legacy binary `.xls` workbook (BIFF5 `Book` stream as
 * published by LA County RR/CC, as well as BIFF8 `Workbook` streams) as a 2D cell grid.
 */
export function parseBiffXlsSheet(raw: Uint8Array): readonly (readonly (string | number)[])[] {
  let stream: Uint8Array | null;
  try {
    const archive = parseCfb(raw);
    stream = archive.getStream('Book') ?? archive.getStream('Workbook');
  } catch (error) {
    if (error instanceof CfbUnreadable) return [];
    throw error;
  }
  if (stream === null || stream.byteLength < 8) return [];

  const dv = new DataView(stream.buffer, stream.byteOffset, stream.byteLength);
  const records: { readonly id: number; readonly dataOffset: number; readonly length: number }[] =
    [];
  for (let pos = 0; pos + 4 <= stream.byteLength;) {
    const id = dv.getUint16(pos, true);
    const length = dv.getUint16(pos + 2, true);
    const dataOffset = pos + 4;
    if (dataOffset + length > stream.byteLength) break;
    records.push({ id, dataOffset, length });
    pos = dataOffset + length;
  }
  if (records.length === 0) return [];

  let isBiff5 = false;
  let codepage = 1252;
  let sstIndex = -1;
  let sheetStart = -1;

  for (let i = 0; i < records.length; i += 1) {
    const rec = records[i];
    if (rec === undefined) break;
    if (rec.id === REC_BOF && rec.length >= 4) {
      const version = dv.getUint16(rec.dataOffset, true);
      const docType = dv.getUint16(rec.dataOffset + 2, true);
      if (docType === BOF_GLOBALS) {
        isBiff5 = version < BIFF8_VERSION;
      } else if (docType === BOF_WORKSHEET && sheetStart < 0) {
        sheetStart = i;
        break;
      }
    } else if (rec.id === REC_CODEPAGE && rec.length >= 2) {
      codepage = dv.getUint16(rec.dataOffset, true);
    } else if (rec.id === REC_SST && sstIndex < 0) {
      sstIndex = i;
    }
  }

  if (sheetStart < 0) return [];
  const decoder = biffDecoder(codepage);
  const sst = sstIndex >= 0 && !isBiff5 ? parseBiff8Sst(stream, records, sstIndex, decoder) : [];

  const grid = new Map<number, Map<number, string | number>>();
  let maxRow = -1;
  const setCell = (row: number, col: number, value: string | number): void => {
    if (row < 0 || row >= MAX_BIFF_ROWS || col < 0 || col >= MAX_BIFF_COLS) return;
    let rowMap = grid.get(row);
    if (rowMap === undefined) {
      rowMap = new Map<number, string | number>();
      grid.set(row, rowMap);
    }
    rowMap.set(col, typeof value === 'string' ? value.trim() : value);
    if (row > maxRow) maxRow = row;
  };

  let pendingFormula: { readonly row: number; readonly col: number } | null = null;

  for (let i = sheetStart + 1; i < records.length; i += 1) {
    const rec = records[i];
    if (rec === undefined) break;
    if (rec.id === REC_EOF || rec.id === REC_BOF) break;
    const d = rec.dataOffset;
    const end = d + rec.length;

    switch (rec.id) {
      case REC_LABEL: {
        pendingFormula = null;
        if (rec.length < 8) break;
        const row = dv.getUint16(d, true);
        const col = dv.getUint16(d + 2, true);
        if (isBiff5) {
          const slen = dv.getUint16(d + 6, true);
          const text = decoder.decode(stream.subarray(d + 8, Math.min(end, d + 8 + slen)));
          setCell(row, col, text);
        } else {
          setCell(row, col, readBiff8String(stream, d + 6, end, decoder));
        }
        break;
      }
      case REC_LABELSST: {
        pendingFormula = null;
        if (rec.length < 10) break;
        const row = dv.getUint16(d, true);
        const col = dv.getUint16(d + 2, true);
        const idx = dv.getUint32(d + 6, true);
        const text = sst[idx];
        if (text !== undefined) setCell(row, col, text);
        break;
      }
      case REC_RK: {
        pendingFormula = null;
        if (rec.length < 10) break;
        const row = dv.getUint16(d, true);
        const col = dv.getUint16(d + 2, true);
        setCell(row, col, decodeRk(dv.getUint32(d + 6, true)));
        break;
      }
      case REC_MULRK: {
        pendingFormula = null;
        if (rec.length < 6) break;
        const row = dv.getUint16(d, true);
        const firstCol = dv.getUint16(d + 2, true);
        const lastCol = dv.getUint16(end - 2, true);
        let p = d + 4;
        for (let col = firstCol; col <= lastCol && p + 6 <= end - 2; col += 1) {
          setCell(row, col, decodeRk(dv.getUint32(p + 2, true)));
          p += 6;
        }
        break;
      }
      case REC_NUMBER: {
        pendingFormula = null;
        if (rec.length < 14) break;
        const row = dv.getUint16(d, true);
        const col = dv.getUint16(d + 2, true);
        setCell(row, col, dv.getFloat64(d + 6, true));
        break;
      }
      case REC_FORMULA: {
        pendingFormula = null;
        if (rec.length < 14) break;
        const row = dv.getUint16(d, true);
        const col = dv.getUint16(d + 2, true);
        const m0 = stream[d + 12] ?? 0;
        const m1 = stream[d + 13] ?? 0;
        if (m0 === 0xff && m1 === 0xff) {
          if ((stream[d + 6] ?? 0) === 0) pendingFormula = { row, col };
        } else {
          setCell(row, col, dv.getFloat64(d + 6, true));
        }
        break;
      }
      case REC_STRING: {
        if (pendingFormula !== null && rec.length >= 2) {
          const text = isBiff5
            ? decoder.decode(stream.subarray(d + 2, Math.min(end, d + 2 + dv.getUint16(d, true))))
            : readBiff8String(stream, d, end, decoder);
          setCell(pendingFormula.row, pendingFormula.col, text);
        }
        pendingFormula = null;
        break;
      }
      default:
        break;
    }
  }

  if (maxRow < 0) return [];
  const rows: (string | number)[][] = [];
  for (let r = 0; r <= maxRow; r += 1) {
    const rowMap = grid.get(r);
    if (rowMap === undefined || rowMap.size === 0) {
      rows.push([]);
      continue;
    }
    let maxCol = 0;
    for (const c of rowMap.keys()) {
      if (c > maxCol) maxCol = c;
    }
    const line: (string | number)[] = [];
    for (let c = 0; c <= maxCol; c += 1) {
      line.push(rowMap.get(c) ?? '');
    }
    rows.push(line);
  }
  return rows;
}

const CC_ID_RE = /(?:^|[^a-z])cc(\d+)(?:\.xls)?$/iu;

function numericCell(cell: string | number | undefined): number | null {
  if (typeof cell === 'number') return Number.isFinite(cell) ? cell : null;
  if (typeof cell === 'string') {
    const trimmed = cell.replace(/,/gu, '').trim();
    if (/^\d+(?:\.\d+)?$/u.test(trimmed)) return Number(trimmed);
  }
  return null;
}

/**
 * Parses one LA County RR/CC Statement of Votes Cast `.xls` workbook (`cc<contestId>.xls`) into
 * contest metadata, `voteFor` magnitude, and summed candidate vote totals across `TOTAL` rows.
 */
export function parseLaResultWorkbook(raw: Uint8Array, entryName?: string): LaResultContest | null {
  const rows = parseBiffXlsSheet(raw);
  if (rows.length < 4) return null;

  const metaRow = rows[1] ?? [];
  const headerRow = rows[2] ?? [];
  const shortTitle = words(String(metaRow[0] ?? ''));
  const ccCell = words(String(metaRow[3] ?? ''));
  const contestIdMatch =
    CC_ID_RE.exec(ccCell) ?? (entryName !== undefined ? CC_ID_RE.exec(entryName) : null);
  const contestId = contestIdMatch?.[1] ?? null;
  if (contestId === null) return null;

  const rawVoteFor = numericCell(metaRow[4]);
  if (rawVoteFor === null || !Number.isInteger(rawVoteFor) || rawVoteFor < 1) return null;

  let typeCol = -1;
  let ballotsCastCol = -1;
  for (let c = 0; c < headerRow.length; c += 1) {
    const label = words(String(headerRow[c] ?? '')).toUpperCase();
    if (label === 'TYPE') typeCol = c;
    if (label === 'BALLOTS CAST') ballotsCastCol = c;
  }
  if (typeCol < 0 || ballotsCastCol < 0) return null;

  const candidates: { readonly col: number; readonly name: string; votes: number }[] = [];
  for (let c = ballotsCastCol + 1; c < headerRow.length; c += 1) {
    const name = words(String(headerRow[c] ?? ''));
    if (name === '' || looksPersonal(name)) continue;
    if (/^(?:TOTAL|OVER\s*VOTES?|UNDER\s*VOTES?|WRITE[-\s]*IN)$/iu.test(name)) continue;
    candidates.push({ col: c, name, votes: 0 });
  }
  if (candidates.length === 0) return null;

  let totalRows = 0;
  for (let r = 3; r < rows.length; r += 1) {
    const row = rows[r];
    if (row === undefined) continue;
    const rowType = words(String(row[typeCol] ?? '')).toUpperCase();
    if (rowType !== 'TOTAL') continue;
    totalRows += 1;
    for (const candidate of candidates) {
      const count = numericCell(row[candidate.col]);
      if (count !== null) candidate.votes += count;
    }
  }
  if (totalRows === 0) return null;

  return {
    contestId,
    shortTitle,
    voteFor: rawVoteFor,
    candidates: candidates.map(({ name, votes }) => ({ name, votes })),
    totalRows,
  };
}

// --- Filing list HTML parser (strictly zero-PII) -----------------------------------------------

const CONTEST_ONCLICK_RE = /searchByOfficePartial\(\s*'((?:[^'\\]|\\.)*)'\s*,\s*'(\d+)'\s*\)/u;
const MOBILE_ONCLICK_RE =
  /mDetailedDisplay\([\s\S]*?'((?:[^'\\]|\\.)*)'\s*,\s*'(\d+)'\s*,\s*'\d+'\s*\)/u;

function unescapeJsSingleQuoted(value: string): string {
  return value.replace(/\\'/gu, "'").replace(/\\\\/gu, '\\');
}

/**
 * Parses an LA County RR/CC `CandidateList/Index?id=<4348|4324>` HTML page into contests and
 * their qualified non-write-in filers. Extracts ONLY the `<b>` candidate name inside
 * `td[headers="last_name"]` so street addresses, phones, emails, and occupations are discarded
 * immediately and never retained.
 */
export function parseLaFilingListHtml(
  html: string,
  electionYear: ElectionYear,
): { readonly contests: readonly LaFilingContest[]; readonly droppedPii: number } {
  const $ = load(html);
  const contests = new Map<
    string,
    {
      readonly title: string;
      readonly filers: LaFiler[];
      readonly seenNames: Set<string>;
      totalRows: number;
    }
  >();
  let droppedPii = 0;

  $('tr').each((_, tr) => {
    const contestTd = $(tr).find('td[headers="contest_title"]').first();
    if (contestTd.length === 0) return;

    const onclick = contestTd.attr('onclick') ?? '';
    const lastNameTds = $(tr).find('td[headers="last_name"]');
    const mobileOnclick = lastNameTds.first().attr('onclick') ?? '';

    const match = CONTEST_ONCLICK_RE.exec(onclick) ?? MOBILE_ONCLICK_RE.exec(mobileOnclick);
    if (match?.[1] === undefined || match[2] === undefined) return;

    const title = words(unescapeJsSingleQuoted(match[1]));
    const contestId = match[2];
    if (title === '' || looksPersonal(title)) {
      droppedPii += 1;
      return;
    }

    // Prefer the desktop `m_hide` cell's `<b>` tag, falling back to any `<b>` inside `last_name`.
    // Everything outside `<b>` in that cell (home/mailing address, phone, email, occupation) is
    // deliberately never read.
    const nameCell =
      lastNameTds.filter('.m_hide').first().length > 0
        ? lastNameTds.filter('.m_hide').first()
        : lastNameTds.last();
    const rawName = words(nameCell.find('b').first().text());
    if (rawName === '') return;
    if (looksPersonal(rawName)) {
      droppedPii += 1;
      return;
    }

    const writeIn =
      words($(tr).find('td[headers="write_in"]').first().text()).toUpperCase() === 'Y';
    const nomFile = words($(tr).find('td[headers="nom_file"]').first().text());
    const incumbent = words($(tr).find('td[headers="incumbent"]').first().text());

    let entry = contests.get(contestId);
    if (entry === undefined) {
      entry = { title, filers: [], seenNames: new Set<string>(), totalRows: 0 };
      contests.set(contestId, entry);
    }
    entry.totalRows += 1;

    if (!writeIn && nomFile !== '') {
      const dedupKey = rawName.toLowerCase();
      if (!entry.seenNames.has(dedupKey)) {
        entry.seenNames.add(dedupKey);
        entry.filers.push({ name: rawName, nomFile, writeIn, incumbent });
      }
    }
  });

  const out: LaFilingContest[] = [];
  for (const [contestId, entry] of contests.entries()) {
    out.push({
      electionYear,
      contestId,
      title: entry.title,
      qualifiedFilers: entry.filers,
      totalRows: entry.totalRows,
    });
  }
  out.sort((a, b) => Number(a.contestId) - Number(b.contestId));
  return { contests: out, droppedPii };
}

// --- Name formatting & contest title parsing ---------------------------------------------------

const LOWER_PARTICLES: ReadonlySet<string> = new Set([
  'de',
  'del',
  'della',
  'der',
  'di',
  'du',
  'da',
  'das',
  'dos',
  'el',
  'la',
  'las',
  'le',
  'los',
  'van',
  'von',
  'y',
]);

const ROMAN_SUFFIXES: ReadonlySet<string> = new Set(['II', 'III', 'IV', 'V', 'VI']);

const TITLE_SMALL_WORDS: ReadonlySet<string> = new Set(['and', 'of', 'the', 'for', 'in', 'to']);

const PRESERVE_UNIT_ACRONYMS: ReadonlySet<string> = new Set(['ABC']);

function titleCaseNameSegment(segment: string, isFirstToken: boolean): string {
  const upper = segment.toUpperCase();
  if (ROMAN_SUFFIXES.has(upper)) return upper;
  if (upper === 'JR' || upper === 'JR.') return 'Jr.';
  if (upper === 'SR' || upper === 'SR.') return 'Sr.';
  if (/^[A-Z]\.?$/u.test(upper)) return `${upper.slice(0, 1)}.`;
  const lower = segment.toLowerCase();
  if (!isFirstToken && LOWER_PARTICLES.has(lower)) return lower;
  if (/^mc[a-z]{2,}$/u.test(lower)) {
    return `Mc${lower.slice(2, 3).toUpperCase()}${lower.slice(3)}`;
  }
  if (/^(?:o|d|l)['’][a-z]+$/u.test(lower)) {
    const apos = lower[1] ?? "'";
    return `${lower.slice(0, 1).toUpperCase()}${apos}${lower.slice(2, 3).toUpperCase()}${lower.slice(3)}`;
  }
  return `${lower.slice(0, 1).toUpperCase()}${lower.slice(1)}`;
}

/**
 * Formats an ALL-CAPS or mixed-case ballot candidate name into clean Title Case and validates it
 * with the shared `holderName` parser (rejecting placeholders, numbers, or PII).
 */
export function parseLaCandidateName(raw: string): HolderName | null {
  const cleaned = words(raw.replace(/["“”]/gu, '')).replace(/^[,;.\s-]+|[,;\s-]+$/gu, '');
  if (cleaned === '' || looksPersonal(cleaned)) return null;
  if (/\b(?:vacant|vacancy|none|write[-\s]*in|qualified|unqualified|tbd)\b/iu.test(cleaned)) {
    return null;
  }

  const isAllCaps = cleaned === cleaned.toUpperCase() && /[A-Z]/u.test(cleaned);
  let normalized: string;
  if (isAllCaps) {
    const tokens = cleaned.split(' ');
    normalized = tokens
      .map((token, idx) => {
        const trailingComma = token.endsWith(',') ? ',' : '';
        const core = trailingComma ? token.slice(0, -1) : token;
        const formatted = core
          .split('-')
          .map((part, partIdx) => titleCaseNameSegment(part, idx === 0 && partIdx === 0))
          .join('-');
        return `${formatted}${trailingComma}`;
      })
      .join(' ');
  } else {
    normalized = cleaned;
  }

  // Ensure generational suffix has a comma only when expected (`Name, Jr.` or `Name Jr.`).
  const holder = holderName(normalized);
  if (holder === null || holder.first === null || holder.last === null) return null;
  if (hasUnsafeComma(normalized, holder)) return null;
  return holder;
}

function titleCaseUnitName(raw: string): string {
  const cleaned = words(raw);
  const tokens = cleaned.split(' ');
  return tokens
    .map((token, idx) =>
      token
        .split('-')
        .map((part, partIdx) => {
          const upper = part.toUpperCase();
          if (PRESERVE_UNIT_ACRONYMS.has(upper)) return upper;
          const lower = part.toLowerCase();
          if (idx > 0 && partIdx === 0 && TITLE_SMALL_WORDS.has(lower)) return lower;
          return `${lower.slice(0, 1).toUpperCase()}${lower.slice(1)}`;
        })
        .join('-'),
    )
    .join(' ');
}

const MONTH_NUMBER: Readonly<Record<string, string>> = {
  january: '01',
  february: '02',
  march: '03',
  april: '04',
  may: '05',
  june: '06',
  july: '07',
  august: '08',
  september: '09',
  october: '10',
  november: '11',
  december: '12',
};

const UNEXPIRED_RE =
  /\(\s*Unexpired\s+term\s+ending\s+([A-Za-z]+)\s+(\d{1,2}),\s*(\d{4})\s*\)\s*$/iu;

const NON_LOCAL_RE =
  /\b(?:SUPERINTENDENT\s+OF\s+PUBLIC\s+INSTRUCTION|UNITED\s+STATES|U\.S\.\s+SENAT|REPRESENTATIVE\s+IN\s+CONGRESS|CONGRESS(?:IONAL)?|STATE\s+SENAT|MEMBER\s+OF\s+THE\s+STATE\s+ASSEMBLY|GOVERNOR|LIEUTENANT\s+GOVERNOR|SECRETARY\s+OF\s+STATE|ATTORNEY\s+GENERAL|STATE\s+CONTROLLER|STATE\s+TREASURER|INSURANCE\s+COMMISSIONER|BOARD\s+OF\s+EQUALIZATION|JUDGE\s+OF\s+THE\s+SUPERIOR\s+COURT|ASSOCIATE\s+JUSTICE|PRESIDING\s+JUSTICE|RENT\s+CONTROL|RENT\s+BOARD|MEASURE|CHARTER\s+AMENDMENT|PROPOSITION)\b/iu;

const SEAT_SUFFIX_RE =
  /,?\s*(Trustee\s+Area|Division|District|Seat)\s+(?:No\.?\s*)?(\d+|[A-F])\s*$/iu;

const ORDINAL_NUM_SEAT_RE =
  /,?\s*(\d+)(?:st|nd|rd|th)\s+(Trustee\s+Area|Division|District|Seat)\s*$/iu;

const ORDINAL_WORD_TO_NUM: Readonly<Record<string, string>> = {
  first: '1',
  second: '2',
  third: '3',
  fourth: '4',
  fifth: '5',
  sixth: '6',
  seventh: '7',
  eighth: '8',
  ninth: '9',
  tenth: '10',
  eleventh: '11',
  twelfth: '12',
  thirteenth: '13',
  fourteenth: '14',
  fifteenth: '15',
};

const ORDINAL_WORD_SEAT_RE =
  /,?\s*(First|Second|Third|Fourth|Fifth|Sixth|Seventh|Eighth|Ninth|Tenth|Eleventh|Twelfth|Thirteenth|Fourteenth|Fifteenth)\s+(Trustee\s+Area|Division|District|Seat)\s*$/iu;

const SCHOOL_OFFICE_SPLIT_RE =
  /^(.+?\b(?:School\s+District|Community\s+College\s+District))(?:\s+SPECIAL\s+ELECTION)?\s+(Governing\s+Board\s+Member|Member\s+of\s+the\s+Board\s+of\s+Trustees|Board\s+of\s+Trustees)(.*)$/iu;

const SPECIAL_DISTRICT_SPLIT_RE =
  /^((?:.+?\b)?(?:Water\s+Replenishment\s+District\s+of\s+Southern\s+California|Water\s+Replenishment\s+District|County\s+Water\s+District|Municipal\s+Water\s+District|Water\s+District|Water\s+Agency|Irrigation\s+District|Health\s*(?:Care)?\s+District|Recreation\s+and\s+Park\s+District|Park\s+and\s+Recreation\s+District|Community\s+Services\s+District|Sanitary\s+District|Library\s+District|Fire\s+Protection\s+District|Resource\s+Conservation\s+District|Public\s+Utility\s+District|Memorial\s+District))(?:\s+SPECIAL\s+ELECTION)?\s+(Member,\s*Board\s+of\s+(?:Directors|Trustees)|Board\s+of\s+(?:Directors|Trustees)|Director|Trustee)(.*)$/iu;

const CITY_SPLIT_RE =
  /^(?:CITY\s+OF\s+(.+?)|(LOS\s+ANGELES|LONG\s+BEACH)\s+CITY)(?:\s+(?:GENERAL\s+MUNICIPAL|REGULAR\s+MUNICIPAL|PRIMARY\s+NOMINATING|SPECIAL(?:\s+MUNICIPAL)?)\s+ELECTION)?\s+(Member\s+of\s+the\s+City\s+Council|City\s+Council\s+Member|Mayor|City\s+Clerk|City\s+Treasurer|City\s+Attorney|(?:City\s+)?Controller|(?:City\s+)?Auditor|(?:City\s+)?Prosecutor)(.*)$/iu;

function formatSeatKind(kindRaw: string, label: string): string | null {
  if (kindRaw === 'trustee area') return `Trustee Area ${label}`;
  if (kindRaw === 'division') return `Division ${label}`;
  if (kindRaw === 'district') return `District ${label}`;
  if (kindRaw === 'seat') return `Seat ${label}`;
  return null;
}

function normalizeSeat(rawTail: string): string | null {
  const cleaned = words(rawTail);
  const direct = SEAT_SUFFIX_RE.exec(cleaned);
  if (direct?.[1] !== undefined && direct[2] !== undefined) {
    return formatSeatKind(words(direct[1]).toLowerCase(), direct[2].toUpperCase());
  }
  const ordNum = ORDINAL_NUM_SEAT_RE.exec(cleaned);
  if (ordNum?.[1] !== undefined && ordNum[2] !== undefined) {
    return formatSeatKind(words(ordNum[2]).toLowerCase(), ordNum[1]);
  }
  const ordWord = ORDINAL_WORD_SEAT_RE.exec(cleaned);
  if (ordWord?.[1] !== undefined && ordWord[2] !== undefined) {
    const num = ORDINAL_WORD_TO_NUM[ordWord[1].toLowerCase()];
    if (num !== undefined) {
      return formatSeatKind(words(ordWord[2]).toLowerCase(), num);
    }
  }
  return null;
}

/**
 * Parses an LA County RR/CC filing-list contest title into unit, office, body, seat, single-seat
 * flag, and optional unexpired term end date. Returns `null` for non-local/statewide/judicial
 * contests.
 */
export function parseLaContestTitle(rawTitle: string): ParsedLaContest | null {
  let title = words(rawTitle);
  if (title === '' || NON_LOCAL_RE.test(title)) return null;

  let unexpiredTermEnd: string | null = null;
  const unexpiredMatch = UNEXPIRED_RE.exec(title);
  if (unexpiredMatch?.[1] !== undefined && unexpiredMatch[2] && unexpiredMatch[3]) {
    const month = MONTH_NUMBER[unexpiredMatch[1].toLowerCase()];
    if (month !== undefined) {
      unexpiredTermEnd = `${unexpiredMatch[3]}-${month}-${unexpiredMatch[2].padStart(2, '0')}`;
    }
    title = title.slice(0, unexpiredMatch.index).trim();
  }

  const schoolMatch = SCHOOL_OFFICE_SPLIT_RE.exec(title);
  if (schoolMatch?.[1] !== undefined && schoolMatch[2] !== undefined) {
    const unitName = titleCaseUnitName(schoolMatch[1]);
    const officeRaw = words(schoolMatch[2]);
    const seat = normalizeSeat(schoolMatch[3] ?? '');
    const isCollege = /Community College District$/iu.test(unitName);
    const isTrusteeTitle = /Trustees/iu.test(officeRaw);
    return {
      unitName,
      unitKind: 'school_district',
      officeTitle: isTrusteeTitle ? 'Trustee' : 'Governing Board Member',
      bodyName: isTrusteeTitle || isCollege ? 'Board of Trustees' : 'Governing Board',
      seat,
      isSingleSeat: seat !== null,
      unexpiredTermEnd,
    };
  }

  const districtMatch = SPECIAL_DISTRICT_SPLIT_RE.exec(title);
  if (districtMatch?.[1] !== undefined) {
    const unitName = titleCaseUnitName(districtMatch[1]);
    const officeRaw = words(districtMatch[2] ?? '');
    const seat = normalizeSeat(districtMatch[3] ?? '');
    const isTrustee = /Trustee/iu.test(officeRaw);
    return {
      unitName,
      unitKind: 'special_district',
      officeTitle: isTrustee ? 'Trustee' : 'Director',
      bodyName: isTrustee ? 'Board of Trustees' : 'Board of Directors',
      seat,
      isSingleSeat: seat !== null,
      unexpiredTermEnd,
    };
  }

  const cityMatch = CITY_SPLIT_RE.exec(title);
  const rawCity = cityMatch?.[1] ?? cityMatch?.[2];
  if (rawCity !== undefined && cityMatch?.[3] !== undefined) {
    const unitName = `${titleCaseUnitName(rawCity)} city`;
    const officeRaw = words(cityMatch[3]);
    const seat = normalizeSeat(cityMatch[4] ?? '');
    if (/Mayor/iu.test(officeRaw)) {
      return {
        unitName,
        unitKind: 'city',
        officeTitle: 'Mayor',
        bodyName: null,
        seat: null,
        isSingleSeat: true,
        unexpiredTermEnd,
      };
    }
    if (/City\s+Clerk/iu.test(officeRaw)) {
      return {
        unitName,
        unitKind: 'city',
        officeTitle: 'City Clerk',
        bodyName: null,
        seat: null,
        isSingleSeat: true,
        unexpiredTermEnd,
      };
    }
    if (/City\s+Treasurer/iu.test(officeRaw)) {
      return {
        unitName,
        unitKind: 'city',
        officeTitle: 'City Treasurer',
        bodyName: null,
        seat: null,
        isSingleSeat: true,
        unexpiredTermEnd,
      };
    }
    if (/City\s+Attorney/iu.test(officeRaw)) {
      return {
        unitName,
        unitKind: 'city',
        officeTitle: 'City Attorney',
        bodyName: null,
        seat: null,
        isSingleSeat: true,
        unexpiredTermEnd,
      };
    }
    if (/Controller/iu.test(officeRaw)) {
      return {
        unitName,
        unitKind: 'city',
        officeTitle: 'City Controller',
        bodyName: null,
        seat: null,
        isSingleSeat: true,
        unexpiredTermEnd,
      };
    }
    if (/Auditor/iu.test(officeRaw)) {
      return {
        unitName,
        unitKind: 'city',
        officeTitle: 'City Auditor',
        bodyName: null,
        seat: null,
        isSingleSeat: true,
        unexpiredTermEnd,
      };
    }
    if (/Prosecutor/iu.test(officeRaw)) {
      return {
        unitName,
        unitKind: 'city',
        officeTitle: 'City Prosecutor',
        bodyName: null,
        seat: null,
        isSingleSeat: true,
        unexpiredTermEnd,
      };
    }
    return {
      unitName,
      unitKind: 'city',
      officeTitle: 'City Council Member',
      bodyName: 'City Council',
      seat,
      isSingleSeat: seat !== null,
      unexpiredTermEnd,
    };
  }

  return null;
}

/**
 * Parses LA County Charter countywide and supervisorial contest titles found directly in the
 * certified result zip (such as `SHERIFF`, `ASSESSOR`, `DISTRICT ATTORNEY`, or `SUPERVISOR`
 * Districts 1–5). Returns `null` for non-county contests.
 */
export function parseLaCountyZipContest(shortTitle: string): ParsedLaContest | null {
  const upper = words(shortTitle).toUpperCase();
  if (upper === '' || NON_LOCAL_RE.test(upper)) return null;

  if (upper === 'SHERIFF' || upper === 'COUNTY SHERIFF') {
    return {
      unitName: 'Los Angeles County',
      unitKind: 'county',
      officeTitle: 'Sheriff',
      bodyName: null,
      seat: null,
      isSingleSeat: true,
      unexpiredTermEnd: null,
    };
  }
  if (upper === 'ASSESSOR' || upper === 'COUNTY ASSESSOR') {
    return {
      unitName: 'Los Angeles County',
      unitKind: 'county',
      officeTitle: 'Assessor',
      bodyName: null,
      seat: null,
      isSingleSeat: true,
      unexpiredTermEnd: null,
    };
  }
  if (upper === 'DISTRICT ATTORNEY' || upper === 'COUNTY DISTRICT ATTORNEY') {
    return {
      unitName: 'Los Angeles County',
      unitKind: 'county',
      officeTitle: 'District Attorney',
      bodyName: null,
      seat: null,
      isSingleSeat: true,
      unexpiredTermEnd: null,
    };
  }
  const supMatch =
    /^(?:LOS\s+ANGELES\s+COUNTY\s+)?(?:COUNTY\s+)?(?:BOARD\s+OF\s+)?SUPERVISORS?[\s,-]*(?:DIST(?:RICT)?\.?\s*(?:NO\.?\s*)?)?([1-5])(?:ST|ND|RD|TH)?$/iu.exec(
      upper,
    );
  if (supMatch?.[1] !== undefined) {
    return {
      unitName: 'Los Angeles County',
      unitKind: 'county',
      officeTitle: 'Supervisor',
      bodyName: 'Board of Supervisors',
      seat: `District ${supMatch[1]}`,
      isSingleSeat: true,
      unexpiredTermEnd: null,
    };
  }
  return null;
}

// --- Statutory term start/end calculation ------------------------------------------------------

/**
 * Authoritative statutory term dates for LA County offices elected at the November 2024 or 2026
 * general elections:
 * - LA County Charter officers (Sheriff, Assessor, District Attorney, Supervisors): first Monday
 *   in December (`2026-12-07` -> `2030-12-02`; `2024-12-02` -> `2028-12-04`).
 * - School & community college districts (Cal. Educ. Code § 5017): second Friday in December
 *   (`2026-12-11` -> `2030-12-13`; `2024-12-13` -> `2028-12-08`).
 * - Special districts (Cal. Elec. Code § 10554): first Friday in December
 *   (`2026-12-04` -> `2030-12-06`; `2024-12-06` -> `2028-12-01`).
 * - Cities: certified December seating (`2026-12-07` -> `2030-12-02`; `2024-12-02` -> `2028-12-04`).
 */
export function laTermWindow(
  unitKind: DirectoryUnitKind,
  electionYear: ElectionYear,
  unexpiredTermEnd: string | null,
): { readonly termStart: string; readonly termEnd: string; readonly termYears: number } {
  if (unitKind === 'school_district') {
    const termStart = electionYear === 2026 ? '2026-12-11' : '2024-12-13';
    const fullEnd = electionYear === 2026 ? '2030-12-13' : '2028-12-08';
    return {
      termStart,
      termEnd: unexpiredTermEnd ?? fullEnd,
      termYears: unexpiredTermEnd !== null ? 2 : 4,
    };
  }
  if (unitKind === 'special_district') {
    const termStart = electionYear === 2026 ? '2026-12-04' : '2024-12-06';
    const fullEnd = electionYear === 2026 ? '2030-12-06' : '2028-12-01';
    return {
      termStart,
      termEnd: unexpiredTermEnd ?? fullEnd,
      termYears: unexpiredTermEnd !== null ? 2 : 4,
    };
  }
  // County charter officers (first Monday in December: 2026-12-07 / 2024-12-02) and LA cities.
  const termStart = electionYear === 2026 ? '2026-12-07' : '2024-12-02';
  const fullEnd = electionYear === 2026 ? '2030-12-02' : '2028-12-04';
  return {
    termStart,
    termEnd: unexpiredTermEnd ?? fullEnd,
    termYears: unexpiredTermEnd !== null ? 2 : 4,
  };
}

// --- Text-results HTML parser (`results.lavote.gov/text-results/<id>`) -------------------------

const VOTE_FOR_WORD_NUM: Readonly<Record<string, number>> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
};

const TEXT_RESULTS_VOTE_FOR_RE =
  /Vote\s+for\s+(?:no\s+more\s+than\s+)?(\d+|one|two|three|four|five|six|seven|eight|nine|ten)\b/iu;

function parseTextResultsVoteFor(caption: string): number {
  const match = TEXT_RESULTS_VOTE_FOR_RE.exec(caption);
  const raw = match?.[1]?.toLowerCase();
  if (raw === undefined) return 1;
  const fromWord = VOTE_FOR_WORD_NUM[raw];
  if (fromWord !== undefined) return fromWord;
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed >= 1 ? parsed : 1;
}

/**
 * Parses an LA County RR/CC text-results HTML page (`results.lavote.gov/text-results/<4338|4348>`).
 * Each contest is a `div.contest-title` followed by its `table#er_txt_contest_table` and an
 * optional trailing `div.caption_text` stating multi-seat limits (`Vote for no more than three`).
 */
export function parseLaTextResultsHtml(html: string): readonly LaTextResultContest[] {
  const $ = load(html);
  const contests: LaTextResultContest[] = [];

  $('div.contest-title').each((_, titleEl) => {
    const title = words($(titleEl).text());
    if (
      title === '' ||
      /^(?:Election\s+Statistics|Voter\s+Turnout)$/iu.test(title) ||
      looksPersonal(title)
    ) {
      return;
    }

    let tableEl = $(titleEl).next();
    while (tableEl.length > 0 && !tableEl.is('table') && !tableEl.hasClass('contest-title')) {
      tableEl = tableEl.next();
    }
    if (tableEl.length === 0 || !tableEl.is('table')) return;

    // Multi-seat limit caption appears immediately after `</table><hr/>` for the preceding contest.
    let voteFor = 1;
    let after = tableEl.next();
    while (after.length > 0 && !after.hasClass('contest-title') && !after.is('table')) {
      if (after.hasClass('caption_text')) {
        voteFor = parseTextResultsVoteFor(words(after.text()));
        break;
      }
      after = after.next();
    }

    const candidates: LaResultCandidate[] = [];
    tableEl.find('tr').each((__, tr) => {
      const nameTd = $(tr).find('td.candidate-name').first();
      if (nameTd.length === 0) return;
      const name = words(nameTd.text());
      if (
        name === '' ||
        looksPersonal(name) ||
        /^(?:YES|NO|TOTAL|OVER\s*VOTES?|UNDER\s*VOTES?|WRITE[-\s]*IN)$/iu.test(name)
      ) {
        return;
      }
      const votesText = words($(tr).find('td.table-td-r1').first().text()).replace(/,/gu, '');
      if (!/^\d+$/u.test(votesText)) return;
      candidates.push({ name, votes: Number(votesText) });
    });
    if (candidates.length === 0) return;

    contests.push({
      title,
      voteFor,
      isPrimaryNominating: /\bPRIMARY\s+NOMINATING\s+ELECTION\b/iu.test(title),
      candidates,
    });
  });

  return contests;
}

// --- Certified winner selection & 2024+2026 cohort merge ---------------------------------------

function selectCertifiedWinners(result: Pick<LaResultContest, 'voteFor' | 'candidates'>): {
  readonly winners: readonly LaResultCandidate[];
  readonly tiedCutoff: boolean;
} {
  const positive = result.candidates.filter((c) => c.votes > 0);
  if (positive.length === 0) return { winners: [], tiedCutoff: false };
  const ranked = [...positive].sort((a, b) => b.votes - a.votes || (a.name < b.name ? -1 : 1));
  if (ranked.length <= result.voteFor) {
    return { winners: ranked, tiedCutoff: false };
  }
  const lastWinner = ranked[result.voteFor - 1];
  const firstLoser = ranked[result.voteFor];
  if (
    lastWinner !== undefined &&
    firstLoser !== undefined &&
    lastWinner.votes === firstLoser.votes
  ) {
    return { winners: [], tiedCutoff: true };
  }
  return { winners: ranked.slice(0, result.voteFor), tiedCutoff: false };
}

/**
 * Selects outright winners from a June 2026 LA County text-results contest:
 * - In a Primary Nominating Election (e.g. Los Angeles, Long Beach, Compton, Pasadena, Pomona),
 *   a candidate wins outright in June ONLY with a strict majority (> 50% of votes cast); races
 *   without a majority winner proceed to the November general election runoff.
 * - In a June General or Regular Municipal Election, the top `voteFor` candidates win outright.
 */
function selectJuneOutrightWinners(contest: LaTextResultContest): {
  readonly winners: readonly LaResultCandidate[];
  readonly tiedCutoff: boolean;
} {
  if (!contest.isPrimaryNominating) {
    return selectCertifiedWinners(contest);
  }
  if (contest.voteFor !== 1) {
    return { winners: [], tiedCutoff: false };
  }
  const positive = contest.candidates.filter((c) => c.votes > 0);
  const totalVotes = positive.reduce((sum, c) => sum + c.votes, 0);
  if (totalVotes <= 0) return { winners: [], tiedCutoff: false };
  const ranked = [...positive].sort((a, b) => b.votes - a.votes || (a.name < b.name ? -1 : 1));
  const leader = ranked[0];
  if (leader !== undefined && leader.votes * 2 > totalVotes) {
    return { winners: [leader], tiedCutoff: false };
  }
  return { winners: [], tiedCutoff: false };
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Joins the 2026 (`4348`) and 2024 (`4324`) LA County filing lists and certified result zips under
 * one single directory key (`ca-la-county-elections`), seating unopposed/appointed-in-lieu filers
 * (subject to exact seat-count guards) and certified contested winners while respecting term
 * start/end boundaries and 2026-over-2024 seat precedence.
 */
export function deriveLaCountyElections(input: LaCountyElectionsInput): LaCountyElectionsResult {
  if (!ISO_DATE_RE.test(input.readOn)) {
    return {
      rows: [],
      unopposed2026Contests: 0,
      unopposed2024Contests: 0,
      contested2026Contests: 0,
      contested2024Contests: 0,
      heldOverFiled: 0,
      heldBeforeTermStart: 0,
      heldTiedCutoff: 0,
      droppedContact: 0,
      unreadLines: [],
    };
  }

  const directory = CA_LA_COUNTY_ELECTIONS.key;
  const candidates: DirectoryRow[] = [];
  const unreadLines: string[] = [];
  const occupiedSeats = new Set<string>();
  const seenBoardHolders = new Set<string>();

  let unopposed2026Contests = 0;
  let unopposed2024Contests = 0;
  let contested2026Contests = 0;
  let contested2024Contests = 0;
  let heldOverFiled = 0;
  let heldBeforeTermStart = 0;
  let heldTiedCutoff = 0;

  const emitHolderRow = (params: {
    readonly parsed: ParsedLaContest;
    readonly electionYear: ElectionYear;
    readonly holder: HolderName;
    readonly termStart: string;
    readonly termEnd: string;
    readonly termYears: number;
    readonly sourceUrl: string;
    readonly asOf: string;
    readonly quote: string;
    readonly electionMonth?: number;
  }): void => {
    const unitKey = `${params.parsed.unitKind}|${params.parsed.unitName.toLowerCase()}`;
    const seatKey =
      params.parsed.seat !== null
        ? `${unitKey}|${params.parsed.officeTitle.toLowerCase()}|${params.parsed.seat.toLowerCase()}`
        : params.parsed.isSingleSeat
          ? `${unitKey}|${params.parsed.officeTitle.toLowerCase()}|single`
          : null;
    if (seatKey !== null && occupiedSeats.has(seatKey)) return;

    const personBoardKey = `${unitKey}|${params.holder.full.toLowerCase()}`;
    if (seenBoardHolders.has(personBoardKey)) return;

    if (seatKey !== null) occupiedSeats.add(seatKey);
    seenBoardHolders.add(personBoardKey);

    candidates.push(
      directoryRow({
        directory,
        unit: {
          state: 'CA',
          name: params.parsed.unitName,
          kind: params.parsed.unitKind,
          county: 'Los Angeles',
        },
        officeTitle: params.parsed.officeTitle,
        bodyName: params.parsed.bodyName,
        seat: params.parsed.seat,
        holder: params.holder,
        termStart: params.termStart,
        termEnd: params.termEnd,
        termYears: params.termYears,
        selection: 'elected',
        electionMonth: params.electionMonth ?? 11,
        electionYears: [params.electionYear],
        sourceUrl: params.sourceUrl,
        asOf: params.asOf,
        quote: params.quote,
        readOn: input.readOn,
      }),
    );
  };

  const processCohort = (
    year: ElectionYear,
    filingContests: readonly LaFilingContest[],
    resultsMap: ReadonlyMap<string, LaResultContest>,
  ): void => {
    const filingUrl = year === 2026 ? LA_FILING_LIST_2026_URL : LA_FILING_LIST_2024_URL;
    const resultsUrl = year === 2026 ? LA_RESULTS_ZIP_2026_URL : LA_RESULTS_ZIP_2024_URL;
    const filingAsOf = year === 2026 ? '2026-11-03' : '2024-11-05';
    const resultsAsOf = year === 2026 ? '2026-11-28' : '2024-12-20';
    const seenFilingIds = new Set<string>();

    for (const contest of filingContests) {
      seenFilingIds.add(contest.contestId);
      const parsed = parseLaContestTitle(contest.title);
      if (parsed === null) continue;

      const { termStart, termEnd, termYears } = laTermWindow(
        parsed.unitKind,
        year,
        parsed.unexpiredTermEnd,
      );
      if (termEnd <= input.readOn) continue;

      const result = resultsMap.get(contest.contestId);

      if (result === undefined) {
        // Contest on filing list and absent from certified result zip -> unopposed / appointed in lieu.
        if (year === 2026) unopposed2026Contests += 1;
        else unopposed2024Contests += 1;

        if (contest.qualifiedFilers.length === 0) continue;

        const explicitSeats = input.seatCounts?.[contest.contestId];
        const maxSeats =
          explicitSeats !== undefined
            ? explicitSeats
            : parsed.isSingleSeat
              ? 1
              : MAX_UNOPPOSED_AT_LARGE_SEATS;
        if (contest.qualifiedFilers.length > maxSeats) {
          heldOverFiled += 1;
          unreadLines.push(
            `over-filed unopposed contest cc${contest.contestId}: ${String(contest.qualifiedFilers.length)} filers > ${String(maxSeats)} seat(s)`,
          );
          continue;
        }

        if (termStart > input.readOn) {
          heldBeforeTermStart += contest.qualifiedFilers.length;
          continue;
        }

        const statutoryCitation =
          parsed.unitKind === 'school_district'
            ? 'Cal. Educ. Code §§ 5326, 5328'
            : parsed.unitKind === 'city'
              ? 'Cal. Elec. Code § 10229'
              : 'Cal. Elec. Code § 10515';

        for (const filer of contest.qualifiedFilers) {
          const holder = parseLaCandidateName(filer.name);
          if (holder === null) {
            unreadLines.push(`unparsed filer name in cc${contest.contestId}`);
            continue;
          }
          emitHolderRow({
            parsed,
            electionYear: year,
            holder,
            termStart,
            termEnd,
            termYears,
            sourceUrl: filingUrl,
            asOf: filingAsOf,
            quote: words(
              `LA County ${String(year)} Filing List (cc${contest.contestId}, appointed in lieu of election, ${statutoryCitation}) | ${parsed.unitName}${parsed.seat !== null ? `, ${parsed.seat}` : ''} | ${holder.full}`,
            ),
          });
        }
        continue;
      }

      // Contest present in certified result zip -> take certified top-N winners.
      if (year === 2026) contested2026Contests += 1;
      else contested2024Contests += 1;

      if (termStart > input.readOn) {
        heldBeforeTermStart += result.voteFor;
        continue;
      }

      const { winners, tiedCutoff } = selectCertifiedWinners(result);
      if (tiedCutoff) {
        heldTiedCutoff += 1;
        unreadLines.push(`tied cutoff in cc${contest.contestId}`);
        continue;
      }
      for (const winner of winners) {
        const holder = parseLaCandidateName(winner.name);
        if (holder === null) {
          unreadLines.push(`unparsed winner name in cc${contest.contestId}`);
          continue;
        }
        emitHolderRow({
          parsed,
          electionYear: year,
          holder,
          termStart,
          termEnd,
          termYears,
          sourceUrl: resultsUrl,
          asOf: resultsAsOf,
          quote: words(
            `LA County ${String(year)} Certified Results (cc${contest.contestId}, Vote For ${String(result.voteFor)}) | ${parsed.unitName}${parsed.seat !== null ? `, ${parsed.seat}` : ''} | ${holder.full} (${String(winner.votes)} votes)`,
          ),
        });
      }
    }

    // For 2026 certified results, also seat LA County Charter countywide/supervisor winners
    // present in the zip (e.g., Sheriff, Assessor, District Attorney, Board of Supervisors)
    // whose terms began December 7, 2026 (first Monday in December).
    if (year === 2026) {
      for (const [contestId, result] of resultsMap.entries()) {
        if (seenFilingIds.has(contestId)) continue;
        const parsed = parseLaCountyZipContest(result.shortTitle);
        if (parsed === null) continue;

        const { termStart, termEnd, termYears } = laTermWindow('county', 2026, null);
        if (termEnd <= input.readOn) continue;
        if (termStart > input.readOn) {
          heldBeforeTermStart += result.voteFor;
          continue;
        }

        contested2026Contests += 1;
        const { winners, tiedCutoff } = selectCertifiedWinners(result);
        if (tiedCutoff) {
          heldTiedCutoff += 1;
          unreadLines.push(`tied cutoff in cc${contestId}`);
          continue;
        }
        for (const winner of winners) {
          const holder = parseLaCandidateName(winner.name);
          if (holder === null) continue;
          emitHolderRow({
            parsed,
            electionYear: 2026,
            holder,
            termStart,
            termEnd,
            termYears,
            sourceUrl: resultsUrl,
            asOf: resultsAsOf,
            quote: words(
              `LA County 2026 Certified Results (cc${contestId}, Vote For ${String(result.voteFor)}) | ${parsed.unitName} ${parsed.officeTitle}${parsed.seat !== null ? `, ${parsed.seat}` : ''} | ${holder.full} (${String(winner.votes)} votes)`,
            ),
          });
        }
      }
    }
  };

  const processTextResults2026 = (
    contests: readonly LaTextResultContest[],
    opts: {
      readonly electionMonth: 6 | 11;
      readonly sourceUrl: string;
      readonly asOf: string;
      readonly label: string;
    },
  ): void => {
    for (const contest of contests) {
      const parsed = parseLaContestTitle(contest.title) ?? parseLaCountyZipContest(contest.title);
      if (parsed === null) continue;

      const { termStart, termEnd, termYears } = laTermWindow(
        parsed.unitKind,
        2026,
        parsed.unexpiredTermEnd,
      );
      if (termEnd <= input.readOn) continue;

      const { winners, tiedCutoff } =
        opts.electionMonth === 6
          ? selectJuneOutrightWinners(contest)
          : selectCertifiedWinners(contest);
      if (tiedCutoff) {
        heldTiedCutoff += 1;
        unreadLines.push(`tied cutoff in ${opts.label}: ${parsed.unitName}`);
        continue;
      }
      if (winners.length === 0) continue;

      if (termStart > input.readOn) {
        heldBeforeTermStart += winners.length;
        continue;
      }

      contested2026Contests += 1;
      for (const winner of winners) {
        const holder = parseLaCandidateName(winner.name);
        if (holder === null) {
          unreadLines.push(`unparsed winner name in ${opts.label}: ${parsed.unitName}`);
          continue;
        }
        emitHolderRow({
          parsed,
          electionYear: 2026,
          electionMonth: opts.electionMonth,
          holder,
          termStart,
          termEnd,
          termYears,
          sourceUrl: opts.sourceUrl,
          asOf: opts.asOf,
          quote: words(
            `LA County ${opts.label} Certified Results (Vote For ${String(contest.voteFor)}) | ${parsed.unitName} ${parsed.officeTitle}${parsed.seat !== null ? `, ${parsed.seat}` : ''} | ${holder.full} (${String(winner.votes)} votes)`,
          ),
        });
      }
    }
  };

  // Process November 2026 FIRST (filing+zip, then text-results for cities like Los Angeles &
  // Long Beach or cloud fallback), then June 2026 outright majority winners (never overwriting
  // November runoff seats), then November 2024.
  processCohort(2026, input.filing2026, input.results2026);
  if (input.textResults2026Nov !== undefined && input.textResults2026Nov.length > 0) {
    processTextResults2026(input.textResults2026Nov, {
      electionMonth: 11,
      sourceUrl: LA_TEXT_RESULTS_2026_NOV_URL,
      asOf: '2026-11-28',
      label: 'November 2026',
    });
  }
  if (input.textResults2026June !== undefined && input.textResults2026June.length > 0) {
    processTextResults2026(input.textResults2026June, {
      electionMonth: 6,
      sourceUrl: LA_TEXT_RESULTS_2026_JUNE_URL,
      asOf: '2026-06-29',
      label: 'June 2026',
    });
  }
  processCohort(2024, input.filing2024, input.results2024);

  const cleaned = cleanRows(candidates);
  cleaned.rows.sort(
    (a, b) =>
      byteOrder(a.unit.name, b.unit.name) ||
      byteOrder(a.officeTitle ?? '', b.officeTitle ?? '') ||
      byteOrder(a.seat ?? '', b.seat ?? '') ||
      byteOrder(a.holder?.full ?? '', b.holder?.full ?? ''),
  );

  return {
    rows: cleaned.rows,
    unopposed2026Contests,
    unopposed2024Contests,
    contested2026Contests,
    contested2024Contests,
    heldOverFiled,
    heldBeforeTermStart,
    heldTiedCutoff,
    droppedContact: cleaned.droppedContact,
    unreadLines: withoutContact(unreadLines),
  };
}

// --- Streaming network reader ------------------------------------------------------------------

async function streamTransientText(
  ctx: RunContext,
  url: string,
): Promise<
  | { readonly kind: 'ok'; readonly text: string }
  | { readonly kind: 'fail'; readonly read: DirectoryRead }
> {
  const chunks: Uint8Array[] = [];
  const streamed = await ctx.fetcher.stream(
    {
      url,
      class: 'adapter',
      maxBytes: MAX_HTML_BYTES,
      state: 'CA',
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
  if (streamed.kind !== 'streamed') {
    return {
      kind: 'fail',
      read: readFailure(CA_LA_COUNTY_ELECTIONS.key, failureOf(url, streamed)),
    };
  }
  return { kind: 'ok', text: Buffer.concat(chunks).toString('utf8') };
}

async function readResultsZip(
  ctx: RunContext,
  url: string,
): Promise<
  | { readonly kind: 'ok'; readonly results: ReadonlyMap<string, LaResultContest> }
  | { readonly kind: 'fail'; readonly read: DirectoryRead }
> {
  const chunks: Uint8Array[] = [];
  const streamed = await ctx.fetcher.stream(
    {
      url,
      class: 'adapter',
      maxBytes: MAX_ZIP_BYTES,
      state: 'CA',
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
  if (streamed.kind !== 'streamed') {
    return {
      kind: 'fail',
      read: readFailure(CA_LA_COUNTY_ELECTIONS.key, failureOf(url, streamed)),
    };
  }

  const zipBytes = Buffer.concat(chunks);
  const temp = await toTempFile(Readable.from([zipBytes]), '.zip');
  try {
    const entries = await listZip(temp.path);
    const results = new Map<string, LaResultContest>();
    for (const entry of entries) {
      if (!/-cc\d+\.xls$/iu.test(entry.name)) continue;
      const entryStream = await openZipEntry(temp.path, entry.name);
      const entryChunks: Buffer[] = [];
      for await (const part of entryStream) {
        entryChunks.push(Buffer.from(part as Uint8Array));
      }
      const parsed = parseLaResultWorkbook(new Uint8Array(Buffer.concat(entryChunks)), entry.name);
      if (parsed !== null) {
        results.set(parsed.contestId, parsed);
      }
    }
    return { kind: 'ok', results };
  } finally {
    await temp.remove();
  }
}

/**
 * Fetches and joins LA County's 2026 (`4348` November & `4338` June) and 2024 (`4324`) candidate
 * filing lists, certified Statement of Votes Cast zips, and `results.lavote.gov` text-results
 * pages under the single `ca-la-county-elections` directory key. When `content.lavote.gov` is
 * unavailable from the runner, `results.lavote.gov/text-results/4348` supplies November 2026
 * contested results.
 */
export async function readCaLaCountyElections(ctx: RunContext): Promise<DirectoryRead> {
  const directory = CA_LA_COUNTY_ELECTIONS.key;

  const [html2026Res, html2024Res, zip2026Res, zip2024Res, textNovRes, textJuneRes] =
    await Promise.all([
      streamTransientText(ctx, LA_FILING_LIST_2026_URL),
      streamTransientText(ctx, LA_FILING_LIST_2024_URL),
      readResultsZip(ctx, LA_RESULTS_ZIP_2026_URL),
      readResultsZip(ctx, LA_RESULTS_ZIP_2024_URL),
      streamTransientText(ctx, LA_TEXT_RESULTS_2026_NOV_URL),
      streamTransientText(ctx, LA_TEXT_RESULTS_2026_JUNE_URL),
    ]);

  if (html2026Res.kind !== 'ok') return html2026Res.read;
  if (html2024Res.kind !== 'ok') return html2024Res.read;

  const textResults2026Nov =
    textNovRes.kind === 'ok' ? parseLaTextResultsHtml(textNovRes.text) : [];
  const textResults2026June =
    textJuneRes.kind === 'ok' ? parseLaTextResultsHtml(textJuneRes.text) : [];

  if (zip2026Res.kind !== 'ok' && textResults2026Nov.length === 0) {
    return zip2026Res.read;
  }
  if (zip2024Res.kind !== 'ok' && textResults2026Nov.length === 0) {
    return zip2024Res.read;
  }

  const parsed2026 = parseLaFilingListHtml(html2026Res.text, 2026);
  const parsed2024 = parseLaFilingListHtml(html2024Res.text, 2024);
  if (parsed2026.contests.length === 0 || parsed2024.contests.length === 0) {
    return {
      kind: 'format',
      directory,
      url: parsed2026.contests.length === 0 ? LA_FILING_LIST_2026_URL : LA_FILING_LIST_2024_URL,
    };
  }
  const results2026 =
    zip2026Res.kind === 'ok' ? zip2026Res.results : new Map<string, LaResultContest>();
  const results2024 =
    zip2024Res.kind === 'ok' ? zip2024Res.results : new Map<string, LaResultContest>();
  if (results2026.size === 0 && textResults2026Nov.length === 0) {
    return { kind: 'format', directory, url: LA_RESULTS_ZIP_2026_URL };
  }

  // Only infer unopposed-by-absence from filing lists when that year's certified results zip was
  // actually read; when `content.lavote.gov` is blocked in CI, text-results supplies certified 2026
  // winners without falsely seating contested filing-list candidates as appointed in lieu.
  const derived = deriveLaCountyElections({
    filing2026: zip2026Res.kind === 'ok' ? parsed2026.contests : [],
    results2026,
    filing2024: zip2024Res.kind === 'ok' ? parsed2024.contests : [],
    results2024,
    textResults2026Nov,
    textResults2026June,
    readOn: ctx.today,
  });
  if (derived.rows.length === 0) {
    return { kind: 'format', directory, url: LA_FILING_LIST_2026_URL };
  }

  const documents =
    2 +
    (zip2026Res.kind === 'ok' ? 1 : 0) +
    (zip2024Res.kind === 'ok' ? 1 : 0) +
    (textNovRes.kind === 'ok' ? 1 : 0) +
    (textJuneRes.kind === 'ok' ? 1 : 0);

  return {
    kind: 'ok',
    directory,
    rows: derived.rows,
    counts: countsOf(
      derived.rows,
      documents,
      parsed2026.droppedPii + parsed2024.droppedPii + derived.droppedContact,
      derived.unreadLines.length,
    ),
    refused: [],
    failed: [],
    unreadLines: derived.unreadLines,
  };
}
