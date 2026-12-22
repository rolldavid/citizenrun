import { load } from 'cheerio';
import { tableTowns, townshipTables } from './il-tablepress.ts';
import { sangamonTownEntries, sangamonTownLinks } from './il-sangamon-townships.ts';
import { pdfItems } from './va.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  countsOf,
  directoryRow,
  failureOf,
  hasUnsafeComma,
  holderName,
  readFailure,
  rowCarriesContact,
  words,
  type DirectoryRead,
  type DirectoryRow,
  type FetchFailure,
} from './types.ts';

function townshipSource(fips: string, county: string, url: string) {
  return { key: 'il-' + fips + '-townships', county, fips, url };
}
const adams = townshipSource(
  '17001',
  'Adams',
  'https://www.adamscountyil.gov/government/townships/',
);
const sangamon = townshipSource(
  '17167',
  'Sangamon',
  'https://sangamonil.gov/departments/a-c/county-clerk/elected-officials/local-officials/township',
);
const clinton = townshipSource(
  '17027',
  'Clinton',
  'https://clintonco.illinois.gov/community/townships/',
);
const jasper = townshipSource(
  '17079',
  'Jasper',
  'https://jaspercountyillinois.gov/county-clerk-recorder/government-bodies/',
);
export const illinoisTownships = [adams, sangamon, clinton, jasper] as const;
export function townshipHeading(key: string, title: string) {
  return key === adams.key ? title : title + 's';
}
type Source = (typeof illinoisTownships)[number];
export const isIllinoisTownship = (key: string) => illinoisTownships.some((s) => s.key === key);
// The directory gives an end year, not the handover date. Recheck before that year.
export const ilTownPeriod = (day: string) => day >= '2026-12-21' && day < '2029-01-01';

// Assessors may cover more than one township. Only take the four township-specific offices.
const pages = [
  { heading: 'Trustees', path: 'trustees/', size: 88 },
  { heading: 'Clerks', path: 'clerks/', size: 23 },
  { heading: 'Highway Commissioners', path: 'highway-commissioners/', size: 22 },
  { heading: 'Supervisors', path: 'supervisors/', size: 23 },
];
const unsafe =
  /\b(?:vacant|vacancy|open|unfilled|not|none|pending|tbd|unknown|elect|former|acting|retired|resigned|deceased|interim|deputy|assistant|appointed|appointment|commissioner|clerk|trustee|supervisor|township|office|and|or)\b/i;

export function illinoisTownOfficer(
  s: Source,
  town: string,
  title: string,
  name: string,
  day: string,
) {
  const clerk = s.key === sangamon.key;
  const table = s.key === jasper.key ? 'Jasper' : s.key === clinton.key ? 'Clinton' : null;
  const page = pages.find((p) => p.heading === townshipHeading(s.key, title));
  const holder = holderName(name);
  if (
    !page ||
    !ilTownPeriod(day) ||
    (table && !tableTowns[table].includes(town)) ||
    !(clerk || table ? /^[A-Z][A-Za-z .'-]*$/ : /^[A-Z][A-Z .'-]*$/).test(town) ||
    !holder ||
    holder.full !== name ||
    unsafe.test(name) ||
    hasUnsafeComma(name, holder)
  )
    return null;
  if (clerk && (!holder.first || !holder.last)) return null;
  const row = directoryRow({
    directory: s.key,
    unit: { state: 'IL', kind: 'township', county: s.county, name: town },
    officeTitle: title,
    holder,
    readOn: day,
    termStart: clerk ? '2025' : null,
    termEnd: '2029',
    asOf: null,
    sourceUrl: clerk || table ? s.url : s.url + page.path,
    quote: table
      ? (table === 'Jasper'
          ? [town + ' Township', title, name, '2025', '4', '2029']
          : [town, title, name, '2029']
        ).join(' … ')
      : clerk
        ? [town + ' Township Officials', title, holder.first, holder.last, '2025', '2029'].join(
            ' … ',
          )
        : [title, 'Township', 'Term Ends', town, name, '2029'].join(' … '),
  });
  return rowCarriesContact(row) ? null : row;
}
export function parseAdamsTownships(bytes: Buffer | string, title: string, day: string) {
  const $ = load(bytes),
    table = $('table');
  if (
    $('h1').length !== 1 ||
    words($('h1').text()) !== title ||
    table.length !== 1 ||
    !pages.some((p) => p.heading === title) ||
    !ilTownPeriod(day)
  )
    return null;
  const [header, ...lines] = table.find('tr').toArray();
  if (
    !header ||
    $(header)
      .children('td,th')
      .map((_, c) => words($(c).text()))
      .toArray()
      .join('|') !== 'Township|Name|Address|Phone|Term Ends'
  )
    return null;
  const groups = new Map<string, (DirectoryRow | null)[]>();
  for (const line of lines) {
    const cells = $(line).children('td,th');
    if (cells.length !== 5 || cells.is('[rowspan],[colspan]')) return null;
    const town = words(cells.eq(0).text());
    if (!town) return null;
    const group = groups.get(town) ?? [];
    group.push(
      words(cells.eq(4).text()) === '2029'
        ? illinoisTownOfficer(adams, town, title, words(cells.eq(1).text()), day)
        : null,
    );
    groups.set(town, group);
  }
  const rows: DirectoryRow[] = [];
  for (const group of groups.values()) {
    if (group.length !== (title === 'Trustees' ? 4 : 1) || group.includes(null)) continue;
    for (const row of group) if (row) rows.push(row);
  }
  return { rows, size: lines.length };
}

async function stream(
  ctx: RunContext,
  link: string,
  publicUrl: string,
): Promise<{ kind: 'ok'; bytes: Buffer } | FetchFailure> {
  const parts: Uint8Array[] = [];
  const result = await ctx.fetcher.stream(
    {
      url: link,
      state: 'IL',
      class: 'adapter',
      transientStream: true,
      maxBytes: 3000000,
      followRedirect: () => false,
    },
    async (body) => {
      for await (const part of body) {
        if (!(part instanceof Uint8Array)) return 'abort';
        parts.push(part);
      }
      return 'done';
    },
  );
  if (result.kind !== 'streamed') return failureOf(publicUrl, result);
  if (result.status !== 200 || result.aborted || result.finalUrl !== link)
    return { kind: 'fetch_error', url: publicUrl };
  return { kind: 'ok', bytes: Buffer.concat(parts) };
}

async function readSangamonTownships(ctx: RunContext): Promise<DirectoryRead> {
  const { key: directory, url } = sangamon;
  const invalid = { kind: 'format', directory, url } as const;
  const landing = await stream(ctx, url, url);
  if (landing.kind !== 'ok') return readFailure(directory, landing);
  const links = sangamonTownLinks(landing.bytes);
  if (!links) return invalid;
  const rows: DirectoryRow[] = [];
  for (const [town, link] of links) {
    const file = await stream(ctx, link, url);
    if (file.kind !== 'ok') return readFailure(directory, file);
    if (file.bytes.toString('ascii', 0, 5) !== '%PDF-') return invalid;
    const entries = sangamonTownEntries(await pdfItems(file.bytes), town);
    if (!entries) continue;
    const accepted = [];
    for (const { role, first, last } of entries) {
      const row = illinoisTownOfficer(sangamon, town, role, first + ' ' + last, ctx.today);
      if (
        row?.holder &&
        words([row.holder.first, row.holder.middle].filter(Boolean).join(' ')) === first &&
        row.holder.last === last.replace(/,?\s+(?:Jr\.?|Sr\.?|II|III|IV|V)$/iu, '')
      )
        accepted.push(row);
    }
    const trustees = accepted.filter((r) => r.officeTitle === 'Trustee').length;
    rows.push(...accepted.filter((r) => r.officeTitle !== 'Trustee' || trustees === 4));
  }
  if (!rows.length) return invalid;
  return {
    kind: 'ok',
    directory,
    rows,
    counts: countsOf(rows, 1 + links.size, 0, 7 * links.size - rows.length),
    failed: [],
    refused: [],
    unreadLines: [],
  };
}

export async function readIllinoisTownships(ctx: RunContext, s: Source): Promise<DirectoryRead> {
  const { key: directory, url } = s;
  if (!illinoisTownships.includes(s) || !ilTownPeriod(ctx.today))
    return { kind: 'not_found', directory, url };
  const rows: DirectoryRow[] = [];
  let held = 0;
  try {
    if (s.key === sangamon.key) return await readSangamonTownships(ctx);
    if (s.key === clinton.key || s.key === jasper.key) {
      const res = await stream(ctx, url, url);
      if (res.kind !== 'ok') return readFailure(directory, res);
      const parsed = townshipTables(res.bytes, s.key === jasper.key ? 'Jasper' : 'Clinton');
      if (!parsed) return { kind: 'format', directory, url };
      for (const e of parsed.entries) {
        const row = illinoisTownOfficer(s, e.town, e.title, e.name, ctx.today);
        if (row) rows.push(row);
      }
      const complete = rows.filter(
        (r) =>
          r.officeTitle !== 'Trustee' ||
          rows.filter((o) => o.unit.name === r.unit.name && o.officeTitle === 'Trustee').length ===
            4,
      );
      if (!complete.length) return { kind: 'format', directory, url };
      return {
        kind: 'ok',
        directory,
        rows: complete,
        counts: countsOf(complete, 1, 0, parsed.size - complete.length),
        failed: [],
        refused: [],
        unreadLines: [],
      };
    }
    for (const page of pages) {
      const pageUrl = url + page.path;
      const res = await stream(ctx, pageUrl, pageUrl);
      if (res.kind !== 'ok') return readFailure(directory, res);
      const parsed = parseAdamsTownships(res.bytes, page.heading, ctx.today);
      if (!parsed?.rows.length || parsed.size !== page.size)
        return { kind: 'format', directory, url: pageUrl };
      rows.push(...parsed.rows);
      held += parsed.size - parsed.rows.length;
    }
  } catch {
    return { kind: 'fetch_error', directory, url };
  }
  return {
    kind: 'ok',
    directory,
    rows,
    counts: countsOf(rows, pages.length, 0, held),
    failed: [],
    refused: [],
    unreadLines: [],
  };
}
