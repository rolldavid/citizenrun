// Oregon Soil and Water Conservation Districts Directory published by the
// Oregon Department of Agriculture
// (`https://www.oregon.gov/oda/Documents/Publications/NaturalResources/SWCDDirectory.pdf`).
//
// Reads all 45 Oregon SWCDs in one PDF fetch: each district's official website,
// regular board meeting schedule, and sitting elected Directors (`DIRECTORS`
// columns only, matched by `(x, y)` coordinates with zone/at-large seat label,
// officer role, and term expiration year). Associate directors, director
// emeritus entries, SWCD staff, NRCS partners, street addresses, phones, and
// email addresses are never kept, and every emitted row passes `cleanRows`.
import { looksPersonal, nameKey } from '@citizenrun/shared';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  hasUnsafeComma,
  holderName,
  officialUrl,
  readFailure,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';
import { pdfItems } from './va.ts';
import type { PdfItem, PdfItemsReader } from './va.ts';

export const SOURCE_IDS = ['or-oda-swcd'] as const;

export const OR_SWCD_PDF_URL =
  'https://www.oregon.gov/oda/Documents/Publications/NaturalResources/SWCDDirectory.pdf';

export const OR_ODA_SWCD: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'OR',
  name: 'Oregon Department of Agriculture Soil and Water Conservation Districts Directory',
  publisher: 'Oregon Department of Agriculture',
  url: OR_SWCD_PDF_URL,
  hosts: ['www.oregon.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.oregon.gov/pages/terms-and-conditions.aspx',
    sentence:
      'State of Oregon website terms place no restriction on automated reading or public reuse of published agency directories.',
    readOn: '2026-12-22',
  },
  fields: [
    'officeTitle',
    'bodyName',
    'seat',
    'holder',
    'role',
    'termEnd',
    'selection',
    'meetingSchedule',
    'unitSite',
  ],
  notes:
    'Single-PDF directory of all 45 Oregon Soil and Water Conservation Districts; extracts elected Directors (with zone/at-large seat and term expiration year), official district websites, and regular meeting schedules while discarding staff, associate directors, addresses, phones, and emails in memory.',
};

const MAX_PDF_BYTES = 10_000_000;
const COLUMN_SPLIT_X = 310;

const SWCD_HEADING = /^([A-Za-z][A-Za-z0-9./'& -]{1,45})\s+SWCD$/u;
const SWCD_OFFICE_HEADING = /^([A-Za-z][A-Za-z0-9./'& -]{1,45})\s+SWCD\s+Office$/iu;
const SEAT_PATTERN = /^(?:Zone\s+\d+|At[\s-]+Large\s*\d*)$/iu;
const TERM_PATTERN = /^Term\s+Expires\s+(20\d{2})\*?$/iu;
const OFFICER_ROLE =
  /^(?:Chair|Chairperson|Chairman|Vice\s+Chair|Vice\s+Chairperson|Secretary|Treasurer|Secretary\s*\/\s*Treasurer|Secretary-Treasurer)$/iu;
const SECTION_BOUNDARY =
  /^(?:ASSOCIATE\s+DIRECTORS?|DIRECTORS?\s+EMERITUS|DIRECTOR\s+EMERITUS|SWCD\s+STAFF|DISTRICT\s+STAFF|CONSERVATION\s+PARTNERS?)$/iu;
const NON_INCUMBENT_WORDS =
  /\b(?:vacan\w*|interim|acting|temporary|tbd|pending|retired|former|resigned|deceased|open|unfilled|none|n\/a|unknown|emeritus|associate)\b/iu;

const BLOCKED_HOSTS: ReadonlySet<string> = new Set([
  'oregon.gov',
  'facebook.com',
  'fb.com',
  'twitter.com',
  'x.com',
  'instagram.com',
  'linkedin.com',
  'youtube.com',
  'youtu.be',
  'google.com',
  'zoom.us',
  'usda.gov',
]);

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function normalizeDistrictName(heading: string): string | null {
  const match = SWCD_HEADING.exec(words(heading));
  if (!match) return null;
  const base = words(match[1] ?? '')
    .replace(/\bClastop\b/giu, 'Clatsop')
    .replace(/\bFork\s+Rock\b/giu, 'Fort Rock');
  if (base === '' || base.length > 45 || looksPersonal(base)) return null;
  return `${base} Soil and Water Conservation District`;
}

function validDistrictSite(raw: string): string | null {
  const url = officialUrl(raw);
  if (url === null) return null;
  const host = new URL(url).hostname.toLowerCase();
  for (const blocked of BLOCKED_HOSTS) {
    if (host === blocked || host.endsWith(`.${blocked}`)) return null;
  }
  return `${new URL(url).origin}/`;
}

function normalizeSeat(raw: string): string {
  const cleaned = words(raw);
  if (/^zone\s+(\d+)$/iu.test(cleaned)) {
    return cleaned.replace(/^zone\s+/iu, 'Zone ');
  }
  const atLarge = /^at[\s-]+large(?:\s+(\d+))?$/iu.exec(cleaned);
  if (atLarge) {
    return atLarge[1] ? `At Large ${atLarge[1]}` : 'At Large';
  }
  return cleaned;
}

function normalizeMeetingSchedule(raw: string): string | null {
  const cleaned = words(raw)
    .replace(/\s*[—–-]\s*/gu, ' — ')
    .trim();
  if (
    cleaned === '' ||
    cleaned.length > 90 ||
    looksPersonal(cleaned) ||
    /https?:\/\/|www\.|@/iu.test(cleaned)
  ) {
    return null;
  }
  return cleaned;
}

type ParsedDistrict = {
  readonly name: string;
  unitSite: string | null;
  meetingSchedule: string | null;
  readonly directors: {
    readonly seat: string;
    readonly name: string;
    readonly role: string | null;
    readonly termEnd: string;
  }[];
};

/**
 * Extracts elected directors from one `DIRECTORS` column region bounded vertically
 * between its `DIRECTORS` header and any lower section heading (`SWCD STAFF`,
 * `CONSERVATION PARTNERS`, `ASSOCIATE DIRECTORS`, `DIRECTOR EMERITUS`).
 */
function parseDirectorsColumn(
  columnItems: readonly PdfItem[],
  headerY: number,
  floorY: number,
): {
  readonly directors: ParsedDistrict['directors'];
  readonly unread: number;
} {
  const region = columnItems.filter((item) => item.y < headerY && item.y > floorY);
  const terms = region
    .filter((item) => TERM_PATTERN.test(words(item.str)))
    .sort((a, b) => b.y - a.y);

  const directors: ParsedDistrict['directors'] = [];
  let unread = 0;

  for (const termItem of terms) {
    const termYear = TERM_PATTERN.exec(words(termItem.str))?.[1];
    if (!termYear) continue;

    // Name sits directly above `Term Expires YYYY` at the same x column (~14pt higher).
    const nameItems = region
      .filter(
        (item) =>
          item !== termItem &&
          Math.abs(item.x - termItem.x) <= 8 &&
          item.y > termItem.y + 4 &&
          item.y <= termItem.y + 24 &&
          !TERM_PATTERN.test(words(item.str)),
      )
      .sort((a, b) => b.y - a.y || a.x - b.x);
    const rawName = words(nameItems.map((i) => i.str).join(' '));
    if (rawName === '' || NON_INCUMBENT_WORDS.test(rawName)) continue;

    // Seat (`Zone N` / `At Large N`) sits directly left of the name/term block.
    const seatCandidates = region
      .filter(
        (item) =>
          SEAT_PATTERN.test(words(item.str)) &&
          item.x < termItem.x - 25 &&
          item.x >= termItem.x - 125 &&
          item.y >= termItem.y - 4 &&
          item.y <= termItem.y + 18,
      )
      .sort((a, b) => Math.abs(a.y - (termItem.y + 7)) - Math.abs(b.y - (termItem.y + 7)));
    const seatItem = seatCandidates[0];
    if (!seatItem) {
      unread += 1;
      continue;
    }
    const seat = normalizeSeat(seatItem.str);

    // Optional officer role sits left of the seat label (sometimes wrapped across two lines like "Secretary/" + "Treasurer").
    const roleItems = region
      .filter(
        (item) =>
          item.x < seatItem.x - 10 &&
          item.y >= termItem.y - 4 &&
          item.y <= termItem.y + 22 &&
          !SEAT_PATTERN.test(words(item.str)) &&
          !TERM_PATTERN.test(words(item.str)),
      )
      .sort((a, b) => b.y - a.y || a.x - b.x);
    const roleRaw = words(roleItems.map((i) => i.str).join(' ')).replace(/\s*\/\s*/gu, '/');
    const role = OFFICER_ROLE.test(roleRaw) ? roleRaw : null;

    const parsed = holderName(rawName);
    if (!parsed || !parsed.first || !parsed.last || hasUnsafeComma(parsed.full, parsed)) {
      unread += 1;
      continue;
    }

    directors.push({
      seat,
      name: parsed.full,
      role,
      termEnd: termYear,
    });
  }

  return { directors, unread };
}

/** Parses positioned PDF pages from the Oregon ODA SWCD Directory PDF. */
export function parseOrSwcdPages(
  pages: readonly (readonly PdfItem[])[],
  readOn: string,
): DirectoryRead {
  const districts = new Map<string, ParsedDistrict>();
  let current: ParsedDistrict | null = null;
  let unread = 0;

  for (const page of pages) {
    if (page.length === 0) continue;

    // Skip table-of-contents and front-matter pages where multiple SWCD names appear on one page.
    const swcdHeadingItems = page.filter((item) => SWCD_HEADING.test(words(item.str)));
    if (swcdHeadingItems.length > 1) continue;

    const topHeading = swcdHeadingItems.find((item) => item.y >= 650);
    const directorHeaders = page.filter((item) => /^DIRECTORS$/iu.test(words(item.str)));
    if (topHeading) {
      const name = normalizeDistrictName(topHeading.str);
      if (name !== null) {
        const existing = districts.get(name);
        if (existing) {
          current = existing;
        } else {
          current = { name, unitSite: null, meetingSchedule: null, directors: [] };
          districts.set(name, current);
        }
      }
    } else if (directorHeaders.length > 0) {
      // Multi-page districts (such as `Clackamas SWCD (1)` and `East Multnomah SWCD (1)`)
      // omit the bare `<Name> SWCD` top heading. Reset `current` so directors never spill into
      // the previous district, then recover the district name before `SWCD Office` in the page head.
      current = null;
      const officeHeading = page.find(
        (item) => item.y >= 650 && SWCD_OFFICE_HEADING.test(words(item.str)),
      );
      if (officeHeading) {
        const base = SWCD_OFFICE_HEADING.exec(words(officeHeading.str))?.[1];
        const name = base ? normalizeDistrictName(`${base} SWCD`) : null;
        if (name !== null) {
          const existing = districts.get(name);
          if (existing) {
            current = existing;
          } else {
            current = { name, unitSite: null, meetingSchedule: null, directors: [] };
            districts.set(name, current);
          }
        }
      }
    }

    if (current === null) continue;

    // Website: sits on the same baseline right next to the `Website:` label.
    if (current.unitSite === null) {
      const websiteLabel = page.find((item) => /^Website:$/iu.test(words(item.str)));
      if (websiteLabel) {
        const valueItem = page
          .filter(
            (item) =>
              item !== websiteLabel &&
              Math.abs(item.y - websiteLabel.y) <= 3 &&
              item.x > websiteLabel.x,
          )
          .sort((a, b) => a.x - b.x)[0];
        if (valueItem) {
          const site = validDistrictSite(valueItem.str);
          if (site !== null) current.unitSite = site;
        }
      }
    }

    // Meeting schedule: sits directly beneath `MONTHLY MEETING` / `BI-MONTHLY MEETING*`.
    if (current.meetingSchedule === null) {
      const meetingLabel = page.find((item) =>
        /^(?:MONTHLY|BI-?MONTHLY|QUARTERLY)\s+MEETING\*?$/iu.test(words(item.str)),
      );
      if (meetingLabel) {
        const valueItem = page
          .filter(
            (item) =>
              item !== meetingLabel &&
              item.x >= meetingLabel.x - 40 &&
              item.y < meetingLabel.y - 4 &&
              item.y >= meetingLabel.y - 24,
          )
          .sort((a, b) => b.y - a.y)[0];
        if (valueItem) {
          const schedule = normalizeMeetingSchedule(valueItem.str);
          if (schedule !== null) current.meetingSchedule = schedule;
        }
      }
    }

    // Directors columns: detect each `DIRECTORS` header (left and/or right column).
    const fullWidthStops = page.filter((item) =>
      /^(?:SWCD\s+STAFF|DISTRICT\s+STAFF|CONSERVATION\s+PARTNERS?)$/iu.test(words(item.str)),
    );

    for (const header of directorHeaders) {
      const isRight = header.x >= COLUMN_SPLIT_X;
      const columnItems = page.filter((item) =>
        isRight ? item.x >= COLUMN_SPLIT_X - 20 : item.x < COLUMN_SPLIT_X,
      );
      const localStops = [
        ...fullWidthStops,
        ...columnItems.filter((item) => SECTION_BOUNDARY.test(words(item.str))),
      ].filter((item) => item.y < header.y);
      const floorY = localStops.length > 0 ? Math.max(...localStops.map((s) => s.y)) : 45;

      const parsed = parseDirectorsColumn(columnItems, header.y, floorY);
      current.directors.push(...parsed.directors);
      unread += parsed.unread;
    }
  }

  const rawRows: DirectoryRow[] = [];
  for (const districtName of [...districts.keys()].sort(byteOrder)) {
    const dist = districts.get(districtName);
    if (!dist) continue;

    if (dist.unitSite !== null || dist.meetingSchedule !== null) {
      const unitQuoteParts = [
        dist.name,
        ...(dist.unitSite ? [dist.unitSite] : []),
        ...(dist.meetingSchedule ? [dist.meetingSchedule] : []),
      ];
      rawRows.push(
        directoryRow({
          directory: OR_ODA_SWCD.key,
          unit: { state: 'OR', name: dist.name, kind: 'special_district', county: null },
          bodyName: 'Board of Directors',
          meetingSchedule: dist.meetingSchedule,
          unitSite: dist.unitSite,
          sourceUrl: OR_SWCD_PDF_URL,
          quote: unitQuoteParts.join(' … '),
          readOn,
        }),
      );
    }

    const seenMembers = new Set<string>();
    const sortedDirs = [...dist.directors].sort(
      (a, b) => byteOrder(a.seat, b.seat) || byteOrder(a.name, b.name),
    );
    for (const dir of sortedDirs) {
      const holder = holderName(dir.name);
      const key = holder ? nameKey(holder.first, holder.last) : null;
      if (!holder || !key) continue;
      const dedup = `${dir.seat.toLowerCase()}|${key}`;
      if (seenMembers.has(dedup)) continue;
      seenMembers.add(dedup);

      const quoteParts = [
        dist.name,
        dir.seat,
        holder.full,
        ...(dir.role ? [dir.role] : []),
        `Term Expires ${dir.termEnd}`,
      ];
      rawRows.push(
        directoryRow({
          directory: OR_ODA_SWCD.key,
          unit: { state: 'OR', name: dist.name, kind: 'special_district', county: null },
          officeTitle: 'Director',
          bodyName: 'Board of Directors',
          seat: dir.seat,
          holder,
          role: dir.role,
          termEnd: dir.termEnd,
          selection: 'elected',
          sourceUrl: OR_SWCD_PDF_URL,
          quote: quoteParts.join(' … '),
          readOn,
        }),
      );
    }
  }

  const cleaned = cleanRows(rawRows);
  if (cleaned.rows.length === 0) {
    return { kind: 'format', directory: OR_ODA_SWCD.key, url: OR_SWCD_PDF_URL };
  }
  return {
    kind: 'ok',
    directory: OR_ODA_SWCD.key,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, 1, cleaned.droppedContact, unread),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

/** Streams the Oregon SWCD Directory PDF in memory so contact blocks are never cached to bucket. */
export async function readOrOdaSwcd(
  ctx: RunContext,
  deps: { readonly pdfItems?: PdfItemsReader } = {},
): Promise<DirectoryRead> {
  const chunks: Uint8Array[] = [];
  const response = await ctx.fetcher.stream(
    {
      url: OR_SWCD_PDF_URL,
      class: 'adapter',
      state: 'OR',
      maxBytes: MAX_PDF_BYTES,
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
  if (response.kind !== 'streamed') {
    return readFailure(OR_ODA_SWCD.key, failureOf(OR_SWCD_PDF_URL, response));
  }
  if (response.aborted || response.status !== 200) {
    return { kind: 'fetch_error', directory: OR_ODA_SWCD.key, url: OR_SWCD_PDF_URL };
  }
  let pages: PdfItem[][];
  try {
    pages = await (deps.pdfItems ?? pdfItems)(Buffer.concat(chunks));
  } catch {
    return { kind: 'format', directory: OR_ODA_SWCD.key, url: OR_SWCD_PDF_URL };
  }
  return parseOrSwcdPages(pages, ctx.today);
}
