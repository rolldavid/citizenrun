// Contact-free projection and bucket reader for the Kansas Department of
// Agriculture Watershed Districts Directory PDF (K.S.A. 24-1201 et seq.).
// Only the district number, district name, district kind, board size,
// director full name, and board role are kept; office secretaries, attorneys,
// maintenance staff, NRCS contacts, street addresses, cities, phones, and
// email addresses are stripped immediately in memory and never retained.
import { createHash } from 'node:crypto';
import { looksPersonal, nameKey } from '@citizenrun/shared';
import { getDocumentProxy } from 'unpdf';
import { z } from 'zod';
import { bucketKeys } from '../../lib/bucket.ts';
import type { RunContext } from '../../lib/runner.ts';
import { readOwnerSavesIndex } from '../../owner-saves/index-file.ts';
import { saveIdOf } from '../../owner-saves/match.ts';
import { hasUnsafeComma, holderName, words } from './types.ts';
import { pdfItems } from './va.ts';
import type { PdfItem } from './va.ts';

export const SOURCE_IDS = ['ks-watershed-boards'] as const;

export const KS_WATERSHED_DIRECTORY_URL =
  'https://www.agriculture.ks.gov/divisions-programs/division-of-conservation/watershed-districts';
export const KS_WATERSHED_OWNER_SAVE_ID = 'ks-watershed-directory';

export const ksWatershed = {
  key: SOURCE_IDS[0],
  itemId: KS_WATERSHED_OWNER_SAVE_ID,
  folder: 'ks-watershed',
  url: KS_WATERSHED_DIRECTORY_URL,
  title: 'Kansas Department of Agriculture Watershed Districts Directory',
  statute: 'K.S.A. 24-1207, 24-1210',
} as const;

export const KS_WATERSHED_ROLES = [
  'PRESIDENT',
  'CHAIRMAN',
  'VICE PRESIDENT',
  'SECRETARY',
  'TREASURER',
  'SECRETARY/TREASURER',
  'DIRECTOR',
] as const;

export type KsWatershedRole = (typeof KS_WATERSHED_ROLES)[number];

const ROLE_ORDER: Readonly<Record<KsWatershedRole, number>> = {
  PRESIDENT: 0,
  CHAIRMAN: 1,
  'VICE PRESIDENT': 2,
  SECRETARY: 3,
  TREASURER: 4,
  'SECRETARY/TREASURER': 5,
  DIRECTOR: 6,
};

const sha = (bytes: Uint8Array | string) => createHash('sha256').update(bytes).digest('hex');
const filename = (stamp: string) => `ks-watershed-${stamp.slice(0, 10)}.json`;

export const ksWatershedPdfLimit = 15_000_000;
export const ksWatershedLimit = 512_000;
const MAX_DIRECTORS_PER_DISTRICT = 33;
const MAX_DISTRICTS = 120;

const CONTACT_RE =
  /[\w.+-]+@[\w-]+\.[\w.-]*\w|\(?[2-9]\d{2}\)?[\s.-/]{1,2}\d{3}[\s.-]\d{4}|\bP\.?\s*O\.?\s*Box\s+\w+/iu;

export const KsWatershedRoleSchema = z.enum(KS_WATERSHED_ROLES);

export const KsWatershedMemberSchema = z.tuple([z.string().min(1).max(120), KsWatershedRoleSchema]);
export type KsWatershedMember = z.infer<typeof KsWatershedMemberSchema>;

export const KsWatershedDistrictSchema = z.strictObject({
  number: z.number().int().min(1).max(999),
  name: z.string().min(3).max(120),
  kind: z.enum(['watershed', 'drainage']),
  board_size: z.number().int().min(1).max(MAX_DIRECTORS_PER_DISTRICT),
  members: z.array(KsWatershedMemberSchema).min(1).max(MAX_DIRECTORS_PER_DISTRICT),
});
export type KsWatershedDistrict = z.infer<typeof KsWatershedDistrictSchema>;

const ProjectedSchema = z.strictObject({
  version: z.literal(1),
  source_url: z.literal(KS_WATERSHED_DIRECTORY_URL),
  source_sha256: z.string().regex(/^[a-f0-9]{64}$/u),
  edition_date: z.iso.date().nullable(),
  captured_at: z.iso.datetime(),
  districts: z.array(KsWatershedDistrictSchema).min(1).max(MAX_DISTRICTS),
});
export type KsWatershedReport = z.infer<typeof ProjectedSchema>;

export type KsWatershedBand = {
  readonly number: number;
  readonly name: string;
  readonly presidentLines: readonly string[];
  readonly secondaryLines: readonly string[];
  readonly otherLines: readonly string[];
};

export type KsWatershedExtract = {
  readonly editionDate: string | null;
  readonly bands: readonly KsWatershedBand[];
};

export type KsWatershedBandReader = (bytes: Buffer) => Promise<KsWatershedExtract>;

const SAME_LINE_TOLERANCE = 3;
const CONSTRUCT_PATH_OP = 91;
const FULL_ROW_MIN_WIDTH = 1400;
const OTHER_SPLIT_X = 1500;

const STAFF_OR_EXTERNAL_RE =
  /\b(?:office\s+secre\w*|office\s+manager|attorney|maintenance|nrcs|cccd|watershed\s+services|ag\.?\s*engineering|assistant\s+manager|district\s+manager|manager|engineer|inspector|coordinator|contractor|recording\s+secretary|acting\s+secretary|clerk|staff)\b/iu;

const NON_INCUMBENT_NAME_RE =
  /\b(?:vacan\w*|unlisted|none|n\/a|tbd|pending|open|unknown|watershed|district|county|office|board|primary|secondary|cell|home|fax|email|phone|president|secretary|treasurer|director|chairman|attorney|maintenance|contracting|manager|nrcs|services|engineering)\b/iu;

const EDITION_DATE_RE = /\b(0?[1-9]|1[0-2])\/(0?[1-9]|[12]\d|3[01])\/(20\d{2})\b/u;
const EMAIL_TOKEN_RE = /\S+@\S+/gu;
const PHONE_FRAGMENT_RE =
  /(?:\((?:primary|secondary|cell|home|office|work|fax)\)\s*)?\(?[2-9]\d{2}\)?[\s.-/]{1,2}\d{3}[\s.-]\d{4}/giu;
const NICKNAME_RE = /\s*\([A-Za-z][A-Za-z.' -]{0,20}\)\s*/gu;
const GENERATION_SUFFIX_RE = /^(?:Jr\.?|Sr\.?|II|III|IV|V)$/iu;

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function parseUsSlashDate(raw: string): string | null {
  const m = EDITION_DATE_RE.exec(raw);
  if (!m) return null;
  const month = (m[1] ?? '').padStart(2, '0');
  const day = (m[2] ?? '').padStart(2, '0');
  const year = m[3] ?? '';
  const iso = `${year}-${month}-${day}`;
  return Number.isNaN(Date.parse(`${iso}T00:00:00Z`)) ? null : iso;
}

function stripInlineContacts(raw: string): string {
  return words(raw.replace(EMAIL_TOKEN_RE, ' ').replace(PHONE_FRAGMENT_RE, ' '));
}

function cleanPersonName(raw: string): string | null {
  const withoutContacts = stripInlineContacts(raw)
    .replace(NICKNAME_RE, ' ')
    .replace(/[’‘]/gu, "'")
    .replace(/\s+/gu, ' ')
    .replace(/^[,;.\s-]+|[,;\s-]+$/gu, '')
    .trim();
  if (
    withoutContacts === '' ||
    /\d|@/u.test(withoutContacts) ||
    CONTACT_RE.test(withoutContacts) ||
    looksPersonal(withoutContacts) ||
    NON_INCUMBENT_NAME_RE.test(withoutContacts)
  ) {
    return null;
  }
  const parsed = holderName(withoutContacts);
  if (
    !parsed ||
    !parsed.first ||
    !parsed.last ||
    parsed.full !== withoutContacts ||
    hasUnsafeComma(withoutContacts, parsed) ||
    !nameKey(parsed.first, parsed.last)
  ) {
    return null;
  }
  return parsed.full;
}

function classifyBoardRole(raw: string): KsWatershedRole | null {
  const t = words(raw).toLowerCase();
  if (t === '') return null;
  if (STAFF_OR_EXTERNAL_RE.test(t)) return null;
  if (/\bvice[\s-]*pres(?:ident|\.?)\b/u.test(t)) return 'VICE PRESIDENT';
  if (
    /\b(?:sec(?:retary|\.?)\s*[/,&-]\s*treas(?:urer|\.?)|treas(?:urer|\.?)\s*[/,&-]\s*sec(?:retary|\.?))\b/u.test(
      t,
    )
  ) {
    return 'SECRETARY/TREASURER';
  }
  if (/\bsec(?:retary|\.?)\b/u.test(t) && /\btreas(?:urer|\.?)\b/u.test(t)) {
    return 'SECRETARY/TREASURER';
  }
  if (/\bpres(?:ident|\.?)\b/u.test(t)) return 'PRESIDENT';
  if (/\bchair(?:man|person)?\b/u.test(t)) return 'CHAIRMAN';
  if (/\bsec(?:retary|\.?)\b/u.test(t)) return 'SECRETARY';
  if (/\btreas(?:urer|\.?)\b/u.test(t)) return 'TREASURER';
  if (/\b(?:board\s+member|director)\b/u.test(t)) return 'DIRECTOR';
  return null;
}

function isContactOrBlankLine(raw: string): boolean {
  const cleaned = words(raw);
  if (cleaned === '') return true;
  if (
    /^(?:\((?:primary|secondary|cell|home|office|work|fax)\)|P\.?\s*O\.?\s*Box|\d)/iu.test(cleaned)
  ) {
    return true;
  }
  if (/,\s*KS\b/iu.test(cleaned) && /\b\d{5}\b/u.test(cleaned)) return true;
  return false;
}

/**
 * Parses the first non-contact entry from the `PRESIDENT` column of one district row.
 * Returns null for VACANT, Unlisted, or non-person entries; drops cities and contracting tags.
 */
function parsePresidentEntry(
  lines: readonly string[],
): { readonly name: string; readonly role: KsWatershedRole } | null {
  const first = lines.find((line) => !isContactOrBlankLine(line));
  if (!first) return null;
  if (/\b(?:vacan\w*|unlisted|n\/a)\b/iu.test(first)) return null;

  const cleaned = stripInlineContacts(first);
  const parts = cleaned
    .split(',')
    .map((p) => words(p))
    .filter((p) => p !== '');
  if (parts.length === 0) return null;

  const trailingText = parts.slice(1).join(', ');
  let role: KsWatershedRole = 'PRESIDENT';
  if (/\bvice[\s-]*pres/iu.test(trailingText)) {
    role = 'VICE PRESIDENT';
  } else if (/\bchair/iu.test(trailingText)) {
    role = 'CHAIRMAN';
  }

  // Strip inline un-comma'd `Pres/Contracting Officer` or `Pres/Contracting` suffixes.
  let rawName = (parts[0] ?? '')
    .replace(
      /\s+(?:Pres(?:ident|\.)?(?:\/Contracting(?:\s+Officer)?)?|Vice[\s-]*Pres(?:ident|\.)?)$/iu,
      '',
    )
    .trim();
  if (parts.length >= 2 && GENERATION_SUFFIX_RE.test(parts[1] ?? '')) {
    rawName = `${rawName} ${parts[1] ?? ''}`;
  }
  const name = cleanPersonName(rawName);
  return name ? { name, role } : null;
}

/**
 * Parses the `SECONDARY CONTACT` column ONLY when the entry names a genuine elected board
 * officer (President, Vice President, Secretary, Treasurer, Secretary/Treasurer). Rejects
 * Office Secretary, Attorney, Attorney/Secretary, Maintenance, NRCS, Managers, and plain
 * Contracting Officers without a board office title.
 */
function parseSecondaryEntry(
  lines: readonly string[],
): { readonly name: string; readonly role: KsWatershedRole } | null {
  const first = lines[0] ? words(lines[0]) : '';
  if (
    first === '' ||
    isContactOrBlankLine(first) ||
    /\b(?:vacan\w*|unlisted|n\/a)\b/iu.test(first)
  ) {
    return null;
  }
  // Sometimes a role wraps onto line 1 (e.g., `Name, Contracting Officer, Secretary,` / `Treasurer`).
  let combined = first;
  const second = lines[1] ? words(lines[1]) : '';
  if (
    second !== '' &&
    !isContactOrBlankLine(second) &&
    !CONTACT_RE.test(second) &&
    /^(?:Treasurer|Secretary|Vice\s+Pres\w*|President|CD|NRCS)$/iu.test(second)
  ) {
    combined = `${combined} ${second}`;
  }

  if (STAFF_OR_EXTERNAL_RE.test(combined)) return null;

  const withoutContacts = stripInlineContacts(combined);
  const parts = withoutContacts
    .split(',')
    .map((p) => words(p))
    .filter((p) => p !== '');
  if (parts.length < 2) return null;

  const rest = parts.slice(1).join(', ');
  const role = classifyBoardRole(rest);
  if (role === null) return null;

  let rawName = parts[0] ?? '';
  if (parts.length >= 3 && GENERATION_SUFFIX_RE.test(parts[1] ?? '')) {
    rawName = `${rawName} ${parts[1] ?? ''}`;
  }
  const name = cleanPersonName(rawName);
  return name ? { name, role } : null;
}

/**
 * Parses one logical entry from the `OTHER OFFICERS/BOARD MEMBERS` column.
 * Strips city names, inline emails, and phones; skips staff/maintenance/attorney/NRCS/vacant lines.
 */
function parseOtherEntry(
  rawLine: string,
): { readonly name: string; readonly role: KsWatershedRole } | null {
  const line = words(rawLine);
  if (line === '' || isContactOrBlankLine(line)) return null;
  if (/\b(?:vacan\w*|unlisted|n\/a)\b/iu.test(line)) return null;
  if (STAFF_OR_EXTERNAL_RE.test(line)) return null;
  // Contracting Officer alone (without President/VP/Secretary/Treasurer) is staff.
  if (/\bcontracting\s+officer\b/iu.test(line) && classifyBoardRole(line) === null) return null;

  const withoutContacts = stripInlineContacts(line);
  if (withoutContacts === '') return null;

  const parts = withoutContacts
    .split(',')
    .map((p) => words(p))
    .filter((p) => p !== '');
  if (parts.length === 0) return null;

  let rawName = parts[0] ?? '';
  let tailStart = 1;
  if (parts.length >= 2 && GENERATION_SUFFIX_RE.test(parts[1] ?? '')) {
    rawName = `${rawName} ${parts[1] ?? ''}`;
    tailStart = 2;
  }

  const tail = parts.slice(tailStart).join(', ');
  let role: KsWatershedRole = classifyBoardRole(tail) ?? 'DIRECTOR';

  // Handle entries without a comma before the role (e.g. `Name, City Vice President`).
  if (role === 'DIRECTOR' && tail !== '') {
    const inlineRole = classifyBoardRole(tail);
    if (inlineRole !== null) role = inlineRole;
  }

  // Handle single-part `Name` with no city/role (or trailing `–` staff markers already filtered above).
  rawName = rawName.replace(/\s*[–—-]\s*$/u, '').trim();
  const name = cleanPersonName(rawName);
  return name ? { name, role } : null;
}

function groupColumnLines(items: readonly PdfItem[]): string[] {
  const lines: { y: number; items: PdfItem[] }[] = [];
  for (const item of [...items].sort((a, b) => b.y - a.y || a.x - b.x)) {
    const group = lines.find((l) => Math.abs(l.y - item.y) <= SAME_LINE_TOLERANCE);
    if (group) group.items.push(item);
    else lines.push({ y: item.y, items: [item] });
  }
  return lines
    .map((line) =>
      words(
        line.items
          .sort((a, b) => a.x - b.x)
          .map((item) => item.str)
          .join(' '),
      ),
    )
    .filter((text) => text !== '');
}

/**
 * Groups items in the `OTHER OFFICERS/BOARD MEMBERS` column (`x >= 1245`), handling wide
 * right-margin splits (where a second person's first name starts at `x >= 1500` on the same
 * baseline and wraps onto the start of the following line).
 */
export function groupOtherColumnEntries(items: readonly PdfItem[]): string[] {
  const rows: { y: number; items: PdfItem[] }[] = [];
  for (const item of [...items].sort((a, b) => b.y - a.y || a.x - b.x)) {
    const group = rows.find((r) => Math.abs(r.y - item.y) <= SAME_LINE_TOLERANCE);
    if (group) group.items.push(item);
    else rows.push({ y: item.y, items: [item] });
  }

  const out: string[] = [];
  let carryPrefix: string | null = null;

  for (const row of rows) {
    const sorted = [...row.items].sort((a, b) => a.x - b.x);
    const leftText = words(
      sorted
        .filter((it) => it.x < OTHER_SPLIT_X)
        .map((it) => it.str)
        .join(' '),
    );
    const rightText = words(
      sorted
        .filter((it) => it.x >= OTHER_SPLIT_X)
        .map((it) => it.str)
        .join(' '),
    );

    if (leftText !== '') {
      if (carryPrefix !== null) {
        out.push(words(`${carryPrefix} ${leftText}`));
        carryPrefix = null;
      } else {
        out.push(leftText);
      }
    }

    if (rightText !== '') {
      const tokens = rightText.split(/\s+/u).filter(Boolean);
      if (tokens.length === 1 && /^[A-Z][A-Za-z'.-]+$/u.test(tokens[0] ?? '')) {
        carryPrefix = rightText;
      } else {
        if (carryPrefix !== null) {
          out.push(carryPrefix);
          carryPrefix = null;
        }
        out.push(rightText);
      }
    }
  }
  if (carryPrefix !== null) out.push(carryPrefix);
  return out;
}

/**
 * Extracts table row bands from the Kansas Watershed District Directory PDF using the
 * full-width alternating row rectangles in the PDF operator stream (`constructPath`).
 */
export async function extractKsWatershedBands(bytes: Buffer): Promise<KsWatershedExtract> {
  const pages = await pdfItems(bytes);
  const doc = await getDocumentProxy(new Uint8Array(bytes));
  const bands: KsWatershedBand[] = [];
  let editionDate: string | null = null;

  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const ops = await page.getOperatorList();
    const yCuts = new Set<number>();

    for (let i = 0; i < ops.fnArray.length; i++) {
      if (ops.fnArray[i] !== CONSTRUCT_PATH_OP) continue;
      const args = ops.argsArray[i] as [number, Float32Array[]?] | undefined;
      const arr = args?.[1]?.[0];
      if (!arr || arr.length < 12) continue;
      if (arr[0] === 0 && arr[3] === 1 && arr[6] === 1 && arr[9] === 1) {
        const xs = [arr[1] ?? 0, arr[4] ?? 0, arr[7] ?? 0, arr[10] ?? 0];
        const ys = [arr[2] ?? 0, arr[5] ?? 0, arr[8] ?? 0, arr[11] ?? 0];
        if (Math.max(...xs) - Math.min(...xs) > FULL_ROW_MIN_WIDTH) {
          yCuts.add(Math.round(Math.min(...ys)));
          yCuts.add(Math.round(Math.max(...ys)));
        }
      }
    }

    const items = pages[p - 1] ?? [];
    for (const item of items) {
      if (item.x < 250 && EDITION_DATE_RE.test(item.str)) {
        const parsed = parseUsSlashDate(item.str);
        if (parsed !== null) editionDate = parsed;
      }
    }

    const headerItem = items.find((it) => it.str.trim() === 'WATERSHED' && it.x < 200);
    const topCap = headerItem ? Math.round(headerItem.y) - 5 : 1260;
    const botCap = 50;
    yCuts.add(topCap);
    yCuts.add(botCap);

    const merged: number[] = [];
    for (const y of [...yCuts].sort((a, b) => b - a)) {
      if (y > topCap + 2) continue;
      if (merged.length === 0 || (merged[merged.length - 1] ?? 0) - y > SAME_LINE_TOLERANCE) {
        merged.push(y);
      }
    }

    for (let b = 0; b + 1 < merged.length; b++) {
      const top = merged[b] ?? 0;
      const bot = merged[b + 1] ?? 0;
      const inBand = items.filter((it) => it.y < top && it.y >= bot);
      const numItem = inBand.find(
        (it) => it.x >= 305 && it.x < 360 && /^\d{1,3}$/u.test(it.str.trim()),
      );
      if (!numItem) continue;
      const number = Number(numItem.str.trim());
      const name = words(
        inBand
          .filter((it) => it.x >= 100 && it.x < 305)
          .sort((a, b) => b.y - a.y || a.x - b.x)
          .map((it) => it.str)
          .join(' '),
      );
      if (name === '' || !Number.isInteger(number) || number < 1) continue;

      const presidentLines = groupColumnLines(inBand.filter((it) => it.x >= 530 && it.x < 735));
      const secondaryLines = groupColumnLines(inBand.filter((it) => it.x >= 735 && it.x < 980));
      const otherLines = groupOtherColumnEntries(inBand.filter((it) => it.x >= 1245));
      bands.push({ number, name, presidentLines, secondaryLines, otherLines });
    }
  }

  return { editionDate, bands };
}

function normalizeDistrictName(raw: string): string {
  return words(raw)
    .replace(/\bJt\.?\s+Dist\.?$/iu, 'Joint District')
    .replace(/\bDist\.?$/iu, 'District')
    .replace(/\bWatershed\s+Watershed\b/iu, 'Watershed');
}

function classifyDistrictKind(name: string): 'watershed' | 'drainage' {
  return /\bdrainage\b/iu.test(name) && !/\bwatershed\b/iu.test(name) ? 'drainage' : 'watershed';
}

/**
 * Parses extracted watershed directory table bands into canonical contact-free
 * district rosters with board sizes, deduplicating each board by canonical
 * `(kind, number)` key and each member by normalized person key.
 */
export function parseKsWatershedBands(bands: readonly KsWatershedBand[]): KsWatershedDistrict[] {
  const byKey = new Map<
    string,
    {
      number: number;
      name: string;
      kind: 'watershed' | 'drainage';
      members: Map<string, { name: string; role: KsWatershedRole }>;
    }
  >();

  for (const band of bands) {
    const cleanName = normalizeDistrictName(band.name);
    if (cleanName === '' || looksPersonal(cleanName) || CONTACT_RE.test(cleanName)) continue;
    const kind = classifyDistrictKind(cleanName);
    const canonicalKey = `${kind}:${String(band.number)}`;

    const bucket = byKey.get(canonicalKey) ?? {
      number: band.number,
      name: cleanName,
      kind,
      members: new Map<string, { name: string; role: KsWatershedRole }>(),
    };

    const addMember = (entry: { readonly name: string; readonly role: KsWatershedRole } | null) => {
      if (!entry) return;
      const holder = holderName(entry.name);
      const key = holder ? nameKey(holder.first, holder.last) : null;
      if (!key) return;
      const existing = bucket.members.get(key);
      if (!existing || ROLE_ORDER[entry.role] < ROLE_ORDER[existing.role]) {
        bucket.members.set(key, { name: entry.name, role: entry.role });
      }
    };

    addMember(parsePresidentEntry(band.presidentLines));
    addMember(parseSecondaryEntry(band.secondaryLines));
    for (const line of band.otherLines) {
      addMember(parseOtherEntry(line));
    }

    byKey.set(canonicalKey, bucket);
  }

  const out: KsWatershedDistrict[] = [];
  for (const entry of [...byKey.values()].sort(
    (a, b) => a.kind.localeCompare(b.kind) || a.number - b.number || byteOrder(a.name, b.name),
  )) {
    const sortedMembers: KsWatershedMember[] = [...entry.members.values()]
      .sort((a, b) => ROLE_ORDER[a.role] - ROLE_ORDER[b.role] || byteOrder(a.name, b.name))
      .map((m): KsWatershedMember => [m.name, m.role]);
    if (sortedMembers.length === 0 || sortedMembers.length > MAX_DIRECTORS_PER_DISTRICT) continue;
    out.push({
      number: entry.number,
      name: entry.name,
      kind: entry.kind,
      board_size: sortedMembers.length,
      members: sortedMembers,
    });
  }
  return out;
}

/**
 * Checks whether a capture timestamp is valid and within one annual directory
 * cycle (366 days) on or before `now` and `today`.
 */
export function currentKsWatershed(capturedAt: string, today: string, now: Date): boolean {
  const stamp = Date.parse(capturedAt);
  if (Number.isNaN(stamp)) return false;
  return (
    capturedAt.slice(0, 10) <= today &&
    stamp <= now.getTime() &&
    now.getTime() - stamp <= 366 * 86_400_000
  );
}

function validDistricts(districts: readonly KsWatershedDistrict[]): boolean {
  const seenKeys = new Set<string>();
  for (const district of districts) {
    const key = `${district.kind}:${String(district.number)}`;
    if (seenKeys.has(key)) return false;
    seenKeys.add(key);
    if (looksPersonal(district.name) || CONTACT_RE.test(district.name)) return false;
    if (district.board_size !== district.members.length) return false;
    const seenMembers = new Set<string>();
    for (const [full, role] of district.members) {
      if (
        looksPersonal(full) ||
        CONTACT_RE.test(full) ||
        looksPersonal(role) ||
        cleanPersonName(full) !== full
      ) {
        return false;
      }
      const holder = holderName(full);
      const mKey = holder ? nameKey(holder.first, holder.last) : null;
      if (!mKey || seenMembers.has(mKey)) return false;
      seenMembers.add(mKey);
    }
  }
  return seenKeys.size > 0 && seenKeys.size <= MAX_DISTRICTS;
}

/**
 * Projects a hand-saved KDA Watershed Districts Directory PDF into a
 * contact-free canonical JSON payload. Returns `null` when the PDF exceeds
 * limits, has an invalid timestamp, or yields no valid board records.
 */
export async function projectKsWatershed(
  bytes: Buffer,
  captured: Date,
  now: Date,
  deps: { readonly bandReader?: KsWatershedBandReader } = {},
): Promise<{
  readonly body: Buffer;
  readonly name: string;
  readonly districts: number;
  readonly members: number;
  readonly editionDate: string | null;
} | null> {
  if (bytes.length === 0 || bytes.length > ksWatershedPdfLimit) return null;
  const stamp = captured.toISOString();
  if (!currentKsWatershed(stamp, now.toISOString().slice(0, 10), now)) return null;

  let extracted: KsWatershedExtract;
  try {
    extracted = await (deps.bandReader ?? extractKsWatershedBands)(bytes);
  } catch {
    return null;
  }
  const districts = parseKsWatershedBands(extracted.bands);
  if (districts.length === 0 || !validDistricts(districts)) return null;

  const data = ProjectedSchema.safeParse({
    version: 1,
    source_url: ksWatershed.url,
    source_sha256: sha(bytes),
    edition_date: extracted.editionDate,
    captured_at: stamp,
    districts,
  });
  if (!data.success) return null;

  const body = Buffer.from(JSON.stringify(data.data));
  const name = filename(stamp);
  if (body.length > ksWatershedLimit || !parseKsWatershed(body, name)) return null;
  const members = districts.reduce((sum, d) => sum + d.members.length, 0);
  return { body, name, districts: districts.length, members, editionDate: extracted.editionDate };
}

/**
 * Validates canonical JSON bytes before storage and after reading from the
 * private owner-saves bucket. Rejects altered keys, extra fields, or contact data.
 */
export function parseKsWatershed(bytes: Uint8Array, name: string): KsWatershedReport | null {
  if (bytes.length > ksWatershedLimit) return null;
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
    !validDistricts(parsed.data.districts) ||
    !Buffer.from(bytes).equals(Buffer.from(JSON.stringify(parsed.data)))
  ) {
    return null;
  }
  return parsed.data;
}

/**
 * Reads the newest verified Kansas watershed directory projection from the
 * owner-saves bucket. Never fetches the host-blocked PDF over the network.
 */
export async function savedKsWatershed(ctx: RunContext): Promise<KsWatershedReport | null> {
  const index = await readOwnerSavesIndex(ctx);
  if (!index || Date.parse(index.generated_at) > ctx.now.getTime()) return null;
  const saves = index.saves
    .filter((s) => s.item_id === ksWatershed.itemId && s.folder === ksWatershed.folder)
    .sort((a, b) => Date.parse(b.saved_at) - Date.parse(a.saved_at));
  const first = saves[0];
  if (
    !first ||
    first.saved_at === saves[1]?.saved_at ||
    first.via !== 'folder' ||
    first.content_type !== 'application/json' ||
    first.bytes > ksWatershedLimit ||
    first.save_id !== saveIdOf(first.sha256) ||
    Date.parse(first.saved_at) > Date.parse(index.generated_at) ||
    !currentKsWatershed(first.saved_at, ctx.today, ctx.now)
  ) {
    return null;
  }
  const key = bucketKeys.ownerSave(ksWatershed.folder, first.save_id, 'json');
  if ((await ctx.bucket.head(key))?.size !== first.bytes) return null;
  const bytes = await ctx.bucket.getBytes(key);
  if (!bytes || bytes.length !== first.bytes || sha(bytes) !== first.sha256) return null;
  const report = parseKsWatershed(bytes, first.name);
  if (
    !report ||
    Date.parse(report.captured_at) > Date.parse(first.saved_at) ||
    !currentKsWatershed(report.captured_at, ctx.today, ctx.now)
  ) {
    return null;
  }
  return report;
}
