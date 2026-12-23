// Sitting Idaho Democratic Party county central committee officers &
// legislative district chairs (Idaho Code §§ 34-502, 34-503):
// 1. County Chairs, State Committeemen, and State Committeewomen across all 44 counties
// 2. Legislative District Chairs across all 35 Idaho legislative districts
// Drops all email buttons, websites, and social links at parse time.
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

export const SOURCE_IDS = [
  'id-democratic-county-officers',
  'id-democratic-legislative-district-chairs',
] as const;

const COUNTY_URL = 'https://idahodems.org/find-your-county-party/';
const DISTRICT_URL = 'https://idahodems.org/find-your-district-party/';
const SEP = ' … ';

export const ID_DEMOCRATIC_COUNTY_OFFICERS: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'ID',
  name: 'Find Your County Party | Idaho Democratic Party',
  publisher: 'Idaho Democratic Party',
  url: COUNTY_URL,
  hosts: ['idahodems.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: 'https://idahodems.org/privacypolicy/',
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'seat', 'holder', 'party'],
  notes:
    'Sitting Idaho Democratic Party County Chairs, State Committeemen, and State Committeewomen across all 44 Idaho counties (Idaho Code § 34-502). Drops all SEND EMAIL mailto links and external site links at parse time.',
};

export const ID_DEMOCRATIC_LEGISLATIVE_DISTRICT_CHAIRS: DirectorySource = {
  key: SOURCE_IDS[1],
  state: 'ID',
  name: 'Find Your District Party | Idaho Democratic Party',
  publisher: 'Idaho Democratic Party',
  url: DISTRICT_URL,
  hosts: ['idahodems.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: 'https://idahodems.org/privacypolicy/',
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'seat', 'holder', 'party'],
  notes:
    'Sitting Idaho Democratic Party Legislative District Chairs across all 35 Idaho legislative districts (Idaho Code § 34-503). Drops all SEND EMAIL mailto links at parse time.',
};

export const ID_PARTY_BATCH2_SOURCES: readonly DirectorySource[] = [
  ID_DEMOCRATIC_COUNTY_OFFICERS,
  ID_DEMOCRATIC_LEGISLATIVE_DISTRICT_CHAIRS,
] as const;

const ID_COUNTIES = new Set<string>([
  'Ada',
  'Adams',
  'Bannock',
  'Bear Lake',
  'Benewah',
  'Bingham',
  'Blaine',
  'Boise',
  'Bonner',
  'Bonneville',
  'Boundary',
  'Butte',
  'Camas',
  'Canyon',
  'Caribou',
  'Cassia',
  'Clark',
  'Clearwater',
  'Custer',
  'Elmore',
  'Franklin',
  'Fremont',
  'Gem',
  'Gooding',
  'Idaho',
  'Jefferson',
  'Jerome',
  'Kootenai',
  'Latah',
  'Lemhi',
  'Lewis',
  'Lincoln',
  'Madison',
  'Minidoka',
  'Nez Perce',
  'Oneida',
  'Owyhee',
  'Payette',
  'Power',
  'Shoshone',
  'Teton',
  'Twin Falls',
  'Valley',
  'Washington',
]);

const ROLE_LABELS: Readonly<Record<string, string>> = {
  CHAIR: 'County Chair',
  CHAIRMAN: 'County Chair',
  CHAIRWOMAN: 'County Chair',
  'VICE CHAIR': 'County Vice Chair',
  COMMITTEEMAN: 'State Committeeman',
  COMMITTEEWOMAN: 'State Committeewoman',
  'STATE COMMITTEEMAN': 'State Committeeman',
  'STATE COMMITTEEWOMAN': 'State Committeewoman',
};

const NON_INCUMBENT =
  /\b(?:vacan\w*|open|unfilled|unknown|pending|resigned|deceased|interim|acting|former|removed|tbd|none|contact)\b/iu;

function validDay(day: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(day)) return false;
  const t = Date.parse(day);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === day;
}

export function idPartyBatch2Period(day: string): boolean {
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

function personId(holder: HolderName): string {
  return (
    nameKey(holder.first, holder.last) ??
    holder.full
      .normalize('NFKC')
      .toLowerCase()
      .replace(/[^\p{L}]/gu, '')
  );
}

// --- 1. Idaho Democratic County Party Officers ---

export function parseIdDemocraticCountyOfficers(html: string, day: string): DirectoryRead {
  const key = SOURCE_IDS[0];
  const invalid = { kind: 'format', directory: key, url: COUNTY_URL } as const;
  if (!idPartyBatch2Period(day)) return invalid;

  const $ = load(html);
  if (!/Find Your County Party/iu.test(words($('title').text()))) return invalid;

  const cards = $('.fusion-column-wrapper').toArray();
  const seenSeat = new Set<string>();
  const duplicateSeat = new Set<string>();
  const parsed: {
    readonly county: string;
    readonly role: string;
    readonly holder: HolderName;
    readonly quote: string;
  }[] = [];
  let totalPairs = 0;

  for (const card of cards) {
    const heading = words($(card).find('h2,h3,h4').first().text());
    const county = heading.replace(/\s+County$/iu, '');
    if (!ID_COUNTIES.has(county)) continue;

    const paragraphs = $(card)
      .find('.fusion-text p')
      .toArray()
      .map((p) => words($(p).text()))
      .filter(Boolean);

    for (let i = 0; i < paragraphs.length - 1; i++) {
      const label = (paragraphs[i] ?? '').toUpperCase();
      const role = ROLE_LABELS[label];
      if (!role) continue;
      const value = paragraphs[i + 1] ?? '';
      if (ROLE_LABELS[value.toUpperCase()]) continue;
      i++;
      totalPairs++;

      const holder = cleanPerson(value);
      if (!holder) continue;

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
        quote: [county + ' County', role, holder.full].join(SEP),
      });
    }
  }

  if (parsed.length < 40) return invalid;

  const candidates: DirectoryRow[] = [];
  for (const item of parsed) {
    const seatKey = item.county.toLowerCase() + ':' + item.role.toLowerCase();
    if (duplicateSeat.has(seatKey)) continue;
    const row = directoryRow({
      directory: key,
      unit: {
        state: 'ID',
        kind: null,
        name: `${item.county} County Democratic Party`,
        county: item.county + ' County',
      },
      officeTitle: item.role,
      seat: `${item.county} County`,
      holder: item.holder,
      party: 'democratic',
      sourceUrl: COUNTY_URL,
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
    counts: countsOf(rows, 1, droppedContact, Math.max(0, totalPairs - rows.length)),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

// --- 2. Idaho Democratic Legislative District Chairs ---

export function parseIdDemocraticDistrictChairs(html: string, day: string): DirectoryRead {
  const key = SOURCE_IDS[1];
  const invalid = { kind: 'format', directory: key, url: DISTRICT_URL } as const;
  if (!idPartyBatch2Period(day)) return invalid;

  const $ = load(html);
  if (!/Find Your District Party/iu.test(words($('title').text()))) return invalid;

  const cards = $('.fusion-column-wrapper').toArray();
  const seenDistrict = new Set<string>();
  const duplicateDistrict = new Set<string>();
  const parsed: {
    readonly district: string;
    readonly holder: HolderName;
    readonly quote: string;
  }[] = [];
  let totalDistricts = 0;

  for (const card of cards) {
    const heading = words($(card).find('h2,h3,h4').first().text());
    const dm = /^(?:Legislative\s+)?District\s+([1-9]|[12]\d|3[0-5])$/iu.exec(heading);
    if (!dm?.[1]) continue;
    const district = 'Legislative District ' + dm[1];
    totalDistricts++;

    const paragraphs = $(card)
      .find('.fusion-text p')
      .toArray()
      .map((p) => words($(p).text()))
      .filter(Boolean);

    for (let i = 0; i < paragraphs.length - 1; i++) {
      const label = (paragraphs[i] ?? '').toUpperCase();
      if (label !== 'CHAIR' && label !== 'CHAIRMAN' && label !== 'CHAIRWOMAN') continue;
      const value = paragraphs[i + 1] ?? '';
      i++;

      const holder = cleanPerson(value);
      if (!holder) continue;

      if (seenDistrict.has(district)) {
        duplicateDistrict.add(district);
        continue;
      }
      seenDistrict.add(district);

      parsed.push({
        district,
        holder,
        quote: [district, 'Chair', holder.full].join(SEP),
      });
    }
  }

  if (parsed.length < 20) return invalid;

  const seenPeople = new Set<string>();
  const ambiguousPeople = new Set<string>();
  for (const item of parsed) {
    const pk = personId(item.holder);
    if (seenPeople.has(pk)) ambiguousPeople.add(pk);
    seenPeople.add(pk);
  }

  const candidates: DirectoryRow[] = [];
  for (const item of parsed) {
    if (duplicateDistrict.has(item.district) || ambiguousPeople.has(personId(item.holder))) {
      continue;
    }
    const row = directoryRow({
      directory: key,
      unit: {
        state: 'ID',
        kind: null,
        name: 'Idaho Democratic Party',
        county: null,
      },
      officeTitle: `Legislative District Chair, ${item.district}`,
      seat: item.district,
      holder: item.holder,
      party: 'democratic',
      sourceUrl: DISTRICT_URL,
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
    counts: countsOf(rows, 1, droppedContact, Math.max(0, totalDistricts - rows.length)),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

// --- Network Readers ---

async function fetchHtml(
  ctx: RunContext,
  directory: string,
  url: string,
  maxBytes: number,
): Promise<string | DirectoryRead> {
  const parts: Uint8Array[] = [];
  let total = 0;
  const result = await ctx.fetcher.stream(
    {
      url,
      state: 'ID',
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
  if (result.kind !== 'streamed') return readFailure(directory, failureOf(url, result));
  if (result.aborted || result.status !== 200 || result.finalUrl !== url) {
    return { kind: 'fetch_error', directory, url };
  }
  return new TextDecoder().decode(Buffer.concat(parts));
}

export async function readIdDemocraticCountyOfficers(ctx: RunContext): Promise<DirectoryRead> {
  const key = SOURCE_IDS[0];
  if (!idPartyBatch2Period(ctx.today)) {
    return { kind: 'not_found', directory: key, url: COUNTY_URL };
  }
  const html = await fetchHtml(ctx, key, COUNTY_URL, 1_500_000);
  if (typeof html !== 'string') return html;
  return parseIdDemocraticCountyOfficers(html, ctx.today);
}

export async function readIdDemocraticDistrictChairs(ctx: RunContext): Promise<DirectoryRead> {
  const key = SOURCE_IDS[1];
  if (!idPartyBatch2Period(ctx.today)) {
    return { kind: 'not_found', directory: key, url: DISTRICT_URL };
  }
  const html = await fetchHtml(ctx, key, DISTRICT_URL, 1_500_000);
  if (typeof html !== 'string') return html;
  return parseIdDemocraticDistrictChairs(html, ctx.today);
}
