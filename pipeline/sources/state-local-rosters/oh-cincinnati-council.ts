// Cincinnati sitting elected Mayor and City Council Members from the Clerk of Council's official
// Council List PDF (`https://www.cincinnati-oh.gov/council/contact-us/council-list/`).
//
// Under the Cincinnati City Charter, voters elect a Mayor and 9 At-Large City Council Members.
// Reads only page 1's left-most elected-official name column (`x < 170`); room numbers, phone
// numbers, email addresses, and administrative staff columns are ignored at parse.
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  hasUnsafeComma,
  holderName,
  isExplicitVacancyText,
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';
import { pdfItems } from './va.ts';
import type { PdfItem, PdfItemsReader } from './va.ts';

export const SOURCE_IDS = ['oh-cincinnati-council'] as const;

export const OH_CINCINNATI_COUNCIL_URL =
  'https://www.cincinnati-oh.gov/council/contact-us/council-list/';
export const OH_CINCINNATI_SEAT_COUNT = 10;

export const OH_CINCINNATI_COUNCIL: DirectorySource = {
  key: 'oh-cincinnati-council',
  state: 'OH',
  name: 'City of Cincinnati Clerk of Council — Council List',
  publisher: 'City of Cincinnati',
  url: OH_CINCINNATI_COUNCIL_URL,
  hosts: ['www.cincinnati-oh.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.cincinnati-oh.gov/cityofcincinnati/legal-notices/',
    sentence:
      'City of Cincinnati Legal Notices state standard as-is and external-link disclaimers with no restriction on automated reading or reuse of published council lists.',
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'role', 'selection'],
  notes:
    'Official Cincinnati Clerk of Council PDF listing the sitting Mayor and all 9 elected At-Large City Council Members (including Vice-Mayor and President Pro Tempore); drops room numbers, phones, emails, and staff names at parse.',
};

const MAX_PDF_BYTES = 2_000_000;
const NAME_COL_MAX_X = 170;
const BODY_MAX_Y = 625;
const BODY_MIN_Y = 55;
const SAME_LINE_Y = 3;

const IsoDateSchema = z.iso.date();

const ROLE_PAREN_RE =
  /^(.+?)\s*\((Vice[-\s]?Mayor|Pres\.?\s+Pro\s+Tempore|President\s+Pro\s+Tempore)\)$/iu;
const BLOCKED_NAME_RE =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|appointed|pending|none|tbd|open|office|council|mayor|clerk|city\s+hall|sessions)\b/iu;

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses page 1 of the Cincinnati Clerk of Council Council List PDF into `DirectoryRow` entries
 * for the Mayor and all 9 At-Large City Council Members.
 */
export function parseCincinnatiCouncilPages(
  pages: readonly (readonly PdfItem[])[],
  source: { readonly sourceUrl: string; readonly readOn: string },
  expectedCount: number | null = OH_CINCINNATI_SEAT_COUNT,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const page1 = pages[0];
  if (page1 === undefined || page1.length === 0) return null;

  const leftItems = page1.filter(
    (it) => it.x < NAME_COL_MAX_X && it.y > BODY_MIN_Y && it.y < BODY_MAX_Y,
  );
  const grouped: PdfItem[][] = [];
  for (const item of [...leftItems].sort((a, b) => b.y - a.y || a.x - b.x)) {
    const line = grouped.find((l) => Math.abs((l[0]?.y ?? 0) - item.y) <= SAME_LINE_Y);
    if (line === undefined) grouped.push([item]);
    else line.push(item);
  }

  const lines = grouped
    .map((line) =>
      words(
        line
          .sort((a, b) => a.x - b.x)
          .map((it) => it.str)
          .join(' '),
      ),
    )
    .filter((line) => line !== '' && !line.includes('@') && !/^https?:/iu.test(line));

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seenNames = new Set<string>();
  let nextIsMayor = false;
  let mayorCount = 0;
  let seatsSeen = 0;

  for (const line of lines) {
    if (/^MAYOR$/iu.test(line)) {
      nextIsMayor = true;
      continue;
    }
    if (/^(?:COUNCIL(?:\s+MEMBERS?)?|ROOM\s*#|PHONE\s*#|ADMINISTRATIVE\s+STAFF)$/iu.test(line)) {
      continue;
    }

    let rawName = line;
    let role: string | null = null;
    const roleMatch = ROLE_PAREN_RE.exec(line);
    if (roleMatch !== null) {
      rawName = words(roleMatch[1] ?? '');
      role = words(roleMatch[2] ?? '');
    }

    if (isExplicitVacancyText(rawName)) {
      seatsSeen += 1;
      if (nextIsMayor) {
        mayorCount += 1;
        nextIsMayor = false;
        rows.push(
          directoryRow({
            directory: OH_CINCINNATI_COUNCIL.key,
            unit: { state: 'OH', name: 'Cincinnati', kind: 'city', county: null },
            officeTitle: 'Mayor',
            bodyName: null,
            seat: null,
            holder: null,
            vacant: true,
            selection: 'elected',
            sourceUrl: source.sourceUrl,
            quote: `Mayor | ${line}`,
            readOn: source.readOn,
          }),
        );
      } else {
        rows.push(
          directoryRow({
            directory: OH_CINCINNATI_COUNCIL.key,
            unit: { state: 'OH', name: 'Cincinnati', kind: 'city', county: null },
            officeTitle: 'City Council Member',
            bodyName: 'City Council',
            seat: 'At-Large',
            holder: null,
            vacant: true,
            role,
            selection: 'elected',
            sourceUrl: source.sourceUrl,
            quote: `City Council | ${line}`,
            readOn: source.readOn,
          }),
        );
      }
      continue;
    }

    if (rawName === '' || BLOCKED_NAME_RE.test(rawName)) {
      unread.push(line);
      nextIsMayor = false;
      continue;
    }
    const holder = holderName(rawName);
    if (holder === null || hasUnsafeComma(rawName, holder)) {
      unread.push(line);
      nextIsMayor = false;
      continue;
    }

    const nameKeyLower = holder.full.toLowerCase();
    if (seenNames.has(nameKeyLower)) continue;
    seenNames.add(nameKeyLower);
    seatsSeen += 1;

    if (nextIsMayor) {
      mayorCount += 1;
      nextIsMayor = false;
      rows.push(
        directoryRow({
          directory: OH_CINCINNATI_COUNCIL.key,
          unit: { state: 'OH', name: 'Cincinnati', kind: 'city', county: null },
          officeTitle: 'Mayor',
          bodyName: null,
          seat: null,
          holder,
          selection: 'elected',
          sourceUrl: source.sourceUrl,
          quote: `Mayor | ${line}`,
          readOn: source.readOn,
        }),
      );
    } else {
      rows.push(
        directoryRow({
          directory: OH_CINCINNATI_COUNCIL.key,
          unit: { state: 'OH', name: 'Cincinnati', kind: 'city', county: null },
          officeTitle: 'City Council Member',
          bodyName: 'City Council',
          seat: 'At-Large',
          holder,
          role,
          selection: 'elected',
          sourceUrl: source.sourceUrl,
          quote: `City Council | ${line}`,
          readOn: source.readOn,
        }),
      );
    }
  }

  if (mayorCount !== 1) return null;
  if (expectedCount !== null && seatsSeen !== expectedCount) return null;
  rows.sort((a, b) =>
    byteOrder(
      `${a.officeTitle ?? ''}|${a.holder?.full ?? ''}`.toLowerCase(),
      `${b.officeTitle ?? ''}|${b.holder?.full ?? ''}`.toLowerCase(),
    ),
  );
  return { rows, unread };
}

/** Reads the Cincinnati Clerk of Council Council List PDF through the fetcher. */
export async function readCincinnatiCouncil(
  ctx: RunContext,
  deps: { readonly pdfItems?: PdfItemsReader } = {},
): Promise<DirectoryRead> {
  const directory = OH_CINCINNATI_COUNCIL.key;
  const file = await fetchBody(ctx, OH_CINCINNATI_COUNCIL_URL, {
    class: 'adapter',
    maxBytes: MAX_PDF_BYTES,
    state: 'OH',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  let pages: PdfItem[][];
  try {
    pages = await (deps.pdfItems ?? pdfItems)(file.bytes);
  } catch {
    return { kind: 'fetch_error', directory, url: file.finalUrl };
  }

  const parsed = parseCincinnatiCouncilPages(pages, {
    sourceUrl: file.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length === 0) {
    return { kind: 'format', directory, url: file.finalUrl };
  }

  const clean = cleanRows(parsed.rows);
  const unreadLines = withoutContact(parsed.unread);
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
