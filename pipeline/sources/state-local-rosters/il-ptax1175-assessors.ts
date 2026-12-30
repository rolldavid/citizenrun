// Illinois Department of Revenue PTAX-1175 certified township and multi-township assessor list
// (`https://tax.illinois.gov/content/dam/soi/en/web/tax/autopublish/AES/ptax1175twp.pdf`).
//
// Used strictly as SECOND-PROOF CORROBORATION for county assessment office rosters and to confirm
// shared multi-township assessment districts (35 ILCS 200/2-5 to 2-60).
//
// CRITICAL GUARD:
// PTAX-1175 lists certified candidates with Certificates of Educational Qualification, NOT sitting
// officeholders, and does NOT indicate whether an assessor is elected or contracted. Therefore:
// - NEVER emit an elected officeholder from PTAX-1175 alone.
// - NEVER promote a contracted or unknown-selection county row to `elected` using PTAX-1175.
// - Refreshed annually in January/February because most certificates expire on December 31.
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanHolder,
  finalizeDirectoryRead,
  isPdfBytes,
  normalizeCase,
  pdfPageLines,
  streamTransient,
  type PdfLine,
} from './batch23-shared.ts';
import {
  joinMultiTownshipDistrictName,
  type IlAssessorParsedRecord,
} from './il-county-assessors.ts';
import { splitExplicitMultiTownships } from './il-township-single-office.ts';
import {
  directoryRow,
  holderName,
  readFailure,
  rowCarriesContact,
  words,
  type DirectoryRead,
  type DirectoryRow,
  type DirectorySource,
  type HolderName,
} from './types.ts';

export const SOURCE_IDS = ['il-dor-ptax1175-assessors'] as const;

export const IL_PTAX1175_URL =
  'https://tax.illinois.gov/content/dam/soi/en/web/tax/autopublish/AES/ptax1175twp.pdf';

export const IL_PTAX1175_ASSESSORS: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'IL',
  name: 'Illinois Department of Revenue PTAX-1175 Certified Township Assessors',
  publisher: 'Illinois Department of Revenue',
  url: IL_PTAX1175_URL,
  hosts: ['tax.illinois.gov'],
  form: 'pdf',
  cadence: 'on_publication',
  terms: {
    decision: 'allow',
    url: null,
    sentence:
      'Official Illinois Department of Revenue PTAX-1175 list of certified township and multi-township assessor candidates; contact data is not collected, selection is left null, and termEnd is left null without explicit term proof.',
    readOn: '2026-12-29',
  },
  fields: ['officeTitle', 'bodyName', 'holder'],
  notes:
    'Annual January/February refresh; never stamps selection: elected or an unproven 2029 termEnd because PTAX-1175 reports educational qualification certificates rather than sitting office terms.',
};

/** Minimum entries expected in a full annual Illinois DOR PTAX-1175 PDF. */
export const PTAX1175_MIN_FULL_PDF_ENTRIES = 500;

export type ParsePtax1175Options = {
  readonly minEntries?: number;
};

export type Ptax1175CertifiedEntry = {
  readonly county: string;
  readonly assessmentDistrict: string;
  readonly memberTownships: readonly string[];
  readonly candidate: HolderName;
  readonly certificateExpires: string | null;
};

export type Ptax1175CorroborationResult = {
  readonly corroboratedName: boolean;
  readonly corroboratedSharedDistrict: boolean;
  readonly matchedCertificates: readonly Ptax1175CertifiedEntry[];
  readonly certificateExpiredOnReadDate: boolean;
  /** Always true: PTAX-1175 alone never establishes elected status when contracted status is unknown. */
  readonly cannotProveElectedAlone: true;
  /** Preserves original county status without ever upgrading contracted/unknown to elected. */
  readonly effectiveStatus: 'elected' | 'contracted' | 'vacant' | 'unknown';
};

function normalizeCounty(raw: string): string {
  const cleaned = words(raw.replace(/\bcounty\b/giu, ''));
  if (cleaned === '' || cleaned.length > 40 || /[\d*:;]/u.test(cleaned)) return '';
  return cleaned === cleaned.toUpperCase() && /[A-Z]{2}/u.test(cleaned)
    ? normalizeCase(cleaned)
    : cleaned;
}

/**
 * Extracts the certificate expiration date as ISO `YYYY-MM-DD`.
 * PTAX-1175 prints date spans (`MM/DD/YYYY - MM/DD/YYYY`), so when multiple dates appear on a
 * row the last date (end of certification window) is returned.
 */
function parseExpirationIso(raw: string): string | null {
  const matches: { readonly index: number; readonly iso: string }[] = [];
  for (const m of raw.matchAll(/\b(20\d{2})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])\b/gu)) {
    if (m[1] && m[2] && m[3]) {
      matches.push({ index: m.index, iso: `${m[1]}-${m[2]}-${m[3]}` });
    }
  }
  for (const m of raw.matchAll(/\b(0?[1-9]|1[0-2])\/(0?[1-9]|[12]\d|3[01])\/(20\d{2})\b/gu)) {
    if (m[1] && m[2] && m[3]) {
      matches.push({
        index: m.index,
        iso: `${m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`,
      });
    }
  }
  if (matches.length === 0) return null;
  matches.sort((a, b) => a.index - b.index);
  return matches.at(-1)?.iso ?? null;
}

function parseCandidateName(raw: string): HolderName | null {
  const cleaned = words(
    raw
      .replace(/\s*\([^)]*\)\s*/gu, ' ')
      .replace(/\b(?:cia[o]?|certified|candidate)\b/giu, ' ')
      .replace(/[,:;]+$/u, ''),
  );
  if (cleaned === '' || /\d|@/u.test(cleaned)) return null;
  let formatted = cleaned;
  if (cleaned.includes(',')) {
    const [last = '', first = ''] = cleaned.split(',').map((p) => words(p));
    if (last !== '' && first !== '') formatted = `${first} ${last}`;
  }
  if (formatted === formatted.toUpperCase() && /[A-Z]{2}/u.test(formatted)) {
    formatted = normalizeCase(formatted);
  }
  const holder = cleanHolder(formatted) ?? holderName(formatted);
  if (holder === null || holder.first === null || holder.last === null) return null;
  return holder;
}

const PTAX_HEADER_FOOTER_RE =
  /ptax-?1175|illinois\s+department\s+of\s+revenue|certificates?\s+of\s+educational|assessor\s+candidates\s+with|page\s+\d+\s+of|printed\s+by\s+authority|^\*\s*this\s+report\s+reflects|education\s+requirements\s+as\s+provided|qualification\s+at\s+the\s+time\s+of\s+filing|contract\s+to\s+hold\s+office|pre-appointment\/pre-election\s+certification/iu;

const PTAX_COL_HEADER_RE = /^county\s+(?:jurisdiction|township|assessment\s+district)\b/iu;

const WRAPPED_DISTRICT_MAX_DY = 15;
const ALIGN_Y_SLACK = 2;

/**
 * Parses Illinois Department of Revenue PTAX-1175 PDF pages into certified candidate entries.
 * Handles the multi-line coordinate layout where county prints once per group, district
 * (x ~ 157) prints above and may wrap across multiple lines, and each candidate row prints at
 * name (x ~ 340), position (x ~ 520), and certified date span (x ~ 645).
 * Never returns contact details and never emits officeholder rows directly.
 */
export function parsePtax1175Pages(
  pages: readonly (readonly PdfLine[])[],
  options: ParsePtax1175Options = {},
): readonly Ptax1175CertifiedEntry[] {
  const entries: Ptax1175CertifiedEntry[] = [];
  const seen = new Map<string, number>();

  let carryCounty = '';
  let carryDistrict = '';

  for (const page of pages) {
    const countyMarkers: { readonly y: number; readonly county: string }[] = [];
    const districtFragments: {
      readonly y: number;
      readonly text: string;
      readonly hasCountyOnLine: boolean;
    }[] = [];
    const candidateRows: {
      readonly y: number;
      readonly nameRaw: string;
      readonly tailRaw: string;
      readonly full: string;
    }[] = [];

    for (const line of page) {
      const items = [...line].sort((a, b) => a.x - b.x);
      const full = words(items.map((it) => it.str).join(' '));
      if (full === '' || PTAX_HEADER_FOOTER_RE.test(full) || PTAX_COL_HEADER_RE.test(full)) {
        continue;
      }

      const countyItems = items.filter((it) => it.x < 100);
      const districtItems = items.filter((it) => it.x >= 100 && it.x < 300);
      const nameItems = items.filter((it) => it.x >= 300 && it.x < 500);
      const tailItems = items.filter((it) => it.x >= 500);

      let hasCountyOnLine = false;
      if (countyItems.length > 0) {
        const county = normalizeCounty(countyItems.map((it) => it.str).join(' '));
        const y = countyItems[0]?.y ?? 0;
        if (county !== '') {
          countyMarkers.push({ y, county });
          hasCountyOnLine = true;
        }
      }

      if (districtItems.length > 0) {
        const text = words(districtItems.map((it) => it.str).join(' '));
        const y = districtItems[0]?.y ?? 0;
        if (text !== '') {
          districtFragments.push({ y, text, hasCountyOnLine });
        }
      }

      if (nameItems.length > 0) {
        const nameRaw = words(nameItems.map((it) => it.str).join(' '));
        const tailRaw = words(tailItems.map((it) => it.str).join(' '));
        const y = nameItems[0]?.y ?? 0;
        if (nameRaw !== '') {
          candidateRows.push({ y, nameRaw, tailRaw, full });
        }
      }
    }

    // Merge wrapped multi-line district labels before assigning candidates so every candidate
    // under a wrapped district receives all member townships.
    const districtBlocks: { readonly topY: number; lastY: number; text: string }[] = [];
    for (const frag of districtFragments) {
      const prev = districtBlocks.at(-1);
      const dy = prev !== undefined ? prev.lastY - frag.y : Number.POSITIVE_INFINITY;
      if (prev !== undefined && !frag.hasCountyOnLine && dy >= 0 && dy <= WRAPPED_DISTRICT_MAX_DY) {
        prev.text = words(`${prev.text} ${frag.text}`);
        prev.lastY = frag.y;
      } else {
        districtBlocks.push({ topY: frag.y, lastY: frag.y, text: frag.text });
      }
    }

    for (const row of candidateRows) {
      let county = carryCounty;
      for (const marker of countyMarkers) {
        if (marker.y >= row.y - ALIGN_Y_SLACK) {
          county = marker.county;
        }
      }

      let districtRaw = carryDistrict;
      for (const block of districtBlocks) {
        if (block.topY >= row.y - ALIGN_Y_SLACK) {
          districtRaw = block.text;
        }
      }

      if (county === '' || districtRaw === '') continue;
      const memberTownships = splitExplicitMultiTownships(districtRaw);
      const candidate = parseCandidateName(row.nameRaw);
      if (memberTownships.length === 0 || candidate === null) continue;

      const certificateExpires = parseExpirationIso(row.tailRaw) ?? parseExpirationIso(row.full);
      const key = `${county.toLowerCase()}|${memberTownships.join(',').toLowerCase()}|${candidate.full.toLowerCase()}`;
      const existingIndex = seen.get(key);
      if (existingIndex !== undefined) {
        const existing = entries[existingIndex];
        if (
          existing !== undefined &&
          certificateExpires !== null &&
          (existing.certificateExpires === null || certificateExpires > existing.certificateExpires)
        ) {
          entries[existingIndex] = { ...existing, certificateExpires };
        }
        continue;
      }
      seen.set(key, entries.length);

      entries.push({
        county,
        assessmentDistrict: districtRaw,
        memberTownships,
        candidate,
        certificateExpires,
      });
    }

    const lastCounty = countyMarkers.at(-1);
    if (lastCounty !== undefined) carryCounty = lastCounty.county;
    const lastDistrict = districtBlocks.at(-1);
    if (lastDistrict !== undefined) carryDistrict = lastDistrict.text;
  }

  if (options.minEntries !== undefined && entries.length < options.minEntries) {
    throw new Error(
      `Illinois DOR PTAX-1175 parser extracted ${String(entries.length)} entries, below the minimum ${String(options.minEntries)} expected for a full PDF`,
    );
  }

  return entries;
}

function samePerson(a: HolderName, b: HolderName): boolean {
  const norm = (s: string | null) => (s ?? '').toLowerCase().replace(/[^a-z]/gu, '');
  const aLast = norm(a.last);
  const bLast = norm(b.last);
  if (aLast === '' || aLast !== bLast) return false;
  const aFirst = norm(a.first);
  const bFirst = norm(b.first);
  if (aFirst === '' || bFirst === '') return false;
  return aFirst === bFirst || aFirst.startsWith(bFirst) || bFirst.startsWith(aFirst);
}

/**
 * Matches one county assessment office record against PTAX-1175 entries for second-proof
 * corroboration. Never promotes `contracted` or unknown-selection entries to `elected`.
 */
export function corroborateAssessorWithPtax1175(
  countyRecord: IlAssessorParsedRecord,
  ptaxEntries: readonly Ptax1175CertifiedEntry[],
  readOn: string,
): Ptax1175CorroborationResult {
  if (countyRecord.status === 'vacant' || countyRecord.holder === null) {
    return {
      corroboratedName: false,
      corroboratedSharedDistrict: false,
      matchedCertificates: [],
      certificateExpiredOnReadDate: false,
      cannotProveElectedAlone: true,
      effectiveStatus: 'vacant',
    };
  }

  const targetCounty = countyRecord.county.toLowerCase().trim();
  const targetTownships = new Set(countyRecord.townships.map((t) => t.toLowerCase().trim()));

  const matched = ptaxEntries.filter((entry) => {
    if (entry.county.toLowerCase().trim() !== targetCounty) return false;
    const sharesTownship = entry.memberTownships.some((t) =>
      targetTownships.has(t.toLowerCase().trim()),
    );
    if (!sharesTownship) return false;
    return samePerson(countyRecord.holder as HolderName, entry.candidate);
  });

  const activeMatches = matched.filter(
    (m) => m.certificateExpires === null || m.certificateExpires >= readOn,
  );
  const certificateExpiredOnReadDate = matched.length > 0 && activeMatches.length === 0;

  const corroboratedSharedDistrict =
    countyRecord.townships.length > 1 &&
    matched.some((m) => {
      const mSet = new Set(m.memberTownships.map((t) => t.toLowerCase().trim()));
      return [...targetTownships].every((t) => mSet.has(t));
    });

  return {
    corroboratedName: activeMatches.length > 0,
    corroboratedSharedDistrict,
    matchedCertificates: matched,
    certificateExpiredOnReadDate,
    cannotProveElectedAlone: true,
    // Preserve county status strictly: contracted NEVER becomes elected!
    effectiveStatus: countyRecord.status,
  };
}

/**
 * Converts parsed PTAX-1175 entries into directory rows for the Illinois reader index.
 *
 * CRITICAL GUARDS:
 * - `selection` is ALWAYS `null` (PTAX-1175 does not prove elected vs contracted).
 * - `termStart` and `termEnd` are ALWAYS `null` — PTAX-1175 prints certificate educational
 *   qualification dates, NEVER office term end dates; never stamp `2029` without source proof.
 */
export function ptax1175EntriesToDirectoryRows(
  entries: readonly Ptax1175CertifiedEntry[],
  sourceUrl: string,
  readOn: string,
): readonly DirectoryRow[] {
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();

  for (const entry of entries) {
    const sharedDistrictName = joinMultiTownshipDistrictName(entry.memberTownships);
    const quote = words(
      `Illinois DOR PTAX-1175 | ${entry.county} County | ${entry.assessmentDistrict} | ${entry.candidate.full}${
        entry.certificateExpires !== null ? ` | Certified through ${entry.certificateExpires}` : ''
      }`,
    );

    for (const twp of entry.memberTownships) {
      const dedupeKey = `${entry.county.toLowerCase()}|${twp.toLowerCase()}|${entry.candidate.full.toLowerCase()}`;
      if (seen.has(dedupeKey)) continue;

      const row = directoryRow({
        directory: IL_PTAX1175_ASSESSORS.key,
        unit: { state: 'IL', name: twp, kind: 'township', county: entry.county },
        officeTitle: 'Assessor',
        bodyName: sharedDistrictName,
        holder: entry.candidate,
        selection: null,
        termStart: null,
        termEnd: null,
        asOf: null,
        sourceUrl,
        quote,
        readOn,
      });
      if (rowCarriesContact(row)) continue;
      seen.add(dedupeKey);
      rows.push(row);
    }
  }

  return rows;
}

/**
 * Fetches and parses the annual Illinois DOR PTAX-1175 certified township assessor PDF
 * transiently in memory for second-proof corroboration.
 */
export async function fetchPtax1175Certificates(
  ctx: RunContext,
): Promise<readonly Ptax1175CertifiedEntry[] | null> {
  const fetched = await streamTransient(ctx, IL_PTAX1175_URL, 'IL');
  if (fetched.kind !== 'ok' || !isPdfBytes(fetched.bytes)) return null;
  const pages = await pdfPageLines(fetched.bytes);
  return parsePtax1175Pages(pages, { minEntries: PTAX1175_MIN_FULL_PDF_ENTRIES });
}

/**
 * Stage 9 directory reader for the annual Illinois DOR PTAX-1175 certified township assessor PDF.
 * Emits contact-free township assessor rows with `selection: null` and `termEnd: null` (never
 * stamping an unproven `2029` term end).
 */
export async function readIlPtax1175Assessors(
  ctx: RunContext,
  options: ParsePtax1175Options = {},
): Promise<DirectoryRead> {
  const fetched = await streamTransient(ctx, IL_PTAX1175_URL, 'IL');
  if (fetched.kind !== 'ok') return readFailure(IL_PTAX1175_ASSESSORS.key, fetched);
  if (!isPdfBytes(fetched.bytes)) {
    return { kind: 'format', directory: IL_PTAX1175_ASSESSORS.key, url: fetched.finalUrl };
  }
  const pages = await pdfPageLines(fetched.bytes);
  const minEntries = options.minEntries ?? PTAX1175_MIN_FULL_PDF_ENTRIES;
  let entries: readonly Ptax1175CertifiedEntry[];
  try {
    entries = parsePtax1175Pages(pages, { minEntries });
  } catch {
    return { kind: 'format', directory: IL_PTAX1175_ASSESSORS.key, url: fetched.finalUrl };
  }
  const rows = ptax1175EntriesToDirectoryRows(entries, fetched.finalUrl, ctx.today);
  return finalizeDirectoryRead(IL_PTAX1175_ASSESSORS.key, fetched.finalUrl, rows, 1);
}
