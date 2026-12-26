// Use the Department's public directory as the citation. The association's
// public Who's Who is a veto, never a source of missing names or contacts.
import { nameKey } from '@citizenrun/shared';
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import { gaCounties, gaCurrent, gaMerged } from './ga-sheriffs.ts';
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
} from './types.ts';

export const GA_TAX = {
  key: 'ga-dor-tax-commissioners',
  url: 'https://dor.georgia.gov/county-tag-offices',
  check: 'https://coagonline.org/resources',
};
const edition = 'Search for County Tag Offices - 2025';
const role = ', County Tax Commissioner';
const names = gaCounties.filter(Boolean);
// The small consolidated governments and Clayton use separate office templates.
const excluded = new Set(['Chattahoochee', 'Clayton', 'Quitman', 'Webster']);
export const gaTaxPeriod = (day: string) => day >= '2026-12-21' && gaCurrent(day);

function officer(display: string) {
  if (
    !/^[\p{L} .’'-]+(?:, (?:Jr\.?|Sr\.?|II|III|IV|V))?$/iu.test(display) ||
    /\b(?:acting|interim|former|deputy|commissioner|tax|office|county|retired|resigned|deceased|elect|pending|temporary|appointee|appointed|suspended|vacan\w*|open|unknown|unfilled|not listed|none|assistant|tbd|street|box|phone|email|contact|address|staff|candidate)\b/iu.test(
      display,
    )
  )
    return null;
  const h = holderName(display);
  if (
    !h?.first ||
    !h.last ||
    h.full !== display ||
    h.nickname ||
    h.first.length < 2 ||
    h.last.length < 2 ||
    !nameKey(h.first, h.last)
  )
    return null;
  return h;
}

export function gaTaxFact(parts: readonly string[], day: string) {
  const [stamp, year, county, line] = parts;
  if (
    parts.length !== 4 ||
    !stamp ||
    year !== edition ||
    !county ||
    !line?.endsWith(role) ||
    !gaTaxPeriod(day) ||
    excluded.has(county)
  )
    return null;
  const i = gaCounties.indexOf(county);
  // Last-Modified dates the document, not anyone's service or appointment.
  const date = new Date(stamp);
  if (i < 0 || !Number.isFinite(date.getTime()) || date.toUTCString() !== stamp) return null;
  const asOf = date.toISOString().slice(0, 10);
  if (asOf < '2026-12-17' || asOf > day) return null;
  const holder = officer(line.slice(0, -role.length));
  if (!holder) return null;
  const merged = gaMerged.get(county.toUpperCase());
  const row = directoryRow({
    directory: GA_TAX.key,
    unit: {
      kind: merged ? 'city' : 'county',
      name: merged?.name ?? county + ' County',
      state: 'GA',
      county: null,
    },
    officeTitle: 'Tax Commissioner',
    holder,
    sourceUrl: GA_TAX.url,
    quote: parts.join(' … '),
    readOn: day,
    asOf,
  });
  return rowCarriesContact(row) ? null : { row, holder, fips: String(13001 + 2 * i) };
}

const hidden = '[hidden],[aria-hidden=true],.hidden,s,del,strike';
function publicRegister(html: string) {
  const $ = load(html);
  const header = $('h4').filter((_, e) => words($(e).text()) === 'Georgia Tax Commissioners');
  const panel = header.parent();
  if (
    $('h1').length !== 1 ||
    words($('h1').text()) !== "Who's Who in Your County" ||
    header.length !== 1 ||
    panel.find('h4').length !== 1 ||
    panel.closest(hidden).length ||
    panel.find(hidden).length
  )
    return null;
  panel.find('br').replaceWith('\n');
  const officers = new Map<string, string>();
  for (const p of panel.find('p').toArray()) {
    for (const raw of $(p).text().split('\n')) {
      const line = words(raw);
      if (!line) continue;
      const [, county, display] = /^(.+?) County - (.+)$/u.exec(line) ?? [];
      if (!county || !display) {
        if (/\bCounty\b/u.test(line)) return null;
        continue;
      }
      if (!names.includes(county) || officers.has(county)) return null;
      officers.set(county, display);
    }
  }
  return officers.size === names.length ? officers : null;
}
function stateRegister(html: string) {
  const $ = load(html, { sourceCodeLocationInfo: true });
  const table = $('main table');
  const officers = new Map<string, string>();
  if (
    $('h1').length !== 1 ||
    words($('h1').text()) !== 'County Tag Offices' ||
    $('main h2').filter((_, h) => words($(h).text()) === edition).length !== 1 ||
    table.length !== 1 ||
    !table.get(0)?.sourceCodeLocation?.endTag ||
    table.closest(hidden).length ||
    table.find(hidden).length ||
    table
      .find('th')
      .toArray()
      .map((t) => words($(t).text()))
      .join('|') !== 'Link|Description'
  )
    return null;
  for (const tr of table.children('tbody').children('tr').toArray()) {
    const cells = $(tr).children('td');
    const county = words(cells.eq(0).text());
    const line = words(cells.eq(1).text());
    if (
      cells.length !== 2 ||
      !names.includes(county) ||
      officers.has(county) ||
      !line.endsWith(role)
    )
      return null;
    officers.set(county, line);
  }
  return officers.size === names.length ? officers : null;
}

function unique(list: Map<string, string>, suffix: string) {
  const seen = new Set<string>(),
    dupes = new Set<string>();
  const byCounty = new Map<string, string>();
  for (const [county, line] of list) {
    const h = officer(line.slice(0, line.length - suffix.length));
    const id = h && nameKey(h.first, h.last);
    if (!id) continue;
    if (seen.has(id)) dupes.add(id);
    seen.add(id);
    byCounty.set(county, id);
  }
  return (county: string) => {
    const id = byCounty.get(county);
    return id && !dupes.has(id) ? id : null;
  };
}

export function parseGaTax(
  html: string,
  stamp: string | null,
  check: string,
  day: string,
): DirectoryRead {
  const { key: directory, url } = GA_TAX;
  const invalid = { kind: 'format' as const, directory, url };
  if (!stamp || !gaTaxPeriod(day)) return invalid;
  const primary = stateRegister(html);
  if (!primary) return invalid;
  return agree(primary, stamp, check, day);
}
function agree(
  primary: Map<string, string>,
  stamp: string,
  check: string,
  day: string,
): DirectoryRead {
  const { key: directory, url } = GA_TAX;
  const invalid = { kind: 'format' as const, directory, url };
  const confirm = publicRegister(check);
  if (!confirm) return invalid;
  const stateKey = unique(primary, role),
    checkKey = unique(confirm, '');
  const rows: DirectoryRow[] = [];
  for (const [county, line] of primary) {
    const key = stateKey(county);
    if (!key || key !== checkKey(county)) continue;
    const fact = gaTaxFact([stamp, edition, county, line], day);
    const other = officer(confirm.get(county) ?? '');
    if (!fact || !other) continue;
    const h = fact.holder;
    if (
      h.first !== other.first ||
      h.last !== other.last ||
      h.suffix !== other.suffix ||
      (h.middle && other.middle && h.middle !== other.middle)
    )
      continue;
    rows.push(fact.row);
  }
  if (!rows.length) return invalid;
  return {
    kind: 'ok',
    directory,
    rows,
    counts: countsOf(rows, 2, 0, names.length - rows.length),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

async function page(
  ctx: RunContext,
  url: string,
): Promise<DirectoryRead | { kind: 'page'; stamp: string | null; html: string }> {
  const directory = GA_TAX.key;
  const chunks: Uint8Array[] = [];
  let stamp: string | null = null;
  const r = await ctx.fetcher.stream(
    {
      url,
      state: 'GA',
      class: 'adapter',
      transientStream: true,
      maxBytes: 500_000,
      followRedirect: () => false,
    },
    async (body, meta) => {
      if (!/^text\/html(?:;|$)/iu.test(meta.contentType ?? '')) return 'abort';
      stamp = meta.lastModified;
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array)) return 'abort';
        chunks.push(chunk);
      }
      return 'done';
    },
  );
  if (r.kind === 'error' && [401, 403, 429].includes(r.status ?? 0))
    return { kind: 'refused' as const, directory, url, status: r.status };
  if (r.kind === 'disallowed' && r.reason === 'terms_unread')
    return { kind: 'refused' as const, directory, url, status: null };
  if (r.kind !== 'streamed') return readFailure(directory, failureOf(url, r));
  if (r.aborted || r.status !== 200 || r.finalUrl !== url)
    return { kind: 'fetch_error' as const, directory, url };
  return { kind: 'page' as const, stamp, html: Buffer.concat(chunks).toString('utf8') };
}
export async function readGaTax(ctx: RunContext): Promise<DirectoryRead> {
  const { key: directory, url } = GA_TAX;
  if (!gaTaxPeriod(ctx.today)) return { kind: 'not_found', directory, url };
  const primary = await page(ctx, url);
  if (primary.kind !== 'page') return primary;
  const officers = stateRegister(primary.html);
  if (
    !officers ||
    !primary.stamp ||
    new Date(primary.stamp).toUTCString() !== primary.stamp ||
    !(
      Date.parse(primary.stamp) >= Date.parse('2026-12-17') &&
      Date.parse(primary.stamp) <= ctx.now.getTime()
    )
  )
    return { kind: 'format', directory, url };
  const confirm = await page(ctx, GA_TAX.check);
  if (confirm.kind !== 'page') return confirm;
  return agree(officers, primary.stamp, confirm.html, ctx.today);
}
