// Connecticut municipal Town Committee Certification of Party Endorsement reader
// (Conn. Gen. Stat. §§ 9-391, 9-392, 9-417, 9-425).
//
// Each major party files a Certification of Party Endorsement with the town clerk in January of
// even-numbered years. Under Conn. Gen. Stat. § 9-417, endorsed town committee candidates are
// deemed lawfully elected when no primary is held for that party in March; under § 9-392, terms
// commence on the first Monday following the March primary date (unless party rules provide
// otherwise) and run through the corresponding Monday of the next even-year cycle.
//
// Privacy guard: town committee endorsement forms print residential street addresses, and some
// party filings also print personal phone numbers and email addresses. Both PDF column parsing
// and text/OCR line parsing crop strictly to office, district, and candidate name, discarding
// every address, phone, and email column before building any row or quote.
import { execFile } from 'node:child_process';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { nameKey } from '@citizenrun/shared';
import { load } from 'cheerio';
import sharp from 'sharp';
import type { RunContext } from '../../lib/runner.ts';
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
import { pdfItems } from './va.ts';
import type { PdfItem } from './va.ts';

const execFileAsync = promisify(execFile);

export const SOURCE_IDS = ['ct-town-committee-certificates'] as const;

export const EAST_HAVEN_TOWN_COMMITTEES_URL =
  'https://www.easthaven-ct.gov/454/Town-Committees-DTC-RTC';

export const CT_TOWN_COMMITTEE_CERTIFICATES: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'CT',
  name: 'Town Committee Certifications of Party Endorsement — Connecticut Town Clerks',
  publisher: 'Town of East Haven, Connecticut Town Clerk',
  url: EAST_HAVEN_TOWN_COMMITTEES_URL,
  hosts: ['www.easthaven-ct.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-27',
  },
  fields: ['officeTitle', 'seat', 'holder', 'party', 'termStart', 'termEnd'],
  notes:
    'Official Connecticut municipal Certification of Party Endorsement filings for Democratic and Republican town committee members (Conn. Gen. Stat. §§ 9-392, 9-417). Places names only after the statutory primary date when no March primary was held, and crops strictly to office, district, and candidate name with zero residential address, phone, or email retention.',
};

const MAX_HTML_BYTES = 1_500_000;
const MAX_PDF_BYTES = 10_000_000;
const SEP = ' … ';

export type CtPartyKey = 'democratic' | 'republican';

export type CtCertificateCrop = {
  /** Inclusive horizontal fraction (0..1) where the office/district/name region begins. */
  readonly leftFraction: number;
  /** Exclusive horizontal fraction (0..1) before residential address/phone/email columns begin. */
  readonly rightFraction: number;
};

export type CtTownCertificateConfig = {
  readonly town: string;
  readonly indexUrl: string;
  readonly allowedHost: string;
  readonly cycleYear: number;
  /** Verified primary status for the March primary date per party (Conn. Gen. Stat. § 9-417). */
  readonly marchPrimaryHeld: Readonly<Record<CtPartyKey, boolean>>;
  /** Optional horizontal crop fractions for scanned forms so address/phone/email columns are excluded before OCR. */
  readonly scanCrop?: Readonly<Partial<Record<CtPartyKey, CtCertificateCrop>>> | undefined;
};

/**
 * Verified Connecticut town clerk pages publishing Certification of Party Endorsement filings
 * for town committee members. Only towns and parties with no March primary held are seated.
 */
export const CT_TOWN_CERTIFICATE_CONFIGS: readonly CtTownCertificateConfig[] = [
  {
    town: 'East Haven',
    indexUrl: EAST_HAVEN_TOWN_COMMITTEES_URL,
    allowedHost: 'www.easthaven-ct.gov',
    cycleYear: 2026,
    marchPrimaryHeld: {
      democratic: false,
      republican: false,
    },
    scanCrop: {
      democratic: { leftFraction: 0.0, rightFraction: 0.62 },
      republican: { leftFraction: 0.0, rightFraction: 0.56 },
    },
  },
] as const;

const NON_INCUMBENT =
  /\b(?:vacan\w*|open|unfilled|unknown|pending|resigned|deceased|interim|acting|former|removed|tbd|none|n\/a|write[-\s]?in|no\s+endorsement|to\s+be\s+filled)\b/iu;

const HONORIFIC_RE = /^(?:Hon\.?|Dr\.?|Rev\.?|Mr\.?|Mrs\.?|Ms\.?|Rep\.?|Sen\.?)\s+/iu;

// Patterns that indicate residential street address, phone, or email boundaries to crop out.
const ADDRESS_BOUNDARY_RE =
  /\b\d{1,5}\s+[A-Za-z0-9.'-]+(?:\s+[A-Za-z0-9.'-]+){0,4}\s+(?:St(?:reet)?|Rd|Road|Ave(?:nue)?|Ln|Lane|Dr(?:ive)?|Ct|Court|Cir(?:cle)?|Pl(?:ace)?|Way|Blvd|Boulevard|Ter(?:race)?|Pkwy|Parkway|Trl|Trail|Hwy|Highway|Ext(?:ension)?|Pk|Pike|Turnpike|Sq(?:uare)?)\.?\b/iu;
const PO_BOX_RE = /\bP\.?\s*O\.?\s*Box\s+\d+\b/iu;
const PHONE_RE = /(?:\+?1[-.\s]?)?(?:\(\d{3}\)|\d{3})[-.\s]\d{3}[-.\s]\d{4}\b/u;
const EMAIL_RE = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/iu;
const ZIP_RE = /\b(?:CT|Connecticut)\s+\d{5}(?:-\d{4})?\b|\b06\d{3}(?:-\d{4})?\b/iu;

const HEADER_OR_BOILERPLATE_RE =
  /^(?:state\s+of\s+connecticut|certification\s+of\s+party\s+endorsement|office\s+of\s+the\s+secretary|town\s+clerk|municipality|political\s+party|date\s+of\s+(?:caucus|primary|endorsement)|signature|attest|chair(?:man|person)?|secretary|presiding\s+officer|name\s+of\s+candidate|candidate\s+name|residence\s+address|address\b|telephone|phone\b|email\b|printed\s+name|office\s+sought|political\s+subdivision|page\s+\d|ed-\d+|rev\.?\s*\d)/iu;

function validDay(day: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(day)) return false;
  const ms = Date.parse(`${day}T00:00:00.000Z`);
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === day;
}

/** First Tuesday in March of an even year (Conn. Gen. Stat. § 9-425). */
export function ctTownCommitteePrimaryDate(year: number): string {
  const march1 = new Date(Date.UTC(year, 2, 1));
  const dow = march1.getUTCDay(); // 0=Sun..6=Sat; Tuesday=2
  const offset = (2 - dow + 7) % 7;
  const day = 1 + offset;
  return `${String(year)}-03-${String(day).padStart(2, '0')}`;
}

/** First Monday following the March town committee primary (Conn. Gen. Stat. § 9-392). */
export function ctTownCommitteeTermStart(year: number): string {
  const primary = ctTownCommitteePrimaryDate(year);
  const ms = Date.parse(`${primary}T00:00:00.000Z`) + 6 * 86_400_000;
  return new Date(ms).toISOString().slice(0, 10);
}

/**
 * True when `day` lies inside the active two-year statutory term for the even-year `cycleYear`
 * endorsement filing (starting on the first Monday after the March primary and ending on the
 * corresponding Monday two years later). Never seats endorsed candidates prior to the primary
 * date.
 */
export function ctEndorsementPeriod(day: string, cycleYear: number): boolean {
  if (!validDay(day) || cycleYear % 2 !== 0 || cycleYear < 2024 || cycleYear > 2100) {
    return false;
  }
  const start = ctTownCommitteeTermStart(cycleYear);
  const end = ctTownCommitteeTermStart(cycleYear + 2);
  return day >= start && day < end;
}

export type DiscoveredCertificateLink = {
  readonly party: CtPartyKey;
  readonly url: string;
  readonly label: string;
};

/**
 * Discovers Democratic and Republican Town Committee Certification of Party Endorsement PDF links
 * for `cycleYear` on a Connecticut town clerk page. Rejects delegate certifications, officer
 * slates, and off-host links.
 */
export function discoverCtCertificateLinks(
  html: string,
  config: Pick<CtTownCertificateConfig, 'indexUrl' | 'allowedHost' | 'cycleYear'>,
): readonly DiscoveredCertificateLink[] {
  const $ = load(html);
  const cyclePattern = new RegExp(
    `\\b${String(config.cycleYear)}(?:\\s*[-–—]\\s*${String(config.cycleYear + 2)})?\\b`,
    'u',
  );
  const found = new Map<CtPartyKey, DiscoveredCertificateLink>();

  $('a[href]').each((_, el) => {
    const href = ($(el).attr('href') ?? '').trim();
    const label = words($(el).text());
    if (!href) return;
    let resolved: URL;
    try {
      resolved = new URL(href, config.indexUrl);
    } catch {
      return;
    }
    if (resolved.protocol !== 'https:' || resolved.hostname !== config.allowedHost) return;
    const combined = `${label} ${decodeURIComponent(resolved.pathname)}`;
    if (!/endorsement/iu.test(combined)) return;
    if (!/town\s+committee/iu.test(combined)) return;
    if (/\b(?:delegate|officer\s+slate|convention)\b/iu.test(combined)) return;
    if (!cyclePattern.test(combined)) return;

    const isDem = /\b(?:democratic|dem\b|dtc\b)/iu.test(combined);
    const isRep = /\b(?:republican|rep\b|gop\b|rtc\b)/iu.test(combined);
    if (isDem === isRep) return;
    const party: CtPartyKey = isDem ? 'democratic' : 'republican';
    if (!found.has(party)) {
      found.set(party, { party, url: resolved.href, label: label || resolved.pathname });
    }
  });

  return [...found.values()].sort((a, b) => (a.party < b.party ? -1 : a.party > b.party ? 1 : 0));
}

function stripContactAndAddress(raw: string): string {
  let s = raw
    .replaceAll('\u00a0', ' ')
    .replace(/[‘’]/gu, "'")
    .replace(/[“”]/gu, '"')
    .replace(EMAIL_RE, ' | ')
    .replace(PHONE_RE, ' | ')
    .replace(PO_BOX_RE, ' | ')
    .replace(ZIP_RE, ' | ');

  // Crop at the first residential street address boundary so everything after it is discarded.
  const addrIdx = s.search(ADDRESS_BOUNDARY_RE);
  if (addrIdx !== -1) {
    s = s.slice(0, addrIdx);
  }
  const pipeIdx = s.indexOf('|');
  if (pipeIdx !== -1) {
    s = s.slice(0, pipeIdx);
  }
  return words(s);
}

function cleanCandidateName(raw: string): HolderName | null {
  let s = stripContactAndAddress(raw)
    .replace(/^\d+[.)]\s*/u, '')
    .replace(/\([^)]*\)/gu, ' ')
    .replace(/[,\s;:–—-]+$/u, '');
  s = words(s);
  for (let i = 0; i < 3; i += 1) {
    const next = words(s.replace(HONORIFIC_RE, ''));
    if (next === s) break;
    s = next;
  }
  if (!s || s.length < 3 || s.length > 70) return null;
  if (/\d/u.test(s) || s.includes('@')) return null;
  if (NON_INCUMBENT.test(s) || HEADER_OR_BOILERPLATE_RE.test(s)) return null;
  if (
    /\b(?:district\s+\d|ward\s+\d|precinct\s+\d|town\s+committee|democratic|republican|committee\s+member)\b/iu.test(
      s,
    )
  ) {
    return null;
  }
  // Convert "Last, First [Middle]" only when unambiguously a single comma without suffix.
  const commaParts = s.split(',').map((p) => words(p));
  if (
    commaParts.length === 2 &&
    commaParts[0] &&
    commaParts[1] &&
    !/^(?:Jr\.?|Sr\.?|II|III|IV|V|Esq\.?)$/iu.test(commaParts[1])
  ) {
    s = words(`${commaParts[1]} ${commaParts[0]}`);
  }
  const holder = holderName(s);
  if (!holder || holder.full !== s || !holder.first || !holder.last) return null;
  if (hasUnsafeComma(s, holder)) return null;
  return holder;
}

function normalizeDistrictLabel(raw: string): string | null {
  const cleaned = words(raw);
  if (/^at[-\s]?large$/iu.test(cleaned)) return 'At-Large';
  const m =
    /\b(?:voting\s+|council\s+|town\s+)?(?:district|dist\.?|ward|precinct|subdivision)\s*(?:#|no\.?\s*)?([1-9]\d{0,2}[A-Za-z]?)\b/iu.exec(
      cleaned,
    );
  if (m?.[1]) {
    const kind = /\bward\b/iu.test(cleaned) ? 'Ward' : 'District';
    return `${kind} ${m[1].toUpperCase()}`;
  }
  const standalone = /^(?:dist\.?|d)\s*([1-9]\d?)$/iu.exec(cleaned);
  if (standalone?.[1]) {
    return `District ${standalone[1]}`;
  }
  return null;
}

function personDedupKey(holder: HolderName): string {
  return (
    nameKey(holder.first, holder.last) ??
    holder.full
      .normalize('NFKC')
      .toLowerCase()
      .replace(/[^\p{L}]/gu, '')
  );
}

export type ParseCertificateMeta = {
  readonly town: string;
  readonly party: CtPartyKey;
  readonly cycleYear: number;
  readonly marchPrimaryHeld: boolean;
  readonly sourceUrl: string;
  readonly readOn: string;
};

function buildRowsFromEntries(
  entries: readonly { readonly district: string | null; readonly holder: HolderName }[],
  meta: ParseCertificateMeta,
): { readonly rows: readonly DirectoryRow[]; readonly droppedContact: number } {
  const partyLabel = meta.party === 'democratic' ? 'Democratic' : 'Republican';
  const termStart = ctTownCommitteeTermStart(meta.cycleYear);
  const termEnd = ctTownCommitteeTermStart(meta.cycleYear + 2);
  const cycleText = `${String(meta.cycleYear)}-${String(meta.cycleYear + 2)}`;
  const unitName = `${meta.town} ${partyLabel} Town Committee`;

  const seen = new Set<string>();
  const candidates: DirectoryRow[] = [];
  for (const item of entries) {
    const key = `${(item.district ?? '').toLowerCase()}:${personDedupKey(item.holder)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const quoteParts = [
      meta.town,
      `${partyLabel} Town Committee`,
      'Certification of Party Endorsement',
      cycleText,
      ...(item.district !== null ? [item.district] : []),
      item.holder.full,
    ];
    const row = directoryRow({
      directory: CT_TOWN_COMMITTEE_CERTIFICATES.key,
      unit: {
        state: 'CT',
        kind: null,
        name: unitName,
        county: null,
      },
      officeTitle: 'Town Committee Member',
      seat: item.district,
      holder: item.holder,
      party: meta.party,
      termStart,
      termEnd,
      sourceUrl: meta.sourceUrl,
      quote: quoteParts.join(SEP),
      readOn: meta.readOn,
    });
    if (!rowCarriesContact(row)) {
      candidates.push(row);
    }
  }
  return cleanRows(candidates);
}

/**
 * Parses typed or OCR lines from a Connecticut Certification of Party Endorsement form.
 * Extracts only town committee office rows, district labels, and candidate names, cropping
 * residential addresses, telephone numbers, and email addresses before any candidate is built.
 */
export function parseCtEndorsementLines(
  lines: readonly string[],
  meta: ParseCertificateMeta,
): {
  readonly rows: readonly DirectoryRow[];
  readonly droppedContact: number;
  readonly unread: readonly string[];
} | null {
  if (meta.marchPrimaryHeld || !ctEndorsementPeriod(meta.readOn, meta.cycleYear)) {
    return null;
  }

  let currentDistrict: string | null = null;
  const entries: { readonly district: string | null; readonly holder: HolderName }[] = [];
  const unread: string[] = [];

  for (const rawLine of lines) {
    const trimmed = words(rawLine.replaceAll('\u00a0', ' '));
    if (!trimmed) continue;
    if (HEADER_OR_BOILERPLATE_RE.test(trimmed)) continue;

    // Check for standalone district heading (e.g. "District 1", "Voting District 3", "District 2 (15 seats)").
    const headingDistrict = normalizeDistrictLabel(trimmed);
    const withoutHeading = words(
      trimmed
        .replace(
          /\b(?:voting\s+|council\s+|town\s+)?(?:district|dist\.?|ward|precinct|subdivision)\s*(?:#|no\.?\s*)?[1-9]\d{0,2}[A-Za-z]?\b/giu,
          '',
        )
        .replace(/\b(?:town\s+committee(?:\s+member)?|at[-\s]?large)\b/giu, '')
        .replace(/\(\s*\d+\s+seats?\s*\)/giu, '')
        .replace(/[:–—-]+/gu, ' '),
    );
    if (headingDistrict !== null && withoutHeading === '') {
      currentDistrict = headingDistrict;
      continue;
    }

    // Inline tabular row: e.g.
    //   "Town Committee Member\tDistrict 1\tJane Doe\t123 Main St"
    //   "Town Committee - District 2   John Smith   45 Oak Ave   203-555-0100   john@example.com"
    //   "District 3 | Alex Sample | 99 Elm Rd"
    const cells = rawLine
      .split(/\t|\s{2,}|\|/u)
      .map((c) => words(c))
      .filter((c) => c !== '');

    let rowDistrict = currentDistrict;
    let candidateCell: string | null = null;

    if (cells.length >= 2) {
      const nonAddressCells: string[] = [];
      for (const cell of cells) {
        if (
          ADDRESS_BOUNDARY_RE.test(cell) ||
          PO_BOX_RE.test(cell) ||
          PHONE_RE.test(cell) ||
          EMAIL_RE.test(cell) ||
          ZIP_RE.test(cell)
        ) {
          // Stop scanning further right once an address/contact column is reached.
          break;
        }
        const dist = normalizeDistrictLabel(cell);
        if (dist !== null) {
          rowDistrict = dist;
          const stripped = words(
            cell
              .replace(
                /\b(?:voting\s+|council\s+|town\s+)?(?:district|dist\.?|ward|precinct|subdivision)\s*(?:#|no\.?\s*)?[1-9]\d{0,2}[A-Za-z]?\b/giu,
                '',
              )
              .replace(/\b(?:town\s+committee(?:\s+member)?|at[-\s]?large)\b/giu, '')
              .replace(/^[\s:–—-]+|[\s:–—-]+$/gu, ''),
          );
          if (stripped !== '') nonAddressCells.push(stripped);
          continue;
        }
        if (
          /^(?:town\s+committee(?:\s+member)?|member(?:\s+of\s+town\s+committee)?)$/iu.test(cell)
        ) {
          continue;
        }
        nonAddressCells.push(cell);
      }
      candidateCell = nonAddressCells[0] ?? null;
    } else {
      // Single-column or single-space line: strip leading office/district prefix and crop at address.
      const inlineDistrict = normalizeDistrictLabel(trimmed);
      if (inlineDistrict !== null) {
        rowDistrict = inlineDistrict;
      }
      const stripped = words(
        stripContactAndAddress(trimmed)
          .replace(/^(?:town\s+committee(?:\s+member)?)\b[\s,:–—-]*/iu, '')
          .replace(
            /^(?:(?:voting\s+|council\s+|town\s+)?(?:district|dist\.?|ward|precinct|subdivision)\s*(?:#|no\.?\s*)?[1-9]\d{0,2}[A-Za-z]?|at[-\s]?large)\b[\s,:–—-]*/iu,
            '',
          ),
      );
      candidateCell = stripped || null;
    }

    if (candidateCell === null) continue;
    const holder = cleanCandidateName(candidateCell);
    if (holder === null) {
      if (
        /[A-Za-z]{2,}\s+[A-Za-z]{2,}/u.test(candidateCell) &&
        !NON_INCUMBENT.test(candidateCell)
      ) {
        unread.push(candidateCell.slice(0, 40));
      }
      continue;
    }
    entries.push({ district: rowDistrict, holder });
  }

  if (entries.length === 0) return null;
  const clean = buildRowsFromEntries(entries, meta);
  if (clean.rows.length === 0) return null;
  return { rows: clean.rows, droppedContact: clean.droppedContact, unread };
}

/**
 * Parses text-layer PDF items from a Connecticut Certification of Party Endorsement PDF.
 * Detects the X coordinate of any `Residence` / `Address` / `Phone` / `Email` header column and
 * discards every item at or to the right of that column before assembling lines.
 */
export function parseCtEndorsementPdfItems(
  pages: readonly (readonly PdfItem[])[],
  meta: ParseCertificateMeta,
): {
  readonly rows: readonly DirectoryRow[];
  readonly droppedContact: number;
  readonly unread: readonly string[];
} | null {
  if (
    pages.length === 0 ||
    meta.marchPrimaryHeld ||
    !ctEndorsementPeriod(meta.readOn, meta.cycleYear)
  ) {
    return null;
  }

  const lines: string[] = [];
  for (const page of pages) {
    if (page.length === 0) continue;
    let addressColumnX: number | null = null;
    for (const item of page) {
      const text = words(item.str);
      if (/\b(?:residence|address|phone|telephone|email|e-mail)\b/iu.test(text)) {
        if (addressColumnX === null || item.x < addressColumnX) {
          addressColumnX = item.x;
        }
      }
    }
    const cutoffX = addressColumnX !== null ? addressColumnX - 8 : Infinity;
    const kept = page
      .filter((item) => item.x < cutoffX && words(item.str) !== '')
      .sort((a, b) => b.y - a.y || a.x - b.x);

    let currentY: number | null = null;
    let currentParts: string[] = [];
    const flush = (): void => {
      if (currentParts.length > 0) {
        lines.push(currentParts.join('\t'));
        currentParts = [];
      }
    };
    for (const item of kept) {
      if (currentY !== null && Math.abs(currentY - item.y) > 4) {
        flush();
      }
      currentY = item.y;
      currentParts.push(words(item.str));
    }
    flush();
  }

  return parseCtEndorsementLines(lines, meta);
}

export type OcrPdfFn = (
  bytes: Uint8Array,
  crop: CtCertificateCrop | undefined,
) => Promise<readonly string[] | null>;

/**
 * Runs local free OCR (`pdftoppm` + `sharp` horizontal crop + `tesseract`) on a scanned PDF.
 * Crops every rendered page to the left office/district/name region BEFORE running OCR so
 * residential addresses, private phone numbers, and personal emails are never even recognized.
 * Returns null cleanly when `pdftoppm` or `tesseract` is unavailable in the runtime environment.
 */
export async function ocrScannedCertificatePdf(
  bytes: Uint8Array,
  crop: CtCertificateCrop | undefined,
): Promise<readonly string[] | null> {
  const workDir = await mkdtemp(join(tmpdir(), 'ct-endorsement-ocr-'));
  try {
    const pdfPath = join(workDir, 'form.pdf');
    const prefix = join(workDir, 'page');
    await writeFile(pdfPath, bytes);
    await execFileAsync('pdftoppm', ['-png', '-r', '200', pdfPath, prefix], {
      timeout: 30_000,
    });
    const files = (await readdir(workDir))
      .filter((f) => f.startsWith('page-') && f.endsWith('.png'))
      .sort();
    if (files.length === 0) return null;

    const allLines: string[] = [];
    for (const file of files) {
      const fullPath = join(workDir, file);
      let targetPath = fullPath;
      if (crop !== undefined) {
        const meta = await sharp(fullPath).metadata();
        if (meta.width > 10 && meta.height > 10) {
          const left = Math.max(0, Math.floor(meta.width * crop.leftFraction));
          const right = Math.min(meta.width, Math.ceil(meta.width * crop.rightFraction));
          const width = right - left;
          if (width > 10) {
            const croppedPath = join(workDir, `crop-${file}`);
            await sharp(fullPath)
              .extract({ left, top: 0, width, height: meta.height })
              .toFile(croppedPath);
            targetPath = croppedPath;
          }
        }
      }
      const { stdout } = await execFileAsync('tesseract', [targetPath, 'stdout', '--psm', '6'], {
        timeout: 30_000,
        maxBuffer: 4_000_000,
      });
      for (const line of stdout.split(/\r?\n/u)) {
        const trimmed = line.trim();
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

async function fetchHtml(
  ctx: RunContext,
  url: string,
  allowedHost: string,
): Promise<{ readonly kind: 'html'; readonly html: string } | DirectoryRead> {
  const parts: Uint8Array[] = [];
  let total = 0;
  const result = await ctx.fetcher.stream(
    {
      url,
      state: 'CT',
      class: 'adapter',
      transientStream: true,
      maxBytes: MAX_HTML_BYTES,
      followRedirect: (next) => {
        try {
          const parsed = new URL(next);
          return parsed.protocol === 'https:' && parsed.hostname === allowedHost;
        } catch {
          return false;
        }
      },
    },
    async (body) => {
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array)) return 'abort';
        total += chunk.byteLength;
        if (total > MAX_HTML_BYTES) return 'abort';
        parts.push(chunk);
      }
      return 'done';
    },
  );
  const key = CT_TOWN_COMMITTEE_CERTIFICATES.key;
  if (result.kind !== 'streamed') return readFailure(key, failureOf(url, result));
  if (result.aborted || result.status !== 200) {
    return { kind: 'fetch_error', directory: key, url };
  }
  return { kind: 'html', html: new TextDecoder().decode(Buffer.concat(parts)) };
}

/**
 * Streams a town committee certificate PDF strictly in memory with `transientStream: true` so raw
 * scanned forms containing residential addresses, personal phones, and emails are NEVER written to
 * the data bucket.
 */
async function fetchTransientPdf(
  ctx: RunContext,
  url: string,
  allowedHost: string,
): Promise<{ readonly kind: 'ok'; readonly bytes: Uint8Array; readonly finalUrl: string } | null> {
  const parts: Uint8Array[] = [];
  let total = 0;
  const result = await ctx.fetcher.stream(
    {
      url,
      state: 'CT',
      class: 'adapter',
      transientStream: true,
      maxBytes: MAX_PDF_BYTES,
      followRedirect: (next) => {
        try {
          const parsed = new URL(next);
          return parsed.protocol === 'https:' && parsed.hostname === allowedHost;
        } catch {
          return false;
        }
      },
    },
    async (body) => {
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array)) return 'abort';
        total += chunk.byteLength;
        if (total > MAX_PDF_BYTES) return 'abort';
        parts.push(chunk);
      }
      return 'done';
    },
  );
  if (result.kind !== 'streamed' || result.aborted || result.status !== 200) {
    return null;
  }
  return {
    kind: 'ok',
    bytes: new Uint8Array(Buffer.concat(parts)),
    finalUrl: result.finalUrl,
  };
}

/**
 * Fetches and parses Connecticut municipal Town Committee Certification of Party Endorsement
 * filings across all configured town clerk pages.
 */
export async function readCtTownCommitteeCertificates(
  ctx: RunContext,
  options?: {
    readonly configs?: readonly CtTownCertificateConfig[] | undefined;
    readonly ocrPdf?: OcrPdfFn | undefined;
  },
): Promise<DirectoryRead> {
  const directory = CT_TOWN_COMMITTEE_CERTIFICATES.key;
  const configs = options?.configs ?? CT_TOWN_CERTIFICATE_CONFIGS;
  const ocrPdf = options?.ocrPdf ?? ocrScannedCertificatePdf;

  const activeConfigs = configs.filter((cfg) => ctEndorsementPeriod(ctx.today, cfg.cycleYear));
  if (activeConfigs.length === 0) {
    return {
      kind: 'not_found',
      directory,
      url: configs[0]?.indexUrl ?? EAST_HAVEN_TOWN_COMMITTEES_URL,
    };
  }

  const allRows: DirectoryRow[] = [];
  const unreadLines: string[] = [];
  const failed: string[] = [];
  let pagesRead = 0;
  let droppedContact = 0;

  for (const cfg of activeConfigs) {
    const index = await fetchHtml(ctx, cfg.indexUrl, cfg.allowedHost);
    if (index.kind !== 'html') {
      if (activeConfigs.length === 1) return index;
      failed.push(cfg.indexUrl);
      continue;
    }
    pagesRead += 1;
    const links = discoverCtCertificateLinks(index.html, cfg);
    for (const link of links) {
      // Conn. Gen. Stat. § 9-417: never seat endorsed candidates when a primary was held.
      if (cfg.marchPrimaryHeld[link.party]) continue;

      const file = await fetchTransientPdf(ctx, link.url, cfg.allowedHost);
      if (file === null) {
        failed.push(link.url);
        continue;
      }
      pagesRead += 1;

      const meta: ParseCertificateMeta = {
        town: cfg.town,
        party: link.party,
        cycleYear: cfg.cycleYear,
        marchPrimaryHeld: cfg.marchPrimaryHeld[link.party],
        sourceUrl: file.finalUrl,
        readOn: ctx.today,
      };

      let parsed: {
        readonly rows: readonly DirectoryRow[];
        readonly droppedContact: number;
        readonly unread: readonly string[];
      } | null = null;

      try {
        const pages = await pdfItems(file.bytes);
        const hasTextLayer = pages.some((page) => page.some((it) => words(it.str) !== ''));
        if (hasTextLayer) {
          parsed = parseCtEndorsementPdfItems(pages, meta);
        }
      } catch {
        // Fall through to cropped OCR for scanned PDFs.
      }

      if (parsed === null) {
        const ocrLines = await ocrPdf(file.bytes, cfg.scanCrop?.[link.party]);
        if (ocrLines !== null && ocrLines.length > 0) {
          parsed = parseCtEndorsementLines(ocrLines, meta);
        }
      }

      if (parsed !== null) {
        allRows.push(...parsed.rows);
        droppedContact += parsed.droppedContact;
        unreadLines.push(...parsed.unread);
      } else {
        failed.push(file.finalUrl);
      }
    }
  }

  if (allRows.length === 0) {
    return {
      kind: 'format',
      directory,
      url: activeConfigs[0]?.indexUrl ?? EAST_HAVEN_TOWN_COMMITTEES_URL,
    };
  }

  const finalClean = cleanRows(allRows);
  return {
    kind: 'ok',
    directory,
    rows: finalClean.rows,
    counts: countsOf(
      finalClean.rows,
      pagesRead,
      droppedContact + finalClean.droppedContact,
      unreadLines.length,
    ),
    refused: [],
    failed,
    unreadLines,
  };
}
