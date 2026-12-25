// Accelerate Indiana Municipalities publishes this JSON as its directory's
// table data. Municipal membership is a freshness screen, never a term.
// Council names are published only when cross-checked against Purdue Indiana
// LTAP's public local agency directory.
import { nameKey } from '@citizenrun/shared';
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import {
  countsOf,
  directoryRow,
  failureOf,
  holderName,
  readFailure,
  rowCarriesContact,
  words,
  type DirectoryRead,
  type DirectoryRow,
} from './types.ts';

export const IN_AIM = {
  key: 'in-aim-municipal',
  url: 'https://aimindiana.org/directory/municipal/',
  file: 'https://aimindiana.org/wp-content/uploads/e3_aim_helper/directory.json',
};

export const IN_LTAP = {
  page: 'https://inltaptraining.azurewebsites.net/public/directory.html',
  url: 'https://inltaptraining.azurewebsites.net/data/Directory/Search',
};

// City and odd-year town terms from November 2023 run through December 31, 2027.
// Even-year 2026-voting towns (and Attica and Covington) are held separately below.
export const aimPeriod = (day: string) => day >= '2026-12-21' && day < '2028-01-01';

export function inUnitKey(name: string) {
  return name
    .toLowerCase()
    .replace(/[’']/gu, '')
    .replace(/\bst\.?\s+/gu, 'saint ')
    .replace(/\bmt\.?\s+/gu, 'mount ')
    .replace(/[-.]/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
}

// Cities and towns with municipal offices on the November 2026 general ballot
// (IC 3-10-7-2.7). Hold those seats until 2026 results confirm their holders.
const IN_2026_CITIES = new Set(['attica', 'covington'].map(inUnitKey));

const IN_2026_CLERK_TOWNS = new Set(
  [
    'Advance',
    'Akron',
    'Alamo',
    'Ambia',
    'Birdseye',
    'Boswell',
    'Brook',
    'Brooklyn',
    'Campbellsburg',
    'Cayuga',
    'Center Point',
    'Clear Lake',
    'Clifford',
    'Converse',
    'Crane',
    'Dana',
    'Dayton',
    'Dillsboro',
    'Dublin',
    'Earl Park',
    'Elberfeld',
    'Elizabethtown',
    'Fairland',
    'Francesville',
    'Fulton',
    'Galveston',
    'Georgetown',
    'Glenwood',
    'Goodland',
    'Greentown',
    'Hamlet',
    'Hanover',
    'Huntertown',
    'Kentland',
    'Kewanna',
    'Knightstown',
    'Lynnville',
    'Milford',
    'Monroe City',
    'Monrovia',
    'Montezuma',
    'Morgantown',
    'Morocco',
    'Mount Ayr',
    'New Pekin',
    'New Richmond',
    'New Ross',
    'Newport',
    'North Salem',
    'Ogden Dunes',
    'Orland',
    'Otterbein',
    'Oxford',
    'Paragon',
    'Perrysville',
    'Pine Village',
    "Prince's Lakes",
    'Rockville',
    'Sandborn',
    'Shoals',
    'Spurgeon',
    'Sunman',
    'Tennyson',
    'Thorntown',
    'Ulen',
    'Versailles',
    'Waveland',
    'West Lebanon',
    'Williamsport',
    'Wingate',
    'Winslow',
    'Zanesville',
  ].map(inUnitKey),
);

const IN_2026_COUNCIL_TOWNS = new Set(
  [
    'Advance',
    'Akron',
    'Alamo',
    'Albany',
    'Albion',
    'Ambia',
    'Arcadia',
    'Argos',
    'Atlanta',
    'Avilla',
    'Avon',
    'Bargersville',
    'Birdseye',
    'Borden',
    'Boswell',
    'Bourbon',
    'Bristol',
    'Brook',
    'Brooklyn',
    'Brookville',
    'Brownsburg',
    'Campbellsburg',
    'Cayuga',
    'Cedar Lake',
    'Center Point',
    'Chandler',
    'Churubusco',
    'Cicero',
    'Clarks Hill',
    'Clayton',
    'Clear Lake',
    'Clifford',
    'Cloverdale',
    'Converse',
    'Crane',
    'Cromwell',
    'Culver',
    'Daleville',
    'Dana',
    'Danville',
    'Dayton',
    'DeMotte',
    'Dillsboro',
    'Dublin',
    'Dyer',
    'Earl Park',
    'Edinburgh',
    'Elberfeld',
    'Elizabethtown',
    'Ellettsville',
    'Fairland',
    'Fairmount',
    'Fairview Park',
    'Farmersburg',
    'Flora',
    'Fortville',
    'Fountain City',
    'Fowler',
    'Francesville',
    'Fremont',
    'Fulton',
    'Galveston',
    'Geneva',
    'Georgetown',
    'Glenwood',
    'Goodland',
    'Grabill',
    'Greentown',
    'Greenville',
    'Hagerstown',
    'Hamilton',
    'Hamlet',
    'Hanover',
    'Hope',
    'Huntertown',
    'Ingalls',
    'Kempton',
    'Kentland',
    'Kewanna',
    'Kingman',
    'Kirklin',
    'Knightstown',
    'Kouts',
    'Lagrange',
    'Lapel',
    'Leo-Cedarville',
    'Linden',
    'Lizton',
    'Long Beach',
    'Lowell',
    'Lynnville',
    'Markle',
    'Matthews',
    'McCordsville',
    'Middlebury',
    'Middletown',
    'Milan',
    'Milford',
    'Monroe City',
    'Monrovia',
    'Montezuma',
    'Mooresville',
    'Morgantown',
    'Morocco',
    'Morristown',
    'Mount Ayr',
    'Nashville',
    'New Carlisle',
    'New Pekin',
    'New Richmond',
    'New Ross',
    'New Whiteland',
    'Newburgh',
    'Newport',
    'North Judson',
    'North Liberty',
    'North Salem',
    'Odon',
    'Ogden Dunes',
    'Orland',
    'Osgood',
    'Ossian',
    'Otterbein',
    'Oxford',
    'Paragon',
    'Pendleton',
    'Pennville',
    'Perrysville',
    'Pine Village',
    'Pittsboro',
    'Plainfield',
    "Prince's Lakes",
    'Redkey',
    'Ridgeville',
    'Roanoke',
    'Rockville',
    'Roseland',
    'Royal Center',
    'Salamonia',
    'Sandborn',
    'Santa Claus',
    'Schererville',
    'Shadeland',
    'Sheridan',
    'Shipshewana',
    'Shoals',
    'Spiceland',
    'Spurgeon',
    'St. John',
    'St. Paul',
    'State Line City',
    'Summitville',
    'Sunman',
    'Syracuse',
    'Tennyson',
    'Thorntown',
    'Topeka',
    'Ulen',
    'Universal',
    'Upland',
    'Versailles',
    'Wakarusa',
    'Walkerton',
    'Walton',
    'Warren',
    'Waterloo',
    'Waveland',
    'West Lebanon',
    'Williamsport',
    'Winamac',
    'Winfield',
    'Wingate',
    'Winona Lake',
    'Winslow',
    'Wolcottville',
    'Worthington',
    'Yorktown',
    'Zanesville',
  ].map(inUnitKey),
);

export function isHeld2026Officer(place: string, category: string, title: string) {
  const key = inUnitKey(place);
  if (category !== 'Town' && IN_2026_CITIES.has(key)) return true;
  if (category === 'Town' && title === 'Clerk/Treasurer' && IN_2026_CLERK_TOWNS.has(key))
    return true;
  return false;
}

export function isHeld2026Council(place: string, category: string) {
  const key = inUnitKey(place);
  if (category !== 'Town') return IN_2026_CITIES.has(key);
  return IN_2026_COUNCIL_TOWNS.has(key);
}

const entry = z.object({
  Name: z.string(),
  County: z.string(),
  Class: z.string(),
  State: z.string(),
  StreetState: z.string(),
  MemberDescription: z.string(),
  MemberExpiration: z.string(),
  Mayor: z.string(),
  CityClerk: z.string(),
  ClerkTreas: z.string(),
  Councilmembers: z.string().optional(),
});

export function splitCouncilmembers(raw: string): string[] {
  const cleaned = words(raw);
  if (!cleaned || cleaned.toLowerCase() === 'null') return [];
  const parts = cleaned
    .split(/[,;]+/u)
    .map((p) => words(p))
    .filter(Boolean);
  const out: string[] = [];
  for (const part of parts) {
    if (/^(?:Jr\.?|Sr\.?|II|III|IV|V)$/iu.test(part) && out.length > 0) {
      out[out.length - 1] = `${out[out.length - 1] ?? ''}, ${part}`;
    } else {
      out.push(part);
    }
  }
  return out;
}

export type LtapCouncilEntry = {
  readonly place: string;
  readonly county: string | null;
  readonly kind: 'town' | 'city';
  readonly surname: string;
};

export type LtapCouncilIndex = {
  readonly byPlaceCounty: ReadonlyMap<string, ReadonlySet<string>>;
  readonly byPlace: ReadonlyMap<string, ReadonlySet<string> | null>;
};

const surnameKey = (last: string) => last.toLowerCase().replace(/[^a-z]/g, '');

export function ltapRequestBody(agencyTypeId: 1 | 2, start: number, draw = 1, length = 1000) {
  return JSON.stringify({
    draw,
    start,
    length,
    columns: [],
    order: [],
    search: { value: '', regex: false },
    showFavorites: false,
    searchText: null,
    agencyId: null,
    countyNumber: null,
    agencyTypeId,
    location: null,
    allowLocation: true,
  });
}

// LTAP titles contain common spelling variants such as "Coincil" and "Councel".
const LTAP_COUNCIL_INCLUDE =
  /\b(?:council\w*|coincil\w*|councel\w*|counicl\w*|alder(?:man|woman|person)|town\s+board|board\s+(?:member|president|vice\s+president)|trustee)\b/iu;
const LTAP_COUNCIL_EXCLUDE =
  /\b(?:clerk|treasurer|mayor|attorney|manager|administrator|superintendent|director|engineer|planner|police|fire|street|water|sewer|utility|utilities|marshal|assistant|deputy|secretary|staff|inspector|coordinator|judge|prosecutor|auditor|assessor|recorder|coroner|surveyor|sheriff|zoning|plan\s+commission|park\s+board|redevelopment|bza|building|finance|controller)\b/iu;

export function isLtapCouncilTitle(title: string) {
  const text = words(title);
  return LTAP_COUNCIL_INCLUDE.test(text) && !LTAP_COUNCIL_EXCLUDE.test(text);
}

// Official Indiana 1-based county numbering (1..92, matching Census FIPS 18001..18183 where
// St. Joseph sorts as Saint Joseph at 71 before Scott at 72).
export const IN_COUNTIES: readonly string[] = Object.freeze([
  'Adams',
  'Allen',
  'Bartholomew',
  'Benton',
  'Blackford',
  'Boone',
  'Brown',
  'Carroll',
  'Cass',
  'Clark',
  'Clay',
  'Clinton',
  'Crawford',
  'Daviess',
  'Dearborn',
  'Decatur',
  'DeKalb',
  'Delaware',
  'Dubois',
  'Elkhart',
  'Fayette',
  'Floyd',
  'Fountain',
  'Franklin',
  'Fulton',
  'Gibson',
  'Grant',
  'Greene',
  'Hamilton',
  'Hancock',
  'Harrison',
  'Hendricks',
  'Henry',
  'Howard',
  'Huntington',
  'Jackson',
  'Jasper',
  'Jay',
  'Jefferson',
  'Jennings',
  'Johnson',
  'Knox',
  'Kosciusko',
  'LaGrange',
  'Lake',
  'LaPorte',
  'Lawrence',
  'Madison',
  'Marion',
  'Marshall',
  'Martin',
  'Miami',
  'Monroe',
  'Montgomery',
  'Morgan',
  'Newton',
  'Noble',
  'Ohio',
  'Orange',
  'Owen',
  'Parke',
  'Perry',
  'Pike',
  'Porter',
  'Posey',
  'Pulaski',
  'Putnam',
  'Randolph',
  'Ripley',
  'Rush',
  'St. Joseph',
  'Scott',
  'Shelby',
  'Spencer',
  'Starke',
  'Steuben',
  'Sullivan',
  'Switzerland',
  'Tippecanoe',
  'Tipton',
  'Union',
  'Vanderburgh',
  'Vermillion',
  'Vigo',
  'Wabash',
  'Warren',
  'Warrick',
  'Washington',
  'Wayne',
  'Wells',
  'White',
  'Whitley',
]);

/** Resolves an Indiana county name or 1..92 county number (numeric or string) to the county name. */
export function inCountyName(raw: string | number | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'number') {
    if (!Number.isInteger(raw) || raw < 1 || raw > IN_COUNTIES.length) return null;
    return IN_COUNTIES[raw - 1] ?? null;
  }
  const cleaned = cleanCountyName(raw);
  if (cleaned === '') return null;
  if (/^\d{1,2}$/u.test(cleaned)) {
    const num = Number(cleaned);
    return num >= 1 && num <= IN_COUNTIES.length ? (IN_COUNTIES[num - 1] ?? null) : null;
  }
  return cleaned;
}

const ltapCountyValue = z.union([z.string(), z.number().int()]).nullish();

// Parse only non-contact fields; unknown fields (email, phone, address) are stripped by Zod.
const ltapRowSchema = z.object({
  fullName: z.string().nullish(),
  name: z.string().nullish(),
  firstName: z.string().nullish(),
  lastName: z.string().nullish(),
  title: z.string().nullish(),
  position: z.string().nullish(),
  agencyName: z.string().nullish(),
  agency: z.string().nullish(),
  countyName: ltapCountyValue,
  county: ltapCountyValue,
  countyNumber: ltapCountyValue,
});

const ltapPageSchema = z.object({
  recordsTotal: z.number().int().nonnegative().optional(),
  recordsFiltered: z.number().int().nonnegative().optional(),
  data: z.array(ltapRowSchema),
});

function cleanAgencyName(raw: string) {
  return words(raw)
    .replace(/^(?:Town|City)\s+of\s+/iu, '')
    .replace(/\s+(?:Town|City)$/iu, '')
    .trim();
}

function cleanCountyName(raw: string) {
  return words(raw)
    .replace(/\s+County$/iu, '')
    .trim();
}

export function parseLtapResponse(
  json: string,
  kind: 'town' | 'city',
): { entries: LtapCouncilEntry[]; total: number; rawCount: number } | null {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return null;
  }
  const parsed = ltapPageSchema.safeParse(raw);
  if (!parsed.success) return null;
  const entries: LtapCouncilEntry[] = [];
  for (const r of parsed.data.data) {
    const title = words(r.title ?? r.position ?? '');
    if (!title || !isLtapCouncilTitle(title)) continue;
    const place = cleanAgencyName(r.agencyName ?? r.agency ?? '');
    if (!place) continue;
    const county = inCountyName(r.countyName ?? r.county ?? r.countyNumber);
    const fullRaw = words(
      r.fullName ?? r.name ?? [r.firstName ?? '', r.lastName ?? ''].filter(Boolean).join(' '),
    );
    const holder = holderName(fullRaw);
    const last = holder?.last ?? (r.lastName ? words(r.lastName) : null);
    if (!last) continue;
    const surname = surnameKey(last);
    if (!surname) continue;
    entries.push({ place, county, kind, surname });
  }
  return {
    entries,
    total: parsed.data.recordsFiltered ?? parsed.data.recordsTotal ?? parsed.data.data.length,
    rawCount: parsed.data.data.length,
  };
}

export function buildLtapCouncilIndex(entries: readonly LtapCouncilEntry[]): LtapCouncilIndex {
  const byPlaceCounty = new Map<string, Set<string>>();
  const placeCounties = new Map<string, Set<string>>();
  const byPlaceRaw = new Map<string, Set<string>>();
  for (const e of entries) {
    const pKey = inUnitKey(e.place) + '|' + e.kind;
    if (e.county) {
      const cKey = inUnitKey(e.place) + '|' + inUnitKey(e.county) + '|' + e.kind;
      const set = byPlaceCounty.get(cKey) ?? new Set<string>();
      set.add(e.surname);
      byPlaceCounty.set(cKey, set);
      const counties = placeCounties.get(pKey) ?? new Set<string>();
      counties.add(inUnitKey(e.county));
      placeCounties.set(pKey, counties);
    }
    const pSet = byPlaceRaw.get(pKey) ?? new Set<string>();
    pSet.add(e.surname);
    byPlaceRaw.set(pKey, pSet);
  }
  const byPlace = new Map<string, Set<string> | null>();
  for (const [pKey, names] of byPlaceRaw) {
    const counties = placeCounties.get(pKey);
    byPlace.set(pKey, counties && counties.size > 1 ? null : names);
  }
  return { byPlaceCounty, byPlace };
}

export function ltapAgrees(
  index: LtapCouncilIndex,
  place: string,
  county: string,
  kind: 'town' | 'city',
  last: string,
) {
  const surname = surnameKey(last);
  if (!surname) return false;
  const cSet = index.byPlaceCounty.get(inUnitKey(place) + '|' + inUnitKey(county) + '|' + kind);
  if (cSet) return cSet.has(surname);
  const pSet = index.byPlace.get(inUnitKey(place) + '|' + kind);
  return pSet ? pSet.has(surname) : false;
}

export function aimPage(html: string) {
  const $ = load(html);
  const header = $('table#partners tr')
    .first()
    .find('th')
    .toArray()
    .map((el) => words($(el).text()));
  if (
    header.slice(0, 12).join('|') !==
    'Municipality|Population|County|Class|Website|Phone|Mayor:|Clerk:|Controller:|Town/City Manager:|Clerk/Treasurer:|Council Members:'
  )
    return false;
  const scripts = $('script:not([src])')
    .toArray()
    .map((el) => $(el).text())
    .filter((s) => s.includes(new URL(IN_AIM.file).pathname));
  const code = scripts[0] ?? '';
  return (
    scripts.length === 1 &&
    /"url"\s*:\s*"\/wp-content\/uploads\/e3_aim_helper\/directory\.json"/.test(code) &&
    ['Mayor', 'CityClerk', 'ClerkTreas'].every((field) =>
      new RegExp('"data"\\s*:\\s*"' + field + '"').test(code),
    )
  );
}

export function aimFact(
  place: string,
  county: string,
  category: string,
  title: string,
  raw: string,
  day: string,
) {
  const town = category === 'Town';
  const council = title === 'Councilmember';
  if (
    !aimPeriod(day) ||
    !['2nd', '3rd', 'Town'].includes(category) ||
    ![place, county].every(
      (v) => v.length <= 80 && /^[A-Z][A-Za-z .'’-]*[A-Za-z]$/.test(v) && v !== 'Null',
    ) ||
    !(
      council ||
      (title === 'Mayor' ? !town : title === (category === '2nd' ? 'Clerk' : 'Clerk/Treasurer'))
    )
  )
    return null;
  const full = raw.replace(/(?:,\s*(?:CMO|IAMC|CMC|MMC|IAMCA|CPFA|CPFIM))+$/u, '');
  const p = holderName(full);
  if (
    !p?.first ||
    !p.last ||
    p.full !== full ||
    !nameKey(p.first, p.last) ||
    !/^[\p{L} .’'-]+(?:, (?:Jr\.?|Sr\.?|II|III|IV|V))?$/iu.test(full) ||
    /\b(?:elect|vacan\w*|deputy|clerk|treasurer|manager|president|mayor|council\w*|assistant|staff|acting|interim|appointed|retir\w*|resigned|deceased|former|pending|office|unknown|unfilled|not|available|tbd|unavailable|contact|open|or|and|hon|dr|mr|mrs|ms)\b/iu.test(
      full,
    )
  )
    return null;
  const row = directoryRow({
    directory: IN_AIM.key,
    unit: { state: 'IN', kind: town ? 'town' : 'city', name: place, county },
    officeTitle: title,
    bodyName: council ? (town ? 'Town Council' : 'Common Council') : null,
    holder: p,
    readOn: day,
    sourceUrl: IN_AIM.url,
    quote: [place, county, category, title + ': ' + raw].join(' … '),
  });
  return rowCarriesContact(row) ? null : row;
}

export function aimRows(
  json: string,
  modified: string | null,
  now: Date,
  ltap: LtapCouncilIndex | null = null,
) {
  const day = now.toISOString().slice(0, 10);
  // Last-Modified dates the export, not individual officers.
  const stamp = Date.parse(modified ?? '');
  if (
    !aimPeriod(day) ||
    !Number.isFinite(stamp) ||
    new Date(stamp).toUTCString() !== modified ||
    stamp > now.getTime() ||
    now.getTime() - stamp > 86400000
  )
    return null;
  let data: unknown;
  try {
    data = JSON.parse(json);
  } catch {
    return null;
  }
  const parsed = z.array(entry).min(1).max(1000).safeParse(data);
  if (!parsed.success) return null;
  const seen = new Set<string>(),
    dupes = new Set<string>(),
    names = new Set<string>(),
    ambiguous = new Set<string>();
  const officerRows: DirectoryRow[] = [];
  const councilRows: DirectoryRow[] = [];
  for (const r of parsed.data) {
    const place = words(r.Name),
      county = words(r.County),
      category = r.Class;
    const id = place.toLowerCase() + '|' + county.toLowerCase();
    if (seen.has(id)) dupes.add(id);
    seen.add(id);
    const states = [r.State, r.StreetState];
    if (
      !states.includes('IN') ||
      states.some((s) => s !== 'IN' && s !== 'null') ||
      r.MemberDescription !== 'Municipal Membership' ||
      !/^6\/30\/202[78]$/.test(r.MemberExpiration) ||
      (category === 'Town' && r.Mayor !== 'null') ||
      (category === '2nd' ? r.ClerkTreas : r.CityClerk) !== 'null'
    )
      continue;
    const titles = [
      ['Mayor', r.Mayor],
      ['Clerk', r.CityClerk],
      ['Clerk/Treasurer', r.ClerkTreas],
    ] as const;
    for (const [title, raw] of titles) {
      if (raw === 'null') continue;
      if (isHeld2026Officer(place, category, title)) continue;
      const row = aimFact(place, county, category, title, words(raw), day);
      const identity = row?.holder && nameKey(row.holder.first, row.holder.last);
      if (!row || !identity) continue;
      if (names.has(identity)) ambiguous.add(identity);
      names.add(identity);
      officerRows.push(row);
    }
    if (ltap && r.Councilmembers && !isHeld2026Council(place, category)) {
      const kind = category === 'Town' ? 'town' : 'city';
      const localSeen = new Set<string>();
      const localDupes = new Set<string>();
      const members: { row: DirectoryRow; identity: string }[] = [];
      for (const rawName of splitCouncilmembers(r.Councilmembers)) {
        const row = aimFact(place, county, category, 'Councilmember', rawName, day);
        const identity = row?.holder && nameKey(row.holder.first, row.holder.last);
        if (!row?.holder?.last || !identity) continue;
        if (!ltapAgrees(ltap, place, county, kind, row.holder.last)) continue;
        if (localSeen.has(identity)) localDupes.add(identity);
        localSeen.add(identity);
        members.push({ row, identity });
      }
      for (const { row, identity } of members) {
        if (!localDupes.has(identity)) councilRows.push(row);
      }
    }
  }
  const keptOfficers = officerRows.filter(
    (row) =>
      row.holder &&
      row.unit.county &&
      !dupes.has(row.unit.name.toLowerCase() + '|' + row.unit.county.toLowerCase()) &&
      !ambiguous.has(nameKey(row.holder.first, row.holder.last) ?? ''),
  );
  const keptCouncil = councilRows.filter(
    (row) =>
      row.holder &&
      row.unit.county &&
      !dupes.has(row.unit.name.toLowerCase() + '|' + row.unit.county.toLowerCase()),
  );
  return [...keptOfficers, ...keptCouncil];
}

async function get(ctx: RunContext, url: string) {
  let modified: string | null = null;
  const chunks: Uint8Array[] = [];
  const response = await ctx.fetcher.stream(
    {
      url,
      class: 'adapter',
      state: 'IN',
      maxBytes: 1_500_000,
      transientStream: true,
      followRedirect: () => false,
    },
    async (body, meta) => {
      modified = meta.lastModified;
      for await (const c of body) {
        if (!(c instanceof Uint8Array)) return 'abort';
        chunks.push(c);
      }
      return 'done';
    },
  );
  if (response.kind !== 'streamed') return failureOf(url, response);
  if (response.aborted || response.status !== 200 || response.finalUrl !== url)
    return { kind: 'fetch_error', url } as const;
  return { kind: 'ok', modified, text: Buffer.concat(chunks).toString('utf8') } as const;
}

type LtapFetchResult =
  | { readonly kind: 'ok'; readonly entries: LtapCouncilEntry[]; readonly pages: number }
  | {
      readonly kind: 'refused' | 'deferred' | 'fetch_error' | 'format';
      readonly url: string;
      readonly status?: number | null;
    };

async function postLtap(ctx: RunContext, agencyTypeId: 1 | 2): Promise<LtapFetchResult> {
  const kind = agencyTypeId === 1 ? 'town' : 'city';
  const length = 1000;
  const entries: LtapCouncilEntry[] = [];
  let pages = 0;
  for (let page = 0; page < 20; page++) {
    const start = page * length;
    const payload = Buffer.from(ltapRequestBody(agencyTypeId, start, page + 1, length), 'utf8');
    const chunks: Uint8Array[] = [];
    const response = await ctx.fetcher.stream(
      {
        url: IN_LTAP.url,
        method: 'POST',
        body: payload,
        headers: { 'Content-Type': 'application/json' },
        class: 'adapter',
        state: 'IN',
        maxBytes: 4_000_000,
        transientStream: true,
        followRedirect: () => false,
      },
      async (body) => {
        for await (const c of body) {
          if (!(c instanceof Uint8Array)) return 'abort';
          chunks.push(c);
        }
        return 'done';
      },
    );
    if (response.kind !== 'streamed') return failureOf(IN_LTAP.url, response);
    if (response.aborted || response.status !== 200 || response.finalUrl !== IN_LTAP.url) {
      return { kind: 'fetch_error', url: IN_LTAP.url };
    }
    const parsed = parseLtapResponse(Buffer.concat(chunks).toString('utf8'), kind);
    if (!parsed) return { kind: 'format', url: IN_LTAP.url };
    pages += 1;
    entries.push(...parsed.entries);
    if (parsed.rawCount < length || start + parsed.rawCount >= parsed.total) break;
  }
  return { kind: 'ok', entries, pages };
}

function hasCouncilmembersField(json: string) {
  try {
    const data: unknown = JSON.parse(json);
    if (!Array.isArray(data)) return false;
    return data.some(
      (item) =>
        item &&
        typeof item === 'object' &&
        'Councilmembers' in item &&
        typeof (item as { Councilmembers?: unknown }).Councilmembers === 'string' &&
        splitCouncilmembers((item as { Councilmembers: string }).Councilmembers).length > 0,
    );
  } catch {
    return false;
  }
}

export async function readInAim(ctx: RunContext): Promise<DirectoryRead> {
  const { key: directory, url, file } = IN_AIM;
  if (!aimPeriod(ctx.today)) return { kind: 'not_found', directory, url };
  const page = await get(ctx, url);
  if (page.kind !== 'ok') return readFailure(directory, page);
  if (!aimPage(page.text)) return { kind: 'format', directory, url };
  const data = await get(ctx, file);
  if (data.kind !== 'ok') return readFailure(directory, data);
  let ltap: LtapCouncilIndex | null = null;
  let pages = 2;
  if (hasCouncilmembersField(data.text)) {
    const towns = await postLtap(ctx, 1);
    if (towns.kind !== 'ok') {
      return towns.kind === 'format'
        ? { kind: 'format', directory, url: IN_LTAP.url }
        : readFailure(directory, towns);
    }
    const cities = await postLtap(ctx, 2);
    if (cities.kind !== 'ok') {
      return cities.kind === 'format'
        ? { kind: 'format', directory, url: IN_LTAP.url }
        : readFailure(directory, cities);
    }
    ltap = buildLtapCouncilIndex([...towns.entries, ...cities.entries]);
    pages += towns.pages + cities.pages;
  }
  const rows = aimRows(data.text, data.modified, ctx.now, ltap);
  if (!rows?.length) return { kind: 'format', directory, url };
  return {
    kind: 'ok',
    directory,
    rows,
    counts: countsOf(rows, pages, 0, 0),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}
