// Tennessee Firefly School Board Tracker (`https://tnfirefly.com/school-boards`) reader covering
// elected Tennessee school board members whose terms are still running (2027 or later), along with
// seat/district labels and verified board sizes across Tennessee school districts.
//
// Strict data-hygiene guards:
// 1. NEVER accept a member card that lacks an explicit printed end year (some tracker pages mix
//    in undated members from neighboring districts, such as Hardin/Haywood and Decatur).
// 2. Emit holder rows ONLY for members whose printed term ends in 2027 or later (and after
//    `readOn`). Seats whose terms ended in 2026 come from certified county election results.
// 3. Never read `.tf-district-board-member-contact` or any contact fields.
// 4. Compute board size strictly from dated member cards (never counting undated mixed-in rows).
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { cleanHolder } from './batch23-shared.ts';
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
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['tn-firefly-school-boards'] as const;

export const TN_FIREFLY_INDEX_URL = 'https://tnfirefly.com/school-boards';

export const TN_FIREFLY_SCHOOL_BOARDS: DirectorySource = {
  key: 'tn-firefly-school-boards',
  state: 'TN',
  name: 'Tennessee Firefly School Board Tracker',
  publisher: 'Tennessee Firefly',
  url: TN_FIREFLY_INDEX_URL,
  hosts: ['tnfirefly.com'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://tnfirefly.com/school-boards',
    sentence:
      'Tennessee Firefly School Board Tracker permits free reuse with attribution and a link back to Tennessee Firefly (up to 60 requests per minute).',
    readOn: '2026-12-30',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'role', 'termEnd', 'bodySize', 'asOf'],
  notes:
    'Reads Tennessee school board district pages from Tennessee Firefly, keeping only members with explicit printed end years of 2027 or later and dropping all contact blocks and undated mixed-in rows.',
};

const MAX_BYTES = 2_000_000;
const MIN_RUNNING_TERM_YEAR = 2027;
const IsoDateSchema = z.iso.date();

const MONTHS: Readonly<Record<string, string>> = {
  january: '01',
  february: '02',
  march: '03',
  april: '04',
  may: '05',
  june: '06',
  july: '07',
  august: '08',
  september: '09',
  october: '10',
  november: '11',
  december: '12',
};

const TERM_END_RE = /\bTerm\s+(?:was\s+set\s+to\s+)?ends?\s+(20\d{2})\b/iu;
const AS_OF_RE =
  /\bBoard\s+roster\s+as\s+of\s+(January|February|March|April|May|June|July|August|September|October|November|December)\s+(20\d{2})\b/iu;

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Discovers all `/school-boards/<slug>` district pages linked from the Tennessee Firefly index. */
export function parseTnFireflyIndexHtml(
  html: string,
  baseUrl: string = TN_FIREFLY_INDEX_URL,
): readonly string[] {
  const $ = load(html);
  const urls: string[] = [];
  const seen = new Set<string>();

  $('a[href]').each((_, el) => {
    const rawHref = ($(el).attr('href') ?? '').trim();
    if (rawHref === '' || rawHref.startsWith('#')) return;
    let resolved: string;
    try {
      resolved = new URL(rawHref, baseUrl).toString();
    } catch {
      return;
    }
    const safe = officialUrl(resolved);
    if (safe === null) return;
    const parsedUrl = new URL(safe);
    if (parsedUrl.hostname.toLowerCase() !== 'tnfirefly.com') return;
    const match = /^\/school-boards\/([a-z0-9-]+)\/?$/iu.exec(parsedUrl.pathname);
    if (!match?.[1]) return;
    const canonical = `https://tnfirefly.com/school-boards/${match[1].toLowerCase()}`;
    if (seen.has(canonical)) return;
    seen.add(canonical);
    urls.push(canonical);
  });

  urls.sort(byteOrder);
  return urls;
}

function normalizeDistrictName(raw: string): string {
  return words(
    raw
      .replace(/\s*\|\s*Tennessee\s+Firefly.*$/iu, '')
      .replace(/\s+Board\s+of\s+Education$/iu, '')
      .replace(/\s+School\s+Board$/iu, ''),
  );
}

function parseSeatLabel(raw: string): {
  readonly label: string | null;
  readonly num: number | null;
} {
  const text = words(raw);
  if (text === '') return { label: null, num: null };
  const distMatch = /\b(?:District|Zone|Position|Seat)\s+(\d{1,2})\b/iu.exec(text);
  if (distMatch?.[1]) {
    const num = Number.parseInt(distMatch[1], 10);
    return { label: `District ${String(num)}`, num };
  }
  if (/\bAt[\s-]*Large\b/iu.test(text)) {
    return { label: 'At-Large', num: null };
  }
  return { label: text.length <= 40 ? text : null, num: null };
}

export type TnFireflyBoardParseResult = {
  readonly districtName: string;
  readonly asOf: string | null;
  readonly datedTotalCount: number;
  readonly undatedSkippedCount: number;
  readonly bodySize: number | null;
  readonly rows: readonly DirectoryRow[];
  readonly unread: readonly string[];
};

/**
 * Parses one Tennessee Firefly school board district page. Strictly requires a printed end year
 * on every accepted card, keeps only members whose term runs in 2027 or later, drops contact
 * blocks, and derives board size exclusively from dated member cards.
 */
export function parseTnFireflyBoardHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): TnFireflyBoardParseResult | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);

  const rawHeading = words($('h1').first().text()) || words($('title').first().text());
  const districtName = normalizeDistrictName(rawHeading);
  if (districtName === '') return null;

  const pageText = words(
    $('main').first().length > 0 ? $('main').first().text() : $('body').text(),
  );
  const asOfMatch = AS_OF_RE.exec(pageText);
  const asOf =
    asOfMatch?.[1] && asOfMatch[2]
      ? `${asOfMatch[2]}-${MONTHS[asOfMatch[1].toLowerCase()] ?? '01'}`
      : null;

  const cards = $(
    '.tf-district-board-roster > li.tf-district-board-member, li.tf-district-board-member',
  ).toArray();
  if (cards.length === 0) return null;

  type ParsedCard = {
    readonly holder: NonNullable<ReturnType<typeof cleanHolder>>;
    readonly role: string | null;
    readonly seat: string | null;
    readonly seatNum: number | null;
    readonly endYear: number;
  };

  const datedCards: ParsedCard[] = [];
  const seenNames = new Set<string>();
  const unread: string[] = [];
  let undatedSkippedCount = 0;

  for (const cardEl of cards) {
    const card = $(cardEl);
    // Explicitly ignore `.tf-district-board-member-contact` so contact fields are never read.
    const rawName = words(card.find('.tf-district-board-member-head h3, h3').first().text());
    const rawRole = words(card.find('.tf-district-board-member-position').first().text());
    const rawSeat = words(card.find('.tf-district-board-member-seat').first().text());
    const rawTerm = words(card.find('.tf-district-board-member-term').first().text());

    if (rawName === '') continue;

    // Strict guard: never take a name without a printed end year from this source.
    const termMatch = TERM_END_RE.exec(rawTerm);
    if (!termMatch?.[1]) {
      undatedSkippedCount += 1;
      continue;
    }
    const endYear = Number.parseInt(termMatch[1], 10);
    if (endYear < 2020 || endYear > 2036) {
      undatedSkippedCount += 1;
      continue;
    }

    const holder = cleanHolder(rawName);
    if (holder === null) {
      unread.push(`${districtName}: ${rawName}`);
      continue;
    }

    const key = holder.full.toLowerCase();
    if (seenNames.has(key)) continue;
    seenNames.add(key);

    const seatInfo = parseSeatLabel(rawSeat);
    const role = rawRole !== '' && rawRole.length <= 40 ? rawRole : null;
    datedCards.push({
      holder,
      role,
      seat: seatInfo.label,
      seatNum: seatInfo.num,
      endYear,
    });
  }

  const datedTotalCount = datedCards.length;
  const hasEnded2026 = datedCards.some((c) => c.endYear === 2026);
  const runningCards = datedCards.filter((c) => c.endYear >= MIN_RUNNING_TERM_YEAR);

  // Derive board size only from clean dated rosters representing a full board (both staggered
  // cohorts present, or >= 3 dated members with zero undated mixed-in rows) and within realistic
  // Tennessee school board bounds (3..15 seats).
  const maxDistrictNum = datedCards.reduce(
    (max, c) => (c.seatNum !== null && c.seatNum > max ? c.seatNum : max),
    0,
  );
  const bodySize =
    datedTotalCount >= 3 &&
    datedTotalCount <= 15 &&
    ((hasEnded2026 && runningCards.length > 0) || undatedSkippedCount === 0) &&
    (maxDistrictNum === 0 || maxDistrictNum <= 15)
      ? datedTotalCount
      : null;

  const rows: DirectoryRow[] = runningCards.map((c) =>
    directoryRow({
      directory: TN_FIREFLY_SCHOOL_BOARDS.key,
      unit: { state: 'TN', name: districtName, kind: 'school_district', county: null },
      officeTitle: 'School Board',
      bodyName: `${districtName} Board of Education`,
      seat: c.seat,
      holder: c.holder,
      role: c.role,
      termEnd: String(c.endYear),
      bodySize,
      asOf,
      selection: 'elected',
      sourceUrl: source.sourceUrl,
      quote: `${districtName} School Board${c.seat ? ` (${c.seat})` : ''}: ${c.holder.full}, Term ends ${String(c.endYear)} (Tennessee Firefly)`,
      readOn: source.readOn,
    }),
  );

  rows.sort(
    (a, b) =>
      byteOrder(a.seat ?? '', b.seat ?? '') ||
      byteOrder(a.holder?.full.toLowerCase() ?? '', b.holder?.full.toLowerCase() ?? ''),
  );

  return {
    districtName,
    asOf,
    datedTotalCount,
    undatedSkippedCount,
    bodySize,
    rows,
    unread,
  };
}

/** Fetches the Tennessee Firefly School Board Tracker index and parses all district pages. */
export async function readTnFireflySchoolBoards(
  ctx: RunContext,
  opts?: {
    readonly indexUrl?: string;
    readonly urls?: readonly string[];
    readonly maxBoards?: number;
  },
): Promise<DirectoryRead> {
  const indexUrl = opts?.indexUrl ?? TN_FIREFLY_INDEX_URL;
  let urls = opts?.urls;
  let documents = 0;

  if (urls === undefined) {
    const index = await fetchBody(ctx, indexUrl, {
      class: 'adapter',
      maxBytes: MAX_BYTES,
      state: 'TN',
    });
    if (index.kind !== 'ok') return readFailure(TN_FIREFLY_SCHOOL_BOARDS.key, index);
    documents += 1;
    urls = parseTnFireflyIndexHtml(new TextDecoder().decode(index.bytes), index.finalUrl);
  }

  if (urls.length === 0) {
    return { kind: 'format', directory: TN_FIREFLY_SCHOOL_BOARDS.key, url: indexUrl };
  }

  const targets = opts?.maxBoards !== undefined ? urls.slice(0, opts.maxBoards) : urls;
  const allRows: DirectoryRow[] = [];
  const allUnread: string[] = [];
  const refused: string[] = [];
  const failed: string[] = [];

  for (const url of targets) {
    const body = await fetchBody(ctx, url, { class: 'adapter', maxBytes: MAX_BYTES, state: 'TN' });
    if (body.kind === 'refused') {
      refused.push(url);
      break;
    }
    if (body.kind !== 'ok') {
      failed.push(url);
      continue;
    }
    documents += 1;
    const parsed = parseTnFireflyBoardHtml(new TextDecoder().decode(body.bytes), {
      sourceUrl: body.finalUrl,
      readOn: ctx.today,
    });
    if (parsed === null) {
      failed.push(url);
      continue;
    }
    allRows.push(...parsed.rows);
    allUnread.push(...parsed.unread);
  }

  if (allRows.length === 0) {
    if (refused.length > 0) {
      return {
        kind: 'refused',
        directory: TN_FIREFLY_SCHOOL_BOARDS.key,
        url: refused[0] ?? indexUrl,
        status: null,
      };
    }
    return { kind: 'format', directory: TN_FIREFLY_SCHOOL_BOARDS.key, url: indexUrl };
  }

  const cleaned = cleanRows(allRows);
  const unreadLines = withoutContact(allUnread);
  return {
    kind: 'ok',
    directory: TN_FIREFLY_SCHOOL_BOARDS.key,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, documents, cleaned.droppedContact, unreadLines.length),
    refused,
    failed,
    unreadLines,
  };
}
