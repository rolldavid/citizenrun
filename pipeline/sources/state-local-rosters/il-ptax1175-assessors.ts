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
  isPdfBytes,
  normalizeCase,
  pdfPageLines,
  streamTransient,
  type PdfLine,
} from './batch23-shared.ts';
import type { IlAssessorParsedRecord } from './il-county-assessors.ts';
import { splitExplicitMultiTownships } from './il-township-single-office.ts';
import { holderName, words, type HolderName } from './types.ts';

export const SOURCE_IDS = ['il-dor-ptax1175-assessors'] as const;

export const IL_PTAX1175_URL =
  'https://tax.illinois.gov/content/dam/soi/en/web/tax/autopublish/AES/ptax1175twp.pdf';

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
  if (cleaned === '') return '';
  return cleaned === cleaned.toUpperCase() && /[A-Z]{2}/u.test(cleaned)
    ? normalizeCase(cleaned)
    : cleaned;
}

function parseExpirationIso(raw: string): string | null {
  const iso = /\b(20\d{2})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])\b/u.exec(raw);
  if (iso?.[1] && iso[2] && iso[3]) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const us = /\b(0?[1-9]|1[0-2])\/(0?[1-9]|[12]\d|3[01])\/(20\d{2})\b/u.exec(raw);
  if (us?.[1] && us[2] && us[3]) {
    return `${us[3]}-${us[1].padStart(2, '0')}-${us[2].padStart(2, '0')}`;
  }
  return null;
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

/**
 * Parses Illinois Department of Revenue PTAX-1175 PDF pages into certified candidate entries.
 * Never returns contact details and never emits officeholder rows directly.
 */
export function parsePtax1175Pages(
  pages: readonly (readonly PdfLine[])[],
): readonly Ptax1175CertifiedEntry[] {
  const entries: Ptax1175CertifiedEntry[] = [];
  const seen = new Set<string>();

  for (const page of pages) {
    for (const line of page) {
      const full = words(line.map((it) => it.str).join(' '));
      if (full === '') continue;
      if (
        /ptax-?1175|illinois\s+department\s+of\s+revenue|certificates?\s+of\s+educational|page\s+\d+\s+of/iu.test(
          full,
        )
      ) {
        continue;
      }
      if (/^county\s+(?:township|assessment\s+district)/iu.test(full)) continue;

      const items = [...line].sort((a, b) => a.x - b.x);
      if (items.length < 3) continue;

      const county = normalizeCounty(items[0]?.str ?? '');
      const districtRaw = words(items[1]?.str ?? '');
      const nameRaw = words(items[2]?.str ?? '');
      const tail = items
        .slice(3)
        .map((it) => words(it.str))
        .join(' ');

      if (county === '' || districtRaw === '' || nameRaw === '') continue;
      const memberTownships = splitExplicitMultiTownships(districtRaw);
      const candidate = parseCandidateName(nameRaw);
      if (memberTownships.length === 0 || candidate === null) continue;

      const certificateExpires = parseExpirationIso(tail) ?? parseExpirationIso(full);
      const key = `${county.toLowerCase()}|${memberTownships.join(',').toLowerCase()}|${candidate.full.toLowerCase()}`;
      if (seen.has(key)) continue;
      seen.add(key);

      entries.push({
        county,
        assessmentDistrict: districtRaw,
        memberTownships,
        candidate,
        certificateExpires,
      });
    }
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
 * Fetches and parses the annual Illinois DOR PTAX-1175 certified township assessor PDF
 * transiently in memory for second-proof corroboration.
 */
export async function fetchPtax1175Certificates(
  ctx: RunContext,
): Promise<readonly Ptax1175CertifiedEntry[] | null> {
  const fetched = await streamTransient(ctx, IL_PTAX1175_URL, 'IL');
  if (fetched.kind !== 'ok' || !isPdfBytes(fetched.bytes)) return null;
  const pages = await pdfPageLines(fetched.bytes);
  return parsePtax1175Pages(pages);
}
