// Iowa Code §§176A.4–7. The state university publishes the council members
// and their expiration years. Never infer a new member from an election result.
import { nameKey } from '@citizenrun/shared';
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import {
  countsOf,
  directoryRow,
  holderName,
  rowCarriesContact,
  words,
  type DirectoryRow,
  type DirectoryRead,
} from './types.ts';
import { countyBalance, countyRule } from './ia-county.ts';
import { municipalPage } from './municipal-profiles.ts';
import { readWeeklyGroups } from './weekly.ts';

export const extensionDays = Array.from({ length: 7 }, (_, i) => 'ia-extension-' + String(i));
export const extensionDay = (day: string) =>
  day >= '2026-12-21' && day < '2028-11-01'
    ? extensionDays[Math.floor(Date.parse(day) / 86400000) % 7]
    : undefined;

// S04 county GEOIDs without a registered county elections directory.
// Each page must independently confirm the exact name and body.
const counties = [
  ['19007', 'Appanoose'],
  ['19009', 'Audubon'],
  ['19011', 'Benton'],
  ['19019', 'Buchanan'],
  ['19023', 'Butler'],
  ['19025', 'Calhoun'],
  ['19027', 'Carroll'],
  ['19029', 'Cass'],
  ['19035', 'Cherokee'],
  ['19039', 'Clarke'],
  ['19041', 'Clay'],
  ['19045', 'Clinton'],
  ['19047', 'Crawford'],
  ['19049', 'Dallas'],
  ['19051', 'Davis'],
  ['19053', 'Decatur'],
  ['19059', 'Dickinson'],
  ['19061', 'Dubuque'],
  ['19063', 'Emmet'],
  ['19065', 'Fayette'],
  ['19067', 'Floyd'],
  ['19071', 'Fremont'],
  ['19073', 'Greene'],
  ['19075', 'Grundy'],
  ['19077', 'Guthrie'],
  ['19079', 'Hamilton'],
  ['19083', 'Hardin'],
  ['19085', 'Harrison'],
  ['19087', 'Henry'],
  ['19089', 'Howard'],
  ['19091', 'Humboldt'],
  ['19093', 'Ida'],
  ['19101', 'Jefferson'],
  ['19103', 'Johnson'],
  ['19109', 'Kossuth'],
  ['19111', 'Lee'],
  ['19113', 'Linn'],
  ['19121', 'Madison'],
  ['19123', 'Mahaska'],
  ['19129', 'Mills'],
  ['19133', 'Monona'],
  ['19135', 'Monroe'],
  ['19137', 'Montgomery'],
  ['19141', "O'Brien"],
  ['19143', 'Osceola'],
  ['19145', 'Page'],
  ['19147', 'Palo Alto'],
  ['19149', 'Plymouth'],
  ['19151', 'Pocahontas'],
  ['19153', 'Polk'],
  ['19163', 'Scott'],
  ['19165', 'Shelby'],
  ['19167', 'Sioux'],
  ['19169', 'Story'],
  ['19171', 'Tama'],
  ['19173', 'Taylor'],
  ['19175', 'Union'],
  ['19177', 'Van Buren'],
  ['19181', 'Warren'],
  ['19183', 'Washington'],
  ['19187', 'Webster'],
  ['19189', 'Winnebago'],
  ['19191', 'Winneshiek'],
  ['19197', 'Wright'],
] as const;
const role = 'Extension Council';
const caption = '(Number) is the year the term expires';
export const extensionSources = counties.map(([fips, county]) => ({
  kind: 'university' as const,
  fips,
  county,
  key: 'ia-extension-' + String(Number(fips) % 7),
  title: role + ' | Iowa State University Extension and Outreach ' + county + ' County',
  url:
    'https://www.extension.iastate.edu/' +
    county.toLowerCase().replace(/[ ']/gu, '') +
    '/extension-council',
}));
type Source = (typeof extensionSources)[number];
const byPage = new Map(extensionSources.map((s) => [s.url, s]));
export function extensionSource(key: string, url: string) {
  const source = byPage.get(url);
  return source?.key === key ? source : undefined;
}

export function extensionQuote(s: Source, name: string, end: string) {
  return [s.title, 'Council Members', caption, name, '(' + end + ')'].join(' … ');
}

export function extensionRows(html: string, s: Source, day: string): DirectoryRow[] | null {
  const $ = load(html, { sourceCodeLocationInfo: true });
  const box = $('main div.council_members'),
    list = box.children('ul.council_list');
  const hidden = '[hidden],[aria-hidden=true],s,del,strike,.hidden';
  if (
    !extensionDay(day) ||
    $('title').length !== 1 ||
    words($('title').text()) !== s.title ||
    $('h1.isu-page-title').length !== 1 ||
    words($('h1.isu-page-title').text()) !== role ||
    box.length !== 1 ||
    box.children('h2').length !== 1 ||
    words(box.children('h2').text()) !== 'Council Members' ||
    box.children('.council_note').length !== 1 ||
    words(box.children('.council_note').text()) !== caption ||
    list.length !== 1 ||
    !list.get(0)?.sourceCodeLocation?.endTag ||
    box.closest(hidden).length ||
    box.find(hidden).length
  )
    return null;
  // Reject an entire mixed cohort or duplicate. The publisher can already
  // list incoming officials while the current council is still serving.
  if (
    list.children().length !== 9 ||
    list.children('li').length !== 9 ||
    box.find('.council_name').length !== 9 ||
    box.find('.council_date').length !== 9
  )
    return [];
  const rows: DirectoryRow[] = [],
    seen = new Set<string>();
  for (const el of list.children('li').toArray()) {
    const li = $(el),
      field = li.children('div.council_name'),
      date = li.children('div.council_date'),
      position = li.children('div.council_position');
    const raw = words(field.text()),
      holder = holderName(raw),
      identity = holder && nameKey(holder.first, holder.last);
    const end = /^\((\d{4})\)$/u.exec(words(date.text()))?.[1];
    if (
      !end ||
      !countyRule(s, role, end, day) ||
      !holder ||
      holder.full !== raw ||
      !identity ||
      seen.has(identity) ||
      li.children(':not(div.council_name,div.council_date,div.council_position,div.council_city)')
        .length ||
      words(li.clone().children().remove().end().text()) ||
      field.length !== 1 ||
      date.length !== 1 ||
      field.children().length ||
      date.children().length ||
      position.length > 1 ||
      (position.length &&
        !/^(?:(?:Co[- ])?(?:Vice[- ])?Chair(?:man|woman|person)?|Secretary(?:[/-]Treasurer)?|Treasurer|Member)$/u.test(
          words(position.text()),
        )) ||
      /\b(?:vacan\w*|open|unfilled|resigned|pending|former|interim|acting|appointment|appointed|elect|director|ex.officio|deceased|representative|student|youth|county|council|staff|chair|member|seat|email|contact|office|none|unknown|tbd)\b/iu.test(
        raw,
      )
    )
      return [];
    seen.add(identity);
    const row = directoryRow({
      directory: s.key,
      unit: { state: 'IA', kind: 'county', name: s.county + ' County', county: s.county },
      holder,
      officeTitle: role,
      termEnd: end,
      sourceUrl: s.url,
      readOn: day,
      quote: extensionQuote(s, raw, end),
    });
    if (rowCarriesContact(row)) return [];
    rows.push(row);
  }
  return countyBalance(rows.map((row) => row.termEnd)) ? rows : [];
}
export async function readExtensionGroups(ctx: RunContext, skip: ReadonlySet<string>) {
  return readWeeklyGroups(
    extensionDays,
    extensionDay(ctx.today),
    9,
    async (directory, expired): Promise<DirectoryRead> => {
      const rows: DirectoryRow[] = [],
        failed: string[] = [];
      let documents = 0;
      for (const source of extensionSources.filter((s) => s.key === directory)) {
        if (expired()) return { kind: 'deferred', directory };
        const html = await municipalPage('IA', true, ctx, directory, source.url);
        if (html === null) {
          failed.push(source.url);
          if (failed.length > 2) return { kind: 'fetch_error', directory, url: source.url };
          continue;
        }
        if (typeof html !== 'string') return html;
        documents++;
        const found = extensionRows(html, source, ctx.today);
        if (found === null) failed.push(source.url);
        else rows.push(...found);
      }
      if (failed.length > 2 || !documents)
        return {
          kind: 'format',
          directory,
          url:
            failed[0] ??
            'https://www.extension.iastate.edu/countyservices/county-extension-council',
        };
      return {
        kind: 'ok',
        directory,
        rows,
        counts: countsOf(rows, documents, 0, documents * 9 - rows.length),
        failed,
        refused: [],
        unreadLines: [],
      };
    },
    skip,
  );
}
