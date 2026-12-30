// Alaska Municipal League (AML) city and borough official profile sheets
// (`https://www.akml.org/wp-json/wp/v2/media`), naming Mayor, Vice Mayor, City Council / Borough
// Assembly members, election month, board size (including explicit vacant seats), and regular
// meeting day across Alaska municipalities.
//
// Keeps the edition publication date as `asOf` so newer state DCRA rows always take precedence.
// Handles the two-column PDF layout (where a `Facilities` / `Utilities` column sits beside council
// names), strips all phone/email/address lines, and streams every PDF strictly in memory.
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { cleanHolder, isPdfBytes, pdfPageLines, streamTransient } from './batch23-shared.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  officialUrl,
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, DirectoryUnitKind } from './types.ts';

export const SOURCE_IDS = ['ak-aml-city-sheets'] as const;

export const AK_AML_MEDIA_API_BASE = 'https://www.akml.org/wp-json/wp/v2/media';

export const AK_AML_CITY_SHEETS: DirectorySource = {
  key: 'ak-aml-city-sheets',
  state: 'AK',
  name: 'Alaska Municipal League Municipal Profile Sheets',
  publisher: 'Alaska Municipal League (AML)',
  url: 'https://www.akml.org/wp-json/wp/v2/media?mime_type=application/pdf',
  hosts: ['www.akml.org'],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-30',
  },
  fields: [
    'officeTitle',
    'bodyName',
    'holder',
    'role',
    'bodySize',
    'meetingSchedule',
    'electionMonth',
    'asOf',
    'selection',
  ],
  notes:
    'Discovers annual municipal profile PDFs from the Alaska Municipal League WordPress media list and extracts Mayor, Vice Mayor, City Council / Borough Assembly members, regular meeting day, and board size with edition date.',
};

const MAX_API_BYTES = 1_500_000;
const MAX_PDF_BYTES = 4_000_000;
const IsoDateSchema = z.iso.date();

const MediaItemSchema = z.object({
  source_url: z.string().min(1),
  date: z.string().min(10),
});

const MediaListSchema = z.array(MediaItemSchema);

/** Canonical municipality name overrides where the AML PDF filename slug differs from Census naming. */
const SLUG_TO_UNIT: Readonly<
  Record<string, { readonly name: string; readonly kind: DirectoryUnitKind }>
> = {
  'saint-george': { name: 'St. George', kind: 'city' },
  'st-george': { name: 'St. George', kind: 'city' },
  'saint-marys': { name: 'Saint Marys', kind: 'city' },
  'st-marys': { name: 'Saint Marys', kind: 'city' },
  'saint-michael': { name: 'Saint Michael', kind: 'city' },
  'saint-paul': { name: 'Saint Paul', kind: 'city' },
  'fort-yukon': { name: 'Fort Yukon', kind: 'city' },
  'anaktuvuk-pass': { name: 'Anaktuvuk Pass', kind: 'city' },
  'brevig-mission': { name: 'Brevig Mission', kind: 'city' },
  'clarks-point': { name: 'Clarks Point', kind: 'city' },
  'cold-bay': { name: 'Cold Bay', kind: 'city' },
  'edna-bay': { name: 'Edna Bay', kind: 'city' },
  'goodnews-bay': { name: 'Goodnews Bay', kind: 'city' },
  'hooper-bay': { name: 'Hooper Bay', kind: 'city' },
  'king-cove': { name: 'King Cove', kind: 'city' },
  'mountain-village': { name: 'Mountain Village', kind: 'city' },
  'new-stuyahok': { name: 'New Stuyahok', kind: 'city' },
  'nunam-iqua': { name: 'Nunam Iqua', kind: 'city' },
  'old-harbor': { name: 'Old Harbor', kind: 'city' },
  'pilot-point': { name: 'Pilot Point', kind: 'city' },
  'pilot-station': { name: 'Pilot Station', kind: 'city' },
  'point-hope': { name: 'Point Hope', kind: 'city' },
  'port-heiden': { name: 'Port Heiden', kind: 'city' },
  'port-lions': { name: 'Port Lions', kind: 'city' },
  'sand-point': { name: 'Sand Point', kind: 'city' },
  'scammon-bay': { name: 'Scammon Bay', kind: 'city' },
  'whale-pass': { name: 'Whale Pass', kind: 'city' },
};

const NON_MUNICIPAL_PDF_RE =
  /(?:job-manager-uploads|job[-_]?description|announcement|assessment|framework|draft|agenda|minutes|handbook|report|directory[-_]?full|budget|resolution|bylaws|press[-_]?release|flyer|brochure|conference|summit|webinar|training|newsletter|survey|scholarship|grant|application|form)/iu;

const FACILITY_OR_NOISE_RE =
  /\b(?:facilities|utilities|water\s+system|sewer|landfill|airport|airstrip|harbor|boat\s+harbor|clinic|health\s+aide|fire\s+dept|fire\s+station|police|power\s+plant|electric|dock|road|library|school|post\s+office|washeteria|bulk\s+fuel|tank\s+farm|generator|community\s+hall|recreation|sales\s+tax|property\s+tax|bed\s+tax|incorporation|population|class\s+city|borough\s+class|zip\s+code|fax|phone|email|website|p\.?\s*o\.?\s*box|mailing\s+address|street\s+address|office\s+hours|city\s+clerk|city\s+administrator|city\s+manager|finance\s+director|treasurer|public\s+works|harbormaster|police\s+chief|fire\s+chief|tribal\s+council)\b/iu;

const MONTHS: Readonly<Record<string, number>> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

export type AkAmlSheetTarget = {
  readonly slug: string;
  readonly unitName: string;
  readonly unitKind: DirectoryUnitKind;
  readonly pdfUrl: string;
  readonly editionDate: string;
};

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function titleCaseSlug(slug: string): string {
  return slug
    .split('-')
    .filter((w) => w !== '')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join(' ');
}

/** Builds the AML WordPress media REST API URL for one page of annual profile PDFs. */
export function buildAkAmlMediaUrl(page: number, year: number): string {
  return `${AK_AML_MEDIA_API_BASE}?per_page=100&page=${String(page)}&after=${String(year)}-01-01T00:00:00&before=${String(year)}-02-28T23:59:59&mime_type=application/pdf&_fields=source_url,date`;
}

/** Filters WordPress media API JSON items down to Alaska municipal profile sheet PDFs. */
export function parseAkAmlMediaIndexJson(jsonText: string): readonly AkAmlSheetTarget[] {
  let raw: unknown;
  try {
    raw = JSON.parse(jsonText);
  } catch {
    return [];
  }
  const parsed = MediaListSchema.safeParse(raw);
  if (!parsed.success) return [];

  const targets: AkAmlSheetTarget[] = [];
  const seen = new Set<string>();

  for (const item of parsed.data) {
    const safeUrl = officialUrl(item.source_url);
    if (safeUrl === null) continue;
    if (NON_MUNICIPAL_PDF_RE.test(safeUrl)) continue;

    const pathname = new URL(safeUrl).pathname;
    const match = /\/wp-content\/uploads\/20\d{2}\/\d{2}\/([a-z0-9-]+)\.pdf$/iu.exec(pathname);
    if (!match?.[1]) continue;
    const slug = match[1].toLowerCase().replace(/-\d+$/u, '');
    if (slug.length < 3 || /^\d+$/u.test(slug) || seen.has(slug)) continue;

    const editionDate = item.date.slice(0, 10);
    if (!IsoDateSchema.safeParse(editionDate).success) continue;

    const override = SLUG_TO_UNIT[slug];
    const isBorough = /\bborough\b/iu.test(slug);
    const unitKind: DirectoryUnitKind = override?.kind ?? (isBorough ? 'borough' : 'city');
    const unitName = override?.name ?? titleCaseSlug(slug);

    seen.add(slug);
    targets.push({ slug, unitName, unitKind, pdfUrl: safeUrl, editionDate });
  }

  targets.sort((a, b) => byteOrder(a.slug, b.slug));
  return targets;
}

function parseMonth(text: string): number | null {
  const m =
    /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b/iu.exec(
      text,
    );
  if (!m?.[1]) return null;
  return MONTHS[m[1].toLowerCase()] ?? null;
}

function extractMeetingSchedule(line: string): string | null {
  const m =
    /\b(?:regular\s+meetings?|council\s+meetings?|assembly\s+meetings?|meets(?:\s+regularly)?)\s*[:–—-]\s*(.+)$/iu.exec(
      line,
    );
  if (!m?.[1]) return null;
  const cleaned = words(
    m[1].split(/\s{3,}|\t|\|/u)[0]?.replace(/\b(?:phone|fax|email|tel\.?)\b.*$/iu, '') ?? '',
  );
  if (cleaned.length < 4 || cleaned.length > 120) return null;
  if (/@|\b\d{3}[-.\s]\d{3}[-.\s]\d{4}\b/u.test(cleaned)) return null;
  return cleaned;
}

function leftColumnText(rawLine: string): string {
  // AML profile sheets are two-column PDFs where `Facilities` / `Utilities` sit in the right column.
  // Split at wide column gaps (`3+ spaces`, tab, or pipe) and take the left-hand officials column
  // unless the left column is empty.
  const parts = rawLine
    .split(/\t|\s{3,}/u)
    .map((p) => words(p))
    .filter((p) => p !== '');
  if (parts.length === 0) return '';
  if (parts.length === 1) return parts[0] ?? '';
  // If the first part is a facility item and a later part is a labelled official, prefer the official.
  const officialPart = parts.find((p) =>
    /^(?:mayor|vice[\s-]*mayor|council|assembly|seat\s+[a-z0-9]+)/iu.test(p),
  );
  return officialPart ?? parts[0] ?? '';
}

function isExplicitVacant(text: string): boolean {
  return /^(?:seat\s+[a-z0-9]+\s*[:-]?\s*)?(?:vacant|open\s+seat|unfilled|tbd)$/iu.test(
    words(text),
  );
}

function cleanAkOfficialName(raw: string): ReturnType<typeof cleanHolder> {
  const stripped = words(
    raw
      .replace(/^(?:seat\s+[a-z0-9]+\s*[:-]?\s*)/iu, '')
      .replace(
        /^(?:mayor|vice[\s-]*mayor|council\s*member|assembly\s*member|member)\s*[:-]\s*/iu,
        '',
      )
      .replace(
        /,?\s*(?:vice[\s-]*mayor|mayor\s+pro\s+tem|council\s*member|assembly\s*member|chair(?:man|woman|person)?|member)\s*$/iu,
        '',
      )
      .replace(/\b(?:term\s+ends?|expires?|phone|fax|email)\b.*$/iu, '')
      .replace(/\(\d{3}\)\s*\d{3}[-.\s]\d{4}.*$/u, '')
      .replace(/\b\d{3}[-.\s]\d{3}[-.\s]\d{4}.*$/u, '')
      .replace(/\([^)]*\)/gu, ''),
  );
  if (stripped === '' || FACILITY_OR_NOISE_RE.test(stripped)) return null;
  return cleanHolder(stripped);
}

/**
 * Parses text lines from one Alaska Municipal League city or borough profile sheet PDF into
 * Mayor, Vice Mayor, and City Council / Borough Assembly `DirectoryRow` entries along with
 * regular meeting day, election month, and inferred board size (including explicit vacant seats).
 */
export function parseAkAmlSheetLines(
  lines: readonly string[],
  target: Pick<AkAmlSheetTarget, 'unitName' | 'unitKind' | 'editionDate'>,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  if (!IsoDateSchema.safeParse(target.editionDate).success) return null;

  const isBorough = target.unitKind === 'borough';
  const bodyTitle = isBorough ? 'Borough Assembly' : 'City Council';

  let meetingSchedule: string | null = null;
  let electionMonth: number | null = null;
  let mayor: ReturnType<typeof cleanHolder> = null;
  let viceMayor: ReturnType<typeof cleanHolder> = null;
  const members: {
    readonly holder: NonNullable<ReturnType<typeof cleanHolder>>;
    readonly role: string | null;
  }[] = [];
  const seenMembers = new Set<string>();
  const unread: string[] = [];
  let vacantSeats = 0;

  let section: 'none' | 'mayor' | 'council' = 'none';

  for (const rawLine of lines) {
    const fullLine = words(rawLine);
    if (fullLine === '') continue;

    if (meetingSchedule === null) {
      meetingSchedule = extractMeetingSchedule(rawLine);
    }
    if (electionMonth === null && /\b(?:regular\s+)?election\b/iu.test(fullLine)) {
      electionMonth = parseMonth(fullLine);
    }

    const col = leftColumnText(rawLine);
    if (col === '') continue;

    // Explicit inline Mayor: Name
    const mayorInline = /^Mayor\s*[:–—-]\s*(.+)$/iu.exec(col);
    if (mayorInline?.[1]) {
      const parsed = cleanAkOfficialName(mayorInline[1]);
      if (parsed !== null) {
        mayor = parsed;
      }
      section = 'none';
      continue;
    }

    // Explicit inline Vice Mayor: Name
    const viceInline = /^Vice[\s-]*Mayor\s*[:–—-]\s*(.+)$/iu.exec(col);
    if (viceInline?.[1]) {
      const parsed = cleanAkOfficialName(viceInline[1]);
      if (parsed !== null && !seenMembers.has(parsed.full.toLowerCase())) {
        viceMayor = parsed;
        seenMembers.add(parsed.full.toLowerCase());
        members.push({ holder: parsed, role: 'Vice Mayor' });
      }
      continue;
    }

    // Section headings
    if (/^Mayor$/iu.test(col)) {
      section = 'mayor';
      continue;
    }
    if (
      /^(?:City\s+Council(?:\s+Members?)?|Council(?:\s+Members?)?|Borough\s+Assembly(?:\s+Members?)?|Assembly(?:\s+Members?)?|Elected\s+Officials)$/iu.test(
        col,
      )
    ) {
      section = 'council';
      continue;
    }
    if (
      /^(?:Municipal\s+Staff|City\s+Staff|Key\s+Staff|Appointed\s+Officials|Contacts?|Demographics|Taxes|Finances|Economy|Geography|Community\s+Profile)$/iu.test(
        col,
      )
    ) {
      section = 'none';
      continue;
    }

    // Note: in two-column sheets, a `Facilities` heading sometimes intrudes right above trailing
    // council member names; do NOT close `section === 'council'` on a standalone `Facilities` line,
    // but skip the heading and any facility keywords.
    if (/^Facilities\b/iu.test(col) || FACILITY_OR_NOISE_RE.test(col)) {
      continue;
    }

    if (section === 'mayor') {
      const parsed = cleanAkOfficialName(col);
      if (parsed !== null) {
        mayor = parsed;
        section = 'none';
      }
      continue;
    }

    if (section === 'council') {
      if (isExplicitVacant(col)) {
        vacantSeats += 1;
        continue;
      }
      // Handle comma-separated council lists on a single line if needed.
      const pieces = col.includes(';') ? col.split(';') : [col];
      for (const piece of pieces) {
        const trimmed = words(piece);
        if (trimmed === '') continue;
        if (isExplicitVacant(trimmed)) {
          vacantSeats += 1;
          continue;
        }
        const role = /\bvice[\s-]*mayor\b/iu.test(trimmed) ? 'Vice Mayor' : null;
        const parsed = cleanAkOfficialName(trimmed);
        if (parsed === null) {
          if (!/\d/u.test(trimmed) && trimmed.length <= 60) {
            unread.push(`${target.unitName}: ${trimmed}`);
          }
          continue;
        }
        const key = parsed.full.toLowerCase();
        if (seenMembers.has(key)) continue;
        seenMembers.add(key);
        if (role === 'Vice Mayor') viceMayor = parsed;
        members.push({ holder: parsed, role });
      }
    }
  }

  // Compute council/assembly size from named members plus explicit vacant markers (24 open
  // councils lack a statutory size in our files).
  const totalBoardCount = members.length + vacantSeats;
  const inferredBodySize = totalBoardCount >= 3 && totalBoardCount <= 15 ? totalBoardCount : null;

  const rows: DirectoryRow[] = [];

  if (mayor !== null) {
    rows.push(
      directoryRow({
        directory: AK_AML_CITY_SHEETS.key,
        unit: { state: 'AK', name: target.unitName, kind: target.unitKind, county: null },
        officeTitle: 'Mayor',
        bodyName: null,
        holder: mayor,
        role: 'Mayor',
        selection: 'elected',
        meetingSchedule,
        electionMonth,
        asOf: target.editionDate,
        sourceUrl: source.sourceUrl,
        quote: `${target.unitName} Mayor: ${mayor.full} (AML edition ${target.editionDate})`,
        readOn: source.readOn,
      }),
    );
  }

  for (const member of members) {
    rows.push(
      directoryRow({
        directory: AK_AML_CITY_SHEETS.key,
        unit: { state: 'AK', name: target.unitName, kind: target.unitKind, county: null },
        officeTitle: bodyTitle,
        bodyName: bodyTitle,
        holder: member.holder,
        role: member.role ?? (viceMayor?.full === member.holder.full ? 'Vice Mayor' : null),
        selection: 'elected',
        bodySize: inferredBodySize,
        meetingSchedule,
        electionMonth,
        asOf: target.editionDate,
        sourceUrl: source.sourceUrl,
        quote: `${target.unitName} ${bodyTitle}: ${member.holder.full}${inferredBodySize !== null ? ` (${String(inferredBodySize)} seats read from AML sheet)` : ''} (edition ${target.editionDate})`,
        readOn: source.readOn,
      }),
    );
  }

  // Emit explicit vacant seat rows when vacant markers were counted on the sheet.
  for (let i = 0; i < vacantSeats; i += 1) {
    rows.push(
      directoryRow({
        directory: AK_AML_CITY_SHEETS.key,
        unit: { state: 'AK', name: target.unitName, kind: target.unitKind, county: null },
        officeTitle: bodyTitle,
        bodyName: bodyTitle,
        holder: null,
        vacant: true,
        selection: 'elected',
        bodySize: inferredBodySize,
        meetingSchedule,
        electionMonth,
        asOf: target.editionDate,
        sourceUrl: source.sourceUrl,
        quote: `${target.unitName} ${bodyTitle}: Vacant seat (AML edition ${target.editionDate})`,
        readOn: source.readOn,
      }),
    );
  }

  if (rows.length === 0) return null;
  return { rows, unread };
}

/**
 * Fetches the Alaska Municipal League January–February PDF media index (up to 3 pages of 100)
 * and parses each city/borough profile sheet in memory.
 */
export async function readAkAmlCitySheets(
  ctx: RunContext,
  opts?: { readonly year?: number; readonly maxPages?: number; readonly maxSheets?: number },
): Promise<DirectoryRead> {
  const year = opts?.year ?? Number.parseInt(ctx.today.slice(0, 4), 10);
  const maxPages = opts?.maxPages ?? 3;
  const targets: AkAmlSheetTarget[] = [];
  const seenSlugs = new Set<string>();
  const refused: string[] = [];
  const failed: string[] = [];
  let documents = 0;

  for (let page = 1; page <= maxPages; page += 1) {
    const apiUrl = buildAkAmlMediaUrl(page, year);
    const body = await fetchBody(ctx, apiUrl, {
      class: 'adapter',
      maxBytes: MAX_API_BYTES,
      state: 'AK',
    });
    if (body.kind === 'refused') {
      refused.push(apiUrl);
      break;
    }
    if (body.kind !== 'ok') {
      if (page === 1) return readFailure(AK_AML_CITY_SHEETS.key, body);
      break;
    }
    documents += 1;
    const text = new TextDecoder().decode(body.bytes);
    const items = parseAkAmlMediaIndexJson(text);
    for (const item of items) {
      if (seenSlugs.has(item.slug)) continue;
      seenSlugs.add(item.slug);
      targets.push(item);
    }
    // Stop paging once the media endpoint returns fewer than 100 total records.
    let rawLen = 0;
    try {
      const parsed: unknown = JSON.parse(text);
      rawLen = Array.isArray(parsed) ? parsed.length : 0;
    } catch {
      rawLen = 0;
    }
    if (rawLen < 100) break;
  }

  if (targets.length === 0) {
    if (refused.length > 0) {
      return {
        kind: 'refused',
        directory: AK_AML_CITY_SHEETS.key,
        url: refused[0] ?? AK_AML_MEDIA_API_BASE,
        status: null,
      };
    }
    return { kind: 'format', directory: AK_AML_CITY_SHEETS.key, url: AK_AML_MEDIA_API_BASE };
  }

  const boundedTargets = opts?.maxSheets !== undefined ? targets.slice(0, opts.maxSheets) : targets;
  const allRows: DirectoryRow[] = [];
  const allUnread: string[] = [];

  for (const target of boundedTargets) {
    const pdf = await streamTransient(ctx, target.pdfUrl, 'AK', MAX_PDF_BYTES);
    if (pdf.kind === 'refused') {
      refused.push(target.pdfUrl);
      break;
    }
    if (pdf.kind !== 'ok' || !isPdfBytes(pdf.bytes)) {
      failed.push(target.pdfUrl);
      continue;
    }
    documents += 1;
    const pageLines = await pdfPageLines(pdf.bytes);
    const extractedLines = pageLines.flatMap((page) =>
      page.map((line) => {
        let out = '';
        let prevEnd: number | null = null;
        for (const item of line) {
          if (prevEnd !== null) {
            out += item.x - prevEnd > 25 ? '\t' : ' ';
          }
          out += item.str;
          prevEnd = item.x + item.width;
        }
        return out;
      }),
    );
    const parsed = parseAkAmlSheetLines(extractedLines, target, {
      sourceUrl: pdf.finalUrl,
      readOn: ctx.today,
    });
    if (parsed === null) {
      failed.push(target.pdfUrl);
      continue;
    }
    allRows.push(...parsed.rows);
    allUnread.push(...parsed.unread);
  }

  if (allRows.length === 0) {
    if (refused.length > 0) {
      return {
        kind: 'refused',
        directory: AK_AML_CITY_SHEETS.key,
        url: refused[0] ?? AK_AML_MEDIA_API_BASE,
        status: null,
      };
    }
    return { kind: 'format', directory: AK_AML_CITY_SHEETS.key, url: AK_AML_MEDIA_API_BASE };
  }

  const cleaned = cleanRows(allRows);
  const unreadLines = withoutContact(allUnread);
  return {
    kind: 'ok',
    directory: AK_AML_CITY_SHEETS.key,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, documents, cleaned.droppedContact, unreadLines.length),
    refused,
    failed,
    unreadLines,
  };
}
