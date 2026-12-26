// The Find My Clerk page renders these records directly in clerks_logic.js.
// Year First Elected is not a term. Last-Modified dates the file, not a person.
import { nameKey } from '@citizenrun/shared';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { gaCounties, gaCurrent, gaMerged } from './ga-sheriffs.ts';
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

export const GA_CLERKS = {
  key: 'ga-superior-clerks',
  url: 'https://gaclerks.org/Clerks/FindMyClerk.aspx',
  file: 'https://gaclerks.org/data/clerks.json',
};
const countyIndex = new Map(gaCounties.map((c, i) => [c.toUpperCase(), i]));
// Skip the small consolidated governments and the split template for Clayton. Two
// county spot checks did not confirm a full name on the local site.
const excluded = new Set(['CHATTAHOOCHEE', 'QUITMAN', 'WEBSTER', 'CLAYTON', 'FLOYD', 'OCONEE']);
const entry = z.object({
  id: z.string().min(1),
  county: z.string().min(1),
  name: z.string(),
  main_information: z.object({
    clerk_first: z.string(),
    clerk_last: z.string(),
    display_clerk_name: z.string(),
    courts_managed: z.string(),
    political_party: z.string(),
    year_elected: z.string(),
  }),
});
const book = z.array(entry).length(159);
export const gaClerkParty = (s: string | null): 'democratic' | 'republican' | null =>
  s === 'Democrat' || s === 'Democratic' ? 'democratic' : s === 'Republican' ? 'republican' : null;
const electionYear = /^(?:19|20)\d\d$/u;

export function gaClerk(parts: readonly string[], day: string) {
  const [stamp, county, display, courts, firstYear, marker] = parts;
  if (
    !gaCurrent(day) ||
    !stamp ||
    !county ||
    !display ||
    !courts ||
    !firstYear ||
    !electionYear.test(firstYear) ||
    firstYear > day.slice(0, 4) ||
    !(parts.length === 5 || (parts.length === 6 && marker && gaClerkParty(marker))) ||
    !/^Superior(?: Court|(?:, (?:State|Juvenile|Magistrate|Municipal))*)$/u.test(courts)
  )
    return null;
  const index = countyIndex.get(county.toUpperCase());
  const area = index === undefined ? undefined : gaCounties[index];
  if (!area || index === undefined || excluded.has(county.toUpperCase())) return null;
  const modified = new Date(stamp);
  if (modified.toUTCString() !== stamp || !Number.isFinite(modified.getTime())) return null;
  const asOf = modified.toISOString().slice(0, 10);
  if (asOf < '2026-12-09' || asOf > day) return null;
  if (
    /\b(?:former|acting|interim|deputy|appointed|vacant|vacancy|unfilled|resigned|retired|pending|elect|temporary|office|clerk|suspended|county|tbd|unknown)\b/iu.test(
      display,
    )
  )
    return null;
  const holder = holderName(display);
  if (
    !holder?.first ||
    !holder.last ||
    holder.full !== display ||
    !nameKey(holder.first, holder.last)
  )
    return null;
  const merged = gaMerged.get(county.toUpperCase());
  const row = directoryRow({
    directory: GA_CLERKS.key,
    unit: {
      kind: merged ? 'city' : 'county',
      state: 'GA',
      name: merged?.name ?? area + ' County',
      county: null,
    },
    sourceUrl: GA_CLERKS.url,
    officeTitle: 'Clerk of Superior Court',
    holder,
    readOn: day,
    asOf,
    party: marker ?? null,
    quote: parts.join(' … '),
  });
  return rowCarriesContact(row) ? null : { row, holder, fips: String(13001 + index * 2) };
}
export function parseGaClerks(raw: unknown, modified: string | null, day: string): DirectoryRead {
  const { key: directory, url } = GA_CLERKS;
  const invalid = { kind: 'format', directory, url } as const;
  if (!modified || !gaCurrent(day)) return invalid;
  const data = book.safeParse(raw);
  if (!data.success) return invalid;
  const seen = new Set<string>(),
    ids = new Set<string>(),
    names = new Map<string, number>(),
    facts = [];
  for (const { id, county, name, main_information: m } of data.data) {
    const area = county.toUpperCase();
    if (!countyIndex.has(area) || seen.has(area) || ids.has(id)) return invalid;
    ids.add(id);
    seen.add(area);
    const display = m.display_clerk_name;
    const named = holderName(display);
    const key = named?.first && named.last ? nameKey(named.first, named.last) : null;
    if (!key) continue;
    names.set(key, 1 + (names.get(key) ?? 0));
    if (
      name !== m.clerk_last + ', ' + m.clerk_first ||
      display !== m.clerk_first + ' ' + m.clerk_last ||
      m.clerk_last.replace(/,?\s+(?:Jr\.?|Sr\.?|II|III|IV|V)$/iu, '') !== named?.last
    )
      continue;
    const parts = [modified, county, display, m.courts_managed, m.year_elected];
    if (gaClerkParty(m.political_party)) parts.push(m.political_party);
    const fact = gaClerk(parts, day);
    if (fact) facts.push({ key, row: fact.row });
  }
  const rows: DirectoryRow[] = facts.filter((f) => names.get(f.key) === 1).map((f) => f.row);
  if (!rows.length) return invalid;
  return {
    kind: 'ok',
    directory,
    rows,
    counts: countsOf(rows, 1, 0, 159 - rows.length),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}
export async function readGaClerks(ctx: RunContext): Promise<DirectoryRead> {
  const { key: directory, file: url } = GA_CLERKS;
  if (!gaCurrent(ctx.today)) return { kind: 'not_found', directory, url };
  let modified: string | null = null;
  const chunks: Uint8Array[] = [];
  const result = await ctx.fetcher.stream(
    {
      url,
      state: 'GA',
      class: 'adapter',
      transientStream: true,
      maxBytes: 650000,
      followRedirect: () => false,
    },
    async (body, meta) => {
      modified = meta.lastModified;
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array)) return 'abort';
        chunks.push(chunk);
      }
      return 'done';
    },
  );
  if (result.kind !== 'streamed') return readFailure(directory, failureOf(url, result));
  if (result.status !== 200 || result.aborted || result.finalUrl !== url)
    return { kind: 'fetch_error', directory, url };
  try {
    return parseGaClerks(JSON.parse(Buffer.concat(chunks).toString('utf8')), modified, ctx.today);
  } catch {
    return { kind: 'format', directory, url };
  }
}
