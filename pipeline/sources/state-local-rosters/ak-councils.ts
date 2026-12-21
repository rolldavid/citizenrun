// Alaska's DCRA serves Alaska Municipal League data. Layer 0 includes
// boroughs too. Check both geographic labels and every member of each city.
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
} from './types.ts';

export const AK_COUNCILS = {
  key: 'ak-dcra-city-councils',
  url: 'https://maps.commerce.alaska.gov/server/rest/services/Govt_Related/Govt_Elected_Officials/MapServer/0',
};
const asOf = '2026-12-09';
const stamp = Date.parse(asOf + 'T09:00:00Z');
// End review of this release after 90 days. The service updates irregularly
// by city. Its December release follows the 2026 regular municipal elections.
export const akCouncilPeriod = (day: string) => day >= asOf && day < '2027-03-09';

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
  /\b(?:vacan\w*|unknown|open|appointed|interim|temporary|acting|resigned|former|tbd|unfilled|deceased|mayor|deputy|city|council|seat|staff|elect|candidate|alternate|pending)\b|[;()]/iu;

export function akCouncilFact(city: string, name: string, end: string, day: string) {
  const holder = holderName(name);
  if (
    !akCouncilPeriod(day) ||
    !/^[A-Za-z][A-Za-z .’'-]{1,70}$/.test(city) ||
    !/^202[789]$/.test(end) ||
    (name.includes(',') && !/^[^,]+, (?:Jr\.?|Sr\.?|II|III|IV|V)$/iu.test(name)) ||
    unsupported.test(name) ||
    !holder?.first ||
    !holder.last ||
    holder.full !== name
  )
    return null;
  const row = directoryRow({
    directory: AK_COUNCILS.key,
    unit: { state: 'AK', name: city, kind: 'city', county: null },
    officeTitle: 'City Council',
    holder,
    termEnd: end,
    asOf,
    readOn: day,
    sourceUrl: AK_COUNCILS.url,
    quote: ['City of ' + city, 'City Council', name, end, asOf].join(' … '),
  });
  return rowCarriesContact(row) ? null : row;
}

// Three-year stagger. Reject outliers and incomplete boards. The model
// independently determines whether six or seven seats are authorized.
export function akCouncilTerms(years: readonly string[]) {
  const pattern = ['2027', '2028', '2029']
    .map((y) => years.filter((v) => v === y).length)
    .sort()
    .join(',');
  return (years.length === 6 && pattern === '2,2,2') || (years.length === 7 && pattern === '2,2,3');
}

export function akCouncilRows(data: unknown, day: string) {
  const parsed = layer.safeParse(data);
  if (!parsed.success || !akCouncilPeriod(day)) return null;
  const groups = new Map<string, z.infer<typeof attributes>[]>();
  const seen = new Set<string>(),
    ambiguous = new Set<string>();
  for (const { attributes: a } of parsed.data.features) {
    if (!a.EntityName || !a.CommunityName) return null;
    // An incomplete board can still make a name ambiguous on another one.
    if (a.AsOfDate === stamp && a.OfficialName) {
      const person = holderName(a.OfficialName),
        key = person && nameKey(person.first, person.last);
      if (key) {
        if (seen.has(key)) ambiguous.add(key);
        seen.add(key);
      }
    }
    const entity = a.EntityName.toLowerCase();
    if (!entity.startsWith('city of ')) continue;
    const city = a.CommunityName.toLowerCase();
    if (entity !== 'city of ' + city) return null;
    const group = groups.get(city) ?? [];
    group.push(a);
    groups.set(city, group);
  }
  const rows: DirectoryRow[] = [];
  for (const group of groups.values()) {
    const city = group[0]?.CommunityName;
    if (!city || !akCouncilTerms(group.map((a) => String(a.TermEnds)))) continue;
    const council: DirectoryRow[] = [];
    for (const a of group) {
      if (
        a.OfficialPosition !== 'City Council' ||
        a.AsOfDate !== stamp ||
        a.EntityName !== 'City of ' + city ||
        a.CommunityName !== city
      )
        break;
      const row = akCouncilFact(city, a.OfficialName ?? '', String(a.TermEnds), day);
      const key = row?.holder && nameKey(row.holder.first, row.holder.last);
      if (!row || !key || ambiguous.has(key)) break;
      council.push(row);
    }
    if (council.length === group.length) rows.push(...council);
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
