// The latest SOS register names county officeholders (W. Va. Code § 5-2-4).
// Its 2025 reporting year is neither a term nor sufficient current evidence.
// Require a second, current office directory and keep only its visible proof.
import { nameKey } from '@citizenrun/shared';
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import {
  countsOf,
  directoryRow,
  failureOf,
  holderName,
  readFailure,
  rowCarriesContact,
  words,
  type DirectoryRow,
  type DirectoryRead,
} from './types.ts';
import { wvPages, type WvPage } from './wv-courts.ts';

export const wvOffices = [
  {
    key: 'wv-tax-assessors',
    url: 'https://tax.wv.gov/Business/PropertyTax/Pages/PropertyTaxCountyAssessors.aspx',
    office: 'Assessor',
    register: 'County Assessor',
    template: 'assessor',
    type: 'county-assessor',
  },
  {
    key: 'wv-sa-sheriffs',
    url: 'https://www.wvsheriff.org/?page_id=21',
    office: 'Sheriff',
    register: 'County Sheriff',
    template: 'sheriff',
    type: 'sheriff',
  },
  {
    key: 'wv-pai-prosecutors',
    url: 'https://pai.wv.gov/prosecutors',
    office: 'Prosecuting Attorney',
    register: 'County Prosecuting Attorney',
    template: 'prosecuting-attorney',
    type: 'district-attorney',
  },
] as const;
type Office = (typeof wvOffices)[number];
const sheriffTerm = 'Terms beginning January 1, 2025 through December 31, 2028';
const base = 'https://apps.sos.wv.gov/elections/Officials/';
export const WV_REGISTER = 'https://apps.sos.wv.gov/Elections/Officials/';
export function wvEdition(html: string) {
  const $ = load(html, { sourceCodeLocationInfo: true });
  const links = $('table a[href]').toArray();
  if (
    $('table').length !== 1 ||
    !$('table').get(0)?.sourceCodeLocation?.endTag ||
    !links.length ||
    $('table').find(hidden).length
  )
    return false;
  const years = new Set<string>();
  for (const a of links) {
    const year = words($(a).text());
    if (
      !/^20\d{2}$/u.test(year) ||
      year > '2025' ||
      years.has(year) ||
      URL.parse($(a).attr('href') ?? '', WV_REGISTER)?.href !== base + '?Year=' + year
    )
      return false;
    years.add(year);
  }
  return years.has('2025');
}
export const registerUrl = (office: string) =>
  base + 'Home/ByOffice?Year=2025&Office=' + encodeURIComponent(office);
export const prosecutorUrl = (p: WvPage) =>
  'https://pai.wv.gov/offices/' + p.county.toLowerCase() + '-county-prosecutor-offices';
const hidden = '[hidden],[aria-hidden=true],s,del,strike,.hidden';
export const wvOfficeDay = (day: string) => day >= '2026-12-21' && day < '2027-02-01';
export const isWvOffice = (key: string) => wvOffices.some((s) => s.key === key);

function named(full: string) {
  if (
    !/^[\p{L} .’'“”"-]+(?:, (?:Jr\.?|Sr\.?|II|III|IV|V))?$/iu.test(full) ||
    /\b(?:assistant|retired|open|vacan\w*|acting|chief|deputy|former|interim|prosecutor|attorney|assessor|clerk|county|sheriff|office|staff|candidate|temporary|deceased|pending|appointed|elect|unknown|vacancy|tbd|unfilled|resigned|suspended|not listed|phone|street|box|address|contact|email)\b/iu.test(
      full,
    )
  )
    return null;
  const h = holderName(full);
  return h?.first && h.last && h.full === full && nameKey(h.first, h.last) ? h : null;
}
function unique(list: Map<string, string>) {
  const count = new Map<string, number>();
  for (const value of list.values()) {
    const h = named(value),
      id = h && nameKey(h.first, h.last);
    if (id) count.set(id, (count.get(id) ?? 0) + 1);
  }
  return (county: string) => {
    const h = named(list.get(county) ?? ''),
      id = h && nameKey(h.first, h.last);
    return id && count.get(id) === 1 ? h : null;
  };
}
/** Counties that held a November 2026 unexpired county-commission election alongside the regular cycle. */
export const WV_2026_UNEXPIRED_COMMISSION_COUNTIES: ReadonlySet<string> = new Set([
  'Fayette',
  'Lewis',
  'Ritchie',
  'Roane',
]);

export type WvCommissionerTermStatus =
  'active_2030' | 'active_2028' | 'ended_2026' | 'held_unexpired';

export type WvCommissionerReconciled = {
  readonly county: string;
  readonly name: string;
  readonly status: WvCommissionerTermStatus;
  readonly termEnd: string | null;
};

/**
 * Parses the multi-seat West Virginia County Commissioner register table (`Office=County Commissioner`,
 * 169 seats across 55 counties: 3 per county, 5 in Berkeley and Jefferson).
 */
export function wvCommissionerRegister(html: string): Map<string, readonly string[]> | null {
  const $ = load(html, { sourceCodeLocationInfo: true });
  const t = $('table');
  const title = 'County Commissioner';
  if (
    t.length !== 1 ||
    !t.get(0)?.sourceCodeLocation?.endTag ||
    t.closest(hidden).length ||
    t.find(hidden).length ||
    $('h3').length !== 1 ||
    words($('h3').text()) !== 'Index > 2025 > ' + title ||
    t
      .find('th')
      .toArray()
      .map((e) => words($(e).text()))
      .join('|') !== 'Name|County|Title'
  )
    return null;
  const rows = new Map<string, string[]>();
  for (const tr of t.find('tr').toArray()) {
    const c = $(tr).children('td');
    if (!c.length && $(tr).children('th').length === 3) continue;
    const county = words(c.eq(1).text()),
      cell = c.eq(1).find('a[href]');
    const link = URL.parse(cell.attr('href') ?? '', base);
    if (
      c.length !== 3 ||
      !wvPages.some((p) => p.county === county) ||
      words(c.eq(2).text()) !== title ||
      cell.length !== 1 ||
      link?.href !== base + '?Year=2025&County=' + county ||
      c.eq(0).find('a').length !== 1
    )
      return null;
    const list = rows.get(county) ?? [];
    list.push(words(c.eq(0).text()));
    rows.set(county, list);
  }
  return rows.size === wvPages.length ? rows : null;
}

/**
 * Classifies 2025 West Virginia county commissioners by joining register names against the 2024
 * (six-year term ending 2030-12-31) and 2022 (six-year term ending 2028-12-31) general election
 * candidate lists. Remaining commissioners served the 2020–2026 class and end on 2026-12-31
 * (W. Va. Code § 6-5-1). Counties with a 2026 unexpired commission seat hold matched names until
 * county returns settle which incumbent departed early.
 */
export function reconcileWvCommissioners(input: {
  readonly register: ReadonlyMap<string, readonly string[]>;
  readonly candidates2024: ReadonlyMap<string, readonly string[]>;
  readonly candidates2022: ReadonlyMap<string, readonly string[]>;
  readonly unexpiredCounties?: ReadonlySet<string>;
}): readonly WvCommissionerReconciled[] {
  const unexpired = input.unexpiredCounties ?? WV_2026_UNEXPIRED_COMMISSION_COUNTIES;
  const nameKeys = (names: readonly string[] | undefined): ReadonlySet<string> => {
    const set = new Set<string>();
    for (const raw of names ?? []) {
      const h = named(raw);
      const id = h ? nameKey(h.first, h.last) : null;
      if (id !== null) set.add(id);
    }
    return set;
  };
  const out: WvCommissionerReconciled[] = [];
  for (const [county, members] of input.register) {
    const c24 = nameKeys(input.candidates2024.get(county));
    const c22 = nameKeys(input.candidates2022.get(county));
    const hasUnexpired = unexpired.has(county);
    for (const raw of members) {
      const h = named(raw);
      const key = h ? nameKey(h.first, h.last) : null;
      if (!h || key === null) continue;
      const in24 = c24.has(key);
      const in22 = c22.has(key);
      if (hasUnexpired && (in24 || in22)) {
        out.push({ county, name: h.full, status: 'held_unexpired', termEnd: null });
      } else if (in24) {
        out.push({ county, name: h.full, status: 'active_2030', termEnd: '2030-12-31' });
      } else if (in22) {
        out.push({ county, name: h.full, status: 'active_2028', termEnd: '2028-12-31' });
      } else {
        out.push({ county, name: h.full, status: 'ended_2026', termEnd: '2026-12-31' });
      }
    }
  }
  return out;
}

export function wvRegister(html: string, title: string) {
  const $ = load(html, { sourceCodeLocationInfo: true });
  const t = $('table');
  if (
    t.length !== 1 ||
    !t.get(0)?.sourceCodeLocation?.endTag ||
    t.closest(hidden).length ||
    t.find(hidden).length ||
    $('h3').length !== 1 ||
    words($('h3').text()) !== 'Index > 2025 > ' + title ||
    t
      .find('th')
      .toArray()
      .map((e) => words($(e).text()))
      .join('|') !== 'Name|County|Title'
  )
    return null;
  const rows = new Map<string, string>();
  for (const tr of t.find('tr').toArray()) {
    const c = $(tr).children('td');
    if (!c.length && $(tr).children('th').length === 3) continue;
    const county = words(c.eq(1).text()),
      cell = c.eq(1).find('a[href]');
    const link = URL.parse(cell.attr('href') ?? '', base);
    if (
      c.length !== 3 ||
      !wvPages.some((p) => p.county === county) ||
      rows.has(county) ||
      words(c.eq(2).text()) !== title ||
      cell.length !== 1 ||
      link?.href !== base + '?Year=2025&County=' + county ||
      c.eq(0).find('a').length !== 1
    )
      return null;
    rows.set(county, words(c.eq(0).text()));
  }
  // The published assessor table has 54 county rows. Do not backfill the missing one.
  return rows.size >= (title === 'County Assessor' ? 54 : 55) ? rows : null;
}
export function wvTaxRows(html: string) {
  const $ = load(html);
  if ($('h1').length !== 1 || words($('h1').text()) !== 'County Assessors') return null;
  const rows = new Map<string, string>();
  for (const h of $('h2').toArray()) {
    const county = words($(h).text()).replace(/ County$/u, '');
    const list = $(h).next('ul'),
      cells = list.children('li');
    const name = words(cells.eq(0).text());
    if (
      !wvPages.some((p) => p.county === county) ||
      rows.has(county) ||
      words($(h).text()) !== county + ' County' ||
      $(h).closest(hidden).length ||
      !list.length ||
      list.closest(hidden).length ||
      list.find(hidden).length ||
      words(cells.eq(1).text()) !== 'Assessor of ' + county + ' County'
    )
      return null;
    rows.set(county, name);
  }
  return rows.size === wvPages.length ? rows : null;
}
export function wvSheriffRows(html: string) {
  const $ = load(html);
  $('p br').replaceWith('\n');
  const head = $('p').filter((_, p) =>
    $(p)
      .text()
      .split('\n')
      .some((t) => words(t) === sheriffTerm),
  );
  if (head.length !== 1 || head.closest(hidden).length) return null;
  const rows = new Map<string, string>();
  for (const p of head.nextAll('p').toArray()) {
    const first = words($(p).text().split('\n')[0] ?? '');
    if (!first) continue;
    const [, county, full] = /^([A-Za-z]+) County Sheriff (.+)$/u.exec(first) ?? [];
    if (
      !county ||
      !full ||
      !wvPages.some((page) => page.county === county) ||
      rows.has(county) ||
      $(p).closest(hidden).length ||
      $(p).find(hidden).length
    )
      return null;
    rows.set(county, full);
  }
  return rows.size === wvPages.length ? rows : null;
}
export function wvProsecutorLinks(html: string) {
  const $ = load(html);
  if (
    $('h1').length !== 1 ||
    words($('h1').text()) !== 'Prosecutors' ||
    !words($('body').text()).includes(
      'Click a county below to see the current contact information.',
    )
  )
    return false;
  const links = $('a[href]').toArray();
  return wvPages.every((p) => {
    const match = links.filter((a) => words($(a).text()) === p.county);
    return (
      match.length === 1 &&
      !!match[0] &&
      !$(match[0]).closest(hidden).length &&
      URL.parse($(match[0]).attr('href') ?? '', wvOffices[2].url)?.href === prosecutorUrl(p)
    );
  });
}
export function wvProsecutor(html: string, p: WvPage) {
  const $ = load(html);
  const h = $('h2').filter((_, e) => words($(e).text()) === 'ELECTED PROSECUTOR:');
  const name = h.next('p');
  if (
    $('h1').length !== 1 ||
    words($('h1').text()) !== p.county + ' County Prosecutor Offices' ||
    h.length !== 1 ||
    h.closest(hidden).length ||
    name.length !== 1 ||
    name.closest(hidden).length ||
    name.find(hidden + ',br').length ||
    name.next().is('p')
  )
    return null;
  return words(name.text());
}

function quote(s: Office, county: string, label: string) {
  switch (s.office) {
    case 'Assessor':
      return [county + ' County', label, 'Assessor of ' + county + ' County'];
    case 'Sheriff':
      return [sheriffTerm, county + ' County Sheriff ' + label];
    case 'Prosecuting Attorney':
      return [county + ' County Prosecutor Offices', 'ELECTED PROSECUTOR:', label];
  }
}
const plain = (s: Office, input: string) =>
  s.office === 'Assessor' ? input.replace(/^(?:Mr|Mrs|Ms)\. /u, '') : input;
export function wvOfficerFact(s: Office, parts: readonly string[], day: string) {
  if (!wvOfficeDay(day)) return null;
  const county =
    s.office === 'Sheriff' ? parts[1]?.split(' County Sheriff ')[0] : parts[0]?.split(' County')[0];
  const label =
    s.office === 'Sheriff'
      ? parts[1]?.split(' County Sheriff ')[1]
      : parts.at(s.office === 'Assessor' ? 1 : 2);
  const page = wvPages.find((p) => p.county === county);
  if (!page || !county || !label || quote(s, county, label).join(' … ') !== parts.join(' … '))
    return null;
  const holder = named(plain(s, label));
  if (!holder) return null;
  const row = directoryRow({
    directory: s.key,
    unit: { kind: 'county', state: 'WV', name: county + ' County', county: null },
    sourceUrl: s.office === 'Prosecuting Attorney' ? prosecutorUrl(page) : s.url,
    officeTitle: s.office,
    holder,
    readOn: day,
    quote: parts.join(' … '),
  });
  return rowCarriesContact(row) ? null : { row, holder, fips: page.fips };
}
export function wvMatch(
  s: Office,
  register: Map<string, string>,
  live: Map<string, string>,
  day: string,
) {
  const state = unique(register),
    current = unique(new Map([...live].map(([n, value]) => [n, plain(s, value)])));
  const rows: DirectoryRow[] = [];
  for (const [county, label] of live) {
    const a = state(county),
      b = current(county);
    if (
      !a ||
      !b ||
      a.first !== b.first ||
      a.last !== b.last ||
      a.suffix !== b.suffix ||
      (a.middle && b.middle && a.middle !== b.middle) ||
      (a.nickname && b.nickname && a.nickname !== b.nickname)
    )
      continue;
    const fact = wvOfficerFact(s, quote(s, county, label), day);
    if (fact) rows.push(fact.row);
  }
  return rows;
}

async function read(ctx: RunContext, url: string) {
  try {
    return await streamPage(ctx, url);
  } catch {
    return { kind: 'fetch_error', url } as const;
  }
}
async function streamPage(ctx: RunContext, url: string) {
  const chunks: Uint8Array[] = [];
  const r = await ctx.fetcher.stream(
    {
      url,
      state: 'WV',
      class: 'adapter',
      maxBytes: 500000,
      transientStream: true,
      followRedirect: () => false,
    },
    async (body, meta) => {
      if (!/^text\/html(?:;|$)/iu.test(meta.contentType ?? '')) return 'abort';
      for await (const bytes of body) {
        if (!(bytes instanceof Uint8Array)) return 'abort';
        chunks.push(bytes);
      }
      return 'done';
    },
  );
  if (r.kind === 'error' && [401, 403, 429].includes(r.status ?? 0))
    return { kind: 'refused' as const, url, status: r.status };
  if (r.kind === 'disallowed' && r.reason === 'terms_unread')
    return { kind: 'refused' as const, url, status: null };
  if (r.kind !== 'streamed') return failureOf(url, r);
  if (r.status !== 200 || r.aborted || r.finalUrl !== url)
    return { kind: 'fetch_error' as const, url };
  return Buffer.concat(chunks).toString('utf8');
}
async function collect(
  ctx: RunContext,
  s: Office,
  state: Map<string, string>,
): Promise<DirectoryRead> {
  const { key: directory, url } = s;
  const html = await read(ctx, url);
  if (typeof html !== 'string') return readFailure(directory, html);
  let live: Map<string, string> | null;
  let documents = 2;
  if (s.office === 'Prosecuting Attorney') {
    if (!wvProsecutorLinks(html)) return { kind: 'format', directory, url };
    live = new Map();
    const stop = Date.now() + 10 * 60_000;
    for (const p of wvPages) {
      if (Date.now() >= stop) return { kind: 'deferred', directory };
      const page = await read(ctx, prosecutorUrl(p));
      if (typeof page !== 'string') return readFailure(directory, page);
      documents++;
      const full = wvProsecutor(page, p);
      if (full) live.set(p.county, full);
      if (documents === 7 && !live.size) return { kind: 'format', directory, url };
    }
  } else live = s.office === 'Sheriff' ? wvSheriffRows(html) : wvTaxRows(html);
  if (!live || live.size < 50) return { kind: 'format', directory, url };
  const rows = wvMatch(s, state, live, ctx.today);
  if (!rows.length) return { kind: 'format', directory, url };
  return {
    kind: 'ok',
    directory,
    rows,
    counts: countsOf(rows, documents, 0, wvPages.length - rows.length),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

export async function readWvOfficers(
  ctx: RunContext,
  skip: ReadonlySet<string>,
): Promise<DirectoryRead[]> {
  const results: DirectoryRead[] = [];
  if (!wvOfficeDay(ctx.today)) return results;
  const due = wvOffices.filter((s) => !skip.has(s.key));
  if (!due.length) return [];
  const edition = await read(ctx, WV_REGISTER);
  if (typeof edition !== 'string') return due.map((s) => readFailure(s.key, edition));
  if (!wvEdition(edition))
    return due.map((s) => ({ kind: 'format' as const, directory: s.key, url: WV_REGISTER }));
  for (const [index, s] of due.entries()) {
    const directory = s.key,
      url = registerUrl(s.register);
    const html = await read(ctx, url);
    if (typeof html !== 'string') {
      // Each cross-check needs this host. Never continue after a refusal.
      for (const pending of due.slice(index)) results.push(readFailure(pending.key, html));
      break;
    }
    const state = wvRegister(html, s.register);
    if (!state) {
      results.push({ kind: 'format', directory, url });
      continue;
    }
    try {
      results.push(await collect(ctx, s, state));
    } catch {
      results.push({ kind: 'failed', directory });
    }
  }
  return results;
}
