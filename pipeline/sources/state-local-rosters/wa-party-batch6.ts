// Sitting Washington State Republican Party County Chairmen, State Committeewomen,
// and State Committeemen across all 39 Washington counties (RCW 29A.80.020-.030).
// Drops all mailto email hrefs and social links at parse time.
import { nameKey } from '@citizenrun/shared';
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  hasUnsafeComma,
  holderName,
  readFailure,
  rowCarriesContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, HolderName } from './types.ts';

export const SOURCE_IDS = ['wa-republican-county-officers'] as const;

const WAGOP_URL = 'https://wagop.org/state-committee-county-parties/';
const SEP = ' … ';

export const WA_REPUBLICAN_COUNTY_OFFICERS: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'WA',
  name: 'State Committee & County Parties - Washington State Republican Party',
  publisher: 'Washington State Republican Party',
  url: WAGOP_URL,
  hosts: ['wagop.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: 'https://wagop.org/privacy-policy/',
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'seat', 'holder', 'party'],
  notes:
    'Sitting Washington State Republican Party County Chairmen, State Committeewomen, and State Committeemen across all 39 counties. Reads only visible county heading, officer name, and role label; discards all mailto href attributes at parse time.',
};

export const WA_PARTY_BATCH5_SOURCES: readonly DirectorySource[] = [
  WA_REPUBLICAN_COUNTY_OFFICERS,
] as const;

const WA_COUNTIES = new Set<string>([
  'Adams',
  'Asotin',
  'Benton',
  'Chelan',
  'Clallam',
  'Clark',
  'Columbia',
  'Cowlitz',
  'Douglas',
  'Ferry',
  'Franklin',
  'Garfield',
  'Grant',
  'Grays Harbor',
  'Island',
  'Jefferson',
  'King',
  'Kitsap',
  'Kittitas',
  'Klickitat',
  'Lewis',
  'Lincoln',
  'Mason',
  'Okanogan',
  'Pacific',
  'Pend Oreille',
  'Pierce',
  'San Juan',
  'Skagit',
  'Skamania',
  'Snohomish',
  'Spokane',
  'Stevens',
  'Thurston',
  'Wahkiakum',
  'Walla Walla',
  'Whatcom',
  'Whitman',
  'Yakima',
]);

const NON_INCUMBENT =
  /\b(?:vacan\w*|open|unfilled|unknown|pending|resigned|deceased|interim|acting|former|removed|tbd|none)\b/iu;

const ENTRY_RE =
  /^(.+?),\s*(County\s+Chair(?:man|woman|person)?|Chair(?:man|woman|person)?|State\s+Committeewoman|State\s+Committeeman)$/iu;

function validDay(day: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(day)) return false;
  const t = Date.parse(day);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === day;
}

export function waPartyBatch5Period(day: string): boolean {
  return validDay(day) && day >= '2026-01-01' && day < '2028-07-01';
}

function cleanPerson(raw: string): HolderName | null {
  const cleaned = words(raw.replaceAll('\u00a0', ' ').replace(/[‘’]/gu, "'"));
  if (!cleaned || NON_INCUMBENT.test(cleaned)) return null;
  const holder = holderName(cleaned);
  if (!holder || holder.full !== cleaned || !holder.first || !holder.last) return null;
  if (hasUnsafeComma(cleaned, holder)) return null;
  return holder;
}

function normalizeRole(raw: string): string {
  const lower = words(raw).toLowerCase();
  if (lower === 'state committeewoman') return 'State Committeewoman';
  if (lower === 'state committeeman') return 'State Committeeman';
  if (lower.includes('chairwoman')) return 'County Chairwoman';
  return 'County Chairman';
}

function personId(holder: HolderName): string {
  return (
    nameKey(holder.first, holder.last) ??
    holder.full
      .normalize('NFKC')
      .toLowerCase()
      .replace(/[^\p{L}]/gu, '')
  );
}

export function parseWaRepublicanCountyOfficers(html: string, day: string): DirectoryRead {
  const key = SOURCE_IDS[0];
  const invalid = { kind: 'format', directory: key, url: WAGOP_URL } as const;
  if (!waPartyBatch5Period(day)) return invalid;

  const $ = load(html);
  if (!/State Committee/iu.test(words($('title').text()))) return invalid;

  const blocks = $('.fusion-text').toArray();
  const seenSeat = new Set<string>();
  const duplicateSeat = new Set<string>();
  const parsed: {
    readonly county: string;
    readonly role: string;
    readonly holder: HolderName;
    readonly quote: string;
  }[] = [];
  let totalItems = 0;

  for (const block of blocks) {
    const h2 = words($(block).find('h2').first().text());
    const county = h2.replace(/\s+County$/iu, '');
    if (!WA_COUNTIES.has(county)) continue;

    for (const li of $(block).find('ul li').toArray()) {
      const line = words($(li).text().replaceAll('\u00a0', ' '));
      if (!line) continue;
      totalItems++;
      if (NON_INCUMBENT.test(line)) continue;

      const m = ENTRY_RE.exec(line);
      if (!m?.[1] || !m[2]) continue;

      const holder = cleanPerson(m[1]);
      if (!holder) continue;

      const role = normalizeRole(m[2]);
      const seatKey = county.toLowerCase() + ':' + role.toLowerCase();
      if (seenSeat.has(seatKey)) {
        duplicateSeat.add(seatKey);
        continue;
      }
      seenSeat.add(seatKey);

      parsed.push({
        county,
        role,
        holder,
        quote: [county + ' County', holder.full, role].join(SEP),
      });
    }
  }

  if (parsed.length < 60) return invalid;

  const seenCountyPersonRole = new Set<string>();
  const candidates: DirectoryRow[] = [];
  for (const item of parsed) {
    const seatKey = item.county.toLowerCase() + ':' + item.role.toLowerCase();
    if (duplicateSeat.has(seatKey)) continue;
    const dedup = seatKey + ':' + personId(item.holder);
    if (seenCountyPersonRole.has(dedup)) continue;
    seenCountyPersonRole.add(dedup);

    const row = directoryRow({
      directory: key,
      unit: {
        state: 'WA',
        kind: null,
        name: `${item.county} County Republican Party`,
        county: item.county + ' County',
      },
      officeTitle: item.role,
      seat: `${item.county} County`,
      holder: item.holder,
      party: 'republican',
      sourceUrl: WAGOP_URL,
      quote: item.quote,
      readOn: day,
    });
    if (!rowCarriesContact(row)) candidates.push(row);
  }

  const { rows, droppedContact } = cleanRows(candidates);
  if (!rows.length) return invalid;
  return {
    kind: 'ok',
    directory: key,
    rows,
    counts: countsOf(rows, 1, droppedContact, Math.max(0, totalItems - rows.length)),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

export async function readWaRepublicanCountyOfficers(ctx: RunContext): Promise<DirectoryRead> {
  const key = SOURCE_IDS[0];
  if (!waPartyBatch5Period(ctx.today)) {
    return { kind: 'not_found', directory: key, url: WAGOP_URL };
  }
  const parts: Uint8Array[] = [];
  let total = 0;
  const maxBytes = 1_500_000;
  const result = await ctx.fetcher.stream(
    {
      url: WAGOP_URL,
      state: 'WA',
      class: 'adapter',
      transientStream: true,
      maxBytes,
      followRedirect: () => false,
    },
    async (body) => {
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array)) return 'abort';
        total += chunk.byteLength;
        if (total > maxBytes) return 'abort';
        parts.push(chunk);
      }
      return 'done';
    },
  );
  if (result.kind !== 'streamed') return readFailure(key, failureOf(WAGOP_URL, result));
  if (result.aborted || result.status !== 200 || result.finalUrl !== WAGOP_URL) {
    return { kind: 'fetch_error', directory: key, url: WAGOP_URL };
  }
  return parseWaRepublicanCountyOfficers(new TextDecoder().decode(Buffer.concat(parts)), ctx.today);
}
