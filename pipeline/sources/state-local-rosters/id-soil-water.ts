// Idaho Soil and Water Conservation District supervisors directory reader
// (`https://www.iascd.org/district-info.html`): reads sitting boards across Idaho's 50 soil and
// water conservation districts from the Idaho Association of Soil Conservation Districts page.
//
// Under Idaho Code § 22-2721, each soil and water conservation district board consists of 5 or 7
// supervisors. Any district listing more than 7 names (such as Kootenai-Shoshone with 8) is held
// whole rather than truncated. Contact fields (phones, emails, addresses) are never retained, and
// a transient fetch or format failure preserves the last good board snapshot with its read date.
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  hasUnsafeComma,
  holderName,
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['id-soil-water'] as const;

export const ID_SOIL_WATER_URL = 'https://www.iascd.org/district-info.html';
/** Idaho Code § 22-2721 permits 5-member or 7-member conservation district boards. */
export const ID_SOIL_WATER_MAX_SEATS = 7;

export const ID_SOIL_WATER: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'ID',
  name: 'Idaho Soil and Water Conservation Districts Supervisors Directory',
  publisher: 'Idaho Association of Soil Conservation Districts',
  url: ID_SOIL_WATER_URL,
  hosts: ['www.iascd.org', 'iascd.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-24',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'role', 'selection'],
  notes:
    'Single-page directory of sitting supervisors across Idaho soil and water conservation districts. Holds districts listing more than 7 supervisors (Idaho Code § 22-2721) and preserves the last good board snapshot on fetch failure.',
};

const MAX_BYTES = 2_000_000;
const SNAPSHOT_KEY = 'state-local-rosters/id-soil-water/last-good.json';
const IsoDateSchema = z.iso.date();

const SnapshotSchema = z.object({
  version: z.literal(1),
  savedAt: z.string(),
  rows: z.array(z.custom<DirectoryRow>((val) => typeof val === 'object' && val !== null)),
});

const DISTRICT_HEADING_RE =
  /\b(?:Soil\s*(?:and|&)\s*Water\s*Conservation\s*District|Soil\s*Conservation\s*District|Water\s*Conservation\s*District|Conservation\s*District|SWCD|SCD)\b/iu;

const NON_DISTRICT_HEADING_RE =
  /\b(?:Idaho\s+Association|IASCD|District\s+Info(?:rmation)?|Directory|Home|Contact\s+Us|About|Division\s+[IVX0-9]+\s+Districts?)\b/iu;

const SUPERVISORS_LABEL_RE = /^Supervisors?\s*:\s*(.*)$/iu;

const SECTION_STOP_RE =
  /^(?:Phone|Tel(?:ephone)?|Fax|E-?mail|Address|Mailing|Physical|Website|Web\s*Site|Staff|Office|Meetings?|District\s+Manager|Administrator|Admin(?:istrative)?|Clerk|Coordinator|Count(?:y|ies)|Hours|www\.|https?:\/\/)/iu;

const ROLE_TEXT_RE =
  /\b(Vice[- ]?Chair(?:man|woman|person)?|Chair(?:man|woman|person)?|Secretary\s*\/\s*Treasurer|Secretary|Treasurer)\b/iu;

const BLOCKED_NAME_RE =
  /\b(?:vacant|vacancy|open|unfilled|tbd|pending|unknown|none|n\/a|staff|manager|clerk|administrator|associate|advisor|emeritus|supervisors?)\b/iu;

const HONORIFIC_RE = /^(?:Hon\.?|Dr\.?|Mr\.?|Mrs\.?|Ms\.?)\s+/iu;

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function htmlToLines(html: string): string[] {
  const prepared = html
    .replace(/<(script|style|noscript)\b[^>]*>[\s\S]*?<\/\1>/giu, ' ')
    .replace(
      /<br\b[^>]*>|<\/(?:p|div|li|tr|td|th|h[1-6]|a|section|article|header|footer|dd|dt)>/giu,
      '\n',
    );
  const $ = load(prepared);
  return $.root()
    .text()
    .split('\n')
    .map((line) => line.replace(/[\s\u00a0\u200b]+/gu, ' ').trim())
    .filter((line) => line.length > 0);
}

/** Normalizes a district heading to a canonical Soil and Water Conservation District name. */
export function normalizeIdahoDistrictName(raw: string): string {
  let clean = words(raw)
    .replace(/^(?:District|Division)\s+\d+\s*[-–—:]\s*/iu, '')
    .replace(/^\d+\.\s+/u, '')
    .replace(/\s*&\s*/gu, ' and ')
    .replace(/\s*:\s*$/u, '');
  if (/\bSWCD$/iu.test(clean)) {
    clean = clean.replace(/\bSWCD$/iu, 'Soil and Water Conservation District');
  } else if (/\bSCD$/iu.test(clean)) {
    clean = clean.replace(/\bSCD$/iu, 'Soil Conservation District');
  }
  return words(clean);
}

function isDistrictHeading(line: string): boolean {
  if (line.length < 6 || line.length > 110) return false;
  if (SUPERVISORS_LABEL_RE.test(line) || SECTION_STOP_RE.test(line)) return false;
  if (NON_DISTRICT_HEADING_RE.test(line)) return false;
  if (line.includes('@') || /\d{3}[-.)\s]+\d{3}[-.\s]+\d{4}/u.test(line)) return false;
  return DISTRICT_HEADING_RE.test(line);
}

function normalizeRole(raw: string | null): string | null {
  if (raw === null) return null;
  const lower = words(raw).toLowerCase();
  if (lower.startsWith('vice')) return 'Vice Chair';
  if (lower.startsWith('chair')) return 'Chair';
  if (lower.includes('secretary') && lower.includes('treasurer')) return 'Secretary/Treasurer';
  if (lower.includes('secretary')) return 'Secretary';
  if (lower.includes('treasurer')) return 'Treasurer';
  return null;
}

function parseSupervisorToken(raw: string): {
  readonly name: string;
  readonly role: string | null;
} | null {
  const text = words(raw);
  if (text === '') return null;

  let role: string | null = null;
  const parenMatch = /\(([^)]*)\)/u.exec(text);
  if (parenMatch?.[1] !== undefined) {
    const roleMatch = ROLE_TEXT_RE.exec(parenMatch[1]);
    if (roleMatch?.[1] !== undefined) {
      role = normalizeRole(roleMatch[1]);
    }
  }
  const dashMatch = /\s[-–—]\s*(.+)$/u.exec(text);
  if (role === null && dashMatch?.[1] !== undefined) {
    const roleMatch = ROLE_TEXT_RE.exec(dashMatch[1]);
    if (roleMatch?.[1] !== undefined) {
      role = normalizeRole(roleMatch[1]);
    }
  }

  let cleaned = words(
    text
      .replace(/\s*\([^)]*\)/gu, '')
      .replace(/\s*[-–—]\s*.*$/u, '')
      .replace(HONORIFIC_RE, ''),
  );
  // Strip trailing standalone role word after a comma or space when not part of a surname.
  cleaned = words(
    cleaned.replace(
      /,?\s+(?:Vice[- ]?Chair(?:man|woman|person)?|Chair(?:man|woman|person)?|Secretary\s*\/\s*Treasurer|Secretary|Treasurer)$/iu,
      '',
    ),
  );
  if (cleaned === '' || BLOCKED_NAME_RE.test(cleaned)) return null;
  return { name: cleaned, role };
}

function splitSupervisorList(text: string): string[] {
  return text
    .split(
      /,(?!\s*(?:Jr\.|Jr\b|Sr\.|Sr\b|Junior\b|Senior\b|II\b|III\b|IV\b|V\b|VI\b))|;|\n|\s+and\s+|\s*&\s*/iu,
    )
    .map((part) => words(part))
    .filter((part) => part.length > 0);
}

export type IdSoilWaterHeldDistrict = {
  readonly district: string;
  readonly count: number;
  readonly reason: 'exceeds_max_seats';
};

export type IdSoilWaterParseResult = {
  readonly rows: readonly DirectoryRow[];
  readonly heldDistricts: readonly IdSoilWaterHeldDistrict[];
  readonly unread: readonly string[];
};

/**
 * Parses the IASCD district directory HTML into sitting supervisor `DirectoryRow` entries.
 * Holds any district listing more than `ID_SOIL_WATER_MAX_SEATS` (7) supervisors (e.g.
 * Kootenai-Shoshone with 8 names) instead of truncating it. Returns null on invalid `readOn`
 * or when no districts are recognized.
 */
export function parseIdSoilWaterHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): IdSoilWaterParseResult | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const lines = htmlToLines(html);
  if (lines.length === 0) return null;

  const rows: DirectoryRow[] = [];
  const heldDistricts: IdSoilWaterHeldDistrict[] = [];
  const unread: string[] = [];
  const seenDistricts = new Set<string>();

  let currentDistrict: string | null = null;
  let inSupervisors = false;
  let buffer: string[] = [];

  const flushDistrict = (): void => {
    if (currentDistrict === null || buffer.length === 0) {
      buffer = [];
      inSupervisors = false;
      return;
    }
    const districtName = currentDistrict;
    const rawBlob = buffer.join('\n');
    buffer = [];
    inSupervisors = false;

    const districtKey = districtName.toLowerCase();
    if (seenDistricts.has(districtKey)) return;
    seenDistricts.add(districtKey);

    const parsedMembers: {
      readonly holder: NonNullable<ReturnType<typeof holderName>>;
      readonly role: string | null;
    }[] = [];
    const seenNames = new Set<string>();

    for (const token of splitSupervisorList(rawBlob)) {
      const candidate = parseSupervisorToken(token);
      if (candidate === null) {
        if (token.length > 0 && !/^(?:none|n\/a|vacant|tbd)$/iu.test(token)) {
          unread.push(`${districtName} | ${token}`);
        }
        continue;
      }
      const holder = holderName(candidate.name);
      if (
        holder === null ||
        holder.first === null ||
        holder.last === null ||
        hasUnsafeComma(candidate.name, holder)
      ) {
        unread.push(`${districtName} | ${token}`);
        continue;
      }
      const nameKey = holder.full.toLowerCase();
      if (seenNames.has(nameKey)) continue;
      seenNames.add(nameKey);
      parsedMembers.push({ holder, role: candidate.role });
    }

    if (parsedMembers.length === 0) {
      unread.push(`${districtName} | no valid supervisors parsed`);
      return;
    }

    if (parsedMembers.length > ID_SOIL_WATER_MAX_SEATS) {
      heldDistricts.push({
        district: districtName,
        count: parsedMembers.length,
        reason: 'exceeds_max_seats',
      });
      unread.push(
        `${districtName} | held: ${String(parsedMembers.length)} supervisors exceeds statutory max ${String(ID_SOIL_WATER_MAX_SEATS)}`,
      );
      return;
    }

    for (const member of parsedMembers) {
      rows.push(
        directoryRow({
          directory: ID_SOIL_WATER.key,
          unit: {
            state: 'ID',
            name: districtName,
            kind: 'special_district',
            county: null,
          },
          officeTitle: 'Board of Supervisors',
          bodyName: 'Board of Supervisors',
          holder: member.holder,
          role: member.role,
          selection: 'elected',
          sourceUrl: source.sourceUrl,
          quote: words(
            `${districtName} | Supervisors: ${member.holder.full}${member.role ? ` (${member.role})` : ''}`,
          ),
          readOn: source.readOn,
        }),
      );
    }
  };

  for (const line of lines) {
    if (isDistrictHeading(line)) {
      flushDistrict();
      currentDistrict = normalizeIdahoDistrictName(line);
      continue;
    }
    if (currentDistrict === null) continue;

    const supMatch = SUPERVISORS_LABEL_RE.exec(line);
    if (supMatch !== null) {
      inSupervisors = true;
      const tail = words(supMatch[1] ?? '');
      if (tail !== '') buffer.push(tail);
      continue;
    }

    if (inSupervisors) {
      if (SECTION_STOP_RE.test(line)) {
        flushDistrict();
      } else {
        buffer.push(line);
      }
    }
  }
  flushDistrict();

  if (rows.length === 0 && heldDistricts.length === 0) return null;

  rows.sort((a, b) =>
    byteOrder(
      `${a.unit.name.toLowerCase()}|${a.holder?.full.toLowerCase() ?? ''}`,
      `${b.unit.name.toLowerCase()}|${b.holder?.full.toLowerCase() ?? ''}`,
    ),
  );
  return { rows, heldDistricts, unread };
}

async function loadLastGoodRows(
  ctx: RunContext,
  explicit?: readonly DirectoryRow[],
): Promise<readonly DirectoryRow[] | null> {
  if (explicit !== undefined && explicit.length > 0) return explicit;
  try {
    const saved = await ctx.bucket.getJson(SNAPSHOT_KEY, SnapshotSchema);
    return saved !== null && saved.rows.length > 0 ? saved.rows : null;
  } catch {
    return null;
  }
}

async function saveLastGoodRows(ctx: RunContext, rows: readonly DirectoryRow[]): Promise<void> {
  if (rows.length === 0) return;
  try {
    await ctx.bucket.putJson(
      SNAPSHOT_KEY,
      { version: 1, savedAt: ctx.now.toISOString(), rows: [...rows] },
      SnapshotSchema,
    );
  } catch {
    // Non-fatal: snapshot persistence should never fail an otherwise valid read.
  }
}

function preservedRead(
  directory: string,
  previousRows: readonly DirectoryRow[],
  failedUrl: string,
): DirectoryRead {
  const clean = cleanRows(previousRows);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, 0, clean.droppedContact, 0),
    refused: [],
    failed: [failedUrl],
    unreadLines: [],
  };
}

/**
 * Reads Idaho soil and water conservation district supervisors through the fetcher.
 * Preserves the last good board snapshot (with its original `readOn` date) when a live fetch
 * or parse fails.
 */
export async function readIdSoilWater(
  ctx: RunContext,
  opts?: { readonly previous?: readonly DirectoryRow[] },
): Promise<DirectoryRead> {
  const directory = ID_SOIL_WATER.key;
  const page = await fetchBody(ctx, ID_SOIL_WATER_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'ID',
  });
  if (page.kind !== 'ok') {
    const previous = await loadLastGoodRows(ctx, opts?.previous);
    if (previous !== null) {
      return preservedRead(directory, previous, ID_SOIL_WATER_URL);
    }
    return readFailure(directory, page);
  }

  const html = new TextDecoder('utf-8').decode(page.bytes);
  const parsed = parseIdSoilWaterHtml(html, {
    sourceUrl: page.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length === 0) {
    const previous = await loadLastGoodRows(ctx, opts?.previous);
    if (previous !== null) {
      return preservedRead(directory, previous, page.finalUrl);
    }
    return { kind: 'format', directory, url: page.finalUrl };
  }

  const clean = cleanRows(parsed.rows);
  const unreadLines = withoutContact(parsed.unread);
  await saveLastGoodRows(ctx, clean.rows);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, 1, clean.droppedContact, unreadLines.length),
    refused: [],
    failed: [],
    unreadLines,
  };
}
