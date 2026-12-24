// The county publishes serving PCPs (including appointments) separately
// from candidate filings and election reports. Read just the current pair.
import { createHash } from 'node:crypto';
import { nameKey } from '@citizenrun/shared';
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import { MULTNOMAH, multnomahCodes, multnomahCount } from '../or-precincts.ts';
import {
  countsOf,
  directoryRow,
  failureOf,
  holderName,
  readFailure,
  rowCarriesContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';
import { pdfItems } from './va.ts';
import type { PdfItem } from './va.ts';

const directory = 'or-multnomah-pcp';
const page = MULTNOMAH.directory;
const asOf = '2026-11-17';
const title = 'Precinct Committeeperson List';
const term = '2026-2028 (elected and appointed) - updated as appointments occur';
export const MULTNOMAH_PCP: DirectorySource = {
  key: directory,
  name: title,
  publisher: 'Multnomah County Elections',
  form: 'pdf',
  state: 'OR',
  url: page,
  hosts: ['multco.us'],
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-20' },
  fields: ['holder', 'party', 'seat', 'officeTitle', 'asOf', 'bodyPage'],
  notes:
    'Read the county listing and its dated current elected and appointed reports transiently. Retain public role facts only. Exclude contact, registration and identifier fields.',
};
export const multnomahReports = {
  democratic: {
    party: 'Democrat',
    unit: 'Multnomah County Democratic Party',
    pages: 46,
    total: 433,
    url: 'https://multco.us/file/precinct_committeeperson_report_-_democratic_party_-_updated_11-17-2026.pdf/download',
    sha256: 'd425596897c5fccb302e2057221f356cc9adcc7d4d89374fd70ba5528a457259',
  },
  republican: {
    party: 'Republican',
    unit: 'Multnomah County Republican Party',
    pages: 29,
    total: 132,
    url: 'https://multco.us/file/precinct_committeeperson_report_-_republican_party_-_updated_11-17-2026.pdf/download',
    sha256: 'af6181026b9fa4b7d72bac49788b81ef188f09ad1658b2c5b5b32484e6f5cfb7',
  },
} as const;
const parties = ['democratic', 'republican'] as const;
type Party = (typeof parties)[number];

// ORS 248.015(6): 2026-2028 PCP term runs until the 35th day after the May 16, 2028 primary.
export const multnomahPeriod = (day: string) => day >= '2026-12-20' && day < '2028-06-20';

export function currentMultnomahLinks(html: string) {
  const $ = load(html);
  const heading = $('h3').filter((_, el) => words($(el).text()) === title);
  const list = heading.nextUntil('h2,h3,h4');
  const links = list.find('a[href]');
  if (heading.length !== 1 || !words(list.text()).startsWith(term) || links.length !== 2)
    return false;
  return parties.every((p) => {
    const file = multnomahReports[p];
    const link = links.filter((_, el) =>
      words($(el).text()).includes(
        'Precinct Committeeperson report - ' +
          (p === 'democratic' ? 'Democratic' : 'Republican') +
          ' Party - updated 11-17-2026.pdf',
      ),
    );
    const href = link.attr('href');
    return link.length === 1 && (href === file.url || href === new URL(file.url).pathname);
  });
}

export function multnomahMember(
  p: Party,
  code: string,
  raw: string,
  status: string,
  day: string,
): DirectoryRow | null {
  if (
    !multnomahPeriod(day) ||
    !/^\d{4}$/u.test(code) ||
    !multnomahCount(code) ||
    !['Elected', 'Appointed'].includes(status)
  )
    return null;
  const parts = raw.split(', ');
  const suffixPattern = /^(?:Jr\.?|Junior|Sr\.?|Senior|II|III|IV|V|VI)$/u;
  let display: string | null = null;
  let expectsSuffix = false;
  if (parts.length === 2 && parts[0] && parts[1]) {
    display = parts[1] + ' ' + parts[0];
  } else if (parts.length === 3 && parts[0] && parts[1] && parts[2]) {
    if (suffixPattern.test(parts[2]) && !suffixPattern.test(parts[1])) {
      display = parts[1] + ' ' + parts[0] + ', ' + parts[2];
      expectsSuffix = true;
    } else if (suffixPattern.test(parts[1]) && !suffixPattern.test(parts[2])) {
      display = parts[2] + ' ' + parts[0] + ', ' + parts[1];
      expectsSuffix = true;
    }
  }
  if (
    !display ||
    /\b(?:write.in|vacant|vacancy|pending|unknown|resigned|candidate|removed)\b/iu.test(raw)
  )
    return null;
  const holder = holderName(display);
  if (
    !holder ||
    !holder.first ||
    !holder.last ||
    holder.full !== display ||
    (expectsSuffix && holder.suffix === null) ||
    !nameKey(holder.first, holder.last)
  )
    return null;
  const file = multnomahReports[p];
  const row = directoryRow({
    directory,
    unit: { name: file.unit, state: 'OR', kind: null, county: null },
    officeTitle: 'Precinct Committeeperson',
    seat: code,
    holder,
    party: p,
    readOn: day,
    sourceUrl: page,
    bodyPage: file.url,
    asOf,
    quote: [
      title,
      term,
      'updated 11-17-2026',
      'County: MULTNOMAH',
      'Party : ' + file.party,
      'Precinct : ' + code,
      raw,
      status,
    ].join(' … '),
  });
  return rowCarriesContact(row) ? null : row;
}

// The name column is between two private columns. Do not concatenate
// lines, log unread rows, parse voter identifiers or read contact cells.
export function multnomahPages(pages: readonly (readonly PdfItem[])[], p: Party, day: string) {
  const groups = new Map<string, (DirectoryRow | null)[]>(),
    totals = new Map<string, number>();
  let code: string | null = null,
    n = 0;
  if (!pages[0]?.some((a) => a.x === 100 && a.str === multnomahReports[p].party)) return null;
  for (const items of pages) {
    if (
      !items.some((a) => a.x === 42 && a.str === 'County: MULTNOMAH') ||
      items.some((a) => a.x === 100 && a.str !== multnomahReports[p].party)
    )
      return null;
    const at = (x: number, y: number) => items.filter((a) => a.x === x && Math.abs(a.y - y) <= 1);
    for (const a of [...items].sort((a, b) => b.y - a.y || a.x - b.x)) {
      if (a.x === 118 && /^\d{4}$/u.test(a.str)) {
        if (!multnomahCodes.includes(a.str)) return null;
        code = a.str;
        continue;
      }
      if (!code) continue;
      // The last page also has a report-wide total after the final precinct.
      if (a.x === 194 && /^\d+$/u.test(a.str) && !totals.has(code)) {
        const vacancies = at(428, a.y)[0]?.str;
        const quota = multnomahCount(code);
        if (
          quota !== null &&
          (!vacancies || !/^\d+$/u.test(vacancies) || Number(a.str) + Number(vacancies) !== quota)
        )
          return null;
        totals.set(code, Number(a.str));
      }
      if (a.x !== 685 || (a.str !== 'Elected' && a.str !== 'Appointed')) continue;
      n++;
      const names = at(127, a.y);
      const date = items.find((r) => r.x === 685 && a.y - r.y > 0 && a.y - r.y < 14)?.str ?? '';
      const stamp = /^(\d{1,2})\/(\d{1,2})\/2026$/u.exec(date);
      const iso =
        stamp?.[1] && stamp[2]
          ? '2026-' + stamp[1].padStart(2, '0') + '-' + stamp[2].padStart(2, '0')
          : null;
      const current =
        iso &&
        iso >= '2026-05-19' &&
        iso <= asOf &&
        Number.isFinite(Date.parse(iso)) &&
        new Date(iso).toISOString().slice(0, 10) === iso;
      const group = groups.get(code) ?? [];
      group.push(
        names.length === 1 && names[0] && current
          ? multnomahMember(p, code, words(names[0].str), a.str, day)
          : null,
      );
      groups.set(code, group);
    }
  }
  return { groups, totals, n };
}
export function multnomahRows(batches: readonly NonNullable<ReturnType<typeof multnomahPages>>[]) {
  const counts = new Map<string, number>();
  const key = (r: DirectoryRow | null) => r?.holder && nameKey(r.holder.first, r.holder.last);
  for (const batch of batches)
    for (const group of batch.groups.values())
      for (const r of group) {
        const k = key(r);
        if (k) counts.set(k, (counts.get(k) ?? 0) + 1);
      }
  const rows: DirectoryRow[] = [];
  for (const batch of batches)
    for (const [code, group] of batch.groups) {
      if (group.length !== batch.totals.get(code) || group.length > (multnomahCount(code) ?? 0))
        continue;
      if (group.every((r): r is DirectoryRow => !!r && counts.get(key(r) ?? '') === 1))
        rows.push(...group);
    }
  return rows;
}

async function read(ctx: RunContext, url: string) {
  const parts: Uint8Array[] = [];
  const result = await ctx.fetcher.stream(
    {
      url,
      state: 'OR',
      class: 'adapter',
      transientStream: true,
      maxBytes: 250000,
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
  if (result.kind !== 'streamed') return readFailure(directory, failureOf(url, result));
  if (result.status !== 200 || result.aborted || result.finalUrl !== url)
    return { kind: 'fetch_error', directory, url } as const;
  return Buffer.concat(parts);
}

export async function readMultnomah(ctx: RunContext): Promise<DirectoryRead> {
  if (!multnomahPeriod(ctx.today)) return { kind: 'not_found', directory, url: page };
  const html = await read(ctx, page);
  if (!Buffer.isBuffer(html)) return html;
  if (!currentMultnomahLinks(html.toString('utf8')))
    return { kind: 'format', directory, url: page };
  const batches = [];
  for (const p of parties) {
    const file = multnomahReports[p];
    const bytes = await read(ctx, file.url);
    if (!Buffer.isBuffer(bytes)) return bytes;
    const invalid = { kind: 'format', directory, url: file.url } as const;
    if (createHash('sha256').update(bytes).digest('hex') !== file.sha256) return invalid;
    const pages = await pdfItems(bytes);
    const batch = multnomahPages(pages, p, ctx.today);
    if (
      pages.length !== file.pages ||
      !batch ||
      batch.totals.size !== multnomahCodes.length ||
      batch.n !== file.total
    )
      return invalid;
    batches.push(batch);
  }
  const rows = multnomahRows(batches);
  if (!rows.length) return { kind: 'format', directory, url: page };
  const unread = batches.reduce((n, b) => n + b.n, 0) - rows.length;
  return {
    kind: 'ok',
    directory,
    rows,
    counts: countsOf(rows, 3, 0, unread),
    failed: [],
    refused: [],
    unreadLines: [],
  };
}
