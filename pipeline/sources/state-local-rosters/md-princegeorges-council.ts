// Prince George's County, Maryland sitting elected County Council members across all 9
// councilmanic districts and 2 at-large seats from the official Prince George's County Council
// website (`https://pgccouncil.us/27/The-Council`).
//
// Reads only each councilmember's name, leadership role (`Chair` / `Vice Chair`), and district or
// at-large seat label from `h3.subhead2` headings; zero personal contact data is parsed or
// retained, and every emitted row passes `cleanRows`.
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
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['md-princegeorges-council'] as const;

export const MD_PRINCEGEORGES_COUNCIL_URL = 'https://pgccouncil.us/27/The-Council';
export const MD_PRINCEGEORGES_MIN_SEATS = 8;

export const MD_PRINCEGEORGES_COUNCIL: DirectorySource = {
  key: 'md-princegeorges-council',
  state: 'MD',
  name: "Prince George's County Council Roster",
  publisher: "Prince George's County Council, Maryland",
  url: MD_PRINCEGEORGES_COUNCIL_URL,
  hosts: ['pgccouncil.us'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'role', 'selection'],
  notes:
    "Official single-page roster of all 11 sitting elected Prince George's County Council members (9 districts and 2 at-large). Contains no contact fields.",
};

const MAX_BYTES = 1_000_000;
const IsoDateSchema = z.iso.date();

const DISTRICT_RE = /\bDistrict\s+(\d{1,2})\b/iu;
const AT_LARGE_RE = /\bAt[-\s]?Large\b/iu;
const ROLE_SUFFIX_RE = /,\s*(Vice\s+Chair|Chair|Chairwoman|Chairman|President)\s*$/iu;
const BLOCKED_NAME_RE =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|pending|none|tbd|open|council|member|district)\b/iu;

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses the Prince George's County Council HTML into `DirectoryRow` entries.
 * Returns null if fewer than `minSeats` councilmembers parse cleanly.
 */
export function parseMdPrinceGeorgesCouncilHtml(
  html: string,
  opts: { readonly sourceUrl: string; readonly readOn: string },
  minSeats: number | null = MD_PRINCEGEORGES_MIN_SEATS,
): {
  readonly rows: readonly DirectoryRow[];
  readonly droppedContact: number;
  readonly unread: readonly string[];
} | null {
  if (!IsoDateSchema.safeParse(opts.readOn).success) return null;
  const $ = load(html);
  const headings = $('h3.subhead2').toArray();
  if (headings.length === 0) return null;

  const rawRows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  for (const h3 of headings) {
    const $h3 = $(h3).clone();
    $h3.find('br').replaceWith(' ');
    const fullText = words($h3.text());
    if (fullText === '') continue;

    let seat: string | null = null;
    const distMatch = DISTRICT_RE.exec(fullText);
    if (distMatch?.[1]) {
      const n = Number(distMatch[1]);
      if (Number.isInteger(n) && n >= 1 && n <= 9) {
        seat = `District ${String(n)}`;
      }
    } else if (AT_LARGE_RE.test(fullText)) {
      seat = 'At Large';
    }
    if (seat === null) continue;

    // Strip seat label from the heading text to isolate the member name and optional Chair role.
    const nameBlock = words(fullText.replace(DISTRICT_RE, '').replace(AT_LARGE_RE, ''));

    let role: string | null = null;
    const roleMatch = ROLE_SUFFIX_RE.exec(nameBlock);
    if (roleMatch?.[1]) {
      role = words(roleMatch[1]);
    }
    const rawName = words(nameBlock.replace(ROLE_SUFFIX_RE, ''));

    if (rawName === '' || BLOCKED_NAME_RE.test(rawName)) {
      unread.push(`${seat} | ${rawName}`);
      continue;
    }

    const holder = holderName(rawName);
    if (
      holder === null ||
      holder.first === null ||
      holder.last === null ||
      hasUnsafeComma(rawName, holder)
    ) {
      unread.push(`${seat} | ${rawName}`);
      continue;
    }

    const dedupKey = `${seat.toLowerCase()}|${holder.full.toLowerCase()}`;
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);

    rawRows.push(
      directoryRow({
        directory: MD_PRINCEGEORGES_COUNCIL.key,
        unit: { state: 'MD', name: "Prince George's County", kind: 'county', county: null },
        officeTitle: 'County Council',
        bodyName: 'County Council',
        seat,
        holder,
        role,
        selection: 'elected',
        sourceUrl: opts.sourceUrl,
        quote: `Prince George's County Council | ${seat} | ${holder.full}${role ? ` (${role})` : ''}`,
        readOn: opts.readOn,
      }),
    );
  }

  if (rawRows.length === 0) return null;
  if (minSeats !== null && rawRows.length < minSeats) return null;

  rawRows.sort(
    (a, b) =>
      byteOrder(a.seat ?? '', b.seat ?? '') ||
      byteOrder(a.holder?.full ?? '', b.holder?.full ?? ''),
  );
  const cleaned = cleanRows(rawRows);
  return { rows: cleaned.rows, droppedContact: cleaned.droppedContact, unread };
}

/** Fetches and parses the Prince George's County Council roster. */
export async function readMdPrinceGeorgesCouncil(ctx: RunContext): Promise<DirectoryRead> {
  const directory = MD_PRINCEGEORGES_COUNCIL.key;
  const page = await fetchBody(ctx, MD_PRINCEGEORGES_COUNCIL_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'MD',
  });
  if (page.kind !== 'ok') return readFailure(directory, page);

  const html = Buffer.from(page.bytes).toString('utf8');
  const parsed = parseMdPrinceGeorgesCouncilHtml(html, {
    sourceUrl: page.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length === 0) {
    return { kind: 'format', directory, url: page.finalUrl };
  }

  return {
    kind: 'ok',
    directory,
    rows: parsed.rows,
    counts: countsOf(parsed.rows, 1, parsed.droppedContact, parsed.unread.length),
    refused: [],
    failed: [],
    unreadLines: parsed.unread,
  };
}
