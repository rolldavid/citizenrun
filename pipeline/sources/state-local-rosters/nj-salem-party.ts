// Salem County, New Jersey Democratic and Republican County Committee membership lists
// (N.J.S.A. 19:5-3) published by the Salem County Clerk on `https://salemcountyclerk.org/election-services/`.
//
// Discovers the current Democratic and Republican County Committee PDF links dynamically from the
// clerk's Election Services page (never hardcoding dated upload paths), streams both HTML and PDF
// files strictly in memory (`transientStream: true`) so raw files containing residential addresses
// or voter IDs are never written to storage, extracts text via `unpdf` or local free OCR
// (`pdftoppm` + horizontal `sharp` crop stripping right-hand address columns + `tesseract`), and
// emits only municipality, voting district, member name, party, and optional E/A selection code.
import { execFile } from 'node:child_process';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { load } from 'cheerio';
import sharp from 'sharp';
import { getDocumentProxy } from 'unpdf';
import type { RunContext } from '../../lib/runner.ts';
import {
  PARTY_SEP,
  cleanPartyHolder,
  finalizePartyRead,
  partyPersonId,
  titleCasePlace,
  validIsoDay,
} from './ess-party-shared.ts';
import { directoryRow, failureOf, readFailure, rowCarriesContact, words } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

const execFileAsync = promisify(execFile);

export const SOURCE_IDS = [
  'nj-salem-democratic-committee',
  'nj-salem-republican-committee',
] as const;

export const SALEM_ELECTION_SERVICES_URL = 'https://salemcountyclerk.org/election-services/';
const SALEM_HOST = 'salemcountyclerk.org';
const MAX_HTML_BYTES = 2 * 1024 * 1024;
const MAX_PDF_BYTES = 15 * 1024 * 1024;
const OCR_TIMEOUT_MS = 45_000;

const SALEM_FIELDS = [
  'officeTitle',
  'bodyName',
  'seat',
  'holder',
  'party',
  'selection',
  'asOf',
  'bodyPage',
] as const;

export const NJ_SALEM_DEMOCRATIC_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'NJ',
  name: 'Salem County Democratic County Committee Members',
  publisher: 'Salem County Clerk',
  url: SALEM_ELECTION_SERVICES_URL,
  hosts: [SALEM_HOST],
  form: 'pdf',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-29' },
  fields: [...SALEM_FIELDS],
  notes:
    'Discovers the current Democratic County Committee PDF on the Salem County Clerk Election Services page, streams in memory without storing raw files, crops address columns before OCR, and keeps only municipality, election district, member name, and party.',
};

export const NJ_SALEM_REPUBLICAN_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[1],
  state: 'NJ',
  name: 'Salem County Republican County Committee Members',
  publisher: 'Salem County Clerk',
  url: SALEM_ELECTION_SERVICES_URL,
  hosts: [SALEM_HOST],
  form: 'pdf',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-29' },
  fields: [...SALEM_FIELDS],
  notes:
    'Discovers the current Republican County Committee PDF on the Salem County Clerk Election Services page, streams in memory without storing raw files, crops address columns before OCR, and keeps only municipality, election district, member name, and party.',
};

export const NJ_SALEM_PARTY_SOURCES: readonly DirectorySource[] = [
  NJ_SALEM_DEMOCRATIC_COMMITTEE,
  NJ_SALEM_REPUBLICAN_COMMITTEE,
];

export type SalemParty = 'democratic' | 'republican';

export type SalemCommitteeLink = {
  readonly party: SalemParty;
  readonly url: string;
  readonly label: string;
  readonly asOf: string | null;
};

export type SalemOcrFn = (bytes: Uint8Array) => Promise<readonly string[] | null>;

const SALEM_MUNICIPALITIES: readonly string[] = [
  'Alloway',
  'Carneys Point',
  'Elmer',
  'Elsinboro',
  'Lower Alloways Creek',
  'Mannington',
  'Oldmans',
  'Penns Grove',
  'Pennsville',
  'Pilesgrove',
  'Pittsgrove',
  'Quinton',
  'Salem',
  'Upper Pittsgrove',
  'Woodstown',
];

const SALEM_MUNI_PATTERN = SALEM_MUNICIPALITIES.map((m) => m.replace(/\s+/gu, '\\s+')).join('|');
const DISTRICT_HEADING_RE = new RegExp(
  `^(?<muni>${SALEM_MUNI_PATTERN})(?:\\s+(?:Township|Twp\\.?|Borough|Boro\\.?|City))?(?:\\s*(?:[-–—,/]|\\s)\\s*(?:Ward\\s*(?<ward>\\d{1,2}|[A-Z])\\s*[-–—,/]?\\s*)?(?:Election\\s+)?(?:District|Dist\\.?|ED)\\s*#?\\s*0*(?<dist>\\d{1,2}))$`,
  'iu',
);
const COMPACT_DISTRICT_RE = new RegExp(
  `^(?<muni>${SALEM_MUNI_PATTERN})(?:\\s+(?:Township|Twp\\.?|Borough|Boro\\.?|City))?\\s*[-–—]\\s*0*(?<dist>\\d{1,2})(?:\\s*[-–—]\\s*0*(?<subdist>\\d{1,2}))?$`,
  'iu',
);
const REPORT_TOTALS_RE = /\bReport\s+Totals?\s*[:-]?\s*(?<total>\d{1,3})\b/iu;
const HEADER_SKIP_RE =
  /^(?:salem\s+county|county\s+committee|democratic\s+county|republican\s+county|page\s+\d+|printed\s*:|run\s+date|date\s*:|municipality\b|district\b|member\s+name|voter\s+name|name\s+party|report\s+totals?|municipal\s+chair|county\s+chair|state\s+committee|vacant|vacancy|no\s+petition|total\s+members)/iu;
const ADDRESS_TAIL_RE =
  /\s+(?:\d{1,6}\s+[A-Z0-9][A-Za-z0-9.'\-\s]*(?:Rd\.?|Road|St\.?|Street|Ave\.?|Avenue|Dr\.?|Drive|Ln\.?|Lane|Ct\.?|Court|Way|Blvd\.?|Pike|Hwy\.?|Route|Rt\.?|Cir\.?|Circle|Pl\.?|Place|Ter\.?|Terrace|Trl\.?|Trail)\b.*|P\.?\s*O\.?\s*Box\b.*)$/iu;
const VOTER_ID_PREFIX_RE = /^(?:[A-Z]?\d{6,12}\s+)/u;
const ROLE_OR_PARTY_TAIL_RE =
  /\s+(?:(?:DEM|REP|DEMOCRATIC|REPUBLICAN)\s+)?(?<sel>ELECTED|APPOINTED|E|A)\s*$/iu;
const PARTY_CODE_TAIL_RE = /\s+(?:DEM|REP|DEMOCRATIC|REPUBLICAN)\s*$/iu;

const MONTHS_SHORT: Readonly<Record<string, string>> = Object.freeze({
  jan: '01',
  feb: '02',
  mar: '03',
  apr: '04',
  may: '05',
  jun: '06',
  jul: '07',
  aug: '08',
  sep: '09',
  sept: '09',
  oct: '10',
  nov: '11',
  dec: '12',
});

/** Extracts an ISO edition date (`YYYY-MM-DD`) when encoded in a Salem PDF filename. */
export function salemDateFromUrl(url: string): string | null {
  const mmddyyyy = /(?<!\d)(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])(20\d{2})(?!\d)/u.exec(url);
  if (mmddyyyy?.[1] && mmddyyyy[2] && mmddyyyy[3]) {
    const iso = `${mmddyyyy[3]}-${mmddyyyy[1]}-${mmddyyyy[2]}`;
    if (validIsoDay(iso)) return iso;
  }
  const isoMatch = /(20\d{2})[-_](0[1-9]|1[0-2])[-_](0[1-9]|[12]\d|3[01])/u.exec(url);
  if (isoMatch?.[1] && isoMatch[2] && isoMatch[3]) {
    const iso = `${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}`;
    if (validIsoDay(iso)) return iso;
  }
  const monthYear =
    /\b(jan|feb|mar|apr|may|jun|jul|aug|sept?|oct|nov|dec)[a-z]*[-_ ]?(20\d{2})\b/iu.exec(url);
  if (monthYear?.[1] && monthYear[2]) {
    const mm = MONTHS_SHORT[monthYear[1].toLowerCase()];
    if (mm !== undefined) return `${monthYear[2]}-${mm}-01`;
  }
  return null;
}

/**
 * Discovers the Democratic and Republican County Committee PDF links on the Salem County Clerk
 * Election Services page. Only same-host HTTPS PDF links are accepted.
 */
export function discoverSalemCommitteeLinks(
  html: string,
  pageUrl: string = SALEM_ELECTION_SERVICES_URL,
): readonly SalemCommitteeLink[] {
  const $ = load(html);
  const found = new Map<SalemParty, SalemCommitteeLink>();
  $('a[href]').each((_, el) => {
    const rawHref = ($(el).attr('href') ?? '').trim();
    if (rawHref === '') return;
    let resolved: URL;
    try {
      resolved = new URL(rawHref, pageUrl);
    } catch {
      return;
    }
    if (resolved.protocol !== 'https:' || resolved.hostname.toLowerCase() !== SALEM_HOST) return;
    if (!resolved.pathname.toLowerCase().endsWith('.pdf')) return;
    const label = words($(el).text());
    const combined = `${label} ${resolved.pathname}`.toLowerCase();
    if (!combined.includes('county') || !combined.includes('committee')) return;
    if (
      combined.includes('bylaw') ||
      combined.includes('by-law') ||
      combined.includes('petition')
    ) {
      return;
    }
    const isDem = /\bdemocratic\b|\bdem\b/u.test(combined);
    const isRep = /\brepublican\b|\brep\b|\bgop\b/u.test(combined);
    if (isDem === isRep) return;
    const party: SalemParty = isDem ? 'democratic' : 'republican';
    if (!found.has(party)) {
      const href = resolved.toString();
      found.set(party, {
        party,
        url: href,
        label,
        asOf: salemDateFromUrl(href),
      });
    }
  });
  return [...found.values()].sort((a, b) => a.party.localeCompare(b.party));
}

function normalizeSalemSeat(muni: string, dist: string, ward?: string): string {
  const place = titleCasePlace(muni);
  const d = String(Number(dist));
  if (ward !== undefined && ward !== '') {
    const cleanWard = /^\d+$/u.test(ward) ? String(Number(ward)) : ward.toUpperCase();
    return `${place} Ward ${cleanWard} District ${d}`;
  }
  return `${place} District ${d}`;
}

function parseDistrictHeading(line: string): string | null {
  const cleaned = words(line).replace(/^[•*\-–—]\s*/u, '');
  const full = DISTRICT_HEADING_RE.exec(cleaned);
  if (full?.groups?.['muni'] && full.groups['dist']) {
    return normalizeSalemSeat(full.groups['muni'], full.groups['dist'], full.groups['ward']);
  }
  const compact = COMPACT_DISTRICT_RE.exec(cleaned);
  if (compact?.groups?.['muni'] && compact.groups['dist']) {
    const dist = compact.groups['subdist'] ?? compact.groups['dist'];
    const ward = compact.groups['subdist'] !== undefined ? compact.groups['dist'] : undefined;
    return normalizeSalemSeat(compact.groups['muni'], dist, ward);
  }
  return null;
}

export type SalemParseResult = {
  readonly rows: readonly DirectoryRow[];
  readonly skipped: number;
  readonly reportedTotal: number | null;
};

/**
 * Parses extracted text or OCR lines from a Salem County SVRS County Committee PDF into
 * contact-free `DirectoryRow` records. Drops addresses, phones, emails, voter IDs, and vacant
 * seats before constructing any row.
 */
export function parseSalemCommitteeLines(input: {
  readonly lines: readonly string[];
  readonly party: SalemParty;
  readonly sourceUrl: string;
  readonly bodyPage: string;
  readonly readOn: string;
  readonly asOf: string | null;
}): SalemParseResult {
  const directory =
    input.party === 'democratic'
      ? NJ_SALEM_DEMOCRATIC_COMMITTEE.key
      : NJ_SALEM_REPUBLICAN_COMMITTEE.key;
  const partyLabel = input.party === 'democratic' ? 'Democratic' : 'Republican';
  const unitName = `Salem County ${partyLabel} Party`;

  let currentSeat: string | null = null;
  let reportedTotal: number | null = null;
  let skipped = 0;
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();

  for (const rawLine of input.lines) {
    const line = words(rawLine);
    if (line === '') continue;

    const totalMatch = REPORT_TOTALS_RE.exec(line);
    if (totalMatch?.groups?.['total'] !== undefined) {
      reportedTotal = Number(totalMatch.groups['total']);
      continue;
    }

    const heading = parseDistrictHeading(line);
    if (heading !== null) {
      currentSeat = heading;
      continue;
    }

    if (HEADER_SKIP_RE.test(line)) continue;
    if (currentSeat === null) continue;

    // Extract optional trailing E/A selection code first, then strip any voter ID prefix, street
    // address suffix, ZIP code, or trailing party code so only the person's name remains.
    let working = line.replace(VOTER_ID_PREFIX_RE, '').trim();

    let selection: 'elected' | 'appointed' | undefined;
    const selMatch = ROLE_OR_PARTY_TAIL_RE.exec(working);
    if (selMatch?.groups?.['sel'] !== undefined) {
      const code = selMatch.groups['sel'].toUpperCase();
      selection = code === 'E' || code === 'ELECTED' ? 'elected' : 'appointed';
      working = working.slice(0, selMatch.index).trim();
    }
    working = working
      .replace(PARTY_CODE_TAIL_RE, '')
      .replace(ADDRESS_TAIL_RE, '')
      .replace(/\b\d{5}(?:-\d{4})?\b.*$/u, '')
      .trim();

    if (working === '' || /\b(?:vacant|vacancy|unfilled|open|none)\b/iu.test(working)) continue;

    const holder = cleanPartyHolder(working);
    if (holder === null) {
      skipped += 1;
      continue;
    }
    const dedup = `${currentSeat}|${partyPersonId(holder)}`;
    if (seen.has(dedup)) continue;

    const row = directoryRow({
      directory,
      unit: { name: unitName, state: 'NJ', kind: null, county: null },
      officeTitle: 'County Committee Member',
      bodyName: `Salem County ${partyLabel} County Committee`,
      seat: currentSeat,
      holder,
      party: input.party,
      ...(selection === undefined ? {} : { selection }),
      sourceUrl: input.sourceUrl,
      bodyPage: input.bodyPage,
      readOn: input.readOn,
      ...(input.asOf === null ? {} : { asOf: input.asOf }),
      quote: [
        'Salem County Clerk',
        `${partyLabel} County Committee`,
        currentSeat,
        holder.full,
      ].join(PARTY_SEP),
    });
    if (rowCarriesContact(row)) {
      skipped += 1;
      continue;
    }
    seen.add(dedup);
    rows.push(row);
  }

  return { rows, skipped, reportedTotal };
}

/** Extracts text lines directly from a text-layered PDF via `unpdf`. */
async function extractPdfTextLines(bytes: Uint8Array): Promise<readonly string[]> {
  let doc: Awaited<ReturnType<typeof getDocumentProxy>>;
  try {
    doc = await getDocumentProxy(new Uint8Array(bytes), { verbosity: 0 });
  } catch {
    return [];
  }
  const lines: string[] = [];
  for (let n = 1; n <= doc.numPages; n += 1) {
    const content = await (await doc.getPage(n)).getTextContent();
    const items: { x: number; y: number; str: string }[] = [];
    for (const item of content.items) {
      if (!('str' in item)) continue;
      const str = words(item.str);
      if (str === '') continue;
      const x: unknown = item.transform[4];
      const y: unknown = item.transform[5];
      if (typeof x !== 'number' || typeof y !== 'number') continue;
      items.push({ x, y, str });
    }
    items.sort((a, b) => b.y - a.y || a.x - b.x);
    let currentY: number | null = null;
    let buf: string[] = [];
    for (const it of items) {
      if (currentY !== null && Math.abs(currentY - it.y) <= 2.5) {
        buf.push(it.str);
      } else {
        if (buf.length > 0) lines.push(buf.join(' '));
        currentY = it.y;
        buf = [it.str];
      }
    }
    if (buf.length > 0) lines.push(buf.join(' '));
  }
  return lines;
}

/**
 * Runs local free OCR (`pdftoppm` + `sharp` crop of left 62% of page + `tesseract`) on a scanned
 * Salem County Committee PDF, cropping out right-hand residential address/contact columns before
 * text recognition. Returns null cleanly when `pdftoppm` or `tesseract` is not installed.
 */
export async function ocrSalemCommitteePdf(bytes: Uint8Array): Promise<readonly string[] | null> {
  const workDir = await mkdtemp(join(tmpdir(), 'nj-salem-party-ocr-'));
  try {
    const pdfPath = join(workDir, 'committee.pdf');
    const prefix = join(workDir, 'page');
    await writeFile(pdfPath, bytes);
    await execFileAsync('pdftoppm', ['-png', '-r', '200', pdfPath, prefix], {
      timeout: OCR_TIMEOUT_MS,
    });
    const files = (await readdir(workDir))
      .filter((f) => f.startsWith('page-') && f.endsWith('.png'))
      .sort();
    if (files.length === 0) return null;

    const allLines: string[] = [];
    for (const file of files) {
      const fullPath = join(workDir, file);
      let targetPath = fullPath;
      const meta = await sharp(fullPath).metadata();
      if (meta.width > 20 && meta.height > 20) {
        const cropWidth = Math.max(10, Math.floor(meta.width * 0.62));
        const croppedPath = join(workDir, `crop-${file}`);
        await sharp(fullPath)
          .extract({ left: 0, top: 0, width: cropWidth, height: meta.height })
          .toFile(croppedPath);
        targetPath = croppedPath;
      }
      const { stdout } = await execFileAsync('tesseract', [targetPath, 'stdout', '--psm', '6'], {
        timeout: OCR_TIMEOUT_MS,
        maxBuffer: 4_000_000,
      });
      for (const line of stdout.split(/\r?\n/u)) {
        const trimmed = words(line);
        if (trimmed !== '') allLines.push(trimmed);
      }
    }
    return allLines;
  } catch {
    return null;
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
}

async function streamSalemUrl(
  ctx: RunContext,
  url: string,
  directory: string,
  maxBytes: number,
): Promise<Buffer | DirectoryRead> {
  const parts: Uint8Array[] = [];
  let total = 0;
  const result = await ctx.fetcher.stream(
    {
      url,
      state: 'NJ',
      class: 'adapter',
      transientStream: true,
      maxBytes,
      followRedirect: (next) => {
        try {
          const parsed = new URL(next);
          return parsed.protocol === 'https:' && parsed.hostname.toLowerCase() === SALEM_HOST;
        } catch {
          return false;
        }
      },
    },
    async (chunkStream) => {
      for await (const chunk of chunkStream) {
        if (!(chunk instanceof Uint8Array)) return 'abort';
        total += chunk.byteLength;
        if (total > maxBytes) return 'abort';
        parts.push(chunk);
      }
      return 'done';
    },
  );
  if (result.kind !== 'streamed') return readFailure(directory, failureOf(url, result));
  if (result.aborted || result.status !== 200) {
    return { kind: 'fetch_error', directory, url };
  }
  return Buffer.concat(parts);
}

async function readSalemParty(
  ctx: RunContext,
  party: SalemParty,
  options?: {
    readonly ocrPdf?: SalemOcrFn | undefined;
    readonly extractText?: ((bytes: Uint8Array) => Promise<readonly string[]>) | undefined;
  },
): Promise<DirectoryRead> {
  const directory =
    party === 'democratic' ? NJ_SALEM_DEMOCRATIC_COMMITTEE.key : NJ_SALEM_REPUBLICAN_COMMITTEE.key;
  const indexBytes = await streamSalemUrl(
    ctx,
    SALEM_ELECTION_SERVICES_URL,
    directory,
    MAX_HTML_BYTES,
  );
  if (!Buffer.isBuffer(indexBytes)) return indexBytes;

  const links = discoverSalemCommitteeLinks(indexBytes.toString('utf8'));
  const target = links.find((l) => l.party === party);
  if (target === undefined) {
    return { kind: 'format', directory, url: SALEM_ELECTION_SERVICES_URL };
  }

  const pdfBytes = await streamSalemUrl(ctx, target.url, directory, MAX_PDF_BYTES);
  if (!Buffer.isBuffer(pdfBytes)) return pdfBytes;

  const extractText = options?.extractText ?? extractPdfTextLines;
  let lines = await extractText(pdfBytes);
  if (lines.length === 0) {
    const ocrPdf = options?.ocrPdf ?? ocrSalemCommitteePdf;
    const ocrLines = await ocrPdf(pdfBytes);
    if (ocrLines === null || ocrLines.length === 0) {
      return { kind: 'format', directory, url: target.url };
    }
    lines = ocrLines;
  }

  const parsed = parseSalemCommitteeLines({
    lines,
    party,
    sourceUrl: SALEM_ELECTION_SERVICES_URL,
    bodyPage: target.url,
    readOn: ctx.today,
    asOf: target.asOf,
  });
  if (parsed.rows.length === 0) {
    return { kind: 'format', directory, url: target.url };
  }
  if (parsed.reportedTotal !== null && parsed.rows.length > parsed.reportedTotal) {
    return { kind: 'format', directory, url: target.url };
  }

  return finalizePartyRead(directory, target.url, parsed.rows, 2, parsed.skipped);
}

export async function readNjSalemDemocraticCommittee(
  ctx: RunContext,
  options?: {
    readonly ocrPdf?: SalemOcrFn | undefined;
    readonly extractText?: ((bytes: Uint8Array) => Promise<readonly string[]>) | undefined;
  },
): Promise<DirectoryRead> {
  return readSalemParty(ctx, 'democratic', options);
}

export async function readNjSalemRepublicanCommittee(
  ctx: RunContext,
  options?: {
    readonly ocrPdf?: SalemOcrFn | undefined;
    readonly extractText?: ((bytes: Uint8Array) => Promise<readonly string[]>) | undefined;
  },
): Promise<DirectoryRead> {
  return readSalemParty(ctx, 'republican', options);
}
