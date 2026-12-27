// Current directories with explicit county and office labels. Neither source
// gives personal service dates. Require a dated edition and a recent read.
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
} from './types.ts';

export const caCounties =
  'Alameda|Alpine|Amador|Butte|Calaveras|Colusa|Contra Costa|Del Norte|El Dorado|Fresno|Glenn|Humboldt|Imperial|Inyo|Kern|Kings|Lake|Lassen|Los Angeles|Madera|Marin|Mariposa|Mendocino|Merced|Modoc|Mono|Monterey|Napa|Nevada|Orange|Placer|Plumas|Riverside|Sacramento|San Benito|San Bernardino|San Diego|San Francisco|San Joaquin|San Luis Obispo|San Mateo|Santa Barbara|Santa Clara|Santa Cruz|Shasta|Sierra|Siskiyou|Solano|Sonoma|Stanislaus|Sutter|Tehama|Trinity|Tulare|Tuolumne|Ventura|Yolo|Yuba'.split(
    '|',
  );
export const caCountySources = [
  {
    key: 'ca-cssa-sheriffs',
    url: 'https://www.calsheriffs.org/sheriffs-directory/',
    title: 'Sheriff',
    template: 'county-sheriff',
    type: 'sheriff',
    earliest: '2026-10-30',
    // Cal. Elec. Code § 1300(a),(d): sheriffs elected in 2022 serve a six-year term
    // (next election 2028); successors take office the first Monday after Jan 1, 2029 (Cal. Gov. Code § 24200).
    stop: '2029-01-08',
    termEnd: '2029-01-07',
  },
  {
    key: 'ca-boe-assessors',
    url: 'https://www.boe.ca.gov/proptaxes/countycontacts.htm',
    title: 'Assessor',
    template: 'county-assessor',
    type: 'county-assessor',
    earliest: '2026-09-01',
    stop: '2027-01-04',
    termEnd: '2027-01-03',
  },
] as const;
export type CaCountySource = (typeof caCountySources)[number];
export type CaCountyTermWindow = { readonly stop: string; readonly termEnd: string };

/**
 * Statutory or charter stop and term-end dates for a California county office row.
 *
 * General-law and presidential-cycle sheriffs elected in 2022 serve six years through
 * 2029-01-07 (Cal. Elec. Code § 1300(a),(d); Cal. Gov. Code § 24200). Two charter counties
 * kept gubernatorial sheriff elections (2026, next election 2030):
 * - Los Angeles County Charter art. IV, § 13: four years from noon on the first Monday in
 *   December (2026-12-07 through 2030-12-01; prior term ended 2026-12-06).
 * - San Bernardino County Charter art. III, § 303: four years from noon on the first Monday
 *   after January 1 (2027-01-04 through 2031-01-05; prior term ended 2027-01-03).
 */
export function caCountyTermWindow(
  s: CaCountySource,
  county?: string,
  asOf?: string,
): CaCountyTermWindow {
  if (s.key === 'ca-cssa-sheriffs') {
    if (county === 'Los Angeles') {
      return asOf !== undefined && asOf < '2026-12-07'
        ? { stop: '2026-12-07', termEnd: '2026-12-06' }
        : { stop: '2030-12-02', termEnd: '2030-12-01' };
    }
    if (county === 'San Bernardino') {
      return asOf !== undefined && asOf < '2027-01-04'
        ? { stop: '2027-01-04', termEnd: '2027-01-03' }
        : { stop: '2031-01-06', termEnd: '2031-01-05' };
    }
  }
  return { stop: s.stop, termEnd: s.termEnd };
}

export const caCountyPeriod = (_s: CaCountySource, day: string): boolean => day >= '2026-12-20';
export const caCountyTermPeriod = (
  s: CaCountySource,
  day: string,
  county?: string,
  asOf?: string,
): boolean => {
  const { termEnd } = caCountyTermWindow(s, county, asOf);
  return day >= '2026-12-20' && day <= termEnd;
};
/** Active term window plus the 60-day post-term-end hold window for pre-turnover listings. */
export function caCountyHoldPeriod(
  s: CaCountySource,
  day: string,
  holdDays = 60,
  county?: string,
  asOf?: string,
): boolean {
  if (day < '2026-12-20') return false;
  const { termEnd } = caCountyTermWindow(s, county, asOf);
  if (day <= termEnd) return true;
  const elapsed =
    (Date.parse(`${day}T00:00:00.000Z`) - Date.parse(`${termEnd}T00:00:00.000Z`)) / 86_400_000;
  return Number.isFinite(elapsed) && elapsed >= 0 && elapsed <= holdDays;
}
const stamp = z.iso.datetime({ offset: true });
// Hold consolidated San Francisco and unresolved turnover or local checks.
// Never promote the winner of the November election here.
const sheriffReview = new Set([
  'Alpine',
  'El Dorado',
  'Kern',
  'San Luis Obispo',
  'Santa Barbara',
  'Sierra',
]);
const assessorReview = new Set(['Humboldt', 'Mendocino', 'Sierra']);
export function caCountyFact(s: CaCountySource, parts: readonly string[], day: string) {
  const [modified, area, title, name] = parts;
  if (parts.length !== 4 || !modified || !area || title !== s.title || !name) return null;
  const sheriff = s.title === 'Sheriff';
  if (sheriff ? !stamp.safeParse(modified).success : new Date(modified).toUTCString() !== modified)
    return null;
  const date = new Date(modified);
  if (!Number.isFinite(date.getTime())) return null;
  const asOf = date.toISOString().slice(0, 10);
  if (asOf < s.earliest || asOf > day) return null;
  const county = sheriff ? area : area.replace(/^\d+\. /u, '');
  if (!caCountyPeriod(s, day)) return null;
  if (
    s.key === 'ca-cssa-sheriffs' &&
    ((county === 'Los Angeles' && asOf < '2026-12-07' && day >= '2026-12-07') ||
      (county === 'San Bernardino' && asOf < '2027-01-04' && day >= '2027-01-04'))
  ) {
    return null;
  }
  const i = caCounties.indexOf(county);
  if (
    i < 0 ||
    (!sheriff && area !== String(i + 1) + '. ' + county) ||
    county === 'San Francisco' ||
    (sheriff ? sheriffReview : assessorReview).has(county)
  )
    return null;
  if (
    /\b(?:acting|appointed|vacant|vacancy|deputy|interim|former|elect|retired|suspended|resigned|temporary|tbd|chief|assessor|sheriff|unknown|pending|county|unfilled|office)\b/iu.test(
      name,
    )
  )
    return null;
  const holder = holderName(name);
  if (!holder?.first || !holder.last || holder.full !== name || !nameKey(holder.first, holder.last))
    return null;
  const row = directoryRow({
    directory: s.key,
    unit: { kind: 'county', state: 'CA', name: county + ' County', county: null },
    sourceUrl: s.url,
    officeTitle: title,
    holder,
    readOn: day,
    asOf,
    quote: parts.join(' … '),
  });
  return rowCarriesContact(row) ? null : { row, holder, fips: '0' + String(6001 + 2 * i) };
}
function assessors(html: string, modified: string | null) {
  const $ = load(html);
  const lines = $('table tr').toArray();
  if (
    !modified ||
    $('table').length !== 1 ||
    lines.length !== 59 ||
    words($('h1').text()) !==
      'Listing of County Assessors, Auditors and Auditor-Controllers, Clerks of the Board, and Tax Collectors' ||
    $('table tr')
      .first()
      .children()
      .toArray()
      .map((n) => words($(n).text()))
      .join('|') !==
      'County|Assessor|Auditor-Controller|Clerk of the Board|Tax Collector|Board Member'
  )
    return null;
  const out: string[][] = [];
  for (const [i, line] of lines.slice(1).entries()) {
    const fields = $(line).children('td');
    const printed = words(fields.eq(0).text());
    if (fields.length !== 6 || printed !== String(i + 1) + '. ' + (caCounties[i] ?? ''))
      return null;
    const column = fields.eq(1);
    // A second link points to a footnote for a combined office. Also
    // withhold unlinked extra text unless it is only a phone number.
    const link = column.find('a');
    if (
      link.length !== 1 ||
      !/^[\d\s().+-]*$/u.test(column.clone().find('a').remove().end().text())
    )
      continue;
    out.push([modified, printed, 'Assessor', words(link.text())]);
  }
  return out;
}
const sheriff = z.object({ name: z.string(), county: z.string(), position: z.literal('Sheriff') });
function sheriffs(html: string) {
  const $ = load(html);
  const meta = $('meta[property="article:modified_time"]');
  const modified = meta.attr('content');
  const cards = $('div.sheriff-card').toArray();
  // The cards have no county labels. Bind their IDs to the public locator
  // map's literal JSON. Never execute a script or derive county from address.
  const scripts = $('script')
    .toArray()
    .map((t) => $(t).text())
    .filter((t) => t.includes('const sheriffData'));
  const body = /^\s*const sheriffData = (\{[^\r\n]*\});\s*$/mu.exec(scripts[0] ?? '')?.[1];
  if (!modified || meta.length !== 1 || scripts.length !== 1 || !body || cards.length !== 57)
    return null;
  // JSON.parse alone would silently keep the last of duplicated keys.
  for (const pattern of [
    /"\d+"\s*:\s*\{/gu,
    /"county"\s*:/gu,
    /"position"\s*:/gu,
    /"name"\s*:/gu,
  ]) {
    if (body.match(pattern)?.length !== cards.length) return null;
  }
  let raw: unknown;
  try {
    raw = JSON.parse(body);
  } catch {
    return null;
  }
  const map = z.record(z.string().regex(/^\d+$/u), sheriff).safeParse(raw);
  if (!map.success || Object.keys(map.data).length !== cards.length) return null;
  const ids = new Set<string>(),
    areas = new Set<string>(),
    out: string[][] = [];
  for (const card of cards) {
    const id = $(card).attr('data-id');
    const info = id ? map.data[id] : null;
    if (!id || !info || ids.has(id) || !caCounties.includes(info.county) || areas.has(info.county))
      return null;
    ids.add(id);
    areas.add(info.county);
    const label = $(card).find('.info-sheriff > h3'),
      role = $(card).find('.info-sheriff > p.info-position');
    if (
      label.length !== 1 ||
      role.length !== 1 ||
      words(role.text()) !== info.position ||
      words(label.text()) !== info.name
    )
      continue;
    out.push([modified, info.county, info.position, info.name]);
  }
  return out;
}
export function parseCaCounty(
  s: CaCountySource,
  html: string,
  modified: string | null,
  day: string,
): DirectoryRead {
  const invalid = { kind: 'format', directory: s.key, url: s.url } as const;
  const entries = s.title === 'Sheriff' ? sheriffs(html) : assessors(html, modified);
  if (!entries) return invalid;
  const keys = new Map<string, number>(),
    facts = [];
  for (const fields of entries) {
    const fact = caCountyFact(s, fields, day);
    if (!fact) continue;
    const key = nameKey(fact.holder.first, fact.holder.last);
    if (!key) continue;
    keys.set(key, 1 + (keys.get(key) ?? 0));
    facts.push({ key, row: fact.row });
  }
  const rows = facts.filter((f) => keys.get(f.key) === 1).map((f) => f.row);
  if (!rows.length) return invalid;
  return {
    kind: 'ok',
    directory: s.key,
    rows,
    counts: countsOf(rows, 1, 0, (s.title === 'Sheriff' ? 57 : 58) - rows.length),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}
export async function readCaCounty(ctx: RunContext, s: CaCountySource): Promise<DirectoryRead> {
  const { url, key: directory } = s;
  if (!caCountyPeriod(s, ctx.today)) return { kind: 'not_found', directory, url };
  let modified: string | null = null;
  const chunks: Uint8Array[] = [];
  const r = await ctx.fetcher.stream(
    {
      url,
      state: 'CA',
      class: 'adapter',
      transientStream: true,
      maxBytes: 750000,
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
  if (r.kind !== 'streamed') return readFailure(directory, failureOf(url, r));
  if (r.aborted || r.status !== 200 || r.finalUrl !== url)
    return { kind: 'fetch_error', directory, url };
  return parseCaCounty(s, Buffer.concat(chunks).toString('utf8'), modified, ctx.today);
}
