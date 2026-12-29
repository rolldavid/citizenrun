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
const formOfGovernmentRe = /^(?:Mayor-Council|Council|Council-Manager)$/;
const electionMethodRe = /^(?:Nonpartisan|Partisan)$/;

const MONTH_NUMBER: Readonly<Record<string, number>> = {
  January: 1,
  February: 2,
  March: 3,
  April: 4,
  May: 5,
  June: 6,
  July: 7,
  August: 8,
  September: 9,
  October: 10,
  November: 11,
  December: 12,
};

/** S.C. Code §§ 5-9-20, 5-11-20, 5-13-20 statutory municipal council sizes (excluding the mayor). */
const SC_LEGAL_COUNCIL_SIZES: ReadonlySet<number> = new Set([4, 6, 8]);

/**
 * Accepts a MASC councilmember count (excluding the mayor) when it equals a South Carolina legal
 * municipal council size (4, 6, or 8) or matches the 1992 Census of Governments elected council
 * count; otherwise returns null.
 */
export function mascCouncilSize(
  councilCount: number,
  census1992Count?: number | null,
): number | null {
  if (!Number.isInteger(councilCount) || councilCount < 1 || councilCount > 20) return null;
  if (SC_LEGAL_COUNCIL_SIZES.has(councilCount)) return councilCount;
  if (
    census1992Count !== undefined &&
    census1992Count !== null &&
    Number.isInteger(census1992Count) &&
    councilCount === census1992Count
  ) {
    return councilCount;
  }
  return null;
}

export type MascProfileMeta = {
  readonly electionDate: string;
  readonly electionMonth: number | null;
  readonly electionParity: 'odd' | 'even' | null;
  readonly formOfGovernment: string | null;
  readonly electionMethod: string | null;
  readonly electedFrom: string | null;
  readonly meetingSchedule: string | null;
  readonly cityHallHours: string | null;
  readonly councilMemberCount: number;
  readonly councilSize: number | null;
};

/**
 * Extracts non-personal municipal governance metadata from a MASC profile page: form of
 * government, partisan/nonpartisan election method, representation method, election month and
 * parity, council meeting day, city hall hours, and councilmember count (excluding the mayor).
 * Never reads street addresses, mailing addresses, phone numbers, fax numbers, or emails.
 */
export function mascProfileMeta(
  html: string,
  options?: { readonly census1992Count?: number | null },
): MascProfileMeta {
  const $ = load(html);
  const field = (selector: string, label: string, cls: string) => {
    const keys = $(selector).filter((_, e) => words($(e).text()) === label);
    return keys.length === 1 ? words(keys.next(cls).text()) : '';
  };
  const electionDate = field(
    '.field--name-regular-election-date > .field__label',
    'Election Date',
    '.field__item',
  );
  const timing = schedule.exec(electionDate);
  const electionMonth = timing?.[1] !== undefined ? (MONTH_NUMBER[timing[1]] ?? null) : null;
  const electionParity = timing?.[2] === 'odd' || timing?.[2] === 'even' ? timing[2] : null;
  const rawForm = field(
    '.field--name-form-of-government > .field__label',
    'Form of Government',
    '.field__item',
  );
  const formOfGovernment = formOfGovernmentRe.test(rawForm) ? rawForm : null;
  const rawMethod = field(
    '.field--name-method-of-election > .field__label',
    'Election Method',
    '.field__item',
  );
  const electionMethod = electionMethodRe.test(rawMethod) ? rawMethod : null;
  const rawRep = field(
    '.field--name-method-of-representation > .field__label',
    'Method of Representation',
    '.field__item',
  );
  const electedFrom = representation.test(rawRep) ? rawRep : null;
  const rawMeeting = field(
    '.field--name-regular-council-meeting-date > .field__label',
    'Regular Council Meeting Date',
    '.field__item',
  );
  const meetingSchedule = rawMeeting !== '' ? rawMeeting : null;
  const rawHours = field(
    '.field--name-city-hall-hours > .field__label',
    'City Hall Hours',
    '.field__item',
  );
  const cityHallHours = rawHours !== '' ? rawHours : null;

  let councilMemberCount = 0;
  const heading = $('h2').filter((_, e) => words($(e).text()) === 'Municipal Officials');
  const table = heading.next('div.content').find('table');
  if (heading.length === 1 && table.length === 1) {
    for (const tr of table.children('tbody').children('tr').toArray()) {
      const cells = $(tr).children('td');
      const role = cells.eq(0).children('strong');
      if (
        cells.length === 2 &&
        role.length === 1 &&
        words(role.text()) === 'Councilmember' &&
        words(cells.eq(0).text()) === 'Councilmember'
      ) {
        councilMemberCount += 1;
      }
    }
  }
  const councilSize = mascCouncilSize(councilMemberCount, options?.census1992Count);
  return {
    electionDate,
    electionMonth,
    electionParity,
    formOfGovernment,
    electionMethod,
    electedFrom,
    meetingSchedule,
    cityHallHours,
    councilMemberCount,
    councilSize,
  };
}

/**
 * Builds a unit-level `DirectoryRow` (`officeTitle: null`, `holder: null`) carrying the municipal
 * governance facts published on a MASC town profile: form of government, partisan/nonpartisan
 * election method, representation method, election month/parity, meeting schedule, and verified
 * council size (excluding the mayor).
 */
export function mascUnitFact(
  html: string,
  t: LeagueTarget,
  url: string,
  day: string,
  directory = mascDay(day),
  options?: { readonly census1992Count?: number | null },
): DirectoryRow | null {
  const $ = load(html);
  const title = $('h1.title');
  const field = (selector: string, label: string, cls: string) => {
    const keys = $(selector).filter((_, e) => words($(e).text()) === label);
    return keys.length === 1 ? words(keys.next(cls).text()) : '';
  };
  if (
    !directory ||
    !isMasc(directory) ||
    !mascDay(day) ||
    !t.kind ||
    !/^45\d{5}$/.test(t.place) ||
    url !== root + pathFor(t) ||
    title.length !== 1 ||
    cityKey(words(title.text())) !==
      cityKey((t.kind === 'city' ? 'City' : 'Town') + ' of ' + t.city) ||
    field('div.views-label-name', 'County', '.field-content') !== t.county
  ) {
    return null;
  }
  const meta = mascProfileMeta(html, options);
  if (meta.electionMonth === null || meta.electedFrom === null) return null;
  const quoteParts = [
    (t.kind === 'city' ? 'City' : 'Town') + ' of ' + t.city,
    'County',
    t.county,
    ...(meta.formOfGovernment ? ['Form of Government', meta.formOfGovernment] : []),
    'Election Date',
    meta.electionDate,
    ...(meta.electionMethod ? ['Election Method', meta.electionMethod] : []),
    'Method of Representation',
    meta.electedFrom,
    ...(meta.meetingSchedule ? ['Regular Council Meeting Date', meta.meetingSchedule] : []),
    ...(meta.councilSize !== null ? ['Councilmembers', String(meta.councilSize)] : []),
  ];
  const row = directoryRow({
    directory,
    unit: { state: 'SC', kind: t.kind, name: t.city, county: t.county },
    bodyName: 'Municipal Council',
    electionMonth: meta.electionMonth,
    electionMethod: meta.electionMethod,
    electedFrom: meta.electedFrom,
    formOfGovernment: meta.formOfGovernment,
    bodySize: meta.councilSize,
    meetingSchedule: meta.meetingSchedule,
    sourceUrl: url,
    readOn: day,
    quote: quoteParts.join(' … '),
  });
  return rowCarriesContact(row) ? null : row;
}

export function mascFact(
  t: LeagueTarget,
  url: string,
  name: string,
  date: string,
  method: string,
  day: string,
  today = day,
  directory = mascDay(day),
  meta?: {
    readonly formOfGovernment?: string | null;
    readonly electionMethod?: string | null;
  },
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
  // Allow both odd-year and even-year November municipalities through: `leagueFallback` ensures a
  // municipality with an independently loaded November 2026 certified winner always keeps it, while
  // even-November towns with no county/state winner on file still receive their MASC mayor. End
  // odd-year April schedules before their election month.
  const current =
    timing[1] === 'November' ||
    (timing[2] === 'odd' && timing[1] === 'April' && today < '2027-04-01');
  const holder = current ? mayorName(name) : null;
  const electionMonth = timing[1] !== undefined ? (MONTH_NUMBER[timing[1]] ?? null) : null;
  const row = directoryRow({
    directory,
    unit: { state: 'SC', kind: t.kind, name: t.city, county: t.county },
    holder,
    officeTitle: holder ? 'Mayor' : null,
    sourceUrl: url,
    readOn: day,
    electionMonth,
    electionMethod: meta?.electionMethod ?? null,
    electedFrom: method,
    formOfGovernment: meta?.formOfGovernment ?? null,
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
  meta?: {
    readonly formOfGovernment?: string | null;
    readonly electionMethod?: string | null;
  },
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
    timing[1] === 'November' ||
    (timing[2] === 'odd' && timing[1] === 'April' && today < '2027-04-01');
  if (!current) return null;
  const holder = mayorName(name);
  if (!holder) return null;
  const electionMonth = timing[1] !== undefined ? (MONTH_NUMBER[timing[1]] ?? null) : null;
  const row = directoryRow({
    directory,
    unit: { state: 'SC', kind: t.kind, name: t.city, county: t.county },
    holder,
    officeTitle: 'Councilmember',
    bodyName: 'Municipal Council',
    sourceUrl: url,
    readOn: day,
    electionMonth,
    electionMethod: meta?.electionMethod ?? null,
    electedFrom: method,
    formOfGovernment: meta?.formOfGovernment ?? null,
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
  const meta = mascProfileMeta(html);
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
  return mascFact(t, url, safe ? words(member.text()) : '', date, method, day, day, directory, {
    formOfGovernment: meta.formOfGovernment,
    electionMethod: meta.electionMethod,
  });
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
  const meta = mascProfileMeta(html);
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
    const row = mascCouncilFact(t, url, words(member.text()), date, method, day, day, directory, {
      formOfGovernment: meta.formOfGovernment,
      electionMethod: meta.electionMethod,
    });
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
