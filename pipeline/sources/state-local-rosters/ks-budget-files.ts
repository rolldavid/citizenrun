// Kansas Department of Administration municipal budget files reader (`ks-budget-files`).
//
// Reads official Kansas local government budget packets published at
// `https://admin.ks.gov/offices/accounts-reports/local-government/municipal-services/municipal-budgets`
// across four budget years (`2027`, `2026`, `2025`, `2024`), respecting the 5-second crawl delay
// requested by `admin.ks.gov/robots.txt`.
//
// File prefix taxonomy on Kansas county budget folders:
// - `1 ...`: County budgets (2027 only; keeps terms running past 2027-01-11 handover).
// - `2 ...`: City budgets (2027 only; 2026 city papers predate the November 2025 city vote and are
//   used only as past-member proof).
// - `3 ...`: Township budgets (Trustee, Clerk, Treasurer; seated with explicit title on at least
//   one paper or by unique deduction against 2024 winners; also corroborates 1–2 vote winners).
// - `5 ... Cemetery`: Cemetery district budgets (K.S.A. 17-1330 elected 5-member boards vs
//   K.S.A. 17-1344 / 15-1015 ex-officio boards; reads Certificate Governing Body, Roll Call Vote
//   sheet under K.S.A. 79-2988, Resolution, and yearly Cemetery Report Form).
//
// Strict integrity, corroboration, and privacy guards:
// - Extracts embedded signature/certificate images (`png`, `jpg`, `tif`, `emf`) from `.xlsx`
//   workbooks (`xl/media/*`) for optional vision/OCR reading while skipping password-locked files.
// - Reads the actual budget year printed on the page rather than trusting the filename alone.
// - Seats a name ONLY when typed/printed OR corroborated across two papers (two budget years,
//   certificate + roll-call sheet, or county typed list + budget signature) on FULL given+surname
//   (never surname-only, because spouses frequently co-sign).
// - Excludes county clerks signing on board lines, county commissioners signing for cemetery
//   districts, preparers/CPAs, and "Attending budget meeting" spectators; classifies cemetery
//   treasurers as officers rather than board seats; holds overflow boards (e.g., 7 signers for 5
//   seats); and never labels unnamed chairs as "vacant".
// - Strips all personal contact data in memory and validates every row through `cleanRows`.
import { inflateRawSync } from 'node:zlib';
import { load } from 'cheerio';
import { extractPdfLines, PdfUnreadable } from '../../crawlers/text-pdf.ts';
import type { RunContext } from '../../lib/runner.ts';
import { readSheetsSync } from '../../lib/xlsx-sync.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  hasUnsafeComma,
  holderName,
  rowCarriesContact,
  words,
} from './types.ts';
import type {
  DirectoryRead,
  DirectoryRow,
  DirectorySource,
  DirectoryUnitKind,
  HolderName,
} from './types.ts';
import { containsPii, scrubPiiText } from './unopposed-winners.ts';

export const SOURCE_IDS = ['ks-budget-files'] as const;

export const KS_BUDGET_FILES_KEY = 'ks-budget-files';
export const KS_BUDGETS_INDEX_URL =
  'https://admin.ks.gov/offices/accounts-reports/local-government/municipal-services/municipal-budgets';

/** Polite crawl delay requested by `admin.ks.gov/robots.txt` (5 seconds between requests). */
export const KS_BUDGET_CRAWL_DELAY_MS = 5_000;

/** Four budget years scanned to corroborate multi-year cemetery and township signers. */
export const KS_BUDGET_YEARS = [2027, 2026, 2025, 2024] as const;

export const KS_BUDGET_FILES: DirectorySource = {
  key: KS_BUDGET_FILES_KEY,
  state: 'KS',
  name: 'Kansas Department of Administration Municipal Budget Filings',
  publisher: 'Kansas Department of Administration, Office of Accounts and Reports',
  url: KS_BUDGETS_INDEX_URL,
  hosts: ['admin.ks.gov'],
  form: 'xlsx',
  cadence: 'monthly',
  terms: {
    decision: 'allow',
    url: KS_BUDGETS_INDEX_URL,
    sentence:
      'Public Kansas municipal, county, township, and cemetery district budget filings published by the Kansas Department of Administration; observes the 5-second robots.txt crawl delay and strips all personal contact fields in memory.',
    readOn: '2026-12-30',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'role', 'selection', 'asOf'],
  notes:
    'Reads four budget years (2024-2027) of Kansas county, city, township, and cemetery budget certificates, K.S.A. 79-2988 roll-call sheets, resolutions, and cemetery report forms; enforces two-paper full-name corroboration, K.S.A. 17-1330 vs 17-1344/15-1015 statute classification, overflow holds, and 5-second request pacing.',
};

const ALLOWED_KS_HOSTS: ReadonlySet<string> = new Set(['admin.ks.gov']);
const MAX_INDEX_BYTES = 5_000_000;
const MAX_FILE_BYTES = 25_000_000;

function isAllowedKsUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'https:' && ALLOWED_KS_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

export type KsBudgetFileKind = 'county' | 'city' | 'township' | 'cemetery' | 'other';

export type KsBudgetFileEntry = {
  readonly county: string;
  readonly entityName: string;
  readonly fileName: string;
  readonly fileKind: KsBudgetFileKind;
  readonly filenameYear: number | null;
  readonly url: string;
};

/** Classifies a Kansas municipal budget filename by its leading type digit (`1`, `2`, `3`, `5`). */
export function classifyKsBudgetFilename(fileName: string): {
  readonly fileKind: KsBudgetFileKind;
  readonly entityName: string;
  readonly filenameYear: number | null;
} {
  const clean = words(fileName.replace(/\.(?:xlsx?|pdf|xlsm)$/iu, ''));
  const yearMatch = /\b(202[0-9])\b|\b(2[3-7])$/u.exec(clean);
  const filenameYear = yearMatch?.[1]
    ? Number(yearMatch[1])
    : yearMatch?.[2]
      ? 2000 + Number(yearMatch[2])
      : null;

  let fileKind: KsBudgetFileKind = 'other';
  if (/^1\b/u.test(clean)) fileKind = 'county';
  else if (/^2\b/u.test(clean)) fileKind = 'city';
  else if (/^3\b/u.test(clean)) fileKind = 'township';
  else if (/^5\b/u.test(clean) && /\bcemetery\b/iu.test(clean)) fileKind = 'cemetery';

  const entityName = words(
    clean
      .replace(/^[1-9]\s+/u, '')
      .replace(/\s+\b(?:202\d|2[3-7])\b\s*$/u, '')
      .replace(/\s+[A-Za-z]+\s+County\s*$/iu, ''),
  );
  return { fileKind, entityName, filenameYear };
}

/** Parses one Kansas county budget folder listing HTML into classified file entries. */
export function parseKsCountyBudgetFolderHtml(
  html: string,
  county: string,
  baseUrl = KS_BUDGETS_INDEX_URL,
): readonly KsBudgetFileEntry[] {
  const $ = load(html);
  const entries: KsBudgetFileEntry[] = [];
  const seen = new Set<string>();
  const cleanCounty = words(county).replace(/\s+County$/iu, '');

  $('a[href]').each((_idx, el) => {
    const href = $(el).attr('href')?.trim() ?? '';
    if (href === '') return;
    let resolved: URL;
    try {
      resolved = new URL(href, baseUrl);
    } catch {
      return;
    }
    if (!ALLOWED_KS_HOSTS.has(resolved.hostname.toLowerCase())) return;
    if (!/\/download\b|\.(?:xlsx?|pdf|xlsm)(?:$|\?)/iu.test(resolved.pathname)) return;
    if (seen.has(resolved.href)) return;

    const text =
      words($(el).text()) || decodeURIComponent(resolved.pathname.split('/').at(-1) ?? '');
    if (text === '' || containsPii(text)) return;

    const classified = classifyKsBudgetFilename(text);
    if (classified.fileKind === 'other') return;

    seen.add(resolved.href);
    entries.push({
      county: cleanCounty,
      entityName: classified.entityName,
      fileName: text,
      fileKind: classified.fileKind,
      filenameYear: classified.filenameYear,
      url: resolved.href,
    });
  });

  return entries;
}

export type KsCemeteryStatuteClassification =
  | { readonly kind: 'elected'; readonly statute: '17-1330'; readonly clerkTypoNormalized: boolean }
  | { readonly kind: 'ex_officio_not_elected'; readonly statute: '17-1344' | '15-1015' }
  | { readonly kind: 'needs_review'; readonly statute: string }
  | { readonly kind: 'not_known'; readonly statute: null };

/**
 * Classifies the K.S.A. enabling statute printed on page 1 of a Kansas cemetery budget:
 * - `17-1330` (plus common clerk typos `17-330`, `17-130`): elected 5-member cemetery board.
 * - `17-1344` or `15-1015`: ex-officio mayor/township-trustee board (nobody elected separately).
 * - Other cited sections (e.g. `10-1015`, `17-1313`, `17-1336a`): flagged `needs_review`.
 * - Blank/absent: `not_known`.
 */
export function classifyKsCemeteryStatute(
  rawText: string | null | undefined,
): KsCemeteryStatuteClassification {
  const s = words(rawText ?? '');
  if (s === '') return { kind: 'not_known', statute: null };

  const m = /\b(\d{1,2}\s*-\s*\d{3,4}[a-z]?)\b/iu.exec(s);
  if (!m?.[1]) return { kind: 'not_known', statute: null };
  const normalized = m[1].replace(/\s+/gu, '').toLowerCase();

  if (normalized === '17-1330') {
    return { kind: 'elected', statute: '17-1330', clerkTypoNormalized: false };
  }
  if (normalized === '17-330' || normalized === '17-130') {
    return { kind: 'elected', statute: '17-1330', clerkTypoNormalized: true };
  }
  if (normalized === '17-1344' || normalized === '15-1015') {
    return { kind: 'ex_officio_not_elected', statute: normalized };
  }
  return { kind: 'needs_review', statute: normalized };
}

export type KsEmbeddedWorkbookImage = {
  readonly path: string;
  readonly extension: 'png' | 'jpg' | 'jpeg' | 'tif' | 'tiff' | 'emf';
  readonly bytes: Uint8Array;
};

const EOCD_SIG = 0x06054b50;
const CENTRAL_SIG = 0x02014b50;
const LOCAL_SIG = 0x04034b50;
const MEDIA_EXT_RE = /^xl\/media\/[^/]+\.(png|jpe?g|tiff?|emf)$/iu;

/**
 * Extracts embedded signature and certificate images (`png`, `jpg`, `tif`, `emf`) from an `.xlsx`
 * workbook's `xl/media/` entries strictly in memory so a vision/OCR step can read signed pages.
 * Returns `locked: true` when the file is an encrypted OLE2 container rather than a readable ZIP.
 */
export function extractWorkbookEmbeddedImages(bytes: Uint8Array): {
  readonly locked: boolean;
  readonly images: readonly KsEmbeddedWorkbookImage[];
} {
  // Encrypted/locked Excel files start with OLE2 Compound File magic (D0 CF 11 E0) with EncryptedPackage.
  if (
    bytes.length >= 8 &&
    bytes[0] === 0xd0 &&
    bytes[1] === 0xcf &&
    bytes[2] === 0x11 &&
    bytes[3] === 0xe0
  ) {
    const ascii = Buffer.from(bytes).toString('latin1');
    if (/EncryptedPackage|EncryptionInfo/u.test(ascii)) {
      return { locked: true, images: [] };
    }
    return { locked: false, images: [] };
  }

  const buf = Buffer.from(bytes);
  const min = Math.max(0, buf.length - 65_557);
  let eocd = -1;
  for (let i = buf.length - 22; i >= min; i -= 1) {
    if (buf.readUInt32LE(i) === EOCD_SIG) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return { locked: false, images: [] };

  const count = buf.readUInt16LE(eocd + 10);
  let at = buf.readUInt32LE(eocd + 16);
  const images: KsEmbeddedWorkbookImage[] = [];

  for (let n = 0; n < count && at + 46 <= buf.length; n += 1) {
    if (buf.readUInt32LE(at) !== CENTRAL_SIG) break;
    const flags = buf.readUInt16LE(at + 8);
    const method = buf.readUInt16LE(at + 10);
    const compSize = buf.readUInt32LE(at + 20);
    const nameLen = buf.readUInt16LE(at + 28);
    const extraLen = buf.readUInt16LE(at + 30);
    const commentLen = buf.readUInt16LE(at + 32);
    const localOffset = buf.readUInt32LE(at + 42);
    const name = buf.toString('utf8', at + 46, at + 46 + nameLen);
    at += 46 + nameLen + extraLen + commentLen;

    if ((flags & 0x01) !== 0) {
      return { locked: true, images: [] };
    }

    const extMatch = MEDIA_EXT_RE.exec(name);
    if (!extMatch?.[1]) continue;
    if (localOffset + 30 > buf.length || buf.readUInt32LE(localOffset) !== LOCAL_SIG) continue;
    const localNameLen = buf.readUInt16LE(localOffset + 26);
    const localExtraLen = buf.readUInt16LE(localOffset + 28);
    const start = localOffset + 30 + localNameLen + localExtraLen;
    const end = start + compSize;
    if (end > buf.length) continue;

    const raw = buf.subarray(start, end);
    let data: Uint8Array;
    if (method === 0) {
      data = new Uint8Array(raw);
    } else if (method === 8) {
      try {
        data = new Uint8Array(inflateRawSync(raw, { maxOutputLength: 20_000_000 }));
      } catch {
        continue;
      }
    } else {
      continue;
    }

    const ext = extMatch[1].toLowerCase() as KsEmbeddedWorkbookImage['extension'];
    images.push({ path: name, extension: ext, bytes: data });
  }

  return { locked: false, images };
}

export type KsBudgetSectionKind =
  'certificate' | 'roll_call_vote' | 'resolution' | 'cemetery_report';

export type KsBudgetSignerObservation = {
  readonly holder: HolderName;
  readonly role: string | null;
  readonly typed: boolean;
  readonly section: KsBudgetSectionKind;
  readonly budgetYear: number;
  readonly sourceUrl: string;
  readonly isCemeteryTreasurerOfficer: boolean;
  readonly quote: string;
};

export type KsBudgetPaperParse = {
  readonly fileKind: KsBudgetFileKind;
  readonly county: string;
  readonly entityName: string;
  readonly pageYear: number | null;
  readonly statute: KsCemeteryStatuteClassification | null;
  readonly observations: readonly KsBudgetSignerObservation[];
  readonly excludedOfficials: readonly string[];
  readonly locked: boolean;
};

const EXCLUDED_KS_SIGNER_RE =
  /\b(?:county\s+clerk|county\s+commissioner|board\s+of\s+county\s+commissioners|preparer|prepared\s+by|\bcpa\b|certified\s+public\s+accountant|accountant|auditor|deputy\s+clerk|notary\s+public|attending\s+budget\s+meeting|attendee|guest|visitor|superintendent)\b/iu;

const KS_SECTION_HEADER_RE: readonly (readonly [RegExp, KsBudgetSectionKind])[] = [
  [/\broll\s+call\s+vote\b|\brevenue\s+neutral\s+rate\b|\b79-2988\b/iu, 'roll_call_vote'],
  [/\bcemetery\s+report\s+form\b/iu, 'cemetery_report'],
  [/\bresolution\b/iu, 'resolution'],
  [/\bcertificate\b|\bgoverning\s+body\b/iu, 'certificate'],
];

const KS_ROLE_TOKEN_RE =
  /\b(mayor|vice\s+mayor|president|vice\s+president|chair(?:man|woman|person)?|trustee|clerk|treasurer|secretary|council\s*member|commissioner|director|board\s+member|member)\b/iu;

const KS_TOWNSHIP_ROLE_RE = /\b(trustee|clerk|treasurer)\b/iu;

/** Detects the actual budget year printed on the page (rather than trusting the filename). */
export function extractPrintedKsBudgetYear(text: string): number | null {
  const patterns: readonly RegExp[] = [
    /\bfor\s+the\s+year\s+(202[0-9])\b/iu,
    /\bbudget\s+(?:for\s+)?(?:calendar\s+year\s+)?(202[0-9])\b/iu,
    /\b(202[0-9])\s+(?:budget|certificate|cemetery\s+report|resolution)\b/iu,
    /\badopted\s+on\s+[A-Za-z]+\s+\d{1,2},?\s+(202[0-9])\b/iu,
    /\b\d{1,2}\/\d{1,2}\/(202[0-9])\b/u,
  ];
  for (const re of patterns) {
    const m = re.exec(text);
    if (m?.[1]) {
      const yr = Number(m[1]);
      if (yr >= 2020 && yr <= 2030) return yr;
    }
  }
  return null;
}

/**
 * Parses text extracted from a Kansas municipal budget packet (Certificate Governing Body lines,
 * K.S.A. 79-2988 Roll Call Vote sheet, Resolution, and Cemetery Report Form) into typed/handwritten
 * signer observations while excluding county clerks, county commissioners signing for cemetery
 * boards, preparers, and meeting attendees.
 */
export function parseKsBudgetDocumentText(
  text: string,
  meta: {
    readonly fileKind: KsBudgetFileKind;
    readonly county: string;
    readonly entityName: string;
    readonly filenameYear: number | null;
    readonly sourceUrl: string;
    readonly typed?: boolean;
  },
): KsBudgetPaperParse {
  const pageYear = extractPrintedKsBudgetYear(text) ?? meta.filenameYear;
  const statute = meta.fileKind === 'cemetery' ? classifyKsCemeteryStatute(text) : null;
  const typed = meta.typed ?? true;

  const lines = text
    .split(/\r?\n/u)
    .map((l) => words(scrubPiiText(l).text))
    .filter(Boolean);

  let currentSection: KsBudgetSectionKind = 'certificate';
  let inExcludedBlock = false;
  const observations: KsBudgetSignerObservation[] = [];
  const excludedOfficials: string[] = [];
  const seen = new Set<string>();

  for (const line of lines) {
    for (const [re, kind] of KS_SECTION_HEADER_RE) {
      if (re.test(line)) {
        currentSection = kind;
        inExcludedBlock = false;
        break;
      }
    }

    if (
      /\b(?:attending\s+budget\s+meeting|prepared\s+by|county\s+clerk\s+certificate)\b/iu.test(line)
    ) {
      inExcludedBlock = true;
      excludedOfficials.push(line.slice(0, 100));
      continue;
    }
    if (inExcludedBlock) {
      if (/\b(?:governing\s+body|roll\s+call\s+vote|board\s+members?)\b/iu.test(line)) {
        inExcludedBlock = false;
      } else {
        continue;
      }
    }

    // Exclude county clerks, preparers, and county commissioners signing for non-county boards.
    if (EXCLUDED_KS_SIGNER_RE.test(line)) {
      const isCountyBoardRow =
        meta.fileKind === 'county' &&
        /\bcounty\s+commissioner\b/iu.test(line) &&
        !/\bcounty\s+clerk|preparer|cpa|auditor\b/iu.test(line);
      if (!isCountyBoardRow) {
        excludedOfficials.push(line.slice(0, 100));
        continue;
      }
    }

    if (/\b(?:vacant|vacancy|none|no\s+name|total|yes\s+\d|no\s+\d|abstain)\b/iu.test(line)) {
      // Check roll-call vote lines like "Jane Doe - Yes" or "Mayor Jane Doe | Yes | No" first.
      if (!/\b(?:yes|no|aye|nay)\b/iu.test(line)) continue;
    }

    // Pattern A: Roll-call vote line ("Jane Doe - Yes", "Mayor Jane Doe: Aye", "Jane Doe | Yes").
    // Pattern B: Governing Body / Certificate line ("/s/ Jane Doe, President" or "Trustee: Jane Doe").
    let candidateName = '';
    let rawRole: string | null = null;

    const cleanedLine = line
      .replace(/^\/s\/\s*/iu, '')
      .replace(/\s*[-|:]\s*(?:yes|no|aye|yea|nay|abstain|absent)\s*$/iu, '')
      .trim();

    const roleFirst =
      /^(Mayor|Vice\s+Mayor|President|Vice\s+President|Chair(?:man|woman|person)?|Trustee|Clerk|Treasurer|Secretary|Council\s*Member|County\s+Commissioner|Commissioner|Director|Board\s+Member|Member)\s*[:–—,-]\s*(.+)$/iu.exec(
        cleanedLine,
      );
    const nameFirst =
      /^([A-Z][A-Za-z.'-]+(?:\s+[A-Z][A-Za-z.'-]+){1,3}(?:,?\s+(?:Jr\.?|Sr\.?|II|III|IV))?)\s*[,–—-]\s*(Mayor|Vice\s+Mayor|President|Vice\s+President|Chair(?:man|woman|person)?|Trustee|Clerk|Treasurer|Secretary|Council\s*Member|County\s+Commissioner|Commissioner|Director|Board\s+Member|Member)$/iu.exec(
        cleanedLine,
      );
    const leadingMayor = /^(Mayor)\s+([A-Z][A-Za-z.'-]+(?:\s+[A-Z][A-Za-z.'-]+){1,2})$/u.exec(
      cleanedLine,
    );

    if (roleFirst?.[1] && roleFirst[2]) {
      rawRole = words(roleFirst[1]);
      candidateName = words(roleFirst[2]);
    } else if (nameFirst?.[1] && nameFirst[2]) {
      candidateName = words(nameFirst[1]);
      rawRole = words(nameFirst[2]);
    } else if (leadingMayor?.[1] && leadingMayor[2]) {
      rawRole = 'Mayor';
      candidateName = words(leadingMayor[2]);
    } else if (
      currentSection === 'roll_call_vote' ||
      currentSection === 'certificate' ||
      currentSection === 'cemetery_report'
    ) {
      // Bare name in a roll-call or governing-body block (no title printed).
      if (
        /^[A-Z][A-Za-z.'-]+(?:\s+[A-Z]\.?)?\s+[A-Z][A-Za-z.'-]+(?:\s+(?:Jr\.?|Sr\.?|II|III))?$/u.test(
          cleanedLine,
        )
      ) {
        candidateName = cleanedLine;
      }
    }

    if (candidateName === '' || containsPii(candidateName)) continue;
    if (EXCLUDED_KS_SIGNER_RE.test(candidateName)) continue;
    const holder = holderName(candidateName);
    if (!holder?.first || !holder.last || hasUnsafeComma(candidateName, holder)) continue;

    // On cemetery boards, a Treasurer without another board title is recorded as an officer, not a seat.
    const isCemeteryTreasurerOfficer =
      meta.fileKind === 'cemetery' && rawRole !== null && /^treasurer$/iu.test(rawRole);

    const roleMatch = rawRole ? KS_ROLE_TOKEN_RE.exec(rawRole) : null;
    const normalizedRole = roleMatch?.[1] ? words(roleMatch[1]) : null;
    const effectiveYear = pageYear ?? 0;
    const dedupeKey = `${currentSection}|${String(effectiveYear)}|${holder.first.toLowerCase()}|${holder.last.toLowerCase()}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    observations.push({
      holder,
      role: normalizedRole,
      typed,
      section: currentSection,
      budgetYear: effectiveYear,
      sourceUrl: meta.sourceUrl,
      isCemeteryTreasurerOfficer,
      quote: words(
        `KS Budget ${String(effectiveYear)} (${currentSection}): ${meta.entityName} (${meta.county} County) — ${holder.full}${normalizedRole ? `, ${normalizedRole}` : ''}`,
      ),
    });
  }

  return {
    fileKind: meta.fileKind,
    county: meta.county,
    entityName: meta.entityName,
    pageYear,
    statute,
    observations,
    excludedOfficials,
    locked: false,
  };
}

export type KsBudgetReconcileResult = {
  readonly status:
    | 'seated'
    | 'ex_officio_not_elected'
    | 'held_overflow'
    | 'held_single_handwritten'
    | 'stale_city_paper'
    | 'empty';
  readonly rows: readonly DirectoryRow[];
  readonly officerOnlyRows: readonly KsBudgetSignerObservation[];
  readonly heldSingleReadings: readonly KsBudgetSignerObservation[];
  readonly unnamedChairs: number | null;
  readonly statute: KsCemeteryStatuteClassification | null;
};

function unitKindForKsBudget(fileKind: KsBudgetFileKind): DirectoryUnitKind {
  switch (fileKind) {
    case 'county':
      return 'county';
    case 'city':
      return 'city';
    case 'township':
      return 'township';
    case 'cemetery':
    case 'other':
      return 'special_district';
  }
}

/**
 * Reconciles one Kansas entity's budget observations across up to four budget years (2024–2027)
 * plus optional typed reference lists (e.g. Clay County 2020 typed cemetery board list) or 2024
 * township winners:
 * - Ex-officio cemetery boards (K.S.A. 17-1344 / 15-1015) are not seated as elected boards.
 * - City budgets from 2026 or earlier predate the November 2025 election and are not seated current.
 * - Seats a name ONLY when typed/printed OR corroborated across two papers on FULL given+surname
 *   (refusing surname-only spouse collisions).
 * - Holds boards whose confirmed seat count exceeds `expectedSeats` (e.g. 7 signers for 5 seats).
 * - Township officers require an explicit title (`Trustee`, `Clerk`, `Treasurer`) or unique
 *   deduction of the 1 remaining office against 2024 winners.
 * - Never emits `"vacant"` for unnamed chairs; reports `unnamedChairs` instead.
 */
export function reconcileKsBudgetEntity(input: {
  readonly fileKind: KsBudgetFileKind;
  readonly county: string;
  readonly entityName: string;
  readonly papers: readonly KsBudgetPaperParse[];
  readonly today: string;
  readonly expectedSeats?: number | null;
  /** Optional typed reference names (e.g., Clay County 2020 typed list) to corroborate signatures. */
  readonly typedReferenceNames?: readonly string[];
  /** Optional 2024 township winners by title (`Trustee`, `Clerk`, `Treasurer`) for title deduction. */
  readonly township2024Winners?: Readonly<
    Partial<Record<'Trustee' | 'Clerk' | 'Treasurer', string>>
  >;
}): KsBudgetReconcileResult {
  const statutes = input.papers
    .map((p) => p.statute)
    .filter((s): s is KsCemeteryStatuteClassification => s !== null && s.kind !== 'not_known');
  const primaryStatute =
    statutes[0] ??
    (input.fileKind === 'cemetery' ? { kind: 'not_known' as const, statute: null } : null);

  if (input.fileKind === 'cemetery' && primaryStatute?.kind === 'ex_officio_not_elected') {
    return {
      status: 'ex_officio_not_elected',
      rows: [],
      officerOnlyRows: [],
      heldSingleReadings: [],
      unnamedChairs: null,
      statute: primaryStatute,
    };
  }

  // Filter out 2026 or older city papers for current seating (they predate November 2025 city vote).
  const eligiblePapers = input.papers.filter((p) => {
    if (p.locked) return false;
    if (input.fileKind === 'city' && p.pageYear !== null && p.pageYear < 2027) return false;
    if (input.fileKind === 'county' && p.pageYear !== null && p.pageYear < 2027) return false;
    return true;
  });

  if (eligiblePapers.length === 0) {
    const hadStaleCity =
      input.fileKind === 'city' &&
      input.papers.some((p) => p.pageYear !== null && p.pageYear < 2027);
    return {
      status: hadStaleCity ? 'stale_city_paper' : 'empty',
      rows: [],
      officerOnlyRows: [],
      heldSingleReadings: [],
      unnamedChairs: null,
      statute: primaryStatute,
    };
  }

  const refFullKeys = new Set<string>();
  for (const refName of input.typedReferenceNames ?? []) {
    const h = holderName(refName);
    if (h?.first && h.last) {
      refFullKeys.add(`${h.first.toLowerCase()}|${h.last.toLowerCase()}`);
    }
  }

  // Group observations by full given+surname key (never surname-only!).
  const byPerson = new Map<string, KsBudgetSignerObservation[]>();
  const officerOnlyRows: KsBudgetSignerObservation[] = [];

  for (const paper of eligiblePapers) {
    for (const obs of paper.observations) {
      if (obs.isCemeteryTreasurerOfficer) {
        officerOnlyRows.push(obs);
        continue;
      }
      const key = `${(obs.holder.first ?? '').toLowerCase()}|${(obs.holder.last ?? '').toLowerCase()}`;
      if (key === '|') continue;
      const list = byPerson.get(key) ?? [];
      list.push(obs);
      byPerson.set(key, list);
    }
  }

  const confirmed: {
    readonly holder: HolderName;
    role: string | null;
    readonly latestYear: number;
    readonly sourceUrl: string;
    readonly quote: string;
  }[] = [];
  const heldSingleReadings: KsBudgetSignerObservation[] = [];

  for (const [personKey, obsList] of byPerson.entries()) {
    const sorted = [...obsList].sort((a, b) => b.budgetYear - a.budgetYear);
    const newest = sorted[0];
    if (!newest) continue;

    const hasTyped = sorted.some((o) => o.typed);
    const distinctPaperEvidence = new Set(
      sorted.map((o) => `${String(o.budgetYear)}|${o.section}|${o.sourceUrl}`),
    );
    const distinctYears = new Set(sorted.map((o) => o.budgetYear));
    const matchesTypedRef = refFullKeys.has(personKey);

    const corroborated =
      hasTyped || distinctYears.size >= 2 || distinctPaperEvidence.size >= 2 || matchesTypedRef;

    if (!corroborated) {
      heldSingleReadings.push(newest);
      continue;
    }

    const bestRole = sorted.find((o) => o.role !== null)?.role ?? null;
    confirmed.push({
      holder: newest.holder,
      role: bestRole,
      latestYear: newest.budgetYear,
      sourceUrl: newest.sourceUrl,
      quote: newest.quote,
    });
  }

  // Township title deduction: seat only with a township title (`Trustee`, `Clerk`, `Treasurer`),
  // or deduce the single remaining untitled officer against 2024 winners.
  if (input.fileKind === 'township') {
    const titledRoles = new Set<string>();
    for (const member of confirmed) {
      const m = member.role ? KS_TOWNSHIP_ROLE_RE.exec(member.role) : null;
      if (m?.[1]) {
        const canonical = (m[1][0] ?? '').toUpperCase() + m[1].slice(1).toLowerCase();
        member.role = canonical;
        titledRoles.add(canonical);
      } else {
        member.role = null;
      }
    }
    const untitled = confirmed.filter((m) => m.role === null);
    if (untitled.length === 1 && titledRoles.size === 2) {
      const remainingRole = (['Trustee', 'Clerk', 'Treasurer'] as const).find(
        (r) => !titledRoles.has(r),
      );
      if (remainingRole && untitled[0]) {
        untitled[0].role = remainingRole;
      }
    } else if (untitled.length > 0 && input.township2024Winners) {
      for (const member of untitled) {
        for (const roleName of ['Trustee', 'Clerk', 'Treasurer'] as const) {
          const winnerName = input.township2024Winners[roleName];
          if (!winnerName) continue;
          const wh = holderName(winnerName);
          if (
            wh !== null &&
            wh.first?.toLowerCase() === member.holder.first?.toLowerCase() &&
            wh.last?.toLowerCase() === member.holder.last?.toLowerCase()
          ) {
            member.role = roleName;
            break;
          }
        }
      }
    }
  }

  const seatCandidates =
    input.fileKind === 'township' ? confirmed.filter((m) => m.role !== null) : confirmed;

  const expectedSeats =
    input.expectedSeats ??
    (input.fileKind === 'cemetery' ? 5 : input.fileKind === 'township' ? 3 : null);

  if (expectedSeats !== null && seatCandidates.length > expectedSeats) {
    return {
      status: 'held_overflow',
      rows: [],
      officerOnlyRows,
      heldSingleReadings,
      unnamedChairs: null,
      statute: primaryStatute,
    };
  }

  if (seatCandidates.length === 0) {
    return {
      status: heldSingleReadings.length > 0 ? 'held_single_handwritten' : 'empty',
      rows: [],
      officerOnlyRows,
      heldSingleReadings,
      unnamedChairs: expectedSeats,
      statute: primaryStatute,
    };
  }

  const unitKind = unitKindForKsBudget(input.fileKind);
  const rawRows: DirectoryRow[] = [];

  for (const member of seatCandidates) {
    const officeTitle =
      input.fileKind === 'cemetery'
        ? 'Cemetery District Director'
        : input.fileKind === 'township'
          ? `Township ${member.role ?? 'Officer'}`
          : input.fileKind === 'county'
            ? 'County Commissioner'
            : member.role === 'Mayor'
              ? 'Mayor'
              : 'City Council Member';

    const bodyName =
      input.fileKind === 'cemetery'
        ? 'Cemetery District Board of Directors'
        : input.fileKind === 'township'
          ? 'Township Board'
          : input.fileKind === 'county'
            ? 'Board of County Commissioners'
            : member.role === 'Mayor'
              ? null
              : 'City Council';

    const row = directoryRow({
      directory: KS_BUDGET_FILES_KEY,
      unit: {
        state: 'KS',
        kind: unitKind,
        name: input.entityName,
        county: input.county,
      },
      officeTitle,
      bodyName,
      holder: member.holder,
      role: member.role,
      selection: 'elected',
      asOf: member.latestYear >= 2020 ? `${String(member.latestYear - 1)}-08-25` : null,
      readOn: input.today,
      sourceUrl: member.sourceUrl,
      quote: member.quote,
    });
    if (!rowCarriesContact(row)) {
      rawRows.push(row);
    }
  }

  const cleaned = cleanRows(rawRows);
  const unnamedChairs =
    expectedSeats !== null ? Math.max(0, expectedSeats - cleaned.rows.length) : null;

  return {
    status: cleaned.rows.length > 0 ? 'seated' : 'empty',
    rows: cleaned.rows,
    officerOnlyRows,
    heldSingleReadings,
    unnamedChairs,
    statute: primaryStatute,
  };
}

async function streamKsBudgetBytes(
  ctx: RunContext,
  url: string,
  maxBytes: number,
): Promise<
  | { readonly kind: 'ok'; readonly url: string; readonly bytes: Uint8Array }
  | { readonly kind: 'refused'; readonly url: string; readonly status: number | null }
  | { readonly kind: 'deferred' }
  | { readonly kind: 'fetch_error'; readonly url: string; readonly networkError?: boolean }
> {
  if (!isAllowedKsUrl(url)) return { kind: 'fetch_error', url };
  const chunks: Uint8Array[] = [];
  const res = await ctx.fetcher.stream(
    {
      url,
      class: 'adapter',
      state: 'KS',
      maxBytes,
      transientStream: true,
      followRedirect: isAllowedKsUrl,
    },
    async (body) => {
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array)) return 'abort';
        chunks.push(chunk);
      }
      return 'done';
    },
  );
  if (res.kind !== 'streamed') {
    const fail = failureOf(url, res);
    if (fail.kind === 'fetch_error' && res.kind === 'error' && res.reason === 'network') {
      return { ...fail, networkError: true };
    }
    return fail;
  }
  if (res.aborted || res.status !== 200) return { kind: 'fetch_error', url };
  return { kind: 'ok', url: res.finalUrl, bytes: Buffer.concat(chunks) };
}

async function extractKsFileText(
  bytes: Uint8Array,
  readEmbeddedImage?: (img: KsEmbeddedWorkbookImage) => Promise<string>,
): Promise<{ readonly locked: boolean; readonly typedText: string; readonly imageText: string }> {
  // Check PDF magic (%PDF-).
  if (
    bytes.length >= 5 &&
    bytes[0] === 0x25 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x44 &&
    bytes[3] === 0x46 &&
    bytes[4] === 0x2d
  ) {
    try {
      const pdf = await extractPdfLines(bytes);
      return { locked: false, typedText: pdf.text, imageText: '' };
    } catch (error) {
      if (error instanceof PdfUnreadable) {
        return { locked: false, typedText: '', imageText: '' };
      }
      return { locked: false, typedText: '', imageText: '' };
    }
  }

  // Check XLSX / OLE2 workbook.
  const embedded = extractWorkbookEmbeddedImages(bytes);
  if (embedded.locked) {
    return { locked: true, typedText: '', imageText: '' };
  }

  const typedLines: string[] = [];
  if (bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b) {
    try {
      const sheets = readSheetsSync(Buffer.from(bytes));
      for (const sheet of sheets) {
        typedLines.push(sheet.name);
        for (const row of sheet.rows) {
          const joined = row
            .map((v) => (v === null ? '' : v.trim()))
            .filter(Boolean)
            .join(' | ');
          if (joined !== '') typedLines.push(joined);
        }
      }
    } catch {
      // Fallback to embedded images if XML sheet parsing fails.
    }
  }

  const imageLines: string[] = [];
  if (readEmbeddedImage !== undefined && embedded.images.length > 0) {
    for (const img of embedded.images) {
      const ocrText = await readEmbeddedImage(img).catch(() => '');
      if (ocrText.trim() !== '') imageLines.push(ocrText);
    }
  }

  return {
    locked: false,
    typedText: typedLines.join('\n'),
    imageText: imageLines.join('\n'),
  };
}

export type ReadKsBudgetFilesOptions = {
  readonly entries?: readonly KsBudgetFileEntry[];
  readonly maxFiles?: number;
  readonly crawlDelayMs?: number;
  readonly sleep?: (ms: number) => Promise<void>;
  readonly readEmbeddedImage?: (img: KsEmbeddedWorkbookImage) => Promise<string>;
};

const defaultSleep = (ms: number): Promise<void> =>
  ms <= 0
    ? Promise.resolve()
    : new Promise((resolve) => {
        setTimeout(resolve, ms);
      });

/**
 * Reads Kansas municipal, county, township, and cemetery budget packets across up to four budget
 * years (`2024–2027`), observing the 5-second `admin.ks.gov` robots crawl delay, grouping multi-year
 * filings by `(county, fileKind, entityName)`, enforcing two-paper corroboration, and emitting
 * contact-free `DirectoryRow` records.
 */
export async function readKsBudgetFiles(
  ctx: RunContext,
  options: ReadKsBudgetFilesOptions = {},
): Promise<DirectoryRead> {
  const directory = KS_BUDGET_FILES_KEY;
  const crawlDelayMs = options.crawlDelayMs ?? KS_BUDGET_CRAWL_DELAY_MS;
  const sleep = options.sleep ?? defaultSleep;

  const targetEntries: KsBudgetFileEntry[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  const unreadLines: string[] = [];

  if (options.entries !== undefined) {
    targetEntries.push(...options.entries);
  } else {
    const idxRes = await streamKsBudgetBytes(ctx, KS_BUDGETS_INDEX_URL, MAX_INDEX_BYTES);
    if (idxRes.kind === 'refused') {
      return { kind: 'refused', directory, url: idxRes.url, status: idxRes.status };
    }
    if (idxRes.kind !== 'ok') {
      return { kind: 'fetch_error', directory, url: KS_BUDGETS_INDEX_URL };
    }
    const html = Buffer.from(idxRes.bytes).toString('utf8');
    targetEntries.push(...parseKsCountyBudgetFolderHtml(html, 'Kansas', idxRes.url));
  }

  const limit = options.maxFiles ?? targetEntries.length;
  const grouped = new Map<
    string,
    {
      readonly fileKind: KsBudgetFileKind;
      readonly county: string;
      readonly entityName: string;
      readonly papers: KsBudgetPaperParse[];
    }
  >();

  let documents = 0;
  let requestCount = 0;
  let consecutiveNetworkErrors = 0;
  let lastWasNetworkError = false;

  for (const entry of targetEntries.slice(0, Math.max(0, limit))) {
    if (requestCount > 0 && crawlDelayMs > 0 && !lastWasNetworkError) await sleep(crawlDelayMs);
    requestCount += 1;

    const fileRes = await streamKsBudgetBytes(ctx, entry.url, MAX_FILE_BYTES);
    if (fileRes.kind === 'deferred') break;
    if (fileRes.kind === 'refused') {
      refused.push(fileRes.url);
      break;
    }
    if (fileRes.kind !== 'ok') {
      const isNetworkError = fileRes.networkError === true;
      lastWasNetworkError = isNetworkError;
      consecutiveNetworkErrors = isNetworkError ? consecutiveNetworkErrors + 1 : 0;
      failed.push(entry.url);
      if (documents === 0 && consecutiveNetworkErrors >= 3) break;
      continue;
    }
    lastWasNetworkError = false;
    consecutiveNetworkErrors = 0;

    documents += 1;
    const extracted = await extractKsFileText(fileRes.bytes, options.readEmbeddedImage);
    const key = `${entry.county.toLowerCase()}|${entry.fileKind}|${entry.entityName.toLowerCase()}`;
    const bucket = grouped.get(key) ?? {
      fileKind: entry.fileKind,
      county: entry.county,
      entityName: entry.entityName,
      papers: [],
    };
    grouped.set(key, bucket);

    if (extracted.locked) {
      bucket.papers.push({
        fileKind: entry.fileKind,
        county: entry.county,
        entityName: entry.entityName,
        pageYear: entry.filenameYear,
        statute: null,
        observations: [],
        excludedOfficials: [],
        locked: true,
      });
      unreadLines.push(`KS ${entry.county} ${entry.entityName}: skipped locked file`);
      continue;
    }

    if (extracted.typedText.trim() !== '') {
      bucket.papers.push(
        parseKsBudgetDocumentText(extracted.typedText, {
          fileKind: entry.fileKind,
          county: entry.county,
          entityName: entry.entityName,
          filenameYear: entry.filenameYear,
          sourceUrl: fileRes.url,
          typed: true,
        }),
      );
    }
    if (extracted.imageText.trim() !== '') {
      bucket.papers.push(
        parseKsBudgetDocumentText(extracted.imageText, {
          fileKind: entry.fileKind,
          county: entry.county,
          entityName: entry.entityName,
          filenameYear: entry.filenameYear,
          sourceUrl: fileRes.url,
          typed: false,
        }),
      );
    }
  }

  const allRows: DirectoryRow[] = [];
  for (const bucket of grouped.values()) {
    const reconciled = reconcileKsBudgetEntity({
      fileKind: bucket.fileKind,
      county: bucket.county,
      entityName: bucket.entityName,
      papers: bucket.papers,
      today: ctx.today,
    });
    if (reconciled.status === 'seated') {
      allRows.push(...reconciled.rows);
    } else if (reconciled.status !== 'empty') {
      unreadLines.push(`KS ${bucket.county} ${bucket.entityName}: ${reconciled.status}`);
    }
  }

  const cleaned = cleanRows(allRows);
  return {
    kind: 'ok',
    directory,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, documents, cleaned.droppedContact, unreadLines.length),
    refused,
    failed,
    unreadLines,
  };
}
