// Sitting elected school district and community college district governing board members across
// Orange County, California from the Orange County Department of Education (OCDE) Online
// Directory WordPress REST API (`directory.ocde.us/wp-json/wp/v2/pages`).
//
// Streams the JSON response in memory (`transientStream: true`) so district street addresses and
// phone numbers in columns 2 and 3 of each board table are never cached. Reads only the member
// name and board officer role from the first column of each Board of Education / Board of Trustees
// / Governing Board table (and the 5 Trustee Area seats on the Orange County Board of Education),
// strictly excluding vacant seats and student representatives.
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
