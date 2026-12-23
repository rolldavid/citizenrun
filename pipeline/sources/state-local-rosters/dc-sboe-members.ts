// District of Columbia State Board of Education (SBOE) sitting elected members from the official
// Board Biographies page (`sboe.dc.gov/page/board-biographies`). Under D.C. Code § 38-2651, nine
// voting members are directly elected to four-year staggered terms: one At-Large member and one
// member from each of the eight wards. Student representatives (non-voting) are excluded.
//
// Reads only each `div.member` card's name, seat/role, and term years; no personal contact fields
// exist on the biographies listing.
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
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, DirectoryUnit } from './types.ts';

export const SOURCE_IDS = ['dc-sboe-members'] as const;

export const DC_SBOE_MEMBERS_URL = 'https://sboe.dc.gov/page/board-biographies';
export const DC_SBOE_MIN = 8;

export const DC_SBOE_MEMBERS: DirectorySource = {
  key: 'dc-sboe-members',
  state: 'DC',
  name: 'District of Columbia State Board of Education Members Directory',
  publisher: 'District of Columbia State Board of Education',
  url: DC_SBOE_MEMBERS_URL,
  hosts: ['sboe.dc.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://dc.gov/page/terms-and-conditions-use',
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: [
    'officeTitle',
    'bodyName',
    'seat',
    'holder',
    'role',
    'termStart',
    'termEnd',
    'termYears',
    'staggered',
    'selection',
  ],
  notes:
    'Single-page official directory of the nine directly elected voting members of the D.C. State Board of Education (At-Large and Wards 1–8) with officers and four-year staggered term ranges. Non-voting student representatives are excluded.',
};

const DC_SBOE_UNIT: DirectoryUnit = {
  state: 'DC',
  name: 'District of Columbia',
  kind: 'school_district',
  county: null,
};

const MAX_BYTES = 1_000_000;
const SEAT_RE = /^(?:(President|Vice\s+President)\s*,\s*)?(At-Large|Ward\s+[1-8])$/iu;
const TERM_RE = /^Term:\s*(\d{4})\s*[-–—]\s*(\d{4})$/iu;
const BLOCKED_NAME_RE =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|pending|none|tbd|open|student)\b/iu;

const IsoDateSchema = z.iso.date();

function seatRank(seat: string | null): number {
  if (seat === 'At-Large') return 0;
  const m = /^Ward\s+(\d+)$/u.exec(seat ?? '');
  return m !== null ? Number(m[1]) : 99;
}

/**
 * Parses the D.C. State Board of Education Board Biographies HTML into `DirectoryRow` entries.
 * Returns null if fewer than `minExpected` elected voting members are parsed or duplicate seats
 * appear.
 */
export function parseDcSboeMembersHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
  minExpected: number = DC_SBOE_MIN,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const cards = $('div.member').toArray();
  if (cards.length === 0) return null;

  const seenSeats = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const el of cards) {
    const paragraphs = $(el).find('p').toArray();
    const infoP = paragraphs.find(
      (p) => SEAT_RE.test(words($(p).text())) || /Term:/iu.test($(p).text()),
    );
    if (infoP === undefined) continue;

    const lines = ($(infoP).html() ?? '')
      .split(/<br\s*\/?>/iu)
      .map((part) => words(load(`<span>${part}</span>`).text()))
      .filter((line) => line !== '');
    if (lines.length < 2) continue;

    const rawName = lines[0] ?? '';
    const seatLine = lines[1] ?? '';
    const seatMatch = SEAT_RE.exec(seatLine);
    if (seatMatch === null) {
      unread.push(`unrecognized_seat:${rawName} | ${seatLine}`);
      continue;
    }

    const role = seatMatch[1] !== undefined ? words(seatMatch[1]) : null;
    const seat = words(seatMatch[2] ?? '');
    const seatKey = seat.toLowerCase();
    if (seenSeats.has(seatKey)) return null;
    seenSeats.add(seatKey);

    if (rawName === '' || BLOCKED_NAME_RE.test(rawName)) {
      unread.push(`${seat} | ${rawName}`);
      continue;
    }

    const holder = holderName(rawName);
    if (holder === null || hasUnsafeComma(rawName, holder)) {
      unread.push(`${seat} | ${rawName}`);
      continue;
    }

    let termStart: string | null = null;
    let termEnd: string | null = null;
    for (const line of lines.slice(2)) {
      const tm = TERM_RE.exec(line);
      if (tm !== null) {
        termStart = tm[1] ?? null;
        termEnd = tm[2] ?? null;
        break;
      }
    }

    rows.push(
      directoryRow({
        directory: DC_SBOE_MEMBERS.key,
        unit: DC_SBOE_UNIT,
        officeTitle: 'State Board of Education Member',
        bodyName: 'District of Columbia State Board of Education',
        seat,
        holder,
        role,
        termStart,
        termEnd,
        termYears: 4,
        staggered: true,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: `${holder.full} — ${seatLine}${termStart !== null && termEnd !== null ? ` (Term: ${termStart}-${termEnd})` : ''}`,
        readOn: source.readOn,
      }),
    );
  }

  if (rows.length < minExpected) return null;
  rows.sort((a, b) => seatRank(a.seat) - seatRank(b.seat));
  return { rows, unread };
}

/** Reads the D.C. State Board of Education Board Biographies page through the fetcher. */
export async function readDcSboeMembers(ctx: RunContext): Promise<DirectoryRead> {
  const directory = DC_SBOE_MEMBERS.key;
  const file = await fetchBody(ctx, DC_SBOE_MEMBERS_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'DC',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseDcSboeMembersHtml(html, {
    sourceUrl: file.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length === 0) {
    return { kind: 'format', directory, url: file.finalUrl };
  }
  const clean = cleanRows(parsed.rows);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, 1, clean.droppedContact, parsed.unread.length),
    refused: [],
    failed: [],
    unreadLines: [...parsed.unread],
  };
}
