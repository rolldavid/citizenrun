// Mesa, Arizona sitting elected Mayor and City Councilmembers across all 6 council districts from
// the official City of Mesa website (`https://www.mesaaz.gov/Government/Mayor-City-Council`).
//
// Under the Mesa City Charter, Mesa elects a Mayor at large and six City Councilmembers by
// single-member district. Reads only the official's name and Mayor / District seat label from the
// Mayor & City Council roster page; zero personal contact data is parsed or retained.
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

export const SOURCE_IDS = ['az-mesa-council'] as const;

export const AZ_MESA_COUNCIL_URL = 'https://www.mesaaz.gov/Government/Mayor-City-Council';
export const AZ_MESA_MIN_SEATS = 6;

export const AZ_MESA_COUNCIL: DirectorySource = {
  key: 'az-mesa-council',
  state: 'AZ',
  name: 'Mesa Mayor and City Council Roster',
  publisher: 'City of Mesa, Arizona',
  url: AZ_MESA_COUNCIL_URL,
  hosts: ['www.mesaaz.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.mesaaz.gov/Government/ADA-Policies-Disclaimer',
    sentence:
      'Official City of Mesa government roster of sitting elected Mayor and City Councilmembers; the city disclaimer page states no restriction on automated reading or reuse of public official rosters.',
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'role', 'selection'],
  notes:
    'Official single-page roster of the sitting elected Mayor of Mesa and all 6 City Councilmembers by district. Contains no personal contact data.',
};

const MAX_BYTES = 1_000_000;
const IsoDateSchema = z.iso.date();

const MAYOR_PREFIX_RE = /^Mayor\s+(.+)$/iu;
const COUNCILMEMBER_PREFIX_RE = /^(?:Vice\s+Mayor\s+|Councilmember\s+|Council\s+Member\s+)+(.+)$/iu;
const DISTRICT_RE = /\bDistrict\s+(\d)\b/iu;
const BLOCKED_NAME_RE =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|pending|none|tbd|open|mayor|councilmember|council|district)\b/iu;

/**
 * Parses the City of Mesa Mayor & City Council page HTML into `DirectoryRow` entries.
 * Returns null if fewer than `minSeats` sitting officials parse cleanly.
 */
export function parseAzMesaCouncilHtml(
  html: string,
  opts: { readonly sourceUrl: string; readonly readOn: string },
  minSeats: number | null = AZ_MESA_MIN_SEATS,
): {
  readonly rows: readonly DirectoryRow[];
  readonly droppedContact: number;
  readonly unread: readonly string[];
} | null {
  if (!IsoDateSchema.safeParse(opts.readOn).success) return null;
  const $ = load(html);

  const rawRows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  // Scan official roster links/cards under `/Government/Mayor-City-Council/`.
  const cards = $('a[href*="/Government/Mayor-City-Council/"]').toArray();
  if (cards.length === 0) return null;

  for (const a of cards) {
    const $a = $(a);
    const linkText = words($a.text());
    const cardText = words($a.closest('article, .card, .list-item-container, li, div').text());

    const mayorMatch = MAYOR_PREFIX_RE.exec(linkText);
    const memberMatch = !mayorMatch ? COUNCILMEMBER_PREFIX_RE.exec(linkText) : null;
    if (!mayorMatch && !memberMatch) continue;

    const rawTail = words((mayorMatch?.[1] ?? memberMatch?.[1] ?? '').trim());
    const rawName = words(
      rawTail
        .replace(/\s+Mayor\s+of\s+Mesa$/iu, '')
        .replace(/\s+District\s+\d+\s+Council\s*member$/iu, '')
        .replace(/\s+District\s+\d+$/iu, ''),
    );
    if (rawName === '' || BLOCKED_NAME_RE.test(rawName)) {
      unread.push(linkText);
      continue;
    }

    const holder = holderName(rawName);
    if (
      holder === null ||
      holder.first === null ||
      holder.last === null ||
      hasUnsafeComma(rawName, holder)
    ) {
      unread.push(linkText);
      continue;
    }

    if (mayorMatch) {
      if (seen.has('mayor')) continue;
      seen.add('mayor');
      rawRows.push(
        directoryRow({
          directory: AZ_MESA_COUNCIL.key,
          unit: { state: 'AZ', name: 'Mesa', kind: 'city', county: 'Maricopa County' },
          officeTitle: 'Mayor',
          bodyName: 'City Council',
          holder,
          selection: 'elected',
          sourceUrl: opts.sourceUrl,
          quote: `City of Mesa | Mayor | ${holder.full}`,
          readOn: opts.readOn,
        }),
      );
      continue;
    }

    const distMatch = DISTRICT_RE.exec(linkText) ?? DISTRICT_RE.exec(cardText);
    if (!distMatch?.[1]) continue;
    const distNum = Number(distMatch[1]);
    if (!Number.isInteger(distNum) || distNum < 1 || distNum > 6) continue;
    const seatKey = `district-${String(distNum)}`;
    if (seen.has(seatKey)) continue;
    seen.add(seatKey);

    const seat = `District ${String(distNum)}`;
    const role =
      /\bVice\s+Mayor\b/iu.test(linkText) || /\bVice\s+Mayor\b/iu.test(cardText)
        ? 'Vice Mayor'
        : null;
    rawRows.push(
      directoryRow({
        directory: AZ_MESA_COUNCIL.key,
        unit: { state: 'AZ', name: 'Mesa', kind: 'city', county: 'Maricopa County' },
        officeTitle: 'City Council',
        bodyName: 'City Council',
        seat,
        holder,
        role,
        selection: 'elected',
        sourceUrl: opts.sourceUrl,
        quote: `Mesa City Council | ${seat} | ${holder.full}${role ? ` (${role})` : ''}`,
        readOn: opts.readOn,
      }),
    );
  }

  if (rawRows.length === 0) return null;
  if (minSeats !== null && rawRows.length < minSeats) return null;

  rawRows.sort((a, b) => {
    if (a.officeTitle === 'Mayor' && b.officeTitle !== 'Mayor') return -1;
    if (b.officeTitle === 'Mayor' && a.officeTitle !== 'Mayor') return 1;
    const aNum = Number(/\d+/u.exec(a.seat ?? '')?.[0] ?? 0);
    const bNum = Number(/\d+/u.exec(b.seat ?? '')?.[0] ?? 0);
    return aNum - bNum;
  });
  const cleaned = cleanRows(rawRows);
  return { rows: cleaned.rows, droppedContact: cleaned.droppedContact, unread };
}

/** Fetches and parses the City of Mesa Mayor & City Council roster. */
export async function readAzMesaCouncil(ctx: RunContext): Promise<DirectoryRead> {
  const directory = AZ_MESA_COUNCIL.key;
  const page = await fetchBody(ctx, AZ_MESA_COUNCIL_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'AZ',
  });
  if (page.kind !== 'ok') return readFailure(directory, page);

  const html = Buffer.from(page.bytes).toString('utf8');
  const parsed = parseAzMesaCouncilHtml(html, {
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
