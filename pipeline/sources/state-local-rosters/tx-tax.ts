// The Comptroller publishes a separate update date for each county's tax
// assessor-collector. Compare it with the Secretary of State's serving officers.
// Never read the adjacent Chief Appraiser, or the sheriff as a tax official.
import { readWeeklyGroups } from './weekly.ts';
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { txCourtFile, txCourtName, txElected, txElectedPage } from './tx-courts.ts';
import {
  countsOf,
  directoryRow,
  rowCarriesContact,
  words,
  type DirectoryRead,
  type DirectoryRow,
} from './types.ts';
export const TX_TAX_INDEX = 'https://comptroller.texas.gov/taxes/property-tax/county-directory/';
export const TX_TAX_ROLE = 'Tax Assessor-Collector';
export const txTaxDays = Array.from({ length: 7 }, (_, i) => 'tx-cpa-tax-' + String(i));
export const isTxTax = (id: string) => txTaxDays.includes(id);
// The regular election for this office was in 2024 for four years. Withhold
// before the next election. No officeholder's term dates are derived here.
// https://www.sos.texas.gov/elections/candidates/guide/2024/offices2024.shtml
export const taxPeriod = (day: string) => day >= '2026-12-20' && day < '2028-11-07';
export const taxDay = (day: string) =>
  taxPeriod(day) ? txTaxDays[Math.floor(Date.parse(day) / 86400000) % 7] : undefined;
export const countyDay = (fips: string) =>
  /^48\d{3}$/u.test(fips) && Number(fips) <= 48507 && Number(fips) % 2 === 1
    ? txTaxDays[Number(fips) % 7]
    : undefined;
export type TaxTarget = { county: string; fips: string };
const nameOf = (county: string) => county.replace(/ County$/u, '');
const taxUrl = (county: string) =>
  TX_TAX_INDEX + nameOf(county).replaceAll(' ', '').toLowerCase() + '.php';
export function txTaxIndex(html: string) {
  const $ = load(html),
    links = new Map<string, string>();
  for (const e of $('a[href]').toArray()) {
    const m = /^\d{3} ([A-Za-z ]+)$/u.exec(words($(e).text()));
    if (!m?.[1]) continue;
    const county = m[1] + ' County',
      raw = $(e).attr('href');
    if (!raw || links.has(county)) return null;
    links.set(county, raw);
  }
  return links.size === 254 ? links : null;
}
const date = z.iso.date();
export function taxFact(parts: readonly string[], county: string, url: string, day: string) {
  const [region, role, update, official] = parts;
  if (
    parts.length !== 4 ||
    !taxPeriod(day) ||
    !/^[A-Za-z ]+ County$/u.test(county) ||
    region !== county + ' Tax Notices' ||
    role !== 'Tax Assessor/Collector' ||
    url !== taxUrl(county) ||
    !official?.startsWith(TX_TAX_ROLE + ': ')
  )
    return null;
  const m = /^Last Updated: (\d\d)\/(\d\d)\/(\d{4})$/u.exec(update ?? '');
  if (!m) return null;
  const asOf = [m[3], m[1], m[2]].join('-');
  if (!date.safeParse(asOf).success || asOf > day) return null;
  const n = official.slice(TX_TAX_ROLE.length + 2);
  if (
    /\b(?:appraiser|tax|sheriff|assessor|collector|treasurer|chief|assistant|administrator|manager)\b/iu.test(
      n,
    )
  )
    return null;
  const holder = txCourtName(n);
  return holder ? { holder, asOf } : null;
}
export function taxRow(
  html: string,
  county: string,
  directory: string,
  day: string,
  secretaryName: string,
) {
  const $ = load(html),
    headings = $('main h3'),
    region = headings.filter((_, e) => words($(e).text()).endsWith(' County Tax Notices'));
  const title = headings.filter((_, e) => words($(e).text()) === 'Tax Assessor/Collector');
  const updated = title.next('p'),
    officer = updated.next('h4');
  if ($('main h4').filter((_, e) => words($(e).text()).startsWith(TX_TAX_ROLE + ':')).length !== 1)
    return null;
  if (region.length !== 1 || title.length !== 1 || updated.length !== 1 || officer.length !== 1)
    return null;
  const parts = [region, title, updated, officer].map((n) => words(n.text()));
  const norm = (s: string) =>
    words(s)
      .replaceAll('’', "'")
      .replace(/,?\s+(jr|sr|ii|iii|iv|v)\.?$/iu, ' $1')
      .toLowerCase();
  const url = taxUrl(county),
    fact = taxFact(parts, county, url, day);
  if (!fact) return null;
  const secretaryHolder = txCourtName(secretaryName);
  const sameName =
    norm(fact.holder.full) === norm(secretaryName) ||
    (secretaryHolder !== null &&
      fact.holder.first !== null &&
      secretaryHolder.first !== null &&
      fact.holder.last !== null &&
      secretaryHolder.last !== null &&
      fact.holder.first.toLowerCase() === secretaryHolder.first.toLowerCase() &&
      fact.holder.last.toLowerCase() === secretaryHolder.last.toLowerCase() &&
      fact.holder.suffix === secretaryHolder.suffix &&
      (fact.holder.middle === null ||
        secretaryHolder.middle === null ||
        fact.holder.middle.replace(/\.$/, '').toLowerCase() ===
          secretaryHolder.middle.replace(/\.$/, '').toLowerCase()));
  if (!sameName) return null;
  const row = directoryRow({
    directory,
    unit: { state: 'TX', kind: 'county', name: county, county: null },
    officeTitle: TX_TAX_ROLE,
    holder: fact.holder,
    sourceUrl: url,
    quote: parts.join(' … '),
    readOn: day,
    asOf: fact.asOf,
  });
  return rowCarriesContact(row) ? null : row;
}

type Index = { links: Map<string, string>; people: Map<string, string | null> };

async function fetchTaxIndex(ctx: RunContext, directory: string): Promise<Index | DirectoryRead> {
  const raw = await txCourtFile(ctx, TX_TAX_INDEX, directory);
  if (raw.kind !== 'body') return raw;
  const links = txTaxIndex(raw.bytes.toString('utf8'));
  if (!links) return { kind: 'format', directory, url: TX_TAX_INDEX };
  const people = new Map<string, string | null>();
  for (let i = 0; i < 6; i++) {
    const url = txElectedPage(TX_TAX_ROLE, i);
    const file = await txCourtFile(ctx, url, directory);
    if (file.kind !== 'body') return file;
    const records = txElected(file.bytes.toString('utf8'), TX_TAX_ROLE, i);
    if (!records) return { kind: 'format', directory, url };
    for (const r of records) {
      if (people.has(r.county)) return { kind: 'format', directory, url };
      people.set(r.county, r.holder?.full ?? null);
    }
  }
  return { links, people };
}

// Share both corroborating indexes within a pass, never across check dates.
export function readTexasTaxGroups(
  ctx: RunContext,
  targets: readonly TaxTarget[],
  skip: ReadonlySet<string>,
) {
  let index: Index | undefined;
  return readWeeklyGroups(
    txTaxDays,
    taxDay(ctx.today),
    25,
    async (directory, expired): Promise<DirectoryRead> => {
      const selected = targets.filter((t) => countyDay(t.fips) === directory);
      if (
        !selected.length ||
        selected.length > 37 ||
        new Set(selected.map((t) => t.county)).size !== selected.length ||
        new Set(selected.map((t) => t.fips)).size !== selected.length
      )
        return { kind: 'format', directory, url: TX_TAX_INDEX };
      let docs = 0;
      if (!index) {
        const entries = await fetchTaxIndex(ctx, directory);
        if ('kind' in entries) return { ...entries, directory };
        index = entries;
        docs = 7;
      }
      const rows: DirectoryRow[] = [];
      for (const { county } of selected) {
        const name = index.people.get(county),
          url = taxUrl(county);
        // The three-digit Comptroller index is not a Census code. Require a
        // matching county name and the precise live link before reading any path.
        if (
          !name ||
          !/^[A-Za-z ]+ County$/u.test(county) ||
          index.links.get(county) !== url.slice(TX_TAX_INDEX.length)
        )
          continue;
        if (expired()) return { kind: 'deferred', directory };
        const file = await txCourtFile(ctx, url, directory);
        if (file.kind !== 'body') return file;
        docs++;
        const row = taxRow(file.bytes.toString('utf8'), county, directory, ctx.today, name);
        if (row) rows.push(row);
      }
      if (!rows.length) return { kind: 'format', directory, url: TX_TAX_INDEX };
      return {
        kind: 'ok',
        directory,
        rows,
        counts: countsOf(rows, docs, 0, selected.length - rows.length),
        refused: [],
        failed: [],
        unreadLines: [],
      };
    },
    skip,
  );
}
