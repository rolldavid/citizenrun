// Sitting Illinois Democratic County Party Chairs across Illinois counties published by
// the Illinois Democratic County Chairs' Association (IDCCA) on idcca.org (10 ILCS 5/7-8).
// Reads only county name and sitting chair name; zero personal contact fields are retained.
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

export const SOURCE_IDS = ['il-democratic-county-chairs'] as const;

const DIRECTORY = SOURCE_IDS[0];
const IDCCA_URL = 'https://idcca.org/about/county-chairs/';
const SEP = ' … ';
const MAX_HTML_BYTES = 3_500_000;

export const IL_DEMOCRATIC_COUNTY_CHAIRS: DirectorySource = {
  key: DIRECTORY,
  state: 'IL',
  name: 'County Chairs — Illinois Democratic County Chairs Association',
  publisher: "Illinois Democratic County Chairs' Association",
  url: IDCCA_URL,
  hosts: ['idcca.org'],
  form: 'html',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-23' },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'party'],
  notes:
    'Sitting Democratic County Party Chairs across Illinois counties published by the Illinois Democratic County Chairs Association. Reads only county name and chair name with zero personal contact fields.',
};

export const IL_PARTY_BATCH14_SOURCES: readonly DirectorySource[] = [
  IL_DEMOCRATIC_COUNTY_CHAIRS,
] as const;

const IL_COUNTIES = new Set<string>([
  'Adams',
  'Alexander',
  'Bond',
  'Boone',
  'Brown',
  'Bureau',
  'Calhoun',
  'Carroll',
  'Cass',
  'Champaign',
  'Christian',
  'Clark',
  'Clay',
  'Clinton',
  'Coles',
  'Cook',
  'Crawford',
  'Cumberland',
  'DeKalb',
  'DeWitt',
  'Douglas',
  'DuPage',
  'Edgar',
  'Edwards',
  'Effingham',
  'Fayette',
  'Ford',
  'Franklin',
  'Fulton',
  'Gallatin',
  'Greene',
  'Grundy',
  'Hamilton',
  'Hancock',
  'Hardin',
  'Henderson',
  'Henry',
  'Iroquois',
  'Jackson',
  'Jasper',
  'Jefferson',
  'Jersey',
  'Jo Daviess',
  'Johnson',
  'Kane',
  'Kankakee',
  'Kendall',
  'Knox',
  'LaSalle',
  'Lake',
  'Lawrence',
  'Lee',
  'Livingston',
  'Logan',
  'Macon',
  'Macoupin',
  'Madison',
  'Marion',
  'Marshall',
  'Mason',
  'Massac',
  'McDonough',
  'McHenry',
  'McLean',
  'Menard',
  'Mercer',
  'Monroe',
  'Montgomery',
  'Morgan',
  'Moultrie',
  'Ogle',
  'Peoria',
  'Perry',
  'Piatt',
  'Pike',
  'Pope',
  'Pulaski',
  'Putnam',
  'Randolph',
  'Richland',
  'Rock Island',
  'Saline',
  'Sangamon',
  'Schuyler',
  'Scott',
  'Shelby',
  'St. Clair',
  'Stark',
  'Stephenson',
  'Tazewell',
  'Union',
  'Vermilion',
  'Wabash',
  'Warren',
  'Washington',
  'Wayne',
  'White',
  'Whiteside',
  'Will',
  'Williamson',
  'Winnebago',
  'Woodford',
]);

const COUNTY_CANON = new Map<string, string>(
  [...IL_COUNTIES].map((c) => [c.toLowerCase().replace(/[^a-z]/gu, ''), c]),
);

const NON_INCUMBENT =
  /\b(?:vacan\w*|open|unfilled|unknown|pending|resigned|deceased|interim|acting|former|removed|tbd|none|contact)\b/iu;

function validDay(day: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(day)) return false;
  const t = Date.parse(day);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === day;
}

export function ilPartyBatch14Period(day: string): boolean {
  return validDay(day) && day >= '2026-01-01' && day < '2030-07-01';
}

function cleanPerson(raw: string): HolderName | null {
  const cleaned = words(
    raw
      .replaceAll('\u00a0', ' ')
      .replace(/[‘’]/gu, "'")
      .replace(/[“”]/gu, '"')
      .replace(/^(?:Dr\.?|Hon\.?|Honorable|Rev\.?|Sen\.?|Rep\.?|Mayor)\s+/iu, ''),
  );
  if (!cleaned || NON_INCUMBENT.test(cleaned)) return null;
  const holder = holderName(cleaned);
  if (!holder || holder.full !== cleaned || !holder.first || !holder.last) return null;
  if (hasUnsafeComma(cleaned, holder)) return null;
  return holder;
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

function canonicalIlCounty(raw: string): string | null {
  const stripped = words(raw)
    .replace(/\s+County$/iu, '')
    .trim();
  const norm = stripped.toLowerCase().replace(/[^a-z]/gu, '');
  return COUNTY_CANON.get(norm) ?? null;
}

export function parseIlDemocraticCountyChairs(html: string, day: string): DirectoryRead {
  const invalid = { kind: 'format', directory: DIRECTORY, url: IDCCA_URL } as const;
  if (!ilPartyBatch14Period(day)) return invalid;

  const $ = load(html);
  if (!/County Chairs/iu.test(words($('title').text()))) return invalid;

  const cards = $('.frm8').toArray();
  const seenCounties = new Set<string>();
  const duplicateCounties = new Set<string>();
  const parsed: {
    readonly county: string;
    readonly holder: HolderName;
    readonly quote: string;
  }[] = [];
  let unread = 0;

  for (const card of cards) {
    const parts = $(card)
      .children()
      .toArray()
      .map((el) => words($(el).text()))
      .filter(Boolean);
    if (parts.length < 2) continue;

    const rawName = parts[0] ?? '';
    const rawCounty = parts[1] ?? '';
    const county = canonicalIlCounty(rawCounty);
    if (!county) {
      unread++;
      continue;
    }

    const holder = cleanPerson(rawName);
    if (!holder) {
      unread++;
      continue;
    }

    if (seenCounties.has(county)) {
      duplicateCounties.add(county);
      continue;
    }
    seenCounties.add(county);

    parsed.push({
      county,
      holder,
      quote: [`${county} County`, holder.full].join(SEP),
    });
  }

  if (parsed.length < 50) return invalid;

  const seenPeople = new Set<string>();
  const ambiguousPeople = new Set<string>();
  for (const item of parsed) {
    const pid = personId(item.holder);
    if (seenPeople.has(pid)) ambiguousPeople.add(pid);
    seenPeople.add(pid);
  }

  const candidates: DirectoryRow[] = [];
  for (const item of parsed) {
    if (duplicateCounties.has(item.county) || ambiguousPeople.has(personId(item.holder))) continue;
    const row = directoryRow({
      directory: DIRECTORY,
      unit: {
        state: 'IL',
        kind: null,
        name: `${item.county} County Democratic Party`,
        county: `${item.county} County`,
      },
      officeTitle: 'County Party Chair',
      bodyName: `${item.county} County Democratic Central Committee`,
      seat: `${item.county} County`,
      holder: item.holder,
      party: 'democratic',
      sourceUrl: IDCCA_URL,
      quote: item.quote,
      readOn: day,
    });
    if (!rowCarriesContact(row)) candidates.push(row);
  }

  const { rows, droppedContact } = cleanRows(candidates);
  if (!rows.length) return invalid;
  return {
    kind: 'ok',
    directory: DIRECTORY,
    rows,
    counts: countsOf(rows, 1, droppedContact, unread),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

export async function readIlDemocraticCountyChairs(ctx: RunContext): Promise<DirectoryRead> {
  if (!ilPartyBatch14Period(ctx.today)) {
    return { kind: 'not_found', directory: DIRECTORY, url: IDCCA_URL };
  }
  const parts: Uint8Array[] = [];
  let total = 0;
  const result = await ctx.fetcher.stream(
    {
      url: IDCCA_URL,
      state: 'IL',
      class: 'adapter',
      transientStream: true,
      maxBytes: MAX_HTML_BYTES,
      followRedirect: (to) => {
        const u = URL.parse(to);
        return u?.protocol === 'https:' && u.hostname === 'idcca.org';
      },
    },
    async (body) => {
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array) || (total += chunk.byteLength) > MAX_HTML_BYTES) {
          return 'abort';
        }
        parts.push(chunk);
      }
      return 'done';
    },
  );
  if (result.kind !== 'streamed') return readFailure(DIRECTORY, failureOf(IDCCA_URL, result));
  if (result.aborted || result.status !== 200) {
    return { kind: 'fetch_error', directory: DIRECTORY, url: IDCCA_URL };
  }
  return parseIlDemocraticCountyChairs(new TextDecoder().decode(Buffer.concat(parts)), ctx.today);
}
