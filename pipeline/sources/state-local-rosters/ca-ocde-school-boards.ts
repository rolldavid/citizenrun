// Sitting elected school district and community college district governing board members across
// Orange County, California from the Orange County Department of Education (OCDE) Online
// Directory WordPress REST API (`directory.ocde.us/wp-json/wp/v2/pages`).
//
// Streams the JSON response in memory (`transientStream: true`) so district street addresses and
// phone numbers in columns 2 and 3 of each board table are never cached. Reads only the member
// name and board officer role from the first column of each Board of Education / Board of Trustees
// / Governing Board table (and the 5 Trustee Area seats on the Orange County Board of Education),
// strictly excluding vacant seats and student representatives.
import { parseName } from '@citizenrun/shared';
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  hasUnsafeComma,
  holderName,
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['ca-ocde-school-boards'] as const;

export const CA_OCDE_SCHOOL_BOARDS_URL =
  'https://directory.ocde.us/wp-json/wp/v2/pages?per_page=100&_fields=id,slug,title,link,content,modified';

/** Second Friday in December 2026 (Cal. Education Code § 5017) school board handover boundary. */
export const CA_OCDE_SCHOOL_2026_HANDOVER = '2026-12-11';
/** Second Friday in December 2028 term-end date for 4-year school board seats won in November 2024. */
export const CA_OCDE_2024_TERM_END = '2028-12-08';

export const CA_OCDE_SCHOOL_BOARDS: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'CA',
  name: 'Orange County Department of Education — School District & Community College Boards',
  publisher: 'Orange County Department of Education',
  url: CA_OCDE_SCHOOL_BOARDS_URL,
  hosts: ['directory.ocde.us'],
  form: 'json',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'role', 'selection'],
  notes:
    'Single-request JSON feed from the Orange County Department of Education directory covering all 28 Orange County public K-12 school districts, 4 community college districts, and the 5-member Orange County Board of Education while stripping all addresses and phone numbers at parse time.',
};

const MAX_JSON_BYTES = 4_000_000;
const IsoDateSchema = z.iso.date();

const WpPageSchema = z.object({
  id: z.number(),
  slug: z.string(),
  link: z.string(),
  modified: z.string().optional(),
  title: z.object({ rendered: z.string() }),
  content: z.object({ rendered: z.string() }),
});
const WpPagesSchema = z.array(WpPageSchema);

const DISTRICT_PAGE_RE =
  /(?:School\s+District|Community\s+College\s+District|Orange\s+County\s+Board\s+of\s+Education)$/iu;
const BOARD_HEADING_RE = /^(?:Board\s+of\s+(?:Education|Trustees)|Governing\s+Board)$/iu;
const HONORIFIC_RE = /^(?:(?:Dr|Mr|Ms|Mrs|Rev|Hon)\.?\s+)+/iu;
const CREDENTIAL_RE =
  /,?\s+(?:Ed\.?\s*D\.?|Ph\.?\s*D\.?|M\.?\s*D\.?|J\.?\s*D\.?|D\.?\s*O\.?|D\.?\s*D\.?\s*S\.?|Esq\.?|CPA|RN|M\.?\s*A\.?|M\.?\s*S\.?|M\.?\s*B\.?\s*A\.?)$/iu;
const BLOCKED_NAME_RE =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|pending|none|tbd|open|student|representative|superintendent|chancellor)\b/iu;
const DISTRICT_SEAT_RE = /^(\d+)(?:st|nd|rd|th)\s+District$/iu;

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function decodeHtmlText(raw: string): string {
  const $ = load(`<span>${raw}</span>`);
  return words($.text().replace(/[\u200B-\u200D\uFEFF]/gu, ''));
}

function stripNameDecorations(raw: string): string {
  let text = words(raw.replace(/[\u200B-\u200D\uFEFF]/gu, ''));
  text = text.replace(HONORIFIC_RE, '').trim();
  for (let i = 0; i < 4 && CREDENTIAL_RE.test(text); i += 1) {
    text = text.replace(CREDENTIAL_RE, '').trim();
  }
  return text.replace(/,\s*$/u, '').trim();
}

function parseCellNameAndRole(cellHtml: string): {
  readonly rawName: string;
  readonly role: string | null;
} {
  const $ = load(`<div>${cellHtml.replace(/<br\s*\/?>/giu, '\n')}</div>`);
  const rawText = $('div')
    .text()
    .replace(/[\u200B-\u200D\uFEFF]/gu, '');
  const lines = rawText
    .split('\n')
    .map((line) => words(line))
    .filter((line) => line !== '');
  if (lines.length === 0) return { rawName: '', role: null };

  const joined = lines.join(' ');
  const parenMatch = /^(.+?)\s*\(([^()]+)\)\s*$/u.exec(joined);
  if (parenMatch !== null) {
    const candidateName = words(parenMatch[1] ?? '');
    const candidateRole = words(parenMatch[2] ?? '');
    if (
      /^(?:Acting\s+)?(?:Board\s+)?(?:President|Vice\s+President|Clerk|Secretary|Treasurer|Member|Trustee|President\s+Pro\s*Tem|Vice\s+President\/Clerk|Clerk\/President\s+Pro\s*Tem|Assistant\s+Clerk|Student\s+Member|Student\s+Representative)$/iu.test(
        candidateRole,
      )
    ) {
      return {
        rawName: candidateName,
        role: /^(?:Member|Board\s+Member|Trustee)$/iu.test(candidateRole) ? null : candidateRole,
      };
    }
  }
  return { rawName: lines[0] ?? '', role: null };
}

/**
 * Parses the OCDE WordPress REST API `/wp-json/wp/v2/pages` JSON array into sitting
 * Orange County school district, community college district, and county board of education rows.
 */
export function parseCaOcdeSchoolBoardsJson(
  rawJson: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawJson);
  } catch {
    return null;
  }
  const validated = WpPagesSchema.safeParse(parsedJson);
  if (!validated.success || validated.data.length === 0) return null;

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  for (const page of validated.data) {
    const title = decodeHtmlText(page.title.rendered);
    if (!DISTRICT_PAGE_RE.test(title)) continue;

    const pageUrl = page.link.startsWith('https://directory.ocde.us/')
      ? page.link
      : source.sourceUrl;
    const asOf =
      page.modified && /^\d{4}-\d{2}-\d{2}/u.test(page.modified)
        ? page.modified.slice(0, 10)
        : null;
    const $ = load(page.content.rendered);

    // Special layout: Orange County Board of Education has a 2-column (Name | Nth District) table.
    if (/^Orange County Board of Education$/iu.test(title)) {
      for (const tr of $('table tr').toArray()) {
        const tds = $(tr).children('td');
        if (tds.length < 2) continue;
        const rawName = decodeHtmlText(tds.eq(0).text());
        const seatText = decodeHtmlText(tds.eq(1).text());
        const seatMatch = DISTRICT_SEAT_RE.exec(seatText);
        if (seatMatch === null) continue;
        const seat = `District ${seatMatch[1] ?? ''}`;
        const cleaned = stripNameDecorations(rawName);
        if (cleaned === '' || BLOCKED_NAME_RE.test(cleaned)) {
          unread.push(`${title} | ${seat} | ${rawName}`);
          continue;
        }
        const holder = holderName(cleaned);
        if (
          holder === null ||
          holder.first === null ||
          holder.last === null ||
          hasUnsafeComma(cleaned, holder)
        ) {
          unread.push(`${title} | ${seat} | ${rawName}`);
          continue;
        }
        const key = `${title}|${seat}|${holder.full.toLowerCase()}`;
        if (seen.has(key)) continue;
        seen.add(key);
        rows.push(
          directoryRow({
            directory: CA_OCDE_SCHOOL_BOARDS.key,
            unit: { state: 'CA', name: 'Orange', kind: 'county', county: 'Orange' },
            officeTitle: 'Board Member',
            bodyName: 'Board of Education',
            seat,
            holder,
            selection: 'elected',
            sourceUrl: pageUrl,
            asOf,
            quote: words(`Orange County Board of Education | ${seat} | ${holder.full}`),
            readOn: source.readOn,
          }),
        );
      }
      continue;
    }

    // Standard K-12 & Community College District pages: heading followed by wp-block-table.
    for (const heading of $('h2, h3').toArray()) {
      const headingText = words(
        $(heading)
          .text()
          .replace(/[\u200B-\u200D\uFEFF]/gu, ''),
      );
      if (!BOARD_HEADING_RE.test(headingText)) continue;
      const bodyName = /Trustees/iu.test(headingText) ? 'Board of Trustees' : 'Board of Education';
      const nextTable = $(heading).nextAll('figure, table').first();
      const trs = nextTable.find('tr').toArray();
      for (const tr of trs) {
        const firstTd = $(tr).children('td').first();
        if (firstTd.length === 0) continue;
        const { rawName, role } = parseCellNameAndRole(firstTd.html() ?? '');
        if (rawName === '') continue;
        if (role !== null && /student/iu.test(role)) continue;
        const cleaned = stripNameDecorations(rawName);
        if (cleaned === '' || BLOCKED_NAME_RE.test(cleaned)) {
          unread.push(`${title} | ${rawName}`);
          continue;
        }
        const holder = holderName(cleaned);
        if (
          holder === null ||
          holder.first === null ||
          holder.last === null ||
          hasUnsafeComma(cleaned, holder)
        ) {
          unread.push(`${title} | ${rawName}`);
          continue;
        }
        const key = `${title.toLowerCase()}|${holder.full.toLowerCase()}`;
        if (seen.has(key)) continue;
        seen.add(key);
        rows.push(
          directoryRow({
            directory: CA_OCDE_SCHOOL_BOARDS.key,
            unit: {
              state: 'CA',
              name: title,
              kind: 'school_district',
              county: 'Orange',
            },
            officeTitle: /Trustees/iu.test(bodyName) ? 'Trustee' : 'Board Member',
            bodyName,
            holder,
            role,
            selection: 'elected',
            sourceUrl: pageUrl,
            asOf,
            quote: words(
              `${title} | ${bodyName} | ${holder.full}${role !== null ? ` (${role})` : ''}`,
            ),
            readOn: source.readOn,
          }),
        );
      }
      break;
    }
  }

  if (rows.length === 0) return null;
  rows.sort(
    (a, b) =>
      byteOrder(a.unit.name, b.unit.name) ||
      byteOrder(a.seat ?? '', b.seat ?? '') ||
      byteOrder(a.holder?.full ?? '', b.holder?.full ?? ''),
  );
  return { rows, unread };
}

/** Streams and parses the OCDE Orange County school boards JSON API. */
export async function readCaOcdeSchoolBoards(ctx: RunContext): Promise<DirectoryRead> {
  const directory = CA_OCDE_SCHOOL_BOARDS.key;
  const chunks: Uint8Array[] = [];
  const streamed = await ctx.fetcher.stream(
    {
      url: CA_OCDE_SCHOOL_BOARDS_URL,
      class: 'adapter',
      maxBytes: MAX_JSON_BYTES,
      state: 'CA',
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
  if (streamed.kind !== 'streamed') {
    return readFailure(directory, failureOf(CA_OCDE_SCHOOL_BOARDS_URL, streamed));
  }
  if (streamed.aborted || streamed.status !== 200) {
    return { kind: 'fetch_error', directory, url: streamed.finalUrl };
  }
  const rawJson = Buffer.concat(chunks).toString('utf8');
  const parsed = parseCaOcdeSchoolBoardsJson(rawJson, {
    sourceUrl: streamed.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length === 0) {
    return { kind: 'format', directory, url: streamed.finalUrl };
  }
  const clean = cleanRows(parsed.rows);
  const safeUnread = withoutContact(parsed.unread);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, 1, clean.droppedContact, safeUnread.length),
    refused: [],
    failed: [],
    unreadLines: safeUnread,
  };
}

export type CaOcdeCorroborationRow = {
  readonly directory: string;
  readonly unit_name: string;
  readonly unit_kind: string | null;
  readonly unit_county?: string | null | undefined;
  readonly body_name: string | null;
  readonly seat: string | null;
  readonly name: string | null;
  readonly first: string | null;
  readonly last: string | null;
  readonly term_end: string | null;
  readonly as_of?: string | undefined;
  readonly quote: string;
};

export type CaOcdeCertified2024Winner = {
  readonly boardName: string;
  readonly isCountyBoard?: boolean;
  readonly first: string;
  readonly last: string;
  readonly seat?: string | null;
  readonly termEnd?: string;
};

function foldOcdeToken(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, ' ')
    .trim();
}

function normalizeOcdeBoardKey(
  unitName: string,
  unitKind: string | null,
  bodyName: string | null,
): string {
  const nameFold = foldOcdeToken(unitName);
  const bodyFold = foldOcdeToken(bodyName ?? '');
  if (
    unitKind === 'county' ||
    nameFold === 'orange county board of education' ||
    nameFold === 'orange county office of education' ||
    (nameFold === 'orange' && bodyFold.includes('board of education'))
  ) {
    return 'county:orange-boe';
  }
  return nameFold
    .replace(/\busd\b/gu, 'unified school district')
    .replace(/\besd\b/gu, 'elementary school district')
    .replace(/\buhsd\b/gu, 'union high school district')
    .replace(/\bhsd\b/gu, 'high school district')
    .replace(/\bccd\b/gu, 'community college district')
    .replace(/\bdist\b/gu, 'district')
    .replace(/\s+/gu, ' ')
    .trim();
}

function ocdePersonKey(row: {
  readonly name?: string | null;
  readonly first?: string | null;
  readonly last?: string | null;
}): { readonly first3: string; readonly last: string } | null {
  let first = row.first ?? null;
  let last = row.last ?? null;
  if ((first === null || last === null) && row.name !== null && row.name !== undefined) {
    const parsed = parseName(row.name, 'auto');
    first ??= parsed.first;
    last ??= parsed.last;
  }
  const normFirst = foldOcdeToken(first ?? '').replace(/\s+/gu, '');
  const normLast = foldOcdeToken(last ?? '');
  if (normFirst.length < 3 || normLast === '') return null;
  return { first3: normFirst.slice(0, 3), last: normLast };
}

function isCorroborating2024SchoolRow(row: CaOcdeCorroborationRow): boolean {
  if (row.directory === CA_OCDE_SCHOOL_BOARDS.key) return false;
  if (row.term_end === null) return false;
  // Require a term running to December 2028 (4-year term from November 2024; excludes ended 2024 short terms).
  if (!/^2028(?:-12(?:-\d{2})?)?$/u.test(row.term_end)) return false;

  const isSchoolOrCountyBoe =
    row.unit_kind === 'school_district' ||
    (row.unit_kind === 'county' &&
      /\b(?:board of education|office of education|school board)\b/iu.test(
        [row.unit_name, row.body_name ?? ''].join(' '),
      ));
  if (!isSchoolOrCountyBoe) return false;

  if (
    row.unit_county !== undefined &&
    row.unit_county !== null &&
    foldOcdeToken(row.unit_county) !== 'orange' &&
    foldOcdeToken(row.unit_county) !== 'orange county'
  ) {
    return false;
  }

  const asOf2024 = row.as_of !== undefined && /^(?:2024-10|2024-11|2024-12)/u.test(row.as_of);
  const quote2024 =
    /\b2024-11-05\b|\bnovember\s+5,?\s+2024\b|\bappointed\s+in\s+lieu\b.*\b2024\b|\b2024\b.*\bappointed\s+in\s+lieu\b/iu.test(
      row.quote,
    );
  const is2024Source =
    row.directory === 'ca-ceda-2024-winners' ||
    (row.directory === 'ca-cfmr009-unopposed' && (asOf2024 || quote2024));

  return is2024Source || asOf2024 || quote2024;
}

/**
 * Corroborates pre-handover (`as_of < 2026-12-11`) undated `ca-ocde-school-boards` rows against
 * November 2024 school-board winners and 2024 unopposed-in-lieu appointees on the same board.
 *
 * - Matched members receive `term_end: '2028-12-08'` (so their non-up-in-2026 seats pass the
 *   California term guard immediately).
 * - Unmatched members on pre-handover pages remain undated (`term_end: null`) so the California
 *   term guard holds them until the OCDE page is updated on or after `2026-12-11`.
 * - Rows on OCDE pages already updated on or after `2026-12-11` are returned untouched.
 */
export function corroborateCaOcdeSchoolBoardRows<T extends CaOcdeCorroborationRow>(
  rows: readonly T[],
  certified2024Winners: readonly CaOcdeCertified2024Winner[] = [],
): { readonly rows: readonly T[]; readonly corroborated: number } {
  const hasPreHandoverOcde = rows.some(
    (row) =>
      row.directory === CA_OCDE_SCHOOL_BOARDS.key &&
      row.term_end === null &&
      (row.as_of === undefined || row.as_of < CA_OCDE_SCHOOL_2026_HANDOVER),
  );
  if (!hasPreHandoverOcde) {
    return { rows, corroborated: 0 };
  }

  type CorroborationHit = { readonly termEnd: string; readonly seat: string | null };
  const index = new Map<string, CorroborationHit>();

  for (const row of rows) {
    if (!isCorroborating2024SchoolRow(row)) continue;
    const person = ocdePersonKey(row);
    if (person === null) continue;
    const boardKey = normalizeOcdeBoardKey(row.unit_name, row.unit_kind, row.body_name);
    const key = `${boardKey}|${person.last}|${person.first3}`;
    const termEnd =
      row.term_end !== null && /^\d{4}-\d{2}-\d{2}$/u.test(row.term_end)
        ? row.term_end
        : CA_OCDE_2024_TERM_END;
    const existing = index.get(key);
    if (existing === undefined || (existing.seat === null && row.seat !== null)) {
      index.set(key, { termEnd, seat: row.seat });
    }
  }

  for (const winner of certified2024Winners) {
    const person = ocdePersonKey(winner);
    if (person === null) continue;
    const boardKey = normalizeOcdeBoardKey(
      winner.boardName,
      winner.isCountyBoard ? 'county' : 'school_district',
      winner.isCountyBoard ? 'Board of Education' : 'Board of Education',
    );
    const key = `${boardKey}|${person.last}|${person.first3}`;
    const termEnd = winner.termEnd ?? CA_OCDE_2024_TERM_END;
    const existing = index.get(key);
    if (existing === undefined || (existing.seat === null && (winner.seat ?? null) !== null)) {
      index.set(key, { termEnd, seat: winner.seat ?? null });
    }
  }

  if (index.size === 0) {
    return { rows, corroborated: 0 };
  }

  let corroborated = 0;
  const out = rows.map((row) => {
    if (row.directory !== CA_OCDE_SCHOOL_BOARDS.key) return row;
    if (row.term_end !== null) return row;
    if (row.as_of !== undefined && row.as_of >= CA_OCDE_SCHOOL_2026_HANDOVER) return row;
    const person = ocdePersonKey(row);
    if (person === null) return row;
    const boardKey = normalizeOcdeBoardKey(row.unit_name, row.unit_kind, row.body_name);
    const hit = index.get(`${boardKey}|${person.last}|${person.first3}`);
    if (hit === undefined) return row;
    corroborated += 1;
    return {
      ...row,
      term_end: hit.termEnd,
      ...(row.seat === null && hit.seat !== null ? { seat: hit.seat } : {}),
    };
  });

  return { rows: out, corroborated };
}
