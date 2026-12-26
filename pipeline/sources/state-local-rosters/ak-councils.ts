// Alaska's DCRA serves Alaska Municipal League data. Layer 0 includes
// city councils, borough assemblies, and mayors. Retain every current row
// whose own term is still running while excluding expired historical rows.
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

export const AK_COUNCILS = {
  key: 'ak-dcra-city-councils',
  url: 'https://maps.commerce.alaska.gov/server/rest/services/Govt_Related/Govt_Elected_Officials/MapServer/0',
};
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
const unsupported =
  /\b(?:vacan\w*|unknown|open|appointed|interim|temporary|acting|resigned|former|tbd|unfilled|deceased|mayor|deputy|city|council|assembly|borough|seat|staff|elect|candidate|alternate|pending)\b|[;()]/iu;

export type AkOfficeSpec = {
  readonly unitName: string;
  readonly unitKind: DirectoryUnitKind;
  readonly officeTitle: 'City Council' | 'Borough Assembly' | 'Mayor';
  readonly entityPrefix: string;
};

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
  },
) {
  const holder = holderName(name);
  const unitKind = opts?.unitKind ?? 'city';
  const officeTitle = opts?.officeTitle ?? 'City Council';
  const rowAsOf = opts?.asOf ?? DEFAULT_AS_OF;
  const entityPrefix = opts?.entityPrefix ?? `City of ${city}`;
  const endYear = /^\d{4}$/u.test(end) ? Number(end) : Number.NaN;
  const minYear = akMinActiveTermYear(day);
  if (
    !akCouncilPeriod(day) ||
    !/^[A-Za-z][A-Za-z .’'-]{1,70}$/.test(city) ||
    !Number.isInteger(endYear) ||
    endYear < minYear ||
    endYear > minYear + 5 ||
    !/^\d{4}-\d{2}-\d{2}$/u.test(rowAsOf) ||
    rowAsOf < '2025-01-01' ||
    rowAsOf > day ||
    (name.includes(',') && !/^[^,]+, (?:Jr\.?|Sr\.?|II|III|IV|V)$/iu.test(name)) ||
    unsupported.test(name) ||
    !holder?.first ||
    !holder.last ||
    holder.full !== name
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
    sourceUrl: AK_COUNCILS.url,
    quote: [entityPrefix, officeTitle, name, end, rowAsOf].join(' … '),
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

export function akCouncilRows(data: unknown, day: string) {
  const parsed = layer.safeParse(data);
  if (!parsed.success || !akCouncilPeriod(day)) return null;

  const minYear = akMinActiveTermYear(day);
  const seen = new Set<string>();
  const ambiguous = new Set<string>();

  type CandidateFeature = {
    readonly spec: AkOfficeSpec;
    readonly name: string;
    readonly end: string;
    readonly asOf: string;
    readonly personKey: string;
  };
  const candidates: CandidateFeature[] = [];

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

    if (a.OfficialName) {
      const person = holderName(a.OfficialName);
      const key = person && nameKey(person.first, person.last);
      if (key) {
        if (seen.has(key)) ambiguous.add(key);
        seen.add(key);
      }
    }

    if (!a.OfficialPosition || !a.OfficialName) continue;
    const spec = classifyAkFeature(a.EntityName, a.CommunityName, a.OfficialPosition);
    if (spec === null) continue;
    const person = holderName(a.OfficialName);
    const personKey = person && nameKey(person.first, person.last);
    if (!personKey) continue;

    candidates.push({
      spec,
      name: a.OfficialName,
      end: String(termYear),
      asOf: rowAsOf,
      personKey,
    });
  }

  const rows: DirectoryRow[] = [];
  for (const candidate of candidates) {
    if (ambiguous.has(candidate.personKey)) continue;
    const row = akCouncilFact(candidate.spec.unitName, candidate.name, candidate.end, day, {
      asOf: candidate.asOf,
      unitKind: candidate.spec.unitKind,
      officeTitle: candidate.spec.officeTitle,
      entityPrefix: candidate.spec.entityPrefix,
    });
    if (row !== null) rows.push(row);
  }
  return rows;
}

export async function readAkCouncils(ctx: RunContext): Promise<DirectoryRead> {
  const { key: directory, url } = AK_COUNCILS;
  if (!akCouncilPeriod(ctx.today)) return { kind: 'not_found', directory, url };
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
  if (response.kind !== 'streamed') return readFailure(directory, failureOf(url, response));
  if (response.aborted || response.status !== 200 || response.finalUrl !== query)
    return { kind: 'fetch_error', directory, url };
  let data: unknown;
  try {
    data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    return { kind: 'format', directory, url };
  }
  const rows = akCouncilRows(data, ctx.today);
  if (!rows?.length) return { kind: 'format', directory, url };
  return {
    kind: 'ok',
    directory,
    rows,
    counts: countsOf(rows, 1, 0, 0),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}
