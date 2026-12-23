// Sitting elected members of the Toledo City Council (Districts 1–6 and 6 At-Large seats) from
// the official City of Toledo Council Members directory
// (`toledo.oh.gov/government/city-council/council-members`).
//
// Reads only the council-member link text (`<Name>, [Council President, ]District N | At-Large`);
// no contact details are parsed or retained.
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

export const SOURCE_IDS = ['oh-toledo-council'] as const;

export const OH_TOLEDO_COUNCIL_URL =
  'https://toledo.oh.gov/government/city-council/council-members';
export const OH_TOLEDO_SEAT_COUNT = 12;

export const OH_TOLEDO_COUNCIL: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'OH',
  name: 'Toledo City Council Members Directory',
  publisher: 'City of Toledo',
  url: OH_TOLEDO_COUNCIL_URL,
  hosts: ['toledo.oh.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://toledo.oh.gov/privacy-policy',
    sentence:
      'The City of Toledo privacy policy cites Ohio Revised Code 149.43 public records law with no restriction on reading or reusing public council directories.',
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'role', 'selection'],
  notes:
    'Official Toledo City Council directory listing all 6 district members and 6 at-large members. Reads only member names, titles, and seats.',
};

const MAX_BYTES = 500_000;
const MEMBER_HREF_RE = /\/government\/city-council\/council-members\/[^/?#]+$/iu;
const SEAT_PART_RE = /^(District\s+[1-6]|At-Large)$/iu;
const PREFIX_RE = /^(?:Dr\.?\s+|Council\s+Member\s+|Councilmember\s+)/iu;
const BLOCKED_NAME =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|pending|none|tbd|open)\b/iu;
const IsoDateSchema = z.iso.date();

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses the Toledo City Council Members directory HTML into sitting `DirectoryRow` entries.
 */
export function parseOhToledoCouncilHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const links = $('a[href]')
    .filter((_i, el) => MEMBER_HREF_RE.test(($(el).attr('href') ?? '').trim()))
    .toArray();
  if (links.length === 0) return null;

  const seenDistricts = new Set<string>();
  const seenHolders = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const el of links) {
    const label = words($(el).text());
    if (label === '') continue;
    const parts = label.split(',').map((p) => words(p));
    if (parts.length < 2) continue;

    const lastPart = parts[parts.length - 1] ?? '';
    const seatMatch = SEAT_PART_RE.exec(lastPart);
    if (seatMatch === null) continue;

    const seatRaw = seatMatch[1] ?? '';
    const seat = /^at-large$/iu.test(seatRaw) ? 'At Large' : seatRaw;
    if (seat.startsWith('District ')) {
      if (seenDistricts.has(seat)) continue;
      seenDistricts.add(seat);
    }

    const rawName = words((parts[0] ?? '').replace(PREFIX_RE, ''));
    const rolePart = parts.length >= 3 ? words(parts.slice(1, -1).join(', ')) : null;
    if (rawName === '' || BLOCKED_NAME.test(rawName)) {
      unread.push(`${seat} | ${label}`);
      continue;
    }

    const holder = holderName(rawName);
    if (
      holder === null ||
      holder.first === null ||
      holder.last === null ||
      hasUnsafeComma(rawName, holder)
    ) {
      unread.push(`${seat} | ${label}`);
      continue;
    }

    const holderKey = holder.full.toLowerCase();
    if (seenHolders.has(holderKey)) continue;
    seenHolders.add(holderKey);

    rows.push(
      directoryRow({
        directory: OH_TOLEDO_COUNCIL.key,
        unit: { state: 'OH', name: 'Toledo', kind: 'city', county: 'Lucas' },
        officeTitle: 'Council Member',
        bodyName: 'City Council',
        seat,
        holder,
        role: rolePart !== null && rolePart !== '' ? rolePart : null,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: words(`Toledo City Council | ${label}`),
        readOn: source.readOn,
      }),
    );
  }

  if (rows.length === 0 || rows.length > OH_TOLEDO_SEAT_COUNT) return null;
  rows.sort((a, b) =>
    byteOrder(`${a.seat ?? ''}|${a.holder?.full ?? ''}`, `${b.seat ?? ''}|${b.holder?.full ?? ''}`),
  );
  return { rows, unread };
}

/** Reads Toledo City Council sitting members through the fetcher. */
export async function readOhToledoCouncil(ctx: RunContext): Promise<DirectoryRead> {
  const directory = OH_TOLEDO_COUNCIL.key;
  const file = await fetchBody(ctx, OH_TOLEDO_COUNCIL_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'OH',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseOhToledoCouncilHtml(html, {
    sourceUrl: file.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length < 6) {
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
