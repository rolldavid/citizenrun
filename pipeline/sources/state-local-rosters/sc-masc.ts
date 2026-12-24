// The annual municipal review and in-year corrections are described at
// https://www.masc.sc/uptown/11-2026/its-time-cities-update-contact-information-municipal-association
// SC Code 5-15-20 elects the mayor at large under all forms. Council
// representation and a regular election schedule do not prove individual terms.
import { nameKey } from '@citizenrun/shared';
import { readWeeklyGroups } from './weekly.ts';
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import {
  mayorName,
  municipalPage,
  municipalProfiles,
  type LeagueTarget,
} from './municipal-profiles.ts';
import {
  directoryRow,
  rowCarriesContact,
  words,
  type DirectoryRead,
  type DirectoryRow,
} from './types.ts';

export const MASC = 'https://www.masc.sc/publications/municipal-online-directory';
const groups = [[0, 1], [2, 3], [4, 5], [6], [7], [8, 9], [10]];
export const mascDays = groups.map((_, i) => 'sc-masc-' + String(i));
export const isMasc = (id: string) => mascDays.includes(id);
export const mascDay = (day: string) =>
  day >= '2026-12-20' && day < '2027-11-01'
    ? mascDays[Math.floor(Date.parse(day) / 86400000) % 7]
    : undefined;
const pathFor = (t: LeagueTarget) =>
  '/municipality/' + t.city.toLowerCase().replace(/[.’']/gu, '').replaceAll(' ', '-');
const cityKey = (name: string) =>
  name
    .toLowerCase()
    .replace(/[’']/gu, '')
    .replace(/\bst\.?\s+/gu, 'saint ')
    .replace(/\bmt\.?\s+/gu, 'mount ')
    .replace(/[-.]/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
const root = 'https://www.masc.sc';
const schedule =
  /^(?:1st|2nd|3rd|4th) Tuesday(?: after 1st Monday)? in (January|February|March|April|May|June|July|August|September|October|November|December) of (odd|even) years$/;
const representation = /^(?:Single member|At large|Combination single member and at large)$/;

export function mascFact(
  t: LeagueTarget,
  url: string,
  name: string,
  date: string,
  method: string,
  day: string,
  today = day,
  directory = mascDay(day),
) {
  const timing = schedule.exec(date);
  if (
    !directory ||
    !isMasc(directory) ||
    !mascDay(day) ||
    !mascDay(today) ||
    !t.kind ||
    !/^45\d{5}$/.test(t.place) ||
    url !== root + pathFor(t) ||
    !timing ||
    !representation.test(method)
  )
    return null;
  // Keep November even-year municipalities on hold over the recent transition.
  // Only the odd-year schedules reviewed here can supply names. End before
  // that city's election month, regardless of when the mayor's seat comes up.
  const current =
    timing[2] === 'odd' &&
    (timing[1] === 'November' || (timing[1] === 'April' && today < '2027-04-01'));
  const holder = current ? mayorName(name) : null;
  const row = directoryRow({
    directory,
    unit: { state: 'SC', kind: t.kind, name: t.city, county: t.county },
    holder,
    officeTitle: holder ? 'Mayor' : null,
    sourceUrl: url,
    readOn: day,
    electedFrom: method,
    quote: [
      (t.kind === 'city' ? 'City' : 'Town') + ' of ' + t.city,
      'County',
      t.county,
      'Election Date',
      date,
      'Method of Representation',
      method,
      ...(holder ? ['Municipal Officials', 'Mayor', name] : []),
    ].join(' … '),
  });
  return rowCarriesContact(row) ? null : row;
}

export function mascCouncilFact(
  t: LeagueTarget,
  url: string,
  name: string,
  date: string,
  method: string,
  day: string,
  today = day,
  directory = mascDay(day),
) {
  const timing = schedule.exec(date);
  if (
    !directory ||
    !isMasc(directory) ||
    !mascDay(day) ||
    !mascDay(today) ||
    !t.kind ||
    !/^45\d{5}$/.test(t.place) ||
    url !== root + pathFor(t) ||
    !timing ||
    !representation.test(method)
  )
    return null;
  const current =
    timing[2] === 'odd' &&
    (timing[1] === 'November' || (timing[1] === 'April' && today < '2027-04-01'));
  if (!current) return null;
  const holder = mayorName(name);
  if (!holder) return null;
  const row = directoryRow({
    directory,
    unit: { state: 'SC', kind: t.kind, name: t.city, county: t.county },
    holder,
    officeTitle: 'Councilmember',
    bodyName: 'Municipal Council',
    sourceUrl: url,
    readOn: day,
    electedFrom: method,
    quote: [
      (t.kind === 'city' ? 'City' : 'Town') + ' of ' + t.city,
      'County',
      t.county,
      'Election Date',
      date,
      'Method of Representation',
      method,
      'Municipal Officials',
      'Councilmember',
      name,
    ].join(' … '),
  });
  return rowCarriesContact(row) ? null : row;
}

export function mascMayor(
  html: string,
  t: LeagueTarget,
  url: string,
  day: string,
  directory = mascDay(day),
) {
  const $ = load(html);
  const title = $('h1.title');
  const field = (selector: string, label: string, cls: string) => {
    const keys = $(selector).filter((_, e) => words($(e).text()) === label);
    return keys.length === 1 ? words(keys.next(cls).text()) : '';
  };
  if (
    title.length !== 1 ||
    cityKey(words(title.text())) !==
      cityKey((t.kind === 'city' ? 'City' : 'Town') + ' of ' + t.city) ||
    field('div.views-label-name', 'County', '.field-content') !== t.county
  )
    return null;
  const date = field(
    '.field--name-regular-election-date > .field__label',
    'Election Date',
    '.field__item',
  );
  const method = field(
    '.field--name-method-of-representation > .field__label',
    'Method of Representation',
    '.field__item',
  );
  const heading = $('h2').filter((_, e) => words($(e).text()) === 'Municipal Officials');
  const table = heading.next('div.content').find('table');
  if (heading.length !== 1 || table.length !== 1) return null;
  const rows = table
    .children('tbody')
    .children('tr')
    .filter((_, r) => /\bmayor\b/i.test(words($(r).children().first().text())));
  const cells = rows.children('td');
  const role = cells.eq(0).children('strong');
  const member = cells.eq(1);
  // Empty award icons mark training certificates, not offices or names.
  const safe =
    rows.length === 1 &&
    cells.length === 2 &&
    role.length === 1 &&
    words(role.text()) === 'Mayor' &&
    words(cells.eq(0).text()) === 'Mayor' &&
    member
      .children()
      .toArray()
      .every((e) => e.name === 'i' && $(e).hasClass('fa-award') && !$(e).contents().length);
  return mascFact(t, url, safe ? words(member.text()) : '', date, method, day, day, directory);
}

export function mascOfficials(
  html: string,
  t: LeagueTarget,
  url: string,
  day: string,
  directory = mascDay(day),
): DirectoryRow[] {
  const mayor = mascMayor(html, t, url, day, directory);
  if (!mayor) return [];
  const $ = load(html);
  const field = (selector: string, label: string, cls: string) => {
    const keys = $(selector).filter((_, e) => words($(e).text()) === label);
    return keys.length === 1 ? words(keys.next(cls).text()) : '';
  };
  const date = field(
    '.field--name-regular-election-date > .field__label',
    'Election Date',
    '.field__item',
  );
  const method = field(
    '.field--name-method-of-representation > .field__label',
    'Method of Representation',
    '.field__item',
  );
  const heading = $('h2').filter((_, e) => words($(e).text()) === 'Municipal Officials');
  const table = heading.next('div.content').find('table');
  if (heading.length !== 1 || table.length !== 1) return [mayor];
  const councilCandidates: { row: DirectoryRow; id: string }[] = [];
  const seen = new Set<string>();
  const dupes = new Set<string>();
  for (const tr of table.children('tbody').children('tr').toArray()) {
    const cells = $(tr).children('td');
    const role = cells.eq(0).children('strong');
    const member = cells.eq(1);
    const safe =
      cells.length === 2 &&
      role.length === 1 &&
      words(role.text()) === 'Councilmember' &&
      words(cells.eq(0).text()) === 'Councilmember' &&
      member
        .children()
        .toArray()
        .every((e) => e.name === 'i' && $(e).hasClass('fa-award') && !$(e).contents().length);
    if (!safe) continue;
    const row = mascCouncilFact(t, url, words(member.text()), date, method, day, day, directory);
    const id = row?.holder && nameKey(row.holder.first, row.holder.last);
    if (!row || !id) continue;
    if (seen.has(id)) dupes.add(id);
    seen.add(id);
    councilCandidates.push({ row, id });
  }
  const out: DirectoryRow[] = [mayor];
  for (const { row, id } of councilCandidates) {
    if (!dupes.has(id)) out.push(row);
  }
  return out;
}

export function mascLinks(html: string, targets: readonly LeagueTarget[]) {
  const $ = load(html);
  const table = $('table').filter(
    (_, el) => $(el).find('td > a[href^="/municipality/"]').length > 0,
  );
  const headers = table.find('thead th');
  if (
    table.length !== 1 ||
    headers.length !== 5 ||
    !words(headers.eq(0).text()).startsWith('Municipality') ||
    words(headers.eq(2).text()) !== 'County'
  )
    return null;
  const cities = new Map(targets.map((t) => [cityKey(t.city), t]));
  if (cities.size !== targets.length) return null;
  const seen = new Set<string>();
  const profiles: { target: LeagueTarget; url: string }[] = [];
  const rows = table.children('tbody').children('tr');
  if (rows.length > 25) return null;
  for (const tr of rows) {
    const cells = $(tr).children('td'),
      link = cells.eq(0).children('a');
    const city = words(link.text()),
      key = cityKey(city),
      target = cities.get(key);
    if (cells.length !== 5 || link.length !== 1 || seen.has(key)) return null;
    seen.add(key);
    if (
      !target ||
      words(cells.eq(2).text()) !== target.county ||
      link.attr('href') !== pathFor(target) ||
      !/^\/municipality\/[a-z-]+$/.test(pathFor(target))
    )
      continue;
    profiles.push({ target, url: root + pathFor(target) });
  }
  return {
    profiles,
    pages: new Set(
      $('a[href^="?page="]')
        .toArray()
        .map((e) => $(e).attr('href')),
    ),
  };
}

// Hold the first index in memory for the duration of this pass. Read only
// linked pages assigned to the selected groups. Never repeat a profile URL.
export function readMascGroups(
  ctx: RunContext,
  targets: readonly LeagueTarget[],
  skip: ReadonlySet<string>,
) {
  let first: ReturnType<typeof mascLinks> = null;
  const used = new Set<string>();
  return readWeeklyGroups(
    mascDays,
    mascDay(ctx.today),
    25,
    async (directory, expired): Promise<DirectoryRead> => {
      const selected = groups[mascDays.indexOf(directory)] ?? [];
      const format = { kind: 'format', directory, url: MASC } as const;
      const profiles: { target: LeagueTarget; url: string }[] = [];
      let count = 0;
      if (!first) {
        const html = await municipalPage('SC', false, ctx, directory, MASC);
        if (typeof html !== 'string') return html ?? format;
        first = mascLinks(html, targets);
        if (!first) return format;
        count++;
      }
      const pages = new Set(first.pages);
      for (const n of selected) {
        if (!n) {
          profiles.push(...first.profiles);
          continue;
        }
        // The initial index links to pages 1–8 and 10. Page 9 must be
        // linked by the preceding page within its own group.
        const query = '?page=' + String(n);
        if (!pages.has(query)) return format;
        const html = await municipalPage('SC', false, ctx, directory, MASC + query);
        if (typeof html !== 'string') return html ?? format;
        const index = mascLinks(html, targets);
        if (!index) return format;
        count++;
        for (const p of index.pages) pages.add(p);
        profiles.push(...index.profiles);
      }
      if (!profiles.length) return format;
      for (const { url } of profiles) {
        if (used.has(url)) return format;
        used.add(url);
      }
      return municipalProfiles(
        ctx,
        'SC',
        directory,
        profiles,
        (html, t, url, day) => mascOfficials(html, t, url, day, directory),
        count,
        MASC,
        expired,
      );
    },
    skip,
  );
}
