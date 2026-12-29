// Contact-free projection and bucket reader for the Kansas Department of
// Agriculture Conservation Districts Directory PDF. Only the district name,
// supervisor full name, and board role are kept; staff, district managers,
// street addresses, cities, phones, and email addresses are never retained.
import { createHash } from 'node:crypto';
import { looksPersonal, nameKey } from '@citizenrun/shared';
import { z } from 'zod';
import { bucketKeys } from '../../lib/bucket.ts';
import type { RunContext } from '../../lib/runner.ts';
import { readOwnerSavesIndex } from '../../owner-saves/index-file.ts';
import { saveIdOf } from '../../owner-saves/match.ts';
import {
  addCalendarMonths,
  parseWrittenCalendarDate,
  resolveNoticeCounty,
  resolvePaperDate,
} from '../dated-papers.ts';
import {
  parseKsPublicNoticesSearchHtml,
  type KsPublicNoticeSearchHit,
} from './ks-ballot-notices.ts';
import { hasUnsafeComma, holderName, words } from './types.ts';
import { pdfItems } from './va.ts';
import type { PdfItem, PdfItemsReader } from './va.ts';

export const SOURCE_IDS = ['ks-conservation-districts'] as const;

export const KS_CONSERVATION_REPORT_URL =
  'https://csims.kda.ks.gov/CRReports/KansasConservationDistrictDirectoryforUpload';
export const KS_CONSERVATION_LEGACY_URL =
  'https://www.agriculture.ks.gov/divisions-programs/division-of-conservation/conservation-districts';

export const ksConservation = {
  key: SOURCE_IDS[0],
  folder: 'ks-conservation',
  url: KS_CONSERVATION_REPORT_URL,
  title: 'Kansas Department of Agriculture Conservation Districts Directory',
  statute: 'K.S.A. 2-1907',
} as const;

export const KS_CONSERVATION_ROLES = [
  'CHAIRPERSON',
  'VICE CHAIRPERSON',
  'TREASURER',
  'BOARD MEMBER',
  'SECRETARY',
] as const;

export type KsConservationRole = (typeof KS_CONSERVATION_ROLES)[number];

const ROLE_ORDER: Readonly<Record<KsConservationRole, number>> = {
  CHAIRPERSON: 0,
  'VICE CHAIRPERSON': 1,
  TREASURER: 2,
  SECRETARY: 3,
  'BOARD MEMBER': 4,
};

const sha = (bytes: Uint8Array | string) => createHash('sha256').update(bytes).digest('hex');
const filename = (stamp: string) => 'ks-conservation-' + stamp.slice(0, 10) + '.json';

export const ksConservationPdfLimit = 15_000_000;
export const ksConservationLimit = 256_000;
const MAX_SUPERVISORS_PER_DISTRICT = 5;
const MAX_DISTRICTS = 105;

export const KsConservationRoleSchema = z.enum(KS_CONSERVATION_ROLES);

const DistrictNameSchema = z
  .string()
  .regex(/^[A-Za-z][A-Za-z.' -]{1,40} County Conservation District$/u);

export const KsConservationLineSchema = z.tuple([
  DistrictNameSchema,
  z.string().min(1).max(120),
  KsConservationRoleSchema,
]);

export type KsConservationLine = z.infer<typeof KsConservationLineSchema>;

const ProjectedSchema = z.strictObject({
  version: z.literal(1),
  source_url: z.enum([KS_CONSERVATION_REPORT_URL, KS_CONSERVATION_LEGACY_URL]),
  source_sha256: z.string().regex(/^[a-f0-9]{64}$/u),
  captured_at: z.iso.datetime(),
  rows: z
    .array(KsConservationLineSchema)
    .min(1)
    .max(MAX_DISTRICTS * MAX_SUPERVISORS_PER_DISTRICT),
});

export type KsConservationReport = z.infer<typeof ProjectedSchema>;

const NON_INCUMBENT_WORDS =
  /\b(?:vacan\w*|interim|acting|temporary|tbd|pending|retired|former|resigned|deceased|manager|staff|secretary-manager|conservationist|clerk|office|district|supervisor|supervisors|board|employee|unknown|unfilled|open|none|n\/a|nrcs)\b/iu;

const DISTRICT_HEADING = /^([A-Za-z][A-Za-z.' -]{1,35})\s+County\s+Conservation\s+District$/iu;
const BOARD_HEADER = /^Board\s+Of\s+Supervisors\s*:?\s*(.*)$/iu;
const SECTION_END =
  /^(?:Staff|District\s+Manager|District\s+Conservationist|Office\s+Staff|Office\s+Hours|Address|Mailing\s+Address|Physical\s+Address|Phone|Telephone|Fax|Email|E-mail|Website|Web\s*Site|NRCS|Meeting|Meetings|Area\s+\d)\b/iu;
const PAGE_FURNITURE =
  /^(?:Page\s+\d+(?:\s+of\s+\d+)?|\d+|Kansas\s+Department\s+of\s+Agriculture|Division\s+of\s+Conservation|Conservation\s+Districts?\s+Directory(?:\s+\d{4})?)$/iu;

const SUPERVISOR_ROLE_FIRST =
  /^(VICE\s+CHAIRPERSON|CHAIRPERSON|TREASURER|BOARD\s+MEMBER|SECRETARY)\s+(.+?)\s*$/iu;
const SUPERVISOR_ROLE_LAST =
  /^(.+),\s+([A-Za-z][A-Za-z.' -]{1,40}?)\s+(VICE\s+CHAIRPERSON|CHAIRPERSON|TREASURER|BOARD\s+MEMBER|SECRETARY)\s*$/iu;
const STAFF_COLUMN_MARKER =
  /^(?:Staff|DISTRICT\s+MANAGER|DISTRICT\s+TECHNICIAN|DISTRICT\s+SECRETARY|DISTRICT\s+CLERK|CONSERVATIONIST|OTHER)$/iu;
const GENERATION_SUFFIX = /^(?:Jr\.?|Sr\.?|II|III|IV|V)$/iu;
const MIDDLE_TOKEN = /^[A-Za-z][A-Za-z.]{0,19}$/u;

const SAME_LINE_TOLERANCE = 3;
const COLUMN_SPLIT_GAP = 140;

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function titleCaseCounty(raw: string): string {
  const trimmed = words(raw);
  if (!/[a-z]/u.test(trimmed)) {
    return trimmed
      .toLowerCase()
      .replace(/\b([a-z])/gu, (_, ch: string) => ch.toUpperCase())
      .replace(/\bMc([a-z])/gu, (_, ch: string) => `Mc${ch.toUpperCase()}`);
  }
  return trimmed;
}

function normalizeDistrictHeading(raw: string): string | null {
  const match = DISTRICT_HEADING.exec(words(raw));
  if (!match) return null;
  const county = titleCaseCounty(match[1] ?? '');
  if (county === '' || looksPersonal(county) || /\d/u.test(county)) return null;
  const normalized = `${county} County Conservation District`;
  return DistrictNameSchema.safeParse(normalized).success ? normalized : null;
}

function normalizeRole(raw: string): KsConservationRole | null {
  const cleaned = words(raw).toUpperCase();
  const parsed = KsConservationRoleSchema.safeParse(cleaned);
  return parsed.success ? parsed.data : null;
}

function validSupervisorName(raw: string): string | null {
  const cleaned = words(raw).replace(/^[,;.\s-]+|[,;\s-]+$/gu, '');
  if (
    cleaned === '' ||
    looksPersonal(cleaned) ||
    /\d|@/u.test(cleaned) ||
    NON_INCUMBENT_WORDS.test(cleaned)
  ) {
    return null;
  }
  const parsed = holderName(cleaned);
  if (
    !parsed ||
    !parsed.first ||
    !parsed.last ||
    parsed.full !== cleaned ||
    hasUnsafeComma(cleaned, parsed) ||
    !nameKey(parsed.first, parsed.last)
  ) {
    return null;
  }
  return parsed.full;
}

/**
 * Checks whether a capture timestamp is valid and within one annual directory
 * cycle (366 days) on or before `now` and `today`.
 */
export function currentKsConservation(capturedAt: string, today: string, now: Date): boolean {
  const stamp = Date.parse(capturedAt);
  if (Number.isNaN(stamp)) return false;
  return (
    capturedAt.slice(0, 10) <= today &&
    stamp <= now.getTime() &&
    now.getTime() - stamp <= 366 * 86_400_000
  );
}

function groupColumnLines(items: readonly PdfItem[]): string[] {
  const lines: PdfItem[][] = [];
  for (const item of [...items].sort((a, b) => b.y - a.y || a.x - b.x)) {
    const line = lines.find(
      (group) => Math.abs((group[0]?.y ?? 0) - item.y) <= SAME_LINE_TOLERANCE,
    );
    if (line === undefined) lines.push([item]);
    else line.push(item);
  }
  return lines
    .map((line) =>
      words(
        line
          .sort((a, b) => a.x - b.x)
          .map((item) => item.str)
          .join(' '),
      ),
    )
    .filter((text) => text !== '');
}

/**
 * Converts one page of positioned PDF text items into reading-order text lines,
 * handling both single-column and two-column county directory layouts.
 */
export function ksConservationPageLines(items: readonly PdfItem[]): string[] {
  if (items.length === 0) return [];
  const boardHeaderXs = items
    .filter((item) => /^Board\s+Of\s+Supervisors\s*:?$/iu.test(words(item.str)))
    .map((item) => item.x);
  const staffXs = items
    .filter((item) => STAFF_COLUMN_MARKER.test(words(item.str)))
    .map((item) => item.x);
  const minBoardX = boardHeaderXs.length > 0 ? Math.min(...boardHeaderXs) : null;
  const rightStaffXs =
    minBoardX === null ? [] : staffXs.filter((x) => x >= minBoardX + COLUMN_SPLIT_GAP);
  const filtered =
    rightStaffXs.length > 0
      ? items.filter(
          (item) =>
            DISTRICT_HEADING.test(words(item.str)) || item.x < Math.min(...rightStaffXs) - 5,
        )
      : items;

  const headingXs = filtered
    .filter((item) => DISTRICT_HEADING.test(words(item.str)))
    .map((item) => item.x);
  if (headingXs.length >= 2) {
    const minX = Math.min(...headingXs);
    const maxX = Math.max(...headingXs);
    if (maxX - minX >= COLUMN_SPLIT_GAP) {
      const splitX = Math.floor((minX + maxX) / 2);
      const left = filtered.filter((item) => item.x < splitX);
      const right = filtered.filter((item) => item.x >= splitX);
      return [...groupColumnLines(left), ...groupColumnLines(right)];
    }
  }
  return groupColumnLines(filtered);
}

function parseSupervisorLine(
  line: string,
): { readonly name: string; readonly role: KsConservationRole } | null {
  const cleanedLine = words(line);
  const roleFirst = SUPERVISOR_ROLE_FIRST.exec(cleanedLine);
  if (roleFirst) {
    const role = normalizeRole(roleFirst[1] ?? '');
    const rest = words(roleFirst[2] ?? '');
    const parts = rest.split(',').map((part) => words(part));
    if (!role || parts.length < 2 || parts.length > 3) return null;
    const rawCity = parts.at(-1) ?? '';
    if (rawCity === '' || /\d|@/u.test(rawCity) || looksPersonal(rawCity)) return null;
    let rawName = parts[0] ?? '';
    if (parts.length === 3) {
      const mid = parts[1] ?? '';
      if (GENERATION_SUFFIX.test(mid)) {
        rawName = `${rawName} ${mid}`;
      } else if (mid !== '' && !MIDDLE_TOKEN.test(mid)) {
        return null;
      }
    }
    const name = validSupervisorName(rawName);
    return name ? { name, role } : null;
  }

  const match = SUPERVISOR_ROLE_LAST.exec(cleanedLine);
  if (!match) return null;
  const rawName = words(match[1] ?? '');
  const rawCity = words(match[2] ?? '');
  const rawRole = words(match[3] ?? '');
  if (rawCity === '' || /\d|@/u.test(rawCity) || looksPersonal(rawCity)) return null;
  const name = validSupervisorName(rawName);
  const role = normalizeRole(rawRole);
  if (!name || !role) return null;
  return { name, role };
}

/**
 * Parses reading-order text lines from the Kansas Conservation Districts
 * Directory into contact-free `[district, supervisorName, role]` tuples.
 * Strictly ignores Staff, District Manager, addresses, phones, emails, and cities.
 */
export function parseKsConservationLines(lines: readonly string[]): KsConservationLine[] {
  let district: string | null = null;
  let inBoard = false;
  const byDistrict = new Map<string, { seen: Set<string>; rows: KsConservationLine[] }>();

  const addSupervisor = (currentDistrict: string, rawLine: string) => {
    const parsed = parseSupervisorLine(rawLine);
    if (!parsed) return;
    const holder = holderName(parsed.name);
    const key = holder ? nameKey(holder.first, holder.last) : null;
    if (!key) return;
    const bucket = byDistrict.get(currentDistrict) ?? { seen: new Set<string>(), rows: [] };
    if (bucket.seen.has(key)) return;
    bucket.seen.add(key);
    bucket.rows.push([currentDistrict, parsed.name, parsed.role]);
    byDistrict.set(currentDistrict, bucket);
  };

  for (const raw of lines) {
    const line = words(raw);
    if (line === '' || PAGE_FURNITURE.test(line)) continue;

    const heading = normalizeDistrictHeading(line);
    if (heading !== null) {
      district = heading;
      inBoard = false;
      continue;
    }

    if (district === null) continue;

    const boardMatch = BOARD_HEADER.exec(line);
    if (boardMatch !== null) {
      inBoard = true;
      const remainder = words(boardMatch[1] ?? '');
      if (remainder !== '') addSupervisor(district, remainder);
      continue;
    }

    if (!inBoard) continue;

    if (SECTION_END.test(line) || looksPersonal(line) || /@/u.test(line)) {
      inBoard = false;
      continue;
    }

    addSupervisor(district, line);
  }

  const out: KsConservationLine[] = [];
  const districtNames = [...byDistrict.keys()].sort(byteOrder);
  for (const name of districtNames) {
    const entry = byDistrict.get(name);
    if (!entry || entry.rows.length === 0 || entry.rows.length > MAX_SUPERVISORS_PER_DISTRICT) {
      continue;
    }
    const sorted = [...entry.rows].sort(
      (a, b) => ROLE_ORDER[a[2]] - ROLE_ORDER[b[2]] || byteOrder(a[1], b[1]),
    );
    out.push(...sorted);
  }
  return out;
}

function validRows(rows: readonly KsConservationLine[]): boolean {
  const counts = new Map<string, Set<string>>();
  for (const [district, name, role] of rows) {
    if (
      looksPersonal(district) ||
      looksPersonal(name) ||
      looksPersonal(role) ||
      validSupervisorName(name) !== name
    ) {
      return false;
    }
    const holder = holderName(name);
    const key = holder ? nameKey(holder.first, holder.last) : null;
    if (!key) return false;
    const seen = counts.get(district) ?? new Set<string>();
    if (seen.has(key) || seen.size >= MAX_SUPERVISORS_PER_DISTRICT) return false;
    seen.add(key);
    counts.set(district, seen);
  }
  return counts.size > 0 && counts.size <= MAX_DISTRICTS;
}

/**
 * Projects a hand-saved KDA Conservation Districts Directory PDF into a
 * contact-free canonical JSON payload. Returns `null` when the PDF exceeds
 * limits, has an invalid timestamp, or yields no valid board records.
 */
export async function projectKsConservation(
  bytes: Buffer,
  captured: Date,
  now: Date,
  deps: { readonly pdfItems?: PdfItemsReader } = {},
): Promise<{
  readonly body: Buffer;
  readonly name: string;
  readonly rows: number;
  readonly districts: number;
} | null> {
  if (bytes.length === 0 || bytes.length > ksConservationPdfLimit) return null;
  const stamp = captured.toISOString();
  if (!currentKsConservation(stamp, now.toISOString().slice(0, 10), now)) return null;

  let pages: PdfItem[][];
  try {
    pages = await (deps.pdfItems ?? pdfItems)(bytes);
  } catch {
    return null;
  }
  if (pages.length === 0) return null;

  const lines = pages.flatMap((page) => ksConservationPageLines(page));
  const rows = parseKsConservationLines(lines);
  if (rows.length === 0 || !validRows(rows)) return null;

  const data = ProjectedSchema.safeParse({
    version: 1,
    source_url: ksConservation.url,
    source_sha256: sha(bytes),
    captured_at: stamp,
    rows,
  });
  if (!data.success) return null;

  const body = Buffer.from(JSON.stringify(data.data));
  const name = filename(stamp);
  if (body.length > ksConservationLimit || !parseKsConservation(body, name)) return null;
  const districts = new Set(rows.map((row) => row[0])).size;
  return { body, name, rows: rows.length, districts };
}

/**
 * Validates canonical JSON bytes before storage and after reading from the
 * private owner-saves bucket. Rejects altered keys, extra fields, or contact data.
 */
export function parseKsConservation(bytes: Uint8Array, name: string): KsConservationReport | null {
  if (bytes.length > ksConservationLimit) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return null;
  }
  const parsed = ProjectedSchema.safeParse(raw);
  if (
    !parsed.success ||
    name !== filename(parsed.data.captured_at) ||
    !validRows(parsed.data.rows) ||
    !Buffer.from(bytes).equals(Buffer.from(JSON.stringify(parsed.data)))
  ) {
    return null;
  }
  return parsed.data;
}

/**
 * Canonical SHA-256 digest of the parsed supervisor rows. Because the live KDA report host
 * regenerates the PDF on each request, callers compare parsed row digests rather than PDF hashes.
 */
export function ksConservationRowsDigest(rows: readonly KsConservationLine[]): string {
  return sha(JSON.stringify(rows));
}

/**
 * Fetches the live Kansas Conservation Districts Directory PDF from the open KDA report host
 * (`csims.kda.ks.gov`), strips all staff, cities, addresses, phones, and emails in memory, and
 * returns a validated contact-free report.
 */
export async function fetchKsConservation(
  ctx: RunContext,
  deps: { readonly pdfItems?: PdfItemsReader; readonly url?: string } = {},
): Promise<KsConservationReport | null> {
  const url = deps.url ?? ksConservation.url;
  const fetched = await ctx.fetcher.fetch({
    url,
    class: 'adapter',
    maxBytes: ksConservationPdfLimit,
    state: 'KS',
    transientStream: true,
  });
  if (fetched.kind !== 'ok') return null;
  const bytes = await ctx.bucket.getBytes(fetched.cacheKey);
  if (bytes === null || bytes.length === 0 || bytes.length > ksConservationPdfLimit) return null;

  let pages: PdfItem[][];
  try {
    pages = await (deps.pdfItems ?? pdfItems)(bytes);
  } catch {
    return null;
  }
  if (pages.length === 0) return null;

  const lines = pages.flatMap((page) => ksConservationPageLines(page));
  const rows = parseKsConservationLines(lines);
  if (rows.length === 0 || !validRows(rows)) return null;

  const stamp = ctx.now.toISOString();
  if (!currentKsConservation(stamp, ctx.today, ctx.now)) return null;

  const parsed = ProjectedSchema.safeParse({
    version: 1,
    source_url: ksConservation.url,
    source_sha256: ksConservationRowsDigest(rows),
    captured_at: stamp,
    rows,
  });
  return parsed.success ? parsed.data : null;
}

/**
 * Reads the newest verified Kansas conservation district projection from the owner-saves bucket,
 * or falls back to fetching the live open KDA report host (`csims.kda.ks.gov`) automatically.
 */
export async function savedKsConservation(
  ctx: RunContext,
  deps: { readonly pdfItems?: PdfItemsReader; readonly url?: string } = {},
): Promise<KsConservationReport | null> {
  const index = await readOwnerSavesIndex(ctx);
  if (index && Date.parse(index.generated_at) <= ctx.now.getTime()) {
    const saves = index.saves
      .filter((s) => s.item_id === ksConservation.key && s.folder === ksConservation.folder)
      .sort((a, b) => Date.parse(b.saved_at) - Date.parse(a.saved_at));
    const first = saves[0];
    if (
      first &&
      first.saved_at !== saves[1]?.saved_at &&
      first.via === 'folder' &&
      first.content_type === 'application/json' &&
      first.bytes <= ksConservationLimit &&
      first.save_id === saveIdOf(first.sha256) &&
      Date.parse(first.saved_at) <= Date.parse(index.generated_at) &&
      currentKsConservation(first.saved_at, ctx.today, ctx.now)
    ) {
      const key = bucketKeys.ownerSave(ksConservation.folder, first.save_id, 'json');
      if ((await ctx.bucket.head(key))?.size === first.bytes) {
        const bytes = await ctx.bucket.getBytes(key);
        if (bytes && bytes.length === first.bytes && sha(bytes) === first.sha256) {
          const report = parseKsConservation(bytes, first.name);
          if (
            report &&
            Date.parse(report.captured_at) <= Date.parse(first.saved_at) &&
            currentKsConservation(report.captured_at, ctx.today, ctx.now)
          ) {
            return report;
          }
        }
      }
    }
  }
  return fetchKsConservation(ctx, deps);
}

// ---------------------------------------------------------------------------------------------
// K.S.A. 2-1907 annual-meeting legal notices (day, hour, seats up, and expiring supervisors).

export const KS_CONSERVATION_NOTICE_SEARCH_URL =
  'https://kansaspublicnotices.com/index.php/main/search';

export type KsConservationNotice = {
  readonly district: string;
  readonly noticeCounty: string;
  readonly paperCounty: string | null;
  readonly crossCountyPaper: boolean;
  readonly paperDate: string;
  readonly meetingDate: string;
  readonly meetingYear: number;
  readonly meetingTime: string | null;
  readonly seatsUp: number | null;
  readonly expiringNames: readonly string[];
  readonly sourceUrl: string;
  readonly quote: string;
};

const WORD_SEAT_COUNTS: Readonly<Record<string, number>> = Object.freeze({
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
});

/**
 * Filters `kansaspublicnotices.com` search results for K.S.A. 2-1907 conservation-district annual
 * meeting notices, rejecting bare `"1907"` historical hits and watershed joint district notices.
 */
export function parseKsConservationNoticeSearchHtml(html: string): KsPublicNoticeSearchHit[] {
  return parseKsPublicNoticesSearchHtml(html).filter((hit) => {
    const excerpt = hit.excerpt;
    if (/\bwatershed\b|24-1211/iu.test(excerpt)) return false;
    const hasConservation = /\bconservation\s+district\b/iu.test(excerpt);
    const hasMeetingOrStatute =
      /\bannual\s+meeting\b/iu.test(excerpt) && /\b2-1907\b/u.test(excerpt);
    return hasConservation && hasMeetingOrStatute;
  });
}

function parseExpiringSupervisorNames(text: string): string[] {
  const collapsed = text.replace(/\s+/gu, ' ');
  const patterns = [
    /(?:the\s+)?terms?\s+of\s+([^.]{3,200}?)\s+(?:are|is|will\s+be)\s+expiring\b/iu,
    /(?:supervisors?\s+)?whose\s+terms?\s+(?:are|is|have)\s+expir(?:ing|ed)\s*(?:are|include|:)?\s*([^.]{3,200}?)\./iu,
    /\bexpiring\s+terms?\s*(?:are|of|:)\s*([^.]{3,200}?)\./iu,
  ];
  let segment = '';
  for (const re of patterns) {
    const m = re.exec(collapsed);
    if (m?.[1]) {
      segment = m[1];
      break;
    }
  }
  if (segment === '') return [];

  const rawParts = segment
    .split(/(?:,|;|\band\b|&)/iu)
    .map((part) => words(part))
    .filter(Boolean);
  const out: string[] = [];
  const seen = new Set<string>();
  for (const part of rawParts) {
    const cleaned = part.replace(/^(?:supervisors?|members?|incumbents?)\s+/iu, '');
    const valid = validSupervisorName(cleaned);
    if (valid === null) continue;
    const holder = holderName(valid);
    const key = holder ? nameKey(holder.first, holder.last) : null;
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(valid);
  }
  return out;
}

/**
 * Parses a Kansas Conservation District annual-meeting legal notice published under K.S.A. 2-1907.
 * Enforces:
 * - Both `conservation district` and `annual meeting` and `2-1907` must appear (rejecting bare
 *   `1907` historical articles and watershed joint districts under K.S.A. 24-1211).
 * - Uses the paper publication date (`paperDate`), never a read date.
 * - Resolves the authoritative county from the notice text itself, never placing a notice into a
 *   mismatched newspaper county.
 */
export function parseKsConservationNotice(input: {
  readonly text: string;
  readonly sourceUrl: string;
  readonly paperDate?: string | null;
  readonly paperCounty?: string | null;
}): KsConservationNotice | null {
  const collapsed = input.text
    .replace(/-\s*\n\s*/gu, '')
    .replace(/\s+/gu, ' ')
    .trim();
  if (
    !/\bconservation\s+district\b/iu.test(collapsed) ||
    !/\bannual\s+meeting\b/iu.test(collapsed) ||
    !/\b2-1907\b/u.test(collapsed) ||
    /\bwatershed\s+(?:joint\s+)?district\b|24-1211/iu.test(collapsed)
  ) {
    return null;
  }

  const paperDate = resolvePaperDate({
    explicitPaperDate: input.paperDate ?? null,
    url: input.sourceUrl,
    text: collapsed,
  });
  if (paperDate === null) return null;

  const countyRes = resolveNoticeCounty({
    text: collapsed,
    paperCounty: input.paperCounty ?? null,
  });
  if (countyRes.status !== 'ok') return null;

  const district = `${countyRes.noticeCounty} County Conservation District`;
  if (!DistrictNameSchema.safeParse(district).success) return null;

  // Extract meeting date ("on the 26th day of February 2026" or "on February 26, 2026").
  const meetingDateMatch =
    /\b(?:on\s+(?:the\s+)?)?(\d{1,2}\s*(?:st|nd|rd|th)?\s+day\s+of\s+(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?)\.?,?\s+20\d{2})\b/iu.exec(
      collapsed,
    ) ??
    /\b(?:on\s+)?((?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?)\.?\s+\d{1,2}(?:st|nd|rd|th)?,?\s+20\d{2})\b/iu.exec(
      collapsed,
    );
  const meetingDate = meetingDateMatch?.[1] ? parseWrittenCalendarDate(meetingDateMatch[1]) : null;
  if (meetingDate === null) return null;
  const meetingYear = Number(meetingDate.slice(0, 4));

  const timeMatch = /\bat\s+(\d{1,2}:\d{2}\s*(?:o['’]clock\s*)?(?:a\.?m\.?|p\.?m\.?))/iu.exec(
    collapsed,
  );
  const meetingTime = timeMatch?.[1]
    ? words(timeMatch[1].replace(/o['’]clock\s*/iu, '')).toUpperCase()
    : null;

  const seatsMatch = /\bof\s+(one|two|three|four|five|[1-5])\s+supervisors?\b/iu.exec(collapsed);
  const rawSeatToken = seatsMatch?.[1]?.toLowerCase() ?? null;
  const seatsUp =
    rawSeatToken === null
      ? null
      : /^\d$/u.test(rawSeatToken)
        ? Number(rawSeatToken)
        : (WORD_SEAT_COUNTS[rawSeatToken] ?? null);

  const expiringNames = parseExpiringSupervisorNames(collapsed);
  const quoteParts = [
    `${district} annual meeting notice (${paperDate})`,
    `meeting ${meetingDate}${meetingTime ? ` ${meetingTime}` : ''}`,
    ...(seatsUp !== null ? [`${String(seatsUp)} supervisor${seatsUp === 1 ? '' : 's'}`] : []),
    ...(expiringNames.length > 0 ? [`expiring: ${expiringNames.join(', ')}`] : []),
    'K.S.A. 2-1907',
  ];
  const quote = quoteParts.join(' … ');
  if (looksPersonal(quote)) return null;

  return {
    district,
    noticeCounty: countyRes.noticeCounty,
    paperCounty: countyRes.paperCounty,
    crossCountyPaper: countyRes.crossCountyPaper,
    paperDate,
    meetingDate,
    meetingYear,
    meetingTime,
    seatsUp,
    expiringNames,
    sourceUrl: input.sourceUrl,
    quote,
  };
}

/**
 * Resolves a supervisor's three-year term end date from K.S.A. 2-1907 annual meeting notices.
 *
 * A supervisor named as expiring in a meeting notice of year `Y` who still stands on the KDA
 * state directory captured strictly AFTER that meeting (`reportCapturedAt > notice.meetingDate`)
 * holds a renewed three-year term ending 36 months from the meeting date (`Y + 3`).
 * Returns `null` when the state list is not newer than the meeting.
 */
export function resolveKsConservationTermEnd(input: {
  readonly district: string;
  readonly supervisorName: string;
  readonly reportCapturedAt: string;
  readonly notices: readonly KsConservationNotice[];
}): { readonly termEnd: string; readonly notice: KsConservationNotice } | null {
  const capturedDay = input.reportCapturedAt.slice(0, 10);
  const holder = holderName(input.supervisorName);
  const targetKey = holder ? nameKey(holder.first, holder.last) : null;
  if (!targetKey) return null;

  const targetDistrict = input.district.toLowerCase();
  const matching = input.notices
    .filter((notice) => {
      if (notice.district.toLowerCase() !== targetDistrict) return false;
      // Critical guard: only apply a Y+3 term end when the state list is newer than the meeting.
      if (capturedDay <= notice.meetingDate) return false;
      return notice.expiringNames.some((expName) => {
        const expHolder = holderName(expName);
        return expHolder !== null && nameKey(expHolder.first, expHolder.last) === targetKey;
      });
    })
    .sort((a, b) => (b.meetingDate > a.meetingDate ? 1 : b.meetingDate < a.meetingDate ? -1 : 0));

  const newest = matching[0];
  if (!newest) return null;
  const termEnd = addCalendarMonths(newest.meetingDate, 36);
  if (termEnd === null) return null;
  return { termEnd, notice: newest };
}
