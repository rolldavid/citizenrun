// Kentucky Constitution §99. Stop at the January turnover, even if the
// directory still lists the outgoing officers. These are observations only.
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { evaluateRosterTurnover } from '../../stages/local/roster-retention.ts';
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
  type FetchFailure,
} from './types.ts';
import { pdfItems, type PdfItem } from './va.ts';

/** Kentucky county attorneys, county clerks, and county judge/executives 2023-2026 term end (Ky. Const. § 99). */
export const KY_COUNTY_TERM_END = '2027-01-03';
export const kyPeriod = (day: string) => day >= '2026-12-20';
/**
 * Per-row active term window plus the 60-day post-term-end hold window for undated or pre-turnover rows.
 * Post-term dated, newly observed, result-confirmed, or refreshed-list rows remain active past day 60.
 */
export function kyHoldPeriod(
  day: string,
  holdDays = 60,
  row?: {
    readonly asOf?: string | null;
    readonly firstSeenOn?: string | null;
    readonly readOn?: string | null;
    readonly confirmedByResult?: boolean;
    readonly contradictedByResult?: boolean;
    readonly listRefreshedAfterTermEnd?: boolean;
  },
): boolean {
  if (!kyPeriod(day)) return false;
  return (
    evaluateRosterTurnover({
      termEnd: KY_COUNTY_TERM_END,
      today: day,
      holdDays,
      ...(row !== undefined ? row : {}),
    }).status !== 'expired'
  );
}
export const KACO =
  'https://kaco.org/county-information/county-officials-directory/?coId=All&title=All';
export const kySources = [
  {
    key: 'ky-ag-attorneys',
    title: 'County Attorney',
    template: 'county-attorney',
    type: 'district-attorney',
    url: 'https://www.ag.ky.gov/Pages/attorneys.aspx',
  },
  {
    key: 'ky-election-clerks',
    title: 'County Clerk',
    template: 'county-clerk',
    type: 'county-clerk',
    url: "https://elect.ky.gov/_api/web/lists/getbytitle('County%20Clerks')/items?$select=County,Clerk,Modified&$top=150",
  },
  {
    key: 'ky-eec-executives',
    title: 'County Judge/Executive',
    template: 'county-judge-executive',
    type: 'county-executive',
    url: 'https://eec.ky.gov/Environmental-Protection/Waste/recycling-and-local-assistance/Documents/Co.JudgeExecutive109BoardChairs.pdf',
  },
] as const;
type Source = (typeof kySources)[number];
// In county FIPS order. Preserve the two consolidated governments in the
// sequence, but never treat them as ordinary counties.
export const kyCounties =
  'Adair Allen Anderson Ballard Barren Bath Bell Boone Bourbon Boyd Boyle Bracken Breathitt Breckinridge Bullitt Butler Caldwell Calloway Campbell Carlisle Carroll Carter Casey Christian Clark Clay Clinton Crittenden Cumberland Daviess Edmonson Elliott Estill Fayette Fleming Floyd Franklin Fulton Gallatin Garrard Grant Graves Grayson Green Greenup Hancock Hardin Harlan Harrison Hart Henderson Henry Hickman Hopkins Jackson Jefferson Jessamine Johnson Kenton Knott Knox Larue Laurel Lawrence Lee Leslie Letcher Lewis Lincoln Livingston Logan Lyon McCracken McCreary McLean Madison Magoffin Marion Marshall Martin Mason Meade Menifee Mercer Metcalfe Monroe Montgomery Morgan Muhlenberg Nelson Nicholas Ohio Oldham Owen Owsley Pendleton Perry Pike Powell Pulaski Robertson Rockcastle Rowan Russell Scott Shelby Simpson Spencer Taylor Todd Trigg Trimble Union Warren Washington Wayne Webster Whitley Wolfe Woodford'.split(
    ' ',
  );
const countyCodes = new Map(
  kyCounties.map((n, i) => [
    (n + ' County').toLowerCase(),
    { name: n + ' County', fips: String(21001 + 2 * i) },
  ]),
);
const updated = 'Updated 10-22-26';
const modified = z.iso.datetime();
function officer(name: string) {
  if (
    !/^[\p{L}.'’"“”, -]+$/u.test(name) ||
    /\b(?:elect|vacancy|vacant|former|interim|acting|deputy|office|unknown|clerk|honorable|county|judge|executive|attorney|assistant|temporary|resigned|retired|pending|tbd)\b/iu.test(
      name,
    )
  )
    return null;
  const p = holderName(name);
  return p?.first && p.last && p.full === name ? p : null;
}
const norm = (s: string) => s.toLowerCase().replaceAll('’', "'").replaceAll('.', '');
type Index = Map<string, ReturnType<typeof officer>>;
export function kacoOfficers(html: string): Index | null {
  const $ = load(html),
    index: Index = new Map();
  for (const el of $('.official-name').toArray()) {
    const fields = $(el).parent().children(),
      title = words(fields.eq(2).text());
    if (!kySources.some((s) => s.title === title)) continue;
    if (
      !fields.eq(0).hasClass('official-county-name') ||
      fields.get(1) !== el ||
      !fields.eq(2).hasClass('official-title')
    )
      return null;
    const id = words(fields.eq(0).text()).toLowerCase() + '|' + title;
    index.set(id, index.has(id) ? null : officer(words($(el).text())));
  }
  for (const s of kySources) {
    if (kyCounties.filter((n) => index.has(n.toLowerCase() + ' county|' + s.title)).length < 115)
      return null;
  }
  return index;
}
// Replay source-specific evidence when placing both live and cached rows.
export function kyFact(s: Source, parts: readonly string[], url: string, day: string) {
  const [area, second, third, fourth] = parts;
  if (!area || !second || !third || !kyPeriod(day)) return null;
  let name: string,
    asOf: string | null = null;
  const rawCounty = s.key === 'ky-eec-executives' ? area : area + ' County';
  const found = countyCodes.get(rawCounty.toLowerCase());
  if (!found || found.fips === '21067' || found.fips === '21111') return null;
  const { name: county, fips } = found;
  if (s.key === 'ky-eec-executives') {
    if (
      parts.length !== 4 ||
      fourth !== updated ||
      third.toLowerCase() !== (county + ' Judge Executive').toLowerCase() ||
      !/^The Honorable /iu.test(second) ||
      !url.startsWith(s.url) ||
      !/^#page=(?:[1-9]|1[01])$/u.test(url.slice(s.url.length))
    )
      return null;
    asOf = '2026-10-22';
    name = second.replace(/^The Honorable /iu, '');
  } else {
    if (parts.length !== 3 || url !== s.url) return null;
    if (s.key === 'ky-ag-attorneys') {
      if (second !== s.title) return null;
      name = third.replace(/^(?:(?:The )?Honorable|Hon\.) /iu, '');
    } else {
      if (!modified.safeParse(third).success) return null;
      asOf = third.slice(0, 10);
      if (asOf < '2023-01-02' || asOf > day) return null;
      name = second;
    }
  }
  const person = officer(name);
  if (!person) return null;
  return { county, fips, person, asOf };
}
type Entry = { parts: string[]; url: string };
function attorneys(html: string): Entry[] | null {
  const $ = load(html),
    options = new Map<string, string>();
  for (const e of $('option').toArray()) {
    const area = words($(e).text()),
      id = area.toLowerCase();
    if (!countyCodes.has((area + ' County').toLowerCase())) continue;
    if (options.has(id) || $(e).attr('value')?.replace(/-\d+$/u, '') !== id) return null;
    options.set(id, area);
  }
  const out: Entry[] = [];
  for (const e of $('div.county').toArray()) {
    const node = $(e),
      area = options.get(node.attr('id') ?? '');
    if (!area) continue;
    // Only the paragraph between the title and address names the officer.
    const names = node.children('h2').next('p'),
      title = words(node.children('h2').text());
    out.push({
      url: kySources[0].url,
      parts: [
        area,
        title,
        names.length === 1 && names.next('address').length === 1 ? words(names.text()) : '',
      ],
    });
  }
  return out;
}
const clerkRecords = z.strictObject({
  value: z
    .array(
      z.strictObject({ County: z.string(), Clerk: z.string().nullable(), Modified: z.string() }),
    )
    .min(120)
    .max(150),
});
function clerks(body: string): Entry[] | null {
  const r = clerkRecords.safeParse(JSON.parse(body));
  if (!r.success || new Set(r.data.value.map((v) => v.County)).size !== 120) return null;
  return r.data.value.map((v) => ({
    url: kySources[1].url,
    parts: [v.County, v.Clerk ?? '', v.Modified],
  }));
}
export function kyJudges(pages: readonly (readonly PdfItem[])[]): Entry[] | null {
  if (pages.length !== 11) return null;
  const out: Entry[] = [];
  for (const [i, page] of pages.entries()) {
    if (page[0]?.str !== 'Judge Executive' || page[1]?.str !== updated) return null;
    for (const [index, title] of page.entries()) {
      if (!title.str.endsWith(' County Judge Executive')) continue;
      const n = page[index - 1],
        area = page[index - 2];
      if (!n || !area) return null;
      const aligned =
        [n, area].every((c) => Math.abs(title.x - c.x) <= 4) &&
        [area.y - n.y, n.y - title.y].every((gap) => gap >= 7 && gap <= 20);
      out.push({
        url: kySources[2].url + '#page=' + String(i + 1),
        parts: [
          title.str.replace(/ Judge Executive$/u, ''),
          aligned && title.str === area.str + ' Judge Executive' ? n.str : '',
          title.str,
          updated,
        ],
      });
    }
  }
  return out;
}
function agree(a: ReturnType<typeof officer>, b: ReturnType<typeof officer>) {
  if (
    !a?.first ||
    !a.last ||
    !b?.first ||
    !b.last ||
    norm(a.first) !== norm(b.first) ||
    norm(a.last) !== norm(b.last) ||
    a.suffix !== b.suffix
  )
    return false;
  if (!a.middle || !b.middle) return true;
  const x = norm(a.middle),
    y = norm(b.middle);
  return x === y || ((x.length === 1 || y.length === 1) && x[0] === y[0]);
}
export function kyRows(
  s: Source,
  entries: Entry[] | null,
  index: Index,
  day: string,
): DirectoryRow[] | null {
  if (!entries || !kyPeriod(day)) return null;
  const unique = new Map<string | undefined, Entry | null>();
  for (const entry of entries) {
    const id = entry.parts[0]?.trim().toLowerCase();
    unique.set(id, unique.has(id) ? null : entry);
  }
  if (unique.size < 110) return null;
  const rows: DirectoryRow[] = [];
  for (const entry of unique.values()) {
    if (!entry) continue;
    const fact = kyFact(s, entry.parts, entry.url, day);
    if (!fact || !agree(fact.person, index.get(fact.county.toLowerCase() + '|' + s.title) ?? null))
      continue;
    const row = directoryRow({
      directory: s.key,
      unit: { kind: 'county', name: fact.county, state: 'KY', county: null },
      officeTitle: s.title,
      holder: fact.person,
      sourceUrl: entry.url,
      quote: entry.parts.join(' … '),
      readOn: day,
      asOf: fact.asOf,
    });
    if (!rowCarriesContact(row)) rows.push(row);
  }
  return rows.length >= 50 ? rows : null;
}
export async function kyStream(
  ctx: RunContext,
  url: string,
  maxBytes = 5_000_000,
): Promise<Buffer | FetchFailure> {
  const chunks: Uint8Array[] = [];
  const r = await ctx.fetcher.stream(
    {
      url,
      state: 'KY',
      class: 'adapter',
      transientStream: true,
      maxBytes,
      followRedirect: () => false,
      ...(url === kySources[1].url
        ? { headers: { Accept: 'application/json;odata=nometadata' } }
        : {}),
    },
    async (body) => {
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array)) return 'abort';
        chunks.push(chunk);
      }
      return 'done';
    },
  );
  if (r.kind !== 'streamed') return failureOf(url, r);
  if (r.status !== 200 || r.aborted || r.finalUrl !== url) return { kind: 'fetch_error', url };
  return Buffer.concat(chunks);
}
// One association request for all three state directories, only in this run.
const checks = new WeakMap<RunContext, Promise<Index | null | FetchFailure>>();
async function loadIndex(ctx: RunContext) {
  const r = await kyStream(ctx, KACO);
  return Buffer.isBuffer(r) ? kacoOfficers(r.toString('utf8')) : r;
}
export async function readKentucky(ctx: RunContext, s: Source): Promise<DirectoryRead> {
  const { key: directory, url } = s;
  if (!kyPeriod(ctx.today)) return { kind: 'not_found', directory, url };
  const pending = checks.get(ctx) ?? loadIndex(ctx);
  checks.set(ctx, pending);
  const index = await pending;
  if (!index) return { kind: 'format', directory, url: KACO };
  if (!(index instanceof Map)) return readFailure(directory, index);
  const bytes = await kyStream(ctx, url);
  if (!Buffer.isBuffer(bytes)) return readFailure(directory, bytes);
  try {
    const entries =
      s.key === 'ky-eec-executives'
        ? kyJudges(await pdfItems(bytes))
        : s.key === 'ky-ag-attorneys'
          ? attorneys(bytes.toString('utf8'))
          : clerks(bytes.toString('utf8'));
    const rows = kyRows(s, entries, index, ctx.today);
    if (rows && entries)
      return {
        kind: 'ok',
        directory,
        rows,
        counts: countsOf(rows, 2, 0, entries.length - rows.length),
        refused: [],
        failed: [],
        unreadLines: [],
      };
  } catch {
    return { kind: 'format', directory, url };
  }
  return { kind: 'format', directory, url };
}
