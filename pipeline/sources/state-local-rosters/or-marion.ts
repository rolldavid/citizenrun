// The clerk publishes occupied precinct roles separately from candidate forms.
// Retain only public office evidence. Neither report states a selection method.
import { createHash } from 'node:crypto';
import { nameKey } from '@citizenrun/shared';
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import { MARION, marionCount } from '../or-precincts.ts';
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
import { pdfItems, type PdfItem } from './va.ts';

export const SOURCE_IDS = ['or-marion-pcp'] as const;
const directory = SOURCE_IDS[0],
  page = MARION.directory;
export const MARION_PCP: DirectorySource = {
  key: directory,
  name: 'Marion County PCP Member Listings by Party',
  publisher: 'Marion County Clerk',
  form: 'pdf',
  state: 'OR',
  url: page,
  hosts: ['co.marion.or.us'],
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-21' },
  fields: ['holder', 'party', 'seat', 'officeTitle', 'asOf', 'bodyPage'],
  notes:
    'Check the current reports and allocation in memory. Retain no contact or registration fields. The Democratic report dates all three pages September 8, despite September 18 in its filename.',
};
const base = 'https://co.marion.or.us/CO/elections/Documents/';
export const marionReports = {
  democratic: {
    unit: 'Marion County Democratic Party',
    link: 'Democrat PCP Members',
    title: 'Democratic Party PCP List',
    stamp: '9/8/2026',
    asOf: '2026-09-08',
    tag: 'DEM',
    url: base + 'DEM%20PCP%2009-18-2026.pdf',
    sha256: 'ce3ee9bfa61903b3e305836958cc150f963b398b8f186f8a6ccdb1df691a7732',
    last: 78,
    column: 181,
    counts: [47, 47, 18],
  },
  republican: {
    unit: 'Marion County Republican Party',
    link: 'Republican PCP Members',
    title: 'Republican Party PCP List',
    stamp: '9/18/2026',
    asOf: '2026-09-18',
    tag: 'REP',
    url: base + 'REP%20PCP%2009-18-2026.pdf',
    sha256: '1fc970bf44c68e977e03e334e1b6ac913e165f5eff8e3a0721abba1be6dc0561',
    last: 85,
    column: 191,
    counts: [45, 45, 45, 42],
  },
} as const;
const parties = ['democratic', 'republican'] as const;
type Party = (typeof parties)[number];
// ORS 248.015(6): 2026-2028 PCP term runs until the 35th day after the May 16, 2028 primary.
export const marionPeriod = (day: string) => day >= '2026-12-21' && day < '2028-06-20';
export function currentMarionLinks(html: string) {
  const $ = load(html);
  const headers = $('h4').filter((_, h) =>
    /^PCP (Calculation Report|Member Listings by Party|Candidacy Filing Forms):$/u.test(
      words($(h).text()),
    ),
  );
  const [allocation, members, forms] = headers.toArray();
  if (
    headers.length !== 3 ||
    !allocation ||
    !members ||
    !forms ||
    words($(allocation).text()) !== 'PCP Calculation Report:' ||
    words($(members).text()) !== 'PCP Member Listings by Party:' ||
    words($(forms).text()) !== 'PCP Candidacy Filing Forms:'
  )
    return false;
  const quota = $(allocation).nextUntil(members).find('a[href]');
  const links = $(members).nextUntil(forms).find('a[href]');
  return (
    quota.length === 1 &&
    words(quota.text()) === 'Precinct Committee Person Calculation Report' &&
    quota.attr('href') === new URL(MARION.allocation).pathname &&
    links.length === 2 &&
    parties.every((p) => {
      const file = marionReports[p],
        a = links.filter((_, e) => words($(e).text()) === file.link);
      return a.length === 1 && a.attr('href') === new URL(file.url).pathname;
    })
  );
}
export function marionMember(
  p: Party,
  code: string,
  first: string,
  last: string,
  day: string,
  tag: string,
) {
  const file = marionReports[p],
    raw = first + ' ' + last;
  if (tag !== file.tag && !(p === 'republican' && tag === 'Rep')) return null;
  if (
    !marionPeriod(day) ||
    !marionCount(code) ||
    !first ||
    !last ||
    /\b(?:vacant|vacancy|pending|unknown|resigned|candidate|removed|write.in|unfilled|withdrawn)\b/iu.test(
      raw,
    )
  )
    return null;
  const holder = holderName(raw);
  if (!holder || holder.full !== raw || !nameKey(holder.first, holder.last)) return null;
  const r = directoryRow({
    directory,
    unit: { name: file.unit, state: 'OR', kind: null, county: null },
    party: p,
    officeTitle: 'Precinct Committeeperson',
    seat: code,
    holder,
    sourceUrl: page,
    bodyPage: file.url,
    readOn: day,
    asOf: file.asOf,
    quote: [
      "Marion County Clerk's Office",
      file.title,
      file.stamp,
      code + ' ' + tag,
      first,
      last,
    ].join(' … '),
  });
  return rowCarriesContact(r) ? null : r;
}
type Entry = { code: string; first: string; last: string; tag: string };
export function marionPage(items: readonly PdfItem[], p: Party): Entry[] | null {
  const f = marionReports[p];
  const headings = [
    "Marion County Clerk's Office",
    'Elections Division',
    f.title,
    f.stamp,
    'First Name',
    'Last Name',
    'Precinct',
    'Party',
  ];
  if (headings.some((s) => items.filter((a) => a.y >= 726 && a.str === s).length !== 1))
    return null;
  const codes = items.filter((a) => a.x === f.column && a.y < 726);
  const entries: Entry[] = [];
  for (const a of codes) {
    const code = /^(\d{3}) (DEM|REP|Rep)$/u.exec(a.str);
    if (!code?.[1] || !code[2] || code[2].toUpperCase() !== f.tag) return null;
    const near = items.filter((t) => Math.abs(a.y - t.y) <= 1 && t.x <= f.column);
    if (near.filter((t) => t.x === f.column).length !== 1) return null;
    const cell = (x: number) => {
      const values = near.filter((t) => t.x === x);
      return values.length === 1 ? words(values[0]?.str ?? '') : '';
    };
    entries.push({ code: code[1], tag: code[2], first: cell(20), last: cell(f.last) });
  }
  return entries;
}
export function marionRows(batches: Readonly<Record<Party, readonly Entry[]>>, day: string) {
  const names = new Map<string, number>(),
    groups = new Map<string, { key: string; row: DirectoryRow | null }[]>();
  for (const p of parties)
    for (const e of batches[p]) {
      const holder = holderName(e.first + ' ' + e.last),
        key = holder ? nameKey(holder.first, holder.last) : '';
      if (key) names.set(key, (names.get(key) ?? 0) + 1);
      const id = p + '|' + e.code,
        group = groups.get(id) ?? [];
      group.push({ key: key ?? '', row: marionMember(p, e.code, e.first, e.last, day, e.tag) });
      groups.set(id, group);
    }
  const rows: DirectoryRow[] = [];
  for (const group of groups.values()) {
    const cap = marionCount(group[0]?.row?.seat ?? '');
    if (!cap || group.length > cap || group.some((r) => !r.row || names.get(r.key) !== 1)) continue;
    for (const r of group) if (r.row) rows.push(r.row);
  }
  return rows;
}
async function read(ctx: RunContext, url: string, hash?: string) {
  const parts: Uint8Array[] = [];
  const result = await ctx.fetcher.stream(
    {
      url,
      state: 'OR',
      class: 'adapter',
      transientStream: true,
      maxBytes: 500000,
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
  const b = Buffer.concat(parts);
  if (hash && hash !== createHash('sha256').update(b).digest('hex'))
    return { kind: 'format', directory, url } as const;
  return b;
}
export async function readMarion(ctx: RunContext): Promise<DirectoryRead> {
  if (!marionPeriod(ctx.today)) return { kind: 'not_found', directory, url: page };
  const html = await read(ctx, page);
  if (!Buffer.isBuffer(html)) return html;
  if (!currentMarionLinks(html.toString())) return { kind: 'format', directory, url: page };
  const quota = await read(ctx, MARION.allocation, MARION.allocationHash);
  if (!Buffer.isBuffer(quota)) return quota;
  const batches: Record<Party, Entry[]> = { democratic: [], republican: [] };
  for (const p of parties) {
    const file = marionReports[p];
    const bytes = await read(ctx, file.url, file.sha256);
    if (!Buffer.isBuffer(bytes)) return bytes;
    const pages = await pdfItems(bytes),
      invalid = { kind: 'format', directory, url: file.url } as const;
    if (pages.length !== file.counts.length) return invalid;
    for (const [i, items] of pages.entries()) {
      const entries = marionPage(items, p);
      if (!entries || entries.length !== file.counts[i]) return invalid;
      batches[p].push(...entries);
    }
  }
  const rows = marionRows(batches, ctx.today);
  if (!rows.length) return { kind: 'format', directory, url: page };
  return {
    kind: 'ok',
    directory,
    rows,
    counts: countsOf(
      rows,
      4,
      0,
      batches.democratic.length + batches.republican.length - rows.length,
    ),
    failed: [],
    refused: [],
    unreadLines: [],
  };
}
