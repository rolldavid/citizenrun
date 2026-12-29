// City clerks submit updates after elections and can amend the public register
// throughout the year. https://iowaleague.org/cities-in-iowa/updating-city-information/
// No member portal, mailing lists, personal contacts, or raw page cache.
import { nameKey } from '@citizenrun/shared';
import { readWeeklyGroups } from './weekly.ts';
import { load } from 'cheerio';
import { hasIaElectedMayorContest } from './ia-elected-mayors.ts';
import {
  mayorName,
  municipalPage,
  municipalProfiles,
  type LeagueTarget,
} from './municipal-profiles.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  directoryRow,
  rowCarriesContact,
  words,
  type DirectoryRead,
  type DirectoryRow,
} from './types.ts';

export const IA_LEAGUE = 'https://iowaleague.org/cities-in-iowa/';
export const leagueDays = Array.from({ length: 7 }, (_, i) => 'ia-league-' + String(i));
export const isIaLeague = (id: string) => leagueDays.includes(id);
export const leagueGroup = (place: string) =>
  /^19\d{5}$/.test(place) ? leagueDays[Number(place.slice(-5)) % 7] : undefined;
// Hold at the start of the next regular election month (Iowa Code 376.1).
// The directory does not state individual terms or election outcomes.
export const leagueDay = (day: string) =>
  day >= '2026-12-20' && day < '2027-11-01'
    ? leagueDays[Math.floor(Date.parse(day) / 86400000) % 7]
    : undefined;

const profilePattern = /^https:\/\/iowaleague\.org\/cities\/[1-9]\d{0,5}\/$/;
const cityKey = (name: string) =>
  name
    .toLowerCase()
    .replace(/[’']/gu, '')
    .replace(/\bst\.?\s+/gu, 'saint ')
    .replace(/\bmt\.?\s+/gu, 'mount ')
    .replace(/[-.]/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
const countyMatches = (listed: string, expected: string) =>
  listed
    .split(',')
    .map((part) => words(part))
    .filter(Boolean)
    .includes(expected);

export function leagueProfiles(html: string, targets: readonly LeagueTarget[]) {
  const $ = load(html);
  const table = $('table');
  const headers = table
    .find('thead th')
    .toArray()
    .map((e) => words($(e).text()));
  if (
    table.length !== 1 ||
    headers.length !== 6 ||
    headers.slice(0, 3).join('|') !== 'City|Organization|County'
  )
    return [];
  const chosen = new Map(targets.map((t) => [cityKey(t.city), t]));
  if (chosen.size !== targets.length) return [];
  const used = new Set<string>(),
    seen = new Set<string>(),
    ambiguous = new Set<string>();
  const links: { target: LeagueTarget; url: string }[] = [];
  for (const tr of table.children('tbody').children('tr')) {
    const cells = $(tr).children('td'),
      city = words(cells.eq(0).text()),
      key = cityKey(city);
    const link = cells.eq(0).find('a');
    const path = link.attr('href') ?? '';
    if (seen.has(key)) ambiguous.add(key);
    seen.add(key);
    if (!/^\/cities\/[1-9]\d{0,5}$/.test(path) || link.length !== 1) continue;
    if (used.has(path)) return [];
    used.add(path);
    const target = chosen.get(key);
    if (
      !target ||
      cells.length !== 6 ||
      words(link.text()) !== city ||
      cityKey(words(cells.eq(1).text())) !== key ||
      !countyMatches(words(cells.eq(2).text()), target.county)
    )
      continue;
    links.push({ target, url: 'https://iowaleague.org' + path + '/' });
  }
  return links.filter(({ target }) => !ambiguous.has(cityKey(target.city)));
}

const councilForms = new Set([
  'Mayor-council',
  'Mayor-council with appointed manager',
  'Council-manager',
  'Council-manager-at-large',
  'Council-manager-ward',
  'Home rule charter',
  'Special charter',
  'Special Charter',
  'Commission',
]);

export function isElectedMayorForm(city: string, form: string): boolean {
  if (form === 'Mayor-council') return true;
  return councilForms.has(form) && hasIaElectedMayorContest(city);
}

export function leagueFact(
  t: LeagueTarget,
  url: string,
  name: string,
  day: string,
  form = 'Mayor-council',
) {
  const directory = leagueGroup(t.place);
  const holder = mayorName(name);
  if (
    !directory ||
    !leagueDay(day) ||
    !profilePattern.test(url) ||
    !holder ||
    !isElectedMayorForm(t.city, form)
  )
    return null;
  const row = directoryRow({
    directory,
    unit: { kind: 'city', state: 'IA', name: t.city, county: t.county },
    holder,
    officeTitle: 'Mayor',
    formOfGovernment: form,
    readOn: day,
    sourceUrl: url,
    quote: [
      t.city,
      'City Officials',
      'Mayor',
      name,
      'Type of Government',
      form,
      'County',
      t.county,
    ].join(' … '),
  });
  return rowCarriesContact(row) ? null : row;
}

export function leagueCouncilFact(
  t: LeagueTarget,
  url: string,
  name: string,
  form: string,
  day: string,
) {
  const directory = leagueGroup(t.place);
  const holder = mayorName(name);
  if (
    !directory ||
    !leagueDay(day) ||
    !profilePattern.test(url) ||
    !holder ||
    !councilForms.has(form)
  )
    return null;
  const row = directoryRow({
    directory,
    unit: { kind: 'city', state: 'IA', name: t.city, county: t.county },
    holder,
    officeTitle: 'Council Member',
    bodyName: 'City Council',
    formOfGovernment: form,
    readOn: day,
    sourceUrl: url,
    quote: [
      t.city,
      'City Officials',
      'Council Member',
      name,
      'Type of Government',
      form,
      'County',
      t.county,
    ].join(' … '),
  });
  return rowCarriesContact(row) ? null : row;
}

export function leagueMayor(html: string, t: LeagueTarget, url: string, day: string) {
  const $ = load(html);
  const title = $('h1.city-title');
  const field = (label: string) => {
    const keys = $('div.group-col > strong').filter((_, e) => words($(e).text()) === label);
    return keys.length === 1 ? words(keys.next('p').text()) : '';
  };
  const form = field('Type of Government');
  if (
    title.length !== 1 ||
    cityKey(words(title.text())) !== cityKey(t.city) ||
    !countyMatches(field('County'), t.county) ||
    !isElectedMayorForm(t.city, form)
  )
    return null;
  const headings = $('div.group-tbl-col > h4').filter(
    (_, e) => words($(e).text()) === 'City Officials',
  );
  if (headings.length !== 1 || headings.next('table').length !== 1) return null;
  const officials = headings.next('table').children('tbody').children('tr');
  const mayors = officials.filter((_, r) =>
    /\bmayor\b/i.test(words($(r).children().first().text())),
  );
  const cells = mayors.children('td');
  if (
    mayors.length !== 1 ||
    cells.length !== 2 ||
    cells.children().length ||
    words(cells.eq(0).text()) !== 'Mayor'
  )
    return null;
  return leagueFact(t, url, words(cells.eq(1).text()), day, form);
}

export function leagueOfficials(
  html: string,
  t: LeagueTarget,
  url: string,
  day: string,
): DirectoryRow[] {
  const $ = load(html);
  const title = $('h1.city-title');
  const field = (label: string) => {
    const keys = $('div.group-col > strong').filter((_, e) => words($(e).text()) === label);
    return keys.length === 1 ? words(keys.next('p').text()) : '';
  };
  const form = field('Type of Government');
  if (
    title.length !== 1 ||
    cityKey(words(title.text())) !== cityKey(t.city) ||
    !countyMatches(field('County'), t.county) ||
    !councilForms.has(form)
  )
    return [];
  const headings = $('div.group-tbl-col > h4').filter(
    (_, e) => words($(e).text()) === 'City Officials',
  );
  if (headings.length !== 1 || headings.next('table').length !== 1) return [];
  const rows: DirectoryRow[] = [];
  const mayor = leagueMayor(html, t, url, day);
  if (mayor) rows.push(mayor);
  const officials = headings.next('table').children('tbody').children('tr');
  const councilCandidates: { row: DirectoryRow; id: string }[] = [];
  const seen = new Set<string>();
  const dupes = new Set<string>();
  for (const tr of officials.toArray()) {
    const cells = $(tr).children('td');
    if (cells.length !== 2 || cells.children().length) continue;
    if (words(cells.eq(0).text()) !== 'Council Member') continue;
    const row = leagueCouncilFact(t, url, words(cells.eq(1).text()), form, day);
    const id = row?.holder && nameKey(row.holder.first, row.holder.last);
    if (!row || !id) continue;
    if (seen.has(id)) dupes.add(id);
    seen.add(id);
    councilCandidates.push({ row, id });
  }
  for (const { row, id } of councilCandidates) {
    if (!dupes.has(id)) rows.push(row);
  }
  return rows;
}

// Parse the public index once per sweep. Only the selected place codes can
// trigger a profile request, even when several groups are missing.
function iaReader(ctx: RunContext, targets: readonly LeagueTarget[]) {
  let links: ReturnType<typeof leagueProfiles> | undefined;
  return async (directory: string, expired: () => boolean): Promise<DirectoryRead> => {
    const due = targets.filter((t) => leagueGroup(t.place) === directory);
    const format = { kind: 'format', directory, url: IA_LEAGUE } as const;
    if (!due.length || due.length > 200 || new Set(due.map((t) => t.place)).size !== due.length)
      return format;
    const pages = links ? 0 : 1;
    if (!links) {
      const index = await municipalPage('IA', false, ctx, directory, IA_LEAGUE);
      if (typeof index !== 'string') return index ?? format;
      links = leagueProfiles(index, targets);
    }
    const profiles = links.filter((p) => leagueGroup(p.target.place) === directory);
    if (profiles.length < due.length / 2) return format;
    return municipalProfiles(
      ctx,
      'IA',
      directory,
      profiles,
      leagueOfficials,
      pages,
      IA_LEAGUE,
      expired,
    );
  };
}
export function readIaGroups(
  ctx: RunContext,
  targets: readonly LeagueTarget[],
  skip: ReadonlySet<string>,
) {
  return readWeeklyGroups(leagueDays, leagueDay(ctx.today), 45, iaReader(ctx, targets), skip);
}
