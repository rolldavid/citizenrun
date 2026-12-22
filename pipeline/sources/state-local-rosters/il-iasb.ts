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

export function iasbUrl(district: string) {
  const url = new URL('DynamicPage.aspx', page);
  url.searchParams.set('webcode', 'DistrictSearchResult');
  url.searchParams.set('org_name', District.parse(district));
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
      .replace(/(\d)-([a-z])$/, '$1$2')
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
  /^(?:(?:Assistant )?Superintendent(?: Administrative Assistant|\/Principal)?|Recording Secretary|District Secretary|Attorney|Business Official|Community Relations|Human Resources|Other Staff|School Secretary)$/;
function identity(raw: string) {
  const person = holderName(raw);
  if (
    !person?.first ||
    !person.last ||
    person.full !== raw ||
    /\b(?:vacant|open|interim|vacancy|pending|unfilled|unknown|acting|staff|student|resigned|board|seat|district|member|appointee|TBA|TBD|and)\b|,(?! (?:Jr\.?|Sr\.?|II|III|IV)$)/i.test(
      raw,
    )
  )
    return null;
  return nameKey(person.first, person.last);
}
export const IasbBoard = z
  .array(Member)
  .length(7)
  .refine((members) => {
    const keys = members.map((m) => identity(m.name));
    const officers = members.filter((m) => m.position !== 'Board Member').map((m) => m.position);
    return (
      keys.every(Boolean) &&
      new Set(keys).size === 7 &&
      new Set(officers).size === officers.length &&
      officers.includes('Board President')
    );
  });

// Check the directory's own linked site against the exclusive NCES website
// host. The link is inspected, never fetched or used as a person's URL.
export function iasbBoard(html: string, district: string, host: string) {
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
  const site = URL.parse(urls[0] ?? '');
  if (
    heading.length !== 1 ||
    names.length !== 1 ||
    words(names.text()) !== district ||
    urls.length !== 1 ||
    !site ||
    site.username ||
    site.password ||
    site.port ||
    site.hostname.replace(/^www\./, '') !== host
  )
    return null;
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

export async function readIasbPage(ctx: Pick<RunContext, 'fetcher'>, district?: string) {
  const url = district === undefined ? IASB_INDEX : iasbUrl(district);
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
