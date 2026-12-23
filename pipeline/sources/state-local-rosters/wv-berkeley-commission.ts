// Sitting County Commissioners of Berkeley County, West Virginia, from the County's public
// County Commission page (`berkeleywv.org/160/County-Commission`).
// Reads only each commissioner's name, role (President, Vice-President, Member), and stated
// Magisterial District from the staff directory cards. Email links and photos are never read.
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

export const SOURCE_IDS = ['wv-berkeley-commission'] as const;

export const WV_BERKELEY_URL = 'https://berkeleywv.org/160/County-Commission';

export const WV_BERKELEY_COMMISSION: DirectorySource = {
  key: 'wv-berkeley-commission',
  state: 'WV',
  name: 'Berkeley County Commission',
  publisher: 'Berkeley County, West Virginia',
  url: WV_BERKELEY_URL,
  hosts: ['berkeleywv.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: 'https://berkeleywv.org/copyright',
    sentence: null,
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'role', 'bodySize', 'termYears', 'selection'],
  notes:
    'Reads the five countywide-elected Berkeley County Commissioners (and stated body size and six-year term length) from the official County Commission page. Drops email links at parse and excludes vacant, interim, or appointed entries.',
};

const MAX_BYTES = 1_000_000;
const IsoDateSchema = z.iso.date();

const BLOCKED_NAME =
  /\b(?:vacant|vacancy|interim|acting|appointed|pending|unfilled|unknown|tbd|open|none|elect)\b/iu;

const COMMISSION_ROLE = /^Commission\s+(President|Vice-President|Member)$/iu;
const MAGISTERIAL_DISTRICTS = new Set([
  'Adam Stephen District',
  'Norborne District',
  'Potomac District',
  'Shenandoah District',
  'Tuscarora District',
  'Valley District',
]);

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses Berkeley County Commission h-card entries from `berkeleywv.org/160/County-Commission`.
 * Returns null if the expected five-member commission header or member cards are missing.
 */
export function parseBerkeleyCommission(
  html: string,
  readOn: string,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(readOn).success) return null;
  const $ = load(html);
  const bodyText = words($('body').text());
  const hasFiveMemberTermQuote =
    /Berkeley County Commission is comprised of five members elected by countywide vote to serve six-year terms/iu.test(
      bodyText,
    );

  const cards = $('li.widgetItem.h-card').toArray();
  if (cards.length === 0) return null;

  const seenNames = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const card of cards) {
    const rawName = words($(card).find('.p-name').first().text());
    const rawRole = words($(card).find('.p-job-title').first().text());
    const rawDistrict = words($(card).find('.p-note').first().text());
    if (rawName === '' || rawRole === '') continue;

    const roleMatch = COMMISSION_ROLE.exec(rawRole);
    if (roleMatch?.[1] === undefined) continue;

    if (BLOCKED_NAME.test(rawName)) {
      unread.push(`${rawRole} | ${rawName}`);
      continue;
    }

    const holder = holderName(rawName);
    if (holder === null || hasUnsafeComma(rawName, holder)) {
      unread.push(`${rawRole} | ${rawName}`);
      continue;
    }

    const dedupeKey = holder.full.toLowerCase();
    if (seenNames.has(dedupeKey)) {
      unread.push(`duplicate:${holder.full}`);
      continue;
    }
    seenNames.add(dedupeKey);

    const districtNote = MAGISTERIAL_DISTRICTS.has(rawDistrict) ? rawDistrict : null;
    const quoteParts = [rawName, rawRole, ...(districtNote === null ? [] : [districtNote])];

    rows.push(
      directoryRow({
        directory: WV_BERKELEY_COMMISSION.key,
        unit: { state: 'WV', name: 'Berkeley County', kind: 'county', county: null },
        officeTitle: 'County Commissioner',
        bodyName: 'County Commission',
        role: roleMatch[1],
        holder,
        selection: 'elected',
        bodySize: hasFiveMemberTermQuote ? 5 : null,
        termYears: hasFiveMemberTermQuote ? 6 : null,
        sourceUrl: WV_BERKELEY_URL,
        quote: words(quoteParts.join(' | ')),
        readOn,
      }),
    );
  }

  if (rows.length === 0 || rows.length > 5) return null;
  rows.sort((a, b) => byteOrder(a.holder?.full ?? '', b.holder?.full ?? ''));
  return { rows, unread };
}

/** Reads sitting Berkeley County Commissioners through the fetcher. */
export async function readBerkeleyCommission(ctx: RunContext): Promise<DirectoryRead> {
  const directory = WV_BERKELEY_COMMISSION.key;
  const format = { kind: 'format', directory, url: WV_BERKELEY_URL } as const;

  const body = await fetchBody(ctx, WV_BERKELEY_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'WV',
  });
  if (body.kind !== 'ok') return readFailure(directory, body);
  if (body.finalUrl !== WV_BERKELEY_URL) return format;

  const parsed = parseBerkeleyCommission(new TextDecoder().decode(body.bytes), ctx.today);
  if (parsed === null) return format;

  const clean = cleanRows(parsed.rows);
  if (clean.rows.length === 0) return format;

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
