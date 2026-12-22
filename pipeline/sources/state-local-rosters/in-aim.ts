// Accelerate Indiana Municipalities publishes this JSON as its directory's
// table data. Municipal membership is a freshness screen, never a term.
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

// Recheck after January turnover, including towns on even-year cycles.
export const aimPeriod = (day: string) => day >= '2026-12-21' && day < '2027-01-01';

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
});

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
  if (
    !aimPeriod(day) ||
    !['2nd', '3rd', 'Town'].includes(category) ||
    ![place, county].every(
      (v) => v.length <= 80 && /^[A-Z][A-Za-z .'’-]*[A-Za-z]$/.test(v) && v !== 'Null',
    ) ||
    !(title === 'Mayor' ? !town : title === (category === '2nd' ? 'Clerk' : 'Clerk/Treasurer'))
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
    /\b(?:elect|vacan\w*|deputy|clerk|treasurer|manager|president|mayor|assistant|staff|acting|interim|appointed|retir\w*|resigned|deceased|former|pending|office|unknown|unfilled|not|available|tbd|unavailable|contact|open|or|and|hon|dr|mr|mrs|ms)\b/iu.test(
      full,
    )
  )
    return null;
  const row = directoryRow({
    directory: IN_AIM.key,
    unit: { state: 'IN', kind: town ? 'town' : 'city', name: place, county },
    officeTitle: title,
    holder: p,
    readOn: day,
    sourceUrl: IN_AIM.url,
    quote: [place, county, category, title + ': ' + raw].join(' … '),
  });
  return rowCarriesContact(row) ? null : row;
}

export function aimRows(json: string, modified: string | null, now: Date) {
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
  const rows: DirectoryRow[] = [];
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
      const row = aimFact(place, county, category, title, words(raw), day);
      const identity = row?.holder && nameKey(row.holder.first, row.holder.last);
      if (!row || !identity) continue;
      if (names.has(identity)) ambiguous.add(identity);
      names.add(identity);
      rows.push(row);
    }
  }
  return rows.filter(
    (row) =>
      row.holder &&
      row.unit.county &&
      !dupes.has(row.unit.name.toLowerCase() + '|' + row.unit.county.toLowerCase()) &&
      !ambiguous.has(nameKey(row.holder.first, row.holder.last) ?? ''),
  );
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

export async function readInAim(ctx: RunContext): Promise<DirectoryRead> {
  const { key: directory, url, file } = IN_AIM;
  if (!aimPeriod(ctx.today)) return { kind: 'not_found', directory, url };
  const page = await get(ctx, url);
  if (page.kind !== 'ok') return readFailure(directory, page);
  if (!aimPage(page.text)) return { kind: 'format', directory, url };
  const data = await get(ctx, file);
  if (data.kind !== 'ok') return readFailure(directory, data);
  const rows = aimRows(data.text, data.modified, ctx.now);
  if (!rows?.length) return { kind: 'format', directory, url };
  return {
    kind: 'ok',
    directory,
    rows,
    counts: countsOf(rows, 2, 0, 0),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}
