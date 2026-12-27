// Public search results, linked by the division listings. Never enter the
// member database, read an address, or persist a response body.
import { load } from 'cheerio';
import { looksPersonal, nameKey } from '@citizenrun/shared';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { holderName, words } from './types.ts';

const page = 'https://iasb.netforument.com/eweb/';
export const IASB_INDEX = page + 'dynamicpage.aspx?site=iasb2&webcode=districtonlysearch';

export const District = z
  .string()
  .min(4)
  .max(90)
  .regex(/^[a-zA-Z0-9 .#&(),'/-]+$/)
  .refine((s) => /[a-z]/i.test(s) && /\d/.test(s) && words(s) === s && !looksPersonal(s));

export const Division = z
  .string()
  .min(3)
  .max(60)
  .regex(/^[a-zA-Z ]+$/)
  .refine((s) => words(s) === s && !looksPersonal(s));

export type IasbDirectoryEntry = {
  readonly district: string;
  readonly city: string | null;
  readonly zip5: string | null;
  readonly host: string | null;
};

export function iasbUrl(district: string) {
  const url = new URL('DynamicPage.aspx', page);
  url.searchParams.set('webcode', 'DistrictSearchResult');
  url.searchParams.set('org_name', District.parse(district));
  return url.href;
}

export function iasbDivisionUrl(division: string) {
  const url = new URL('DynamicPage.aspx', page);
  url.searchParams.set('webcode', 'ChpResults');
  url.searchParams.set('chp_name', Division.parse(division));
  return url.href;
}

export function iasbKey(s: string) {
  // Keep qualifiers, district numbers and letter suffixes.
  return (
    s
      .toLowerCase()
      // Illinois half districts appear as 154-5 in CCD and 154.5 or 154 1/2
      // in the menu. Keep the fraction distinct from both 154 and 1545.
      .replace(/\b((?:esd|sd|school district) \d+)(?:-5| 1\/2)$/, '$1.5')
      .replace(/(\d)[-\s]+([a-z])$/, '$1$2')
      .replace(/\b([a-z]+)\/([a-z]+)\b/g, '$1 $2')
      .replace(/(\d), /g, '$1 ')
      .replace(/\.(?!\d)|['#]/g, '')
      .replace(/[-\s]+/g, ' ')
      .trim()
      .replace(/\btwp\b/g, 'township')
      .replace(/\bco\b/g, 'county')
      .replace(/\bcons\b/g, 'consolidated')
      .replace(/\bmt\b/g, 'mount')
      .replace(/\bst\b/g, 'saint')
      .replace(/ & /g, ' and ')
      .replace(/\belem\b/g, 'elementary')
      .replace(/\bschool district\b/g, 'sd')
      .replace(/\bcommunity consolidated sd\b/g, 'ccsd')
      .replace(/\bcommunity unit sd\b/g, 'cusd')
      .replace(/\bcommunity high sd\b/g, 'chsd')
      .replace(/\belementary sd\b/g, 'esd')
      .replace(/\bhigh sd\b/g, 'hsd')
      .replace(/\btownship hsd\b/g, 'thsd')
      .replace(/\b(?:community unit district|cud|cu) (?=\d)/g, 'cusd ')
      .replace(/\b(?:unit sd|unit district|ud) (?=\d)/g, 'usd ')
      .replace(/\bconsolidated sd\b/g, 'csd')
      .replace(/\bdistrict (?=\d+[a-z]?$)/g, 'sd ')
  );
}

export function iasbDistrictNumber(s: string): string | null {
  const nums = iasbKey(s).match(/\d+(?:[.]\d+)?[a-z]?/g);
  return nums?.length ? nums.join('|') : null;
}

const CITY_ZIP_LINE =
  /<br\s*\/?>\s*([a-zA-Z][a-zA-Z .'-]{1,60}?),\s*IL\s+(\d{5})(?:-\d{4})?\s*<br/i;

function extractLocation(html: string): { city: string; zip5: string } | null {
  const match = CITY_ZIP_LINE.exec(html);
  if (!match) return null;
  const city = words(match[1] ?? '');
  const zip5 = match[2] ?? '';
  if (!city || looksPersonal(city) || !/^\d{5}$/.test(zip5)) return null;
  return { city, zip5 };
}

function cleanSiteHost(href: string): string | null {
  const site = URL.parse(href);
  if (!site || site.username || site.password || site.port) return null;
  return site.hostname.replace(/^www\./, '').toLowerCase();
}

function visiblePage(html: string) {
  const $ = load(html, { sourceCodeLocationInfo: true });
  if (
    !$('html')[0]?.sourceCodeLocation?.endTag ||
    $('input[type=password], form[action*="login" i]').length ||
    $('a')
      .toArray()
      .some((a) => /\b(?:terms|conditions|acceptable use)\b/i.test($(a).text()))
  )
    return null;
  $('[hidden], [aria-hidden=true],script,style,noscript,template').remove();
  $('[style]').each((_, node) => {
    if (/(?:display\s*:\s*none|visibility\s*:\s*hidden)/i.test($(node).attr('style') ?? ''))
      $(node).remove();
  });
  return $;
}

export function iasbIndex(html: string) {
  const $ = visiblePage(html);
  if (
    !$ ||
    !/^District Search\b/.test(words($('title').text())) ||
    !$('body').text().includes('IASB Membership Directory')
  )
    return null;
  const select = $('select[name="C_3_1$ValueDropDownList0"]');
  if (select.length !== 1 || !select[0]?.sourceCodeLocation?.endTag) return null;
  const options = select.find('option').toArray();
  if (words($(options[0]).text()) !== 'Please Select') return null;
  const names: string[] = [];
  for (const item of options.slice(1)) {
    const name = words($(item).text());
    if ($(item).val() !== name || !District.safeParse(name).success) return null;
    names.push(name);
  }
  // Current statewide inventory is 849. A partial menu cannot withdraw boards.
  return names.length >= 800 && names.length <= 900 && new Set(names).size === names.length
    ? names
    : null;
}

export function iasbDivisions(html: string) {
  const $ = visiblePage(html);
  if (
    !$ ||
    !/^District Search\b/.test(words($('title').text())) ||
    !$('body').text().includes('IASB Membership Directory')
  )
    return null;
  const select = $('select[name="C_4_1$ValueDropDownList0"]');
  if (select.length !== 1 || !select[0]?.sourceCodeLocation?.endTag) return null;
  const options = select.find('option').toArray();
  if (words($(options[0]).text()) !== 'Please Select') return null;
  const names: string[] = [];
  for (const item of options.slice(1)) {
    const name = words($(item).text());
    if ($(item).val() !== name || !Division.safeParse(name).success) return null;
    names.push(name);
  }
  return names.length >= 18 && names.length <= 25 && new Set(names).size === names.length
    ? names
    : null;
}

// Parse only district name, city, 5-digit ZIP and optional site host from a
// division listing. Street lines, ZIP+4, phones and faxes are never read.
export function iasbDivisionEntries(html: string, division: string): IasbDirectoryEntry[] | null {
  const $ = visiblePage(html);
  if (
    !$ ||
    !/^Search Results?\b/.test(words($('title').text())) ||
    !Division.safeParse(division).success
  )
    return null;
  const header = $('#search-results h4.media-heading');
  if (header.length !== 1 || words(header.text()) !== `${division} Division Member Districts`)
    return null;
  const byDistrict = new Map<string, IasbDirectoryEntry>();
  for (const card of $('#search-results .span7').toArray()) {
    const link = $(card).find('b a[href*="DistrictSearchResult"]');
    if (!link.length) continue;
    if (link.length !== 1) return null;
    const href = link.attr('href') ?? '';
    if (!/^DynamicPage\.aspx\?webcode=DistrictSearchResult&org_name=/i.test(href)) return null;
    const district = words(link.text());
    if (!District.safeParse(district).success) return null;
    const loc = extractLocation($(card).html() ?? '');
    const urls = $(card)
      .find('a[href]')
      .toArray()
      .map((a) => $(a).attr('href') ?? '')
      .filter((h) => /^https?:/i.test(h));
    if (urls.length > 1) return null;
    const host = urls[0] ? cleanSiteHost(urls[0]) : null;
    if (urls[0] && !host) return null;
    const entry: IasbDirectoryEntry = {
      district,
      city: loc?.city ?? null,
      zip5: loc?.zip5 ?? null,
      host,
    };
    const prior = byDistrict.get(district);
    if (
      prior &&
      (prior.city !== entry.city || prior.zip5 !== entry.zip5 || prior.host !== entry.host)
    )
      return null;
    byDistrict.set(district, entry);
  }
  return byDistrict.size > 0 ? [...byDistrict.values()] : null;
}

// IASB's Roster Management Instructions, "What do the position types mean?",
// explicitly group these four as elected/appointed school board members.
// Recording Secretary and District Secretary are separate, non-board roles.
const Position = z.enum([
  'Board President',
  'Board Vice President',
  'Board Secretary',
  'Board Member',
]);
const Member = z.strictObject({ name: z.string().max(100), position: Position });
const staff =
  /^(?:(?:(?:Interim|Acting)\s+)?(?:(?:Assistant|Associate|Deputy)\s+|Co-)?Superintendent(?: Administrative Assistant|\/Principal)?|Recording Secretary|District Secretary|Attorney|Business Official|Chief School Business Official|Community Relations|Human Resources|Other Staff|School Secretary)$/;
function identity(raw: string) {
  const person = holderName(raw);
  if (
    !person?.first ||
    !person.last ||
    person.full !== raw ||
    /\b(?:vacant|open|interim|vacancy|pending|unfilled|unknown|acting|staff|student|resigned|board|seat|district|member|appointee|TBA|TBD|and)\b|,(?! (?:Jr\.?|Sr\.?|II|III|IV|V|VI)$)/i.test(
      raw,
    )
  )
    return null;
  return nameKey(person.first, person.last);
}
export const IasbBoard = z
  .array(Member)
  .min(6)
  .max(7)
  .refine((members) => {
    const keys = members.map((m) => identity(m.name));
    const officers = members.filter((m) => m.position !== 'Board Member').map((m) => m.position);
    return (
      keys.every(Boolean) &&
      new Set(keys).size === members.length &&
      new Set(officers).size === officers.length &&
      officers.includes('Board President')
    );
  });

export type IasbBoardCheck =
  string | { readonly host?: string | null; readonly zip5?: string | null } | null | undefined;

// Verify the directory page matches the requested district and, when present,
// its expected website host and/or 5-digit ZIP. Linked sites are inspected,
// never fetched or used as a person's URL.
export function iasbBoard(html: string, district: string, check?: IasbBoardCheck) {
  const $ = visiblePage(html);
  if (
    !$ ||
    !/^Search Result\b/.test(words($('title').text())) ||
    !District.safeParse(district).success
  )
    return null;
  const heading = $('#search-results .span7');
  const names = heading.find('b div');
  const urls = heading
    .find('a[href]')
    .toArray()
    .map((a) => $(a).attr('href') ?? '')
    .filter((h) => /^https?:/i.test(h));
  const expectedHost = typeof check === 'string' ? check : (check?.host ?? null);
  const expectedZip5 = typeof check === 'string' ? null : (check?.zip5 ?? null);
  if (heading.length !== 1 || names.length !== 1 || words(names.text()) !== district) return null;
  if (urls.length > 1) return null;
  const foundHost = urls[0] ? cleanSiteHost(urls[0]) : null;
  if (urls[0] && !foundHost) return null;
  if (expectedHost !== null && foundHost !== expectedHost.toLowerCase()) return null;
  if (expectedZip5 !== null) {
    const loc = extractLocation(heading.html() ?? '');
    if (loc?.zip5 !== expectedZip5) return null;
  }
  const table = $('table.borderJumpFull');
  const header = table
    .find('thead tr')
    .children()
    .map((_, c) => words($(c).text()))
    .get();
  if (
    table.length !== 1 ||
    !table[0]?.sourceCodeLocation?.endTag ||
    header.join('|') !== 'Name|Position' ||
    table.find('tbody').length !== 1
  )
    return null;
  const members = [];
  for (const row of table.find('tbody tr').toArray()) {
    const cells = $(row).children('td');
    if (cells.length !== 2 || !row.sourceCodeLocation?.endTag) return null;
    const position = words(cells.eq(1).text());
    if (staff.test(position)) continue;
    const name = words(cells.eq(0).text());
    members.push({ name, position });
  }
  return IasbBoard.safeParse(members).data ?? null;
}

async function streamIasbUrl(ctx: Pick<RunContext, 'fetcher'>, url: string) {
  const chunks: Uint8Array[] = [];
  const res = await ctx.fetcher.stream(
    {
      url,
      class: 'adapter',
      state: 'IL',
      transientStream: true,
      maxBytes: 500000,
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
  if (res.kind === 'streamed' && res.status === 200 && res.finalUrl === url && !res.aborted)
    return { kind: 'ok', html: Buffer.concat(chunks).toString('utf8') } as const;
  if (
    res.kind === 'error' &&
    (res.reason === 'network' ||
      res.reason === 'timeout' ||
      (res.status !== null && res.status >= 500))
  )
    return { kind: 'temporary' } as const;
  if (res.kind === 'error' && (res.status === 404 || res.status === 410))
    return { kind: 'removed' } as const;
  return { kind: 'hold' } as const;
}

export function readIasbPage(ctx: Pick<RunContext, 'fetcher'>, district?: string) {
  return streamIasbUrl(ctx, district === undefined ? IASB_INDEX : iasbUrl(district));
}

export function readIasbDivision(ctx: Pick<RunContext, 'fetcher'>, division: string) {
  return streamIasbUrl(ctx, iasbDivisionUrl(division));
}
