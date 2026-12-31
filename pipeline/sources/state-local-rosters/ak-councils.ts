// Alaska's DCRA serves Alaska Municipal League data across public MapServer layers:
// Layer 0 (City Council & Borough Assembly), Layer 7 (Borough Mayors), and Layer 8
// (City Mayors). Retain every current row whose own term is still running while
// excluding expired historical rows, and map unified/inverted borough entities to
// their Census jurisdiction names without case sensitivity.
import { nameKey } from '@citizenrun/shared';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import {
  countsOf,
  directoryRow,
  failureOf,
  holderName,
  readFailure,
  rowCarriesContact,
  type DirectoryRead,
  type DirectoryRow,
  type DirectoryUnitKind,
} from './types.ts';

const AK_ELECTED_BASE =
  'https://maps.commerce.alaska.gov/server/rest/services/Govt_Related/Govt_Elected_Officials/MapServer';

export const AK_COUNCILS = {
  key: 'ak-dcra-city-councils',
  url: `${AK_ELECTED_BASE}/0`,
  boroughMayorsUrl: `${AK_ELECTED_BASE}/7`,
  cityMayorsUrl: `${AK_ELECTED_BASE}/8`,
};
export const AK_COUNCIL_LAYER_URLS: ReadonlySet<string> = new Set([
  AK_COUNCILS.url,
  AK_COUNCILS.boroughMayorsUrl,
  AK_COUNCILS.cityMayorsUrl,
]);
const DEFAULT_AS_OF = '2026-12-09';
const MIN_AS_OF_MS = Date.parse('2025-01-01T00:00:00Z');
// The service updates irregularly by community. Its December release follows the 2026 regular
// municipal elections. There is no last day here: each row ends with its own term year.
export const akCouncilPeriod = (day: string) => day >= DEFAULT_AS_OF;

const attributes = z.object({
  CommunityName: z.string().nullable(),
  EntityName: z.string().nullable(),
  OfficialPosition: z.string().nullable(),
  TermEnds: z.int().nullable(),
  AsOfDate: z.int().nullable(),
  OfficialName: z.string().nullable(),
});
const layer = z.object({
  error: z.never().optional(),
  exceededTransferLimit: z.literal(false).optional(),
  features: z.array(z.object({ attributes })).min(1).max(2000),
});
// Reject vacant/placeholder/title tokens and multi-person semicolons; allow single-word
// parenthesized nicknames (e.g. "Robert (Bob) Sivertsen") that `holderName` validates.
const unsupported =
  /\b(?:vacan\w*|unknown|open|appointed|interim|temporary|acting|resigned|former|tbd|unfilled|deceased|mayor|deputy|city|council|assembly|borough|seat|staff|elect|candidate|alternate|pending)\b|;/iu;

export type AkOfficeSpec = {
  readonly unitName: string;
  readonly unitKind: DirectoryUnitKind;
  readonly officeTitle: 'City Council' | 'Borough Assembly' | 'Mayor';
  readonly entityPrefix: string;
};

// Unified municipalities that Census classifies as `city` units, plus boroughs whose DCRA
// `EntityName` reverses the Census `county` unit name.
const UNIFIED_CITY_ENTITIES: Readonly<Record<string, string>> = {
  'municipality of anchorage': 'Anchorage municipality',
  'city and borough of juneau': 'Juneau city and borough',
  'city and borough of sitka': 'Sitka city and borough',
  'city and borough of wrangell': 'Wrangell city and borough',
};
const INVERTED_BOROUGH_ENTITIES: Readonly<Record<string, string>> = {
  'municipality of skagway': 'Skagway Municipality',
  'city and borough of yakutat': 'Yakutat City and Borough',
};

// Organized Alaska boroughs containing incorporated cities; a resident may lawfully hold a
// municipal office in a city and an assembly or mayor seat in its enclosing borough at the same time.
const AK_CITY_TO_BOROUGH: Readonly<Record<string, string>> = {
  akutan: 'aleutians east borough',
  'cold bay': 'aleutians east borough',
  'false pass': 'aleutians east borough',
  'king cove': 'aleutians east borough',
  'sand point': 'aleutians east borough',
  anderson: 'denali borough',
  fairbanks: 'fairbanks north star borough',
  'north pole': 'fairbanks north star borough',
  homer: 'kenai peninsula borough',
  kachemak: 'kenai peninsula borough',
  kenai: 'kenai peninsula borough',
  seldovia: 'kenai peninsula borough',
  seward: 'kenai peninsula borough',
  soldotna: 'kenai peninsula borough',
  ketchikan: 'ketchikan gateway borough',
  saxman: 'ketchikan gateway borough',
  akhiok: 'kodiak island borough',
  kodiak: 'kodiak island borough',
  'larsen bay': 'kodiak island borough',
  'old harbor': 'kodiak island borough',
  ouzinkie: 'kodiak island borough',
  'port lions': 'kodiak island borough',
  chignik: 'lake and peninsula borough',
  egegik: 'lake and peninsula borough',
  newhalen: 'lake and peninsula borough',
  nondalton: 'lake and peninsula borough',
  'pilot point': 'lake and peninsula borough',
  'port heiden': 'lake and peninsula borough',
  houston: 'matanuska-susitna borough',
  palmer: 'matanuska-susitna borough',
  wasilla: 'matanuska-susitna borough',
  'anaktuvuk pass': 'north slope borough',
  atqasuk: 'north slope borough',
  barrow: 'north slope borough',
  kaktovuk: 'north slope borough',
  nuiqsut: 'north slope borough',
  'point hope': 'north slope borough',
  utqiagvik: 'north slope borough',
  wainwright: 'north slope borough',
  ambler: 'northwest arctic borough',
  buckland: 'northwest arctic borough',
  deering: 'northwest arctic borough',
  kiana: 'northwest arctic borough',
  kivalina: 'northwest arctic borough',
  kobuk: 'northwest arctic borough',
  kotzebue: 'northwest arctic borough',
  noorvik: 'northwest arctic borough',
  selawik: 'northwest arctic borough',
  shungnak: 'northwest arctic borough',
  kupreanof: 'petersburg borough',
};

function normalizeAkPlace(raw: string): string {
  return raw
    .normalize('NFKD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/\s+/gu, ' ')
    .trim();
}

/** True when `cityName` is an incorporated city located inside `boroughName`. */
export function isAkCityInsideBorough(cityName: string, boroughName: string): boolean {
  const cityKey = normalizeAkPlace(cityName).replace(/\s+city$/u, '');
  const boroughKey = normalizeAkPlace(boroughName);
  const expected = AK_CITY_TO_BOROUGH[cityKey];
  return expected !== undefined && expected === boroughKey;
}

/**
 * Reconstructs the expected DCRA `EntityName` prefix from a normalized `unitName` and `unitKind`
 * for receipt verification (compared case-insensitively because the layer varies case).
 */
export function akExpectedEntityPrefix(unitName: string, unitKind: 'city' | 'county'): string {
  const muni = /^(.+?)\s+municipality$/iu.exec(unitName);
  if (muni?.[1]) return `Municipality of ${muni[1]}`;
  const cab = /^(.+?)\s+city\s+and\s+borough$/iu.exec(unitName);
  if (cab?.[1]) return `City and Borough of ${cab[1]}`;
  return unitKind === 'city' ? `City of ${unitName}` : unitName;
}

/**
 * Earliest active `TermEnds` year for Alaska municipal/borough rows on `day`.
 * Alaska regular municipal elections occur in October and new terms begin that autumn,
 * so after October 15 of year Y any row with `TermEnds <= Y` is expired historical data.
 */
export function akMinActiveTermYear(day: string): number {
  const year = Number(day.slice(0, 4));
  return day.slice(5) >= '10-15' ? year + 1 : year;
}

/** Converts an ArcGIS epoch-millisecond `AsOfDate` into ISO `YYYY-MM-DD`, rejecting ancient or future stamps. */
export function akAsOfDate(epochMs: number | null, day: string): string | null {
  if (epochMs === null || !Number.isFinite(epochMs) || epochMs < MIN_AS_OF_MS) return null;
  const iso = new Date(epochMs).toISOString().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(iso) || iso > day) return null;
  return iso;
}

/** Classifies a DCRA layer feature into a city council, borough assembly, or mayor office, or null. */
export function classifyAkFeature(
  entityName: string,
  communityName: string,
  position: string,
): AkOfficeSpec | null {
  const entity = entityName.trim();
  const community = communityName.trim();
  const pos = position.trim();
  if (entity === '' || community === '' || pos === '') return null;
  if (!/^[A-Za-z][A-Za-z .’'-]{1,70}$/u.test(community)) return null;

  const entityLower = entity.toLowerCase();
  const commLower = community.toLowerCase();

  const unifiedCity = UNIFIED_CITY_ENTITIES[entityLower];
  if (unifiedCity !== undefined) {
    if (/^(?:(?:borough\s+)?assembly|city\s+council)$/iu.test(pos)) {
      return {
        unitName: unifiedCity,
        unitKind: 'city',
        officeTitle: 'Borough Assembly',
        entityPrefix: entity,
      };
    }
    if (/^(?:(?:city|borough)\s+)?mayor$/iu.test(pos)) {
      return {
        unitName: unifiedCity,
        unitKind: 'city',
        officeTitle: 'Mayor',
        entityPrefix: entity,
      };
    }
    return null;
  }

  const invertedBorough = INVERTED_BOROUGH_ENTITIES[entityLower];
  if (invertedBorough !== undefined) {
    if (/^(?:(?:borough\s+)?assembly|city\s+council)$/iu.test(pos)) {
      return {
        unitName: invertedBorough,
        unitKind: 'county',
        officeTitle: 'Borough Assembly',
        entityPrefix: entity,
      };
    }
    if (/^(?:(?:city|borough)\s+)?mayor$/iu.test(pos)) {
      return {
        unitName: invertedBorough,
        unitKind: 'county',
        officeTitle: 'Mayor',
        entityPrefix: entity,
      };
    }
    return null;
  }

  if (entityLower.startsWith('city of ')) {
    if (entityLower !== `city of ${commLower}`) return null;
    if (/^city\s+council$/iu.test(pos)) {
      return {
        unitName: community,
        unitKind: 'city',
        officeTitle: 'City Council',
        entityPrefix: entity,
      };
    }
    if (/^(?:city\s+)?mayor$/iu.test(pos)) {
      return {
        unitName: community,
        unitKind: 'city',
        officeTitle: 'Mayor',
        entityPrefix: entity,
      };
    }
    return null;
  }

  const boroughMatch =
    /^(?:municipality\s+of\s+|city\s+and\s+borough\s+of\s+|borough\s+of\s+)?(.+?)(?:\s+borough)?$/iu.exec(
      entity,
    );
  const isBorough = /\bborough\b/iu.test(entity) || /^municipality\s+of\s+/iu.test(entity);
  if (isBorough && boroughMatch?.[1] !== undefined) {
    const boroughBase = boroughMatch[1].trim();
    if (!/^[A-Za-z][A-Za-z .’'-]{1,70}$/u.test(boroughBase)) return null;
    if (/^(?:borough\s+)?assembly$/iu.test(pos)) {
      return {
        unitName: entity,
        unitKind: 'county',
        officeTitle: 'Borough Assembly',
        entityPrefix: entity,
      };
    }
    if (/^(?:borough\s+)?mayor$/iu.test(pos)) {
      return {
        unitName: entity,
        unitKind: 'county',
        officeTitle: 'Mayor',
        entityPrefix: entity,
      };
    }
  }

  return null;
}

export function akCouncilFact(
  city: string,
  name: string,
  end: string,
  day: string,
  opts?: {
    readonly asOf?: string;
    readonly unitKind?: DirectoryUnitKind;
    readonly officeTitle?: 'City Council' | 'Borough Assembly' | 'Mayor';
    readonly entityPrefix?: string;
    readonly sourceUrl?: string;
  },
) {
  const trimmedName = name.trim();
  const holder = holderName(trimmedName);
  const unitKind = opts?.unitKind ?? 'city';
  const officeTitle = opts?.officeTitle ?? 'City Council';
  const rowAsOf = opts?.asOf ?? DEFAULT_AS_OF;
  const entityPrefix = opts?.entityPrefix ?? `City of ${city}`;
  const sourceUrl = opts?.sourceUrl ?? AK_COUNCILS.url;
  const endYear = /^\d{4}$/u.test(end) ? Number(end) : Number.NaN;
  const minYear = akMinActiveTermYear(day);
  if (
    !akCouncilPeriod(day) ||
    !AK_COUNCIL_LAYER_URLS.has(sourceUrl) ||
    (sourceUrl !== AK_COUNCILS.url && officeTitle !== 'Mayor') ||
    !/^[A-Za-z][A-Za-z .’'-]{1,70}$/.test(city) ||
    !Number.isInteger(endYear) ||
    endYear < minYear ||
    endYear > minYear + 5 ||
    !/^\d{4}-\d{2}-\d{2}$/u.test(rowAsOf) ||
    rowAsOf < '2025-01-01' ||
    rowAsOf > day ||
    (trimmedName.includes(',') && !/^[^,]+, (?:Jr\.?|Sr\.?|II|III|IV|V)$/iu.test(trimmedName)) ||
    unsupported.test(trimmedName) ||
    !holder?.first ||
    !holder.last ||
    holder.full !== trimmedName
  )
    return null;
  const row = directoryRow({
    directory: AK_COUNCILS.key,
    unit: { state: 'AK', name: city, kind: unitKind, county: null },
    officeTitle,
    holder,
    termEnd: end,
    asOf: rowAsOf,
    readOn: day,
    sourceUrl,
    quote: [entityPrefix, officeTitle, trimmedName, end, rowAsOf].join(' … '),
  });
  return rowCarriesContact(row) ? null : row;
}

/**
 * Validates that every term-end year in a kept group is an active future year (no expired
 * historical rows and no outlier years beyond a 6-year municipal/borough window).
 */
export function akCouncilTerms(years: readonly string[], day = DEFAULT_AS_OF) {
  if (years.length === 0) return false;
  const minYear = akMinActiveTermYear(day);
  const maxYear = minYear + 5;
  return years.every((y) => {
    if (!/^\d{4}$/u.test(y)) return false;
    const n = Number(y);
    return n >= minYear && n <= maxYear;
  });
}

type CandidateFeature = {
  readonly spec: AkOfficeSpec;
  readonly placeKey: string;
  readonly name: string;
  readonly end: string;
  readonly asOf: string;
  readonly personKey: string;
  readonly sourceUrl: string;
};

/**
 * Parses Alaska DCRA MapServer Layer 0 (councils/assemblies) together with optional Layer 7
 * (borough mayors) and Layer 8 (city mayors). Deduplicates overlapping mayor records in priority
 * order Layer 7 > Layer 8 > Layer 0, and permits the same person to hold both a council/assembly
 * row and a mayor row in the same municipality while failing closed on cross-place or duplicate
 * same-office collisions.
 */
export function akDirectoryRows(
  layers: {
    readonly councils: unknown;
    readonly boroughMayors?: unknown;
    readonly cityMayors?: unknown;
  },
  day: string,
): DirectoryRow[] | null {
  if (!akCouncilPeriod(day)) return null;

  const inputs: {
    readonly data: unknown;
    readonly sourceUrl: string;
    readonly priority: number;
  }[] = [];
  if (layers.boroughMayors !== undefined) {
    inputs.push({
      data: layers.boroughMayors,
      sourceUrl: AK_COUNCILS.boroughMayorsUrl,
      priority: 3,
    });
  }
  if (layers.cityMayors !== undefined) {
    inputs.push({ data: layers.cityMayors, sourceUrl: AK_COUNCILS.cityMayorsUrl, priority: 2 });
  }
  inputs.push({ data: layers.councils, sourceUrl: AK_COUNCILS.url, priority: 1 });

  const minYear = akMinActiveTermYear(day);
  const mayorByPlace = new Map<string, CandidateFeature>();
  const nonMayorCandidates: CandidateFeature[] = [];

  for (const input of inputs) {
    const parsed = layer.safeParse(input.data);
    if (!parsed.success) return null;

    for (const { attributes: a } of parsed.data.features) {
      if (!a.EntityName || !a.CommunityName) return null;
      if (
        a.EntityName.toLowerCase().startsWith('city of ') &&
        a.EntityName.toLowerCase() !== 'city of ' + a.CommunityName.toLowerCase()
      ) {
        return null;
      }

      const rowAsOf = akAsOfDate(a.AsOfDate, day);
      const termYear = a.TermEnds;
      const isRunningTerm = termYear !== null && termYear >= minYear && termYear <= minYear + 5;

      // Exclude expired historical rows before tracking active-person identity collisions.
      if (rowAsOf === null || !isRunningTerm) continue;
      if (!a.OfficialPosition || !a.OfficialName) continue;

      const spec = classifyAkFeature(a.EntityName, a.CommunityName, a.OfficialPosition);
      if (spec === null) continue;
      if (input.sourceUrl !== AK_COUNCILS.url && spec.officeTitle !== 'Mayor') continue;

      const trimmedName = a.OfficialName.trim();
      if (unsupported.test(trimmedName)) continue;
      const person = holderName(trimmedName);
      const personKey = person && nameKey(person.first, person.last);
      if (!personKey) continue;

      const placeKey = `${spec.unitKind}|${spec.unitName.toLowerCase()}`;
      const candidate: CandidateFeature = {
        spec,
        placeKey,
        name: trimmedName,
        end: String(termYear),
        asOf: rowAsOf,
        personKey,
        sourceUrl: input.sourceUrl,
      };

      if (spec.officeTitle === 'Mayor') {
        // Inputs are processed in strict priority order: Layer 7 > Layer 8 > Layer 0.
        if (!mayorByPlace.has(placeKey)) {
          mayorByPlace.set(placeKey, candidate);
        }
      } else {
        nonMayorCandidates.push(candidate);
      }
    }
  }

  const candidates: CandidateFeature[] = [...nonMayorCandidates, ...mayorByPlace.values()];
  const seen = new Map<
    string,
    Map<
      string,
      {
        readonly unitKind: DirectoryUnitKind;
        readonly unitName: string;
        readonly titles: Set<string>;
      }
    >
  >();
  const ambiguous = new Set<string>();

  for (const candidate of candidates) {
    let byPlace = seen.get(candidate.personKey);
    if (byPlace === undefined) {
      byPlace = new Map();
      seen.set(candidate.personKey, byPlace);
    }
    const existing = byPlace.get(candidate.placeKey);
    if (existing !== undefined) {
      // Same person listed twice in the same office of one place stays ambiguous.
      if (existing.titles.has(candidate.spec.officeTitle)) {
        ambiguous.add(candidate.personKey);
      } else {
        existing.titles.add(candidate.spec.officeTitle);
      }
    } else {
      byPlace.set(candidate.placeKey, {
        unitKind: candidate.spec.unitKind,
        unitName: candidate.spec.unitName,
        titles: new Set([candidate.spec.officeTitle]),
      });
    }
  }

  for (const [personKey, byPlace] of seen) {
    if (ambiguous.has(personKey) || byPlace.size <= 1) continue;
    if (byPlace.size > 2) {
      ambiguous.add(personKey);
      continue;
    }
    const [first, second] = [...byPlace.values()];
    if (first === undefined || second === undefined) {
      ambiguous.add(personKey);
      continue;
    }
    const borough =
      first.unitKind === 'county' ? first : second.unitKind === 'county' ? second : null;
    const city = first.unitKind === 'city' ? first : second.unitKind === 'city' ? second : null;
    if (
      borough === null ||
      city === null ||
      !isAkCityInsideBorough(city.unitName, borough.unitName)
    ) {
      ambiguous.add(personKey);
    }
  }

  const rows: DirectoryRow[] = [];
  for (const candidate of candidates) {
    if (ambiguous.has(candidate.personKey)) continue;
    const row = akCouncilFact(candidate.spec.unitName, candidate.name, candidate.end, day, {
      asOf: candidate.asOf,
      unitKind: candidate.spec.unitKind,
      officeTitle: candidate.spec.officeTitle,
      entityPrefix: candidate.spec.entityPrefix,
      sourceUrl: candidate.sourceUrl,
    });
    if (row !== null) rows.push(row);
  }
  return rows;
}

export function akCouncilRows(data: unknown, day: string) {
  return akDirectoryRows({ councils: data }, day);
}

async function fetchAkLayer(
  ctx: RunContext,
  url: string,
): Promise<
  | { readonly kind: 'ok'; readonly data: unknown }
  | { readonly kind: 'err'; readonly read: DirectoryRead }
> {
  const { key: directory } = AK_COUNCILS;
  const query =
    url +
    '/query?' +
    new URLSearchParams({
      where: '1=1',
      outFields: 'CommunityName,EntityName,OfficialPosition,TermEnds,AsOfDate,OfficialName',
      returnGeometry: 'false',
      f: 'json',
    }).toString();
  const chunks: Uint8Array[] = [];
  const response = await ctx.fetcher.stream(
    {
      url: query,
      class: 'adapter',
      state: 'AK',
      maxBytes: 500000,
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
  if (response.kind !== 'streamed') {
    return { kind: 'err', read: readFailure(directory, failureOf(url, response)) };
  }
  if (response.aborted || response.status !== 200 || response.finalUrl !== query) {
    return { kind: 'err', read: { kind: 'fetch_error', directory, url } };
  }
  try {
    return { kind: 'ok', data: JSON.parse(Buffer.concat(chunks).toString('utf8')) };
  } catch {
    return { kind: 'err', read: { kind: 'format', directory, url } };
  }
}

export async function readAkCouncils(ctx: RunContext): Promise<DirectoryRead> {
  const { key: directory, url, boroughMayorsUrl, cityMayorsUrl } = AK_COUNCILS;
  if (!akCouncilPeriod(ctx.today)) return { kind: 'not_found', directory, url };
  const councils = await fetchAkLayer(ctx, url);
  if (councils.kind === 'err') return councils.read;
  const boroughMayors = await fetchAkLayer(ctx, boroughMayorsUrl);
  if (boroughMayors.kind === 'err') return boroughMayors.read;
  const cityMayors = await fetchAkLayer(ctx, cityMayorsUrl);
  if (cityMayors.kind === 'err') return cityMayors.read;
  const rows = akDirectoryRows(
    {
      councils: councils.data,
      boroughMayors: boroughMayors.data,
      cityMayors: cityMayors.data,
    },
    ctx.today,
  );
  if (!rows?.length) return { kind: 'format', directory, url };
  return {
    kind: 'ok',
    directory,
    rows,
    counts: countsOf(rows, 3, 0, 0),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}
