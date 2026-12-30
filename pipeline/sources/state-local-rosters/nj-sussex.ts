// Read the dated clerk list in memory. Only the first three columns
// (district, party and member) are public office evidence for this reader.
import { createHash } from 'node:crypto';
import { nameKey } from '@citizenrun/shared';
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import { SUSSEX_2026, completeSussex, sussexLabel } from '../../stages/expand/nj-sussex.ts';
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

const directory = 'nj-sussex-democratic-committee';
const republicanDirectory = 'nj-sussex-republican-committee';
const { listing: page, democratic: report, republican: republicanReport } = SUSSEX_2026;
const digest = 'aea1988d83e4c1e33856dc94e639955a21e00eac973deafcea01b3e11129cb03';
const republicanDigest = '80ec6375817a9a5c03b5cdcec107a779bbafde4f2bf1e75ea381ad07c23ae5ca';
export const sussexUnit = 'Sussex County Democratic Party';
export const sussexRepublicanUnit = 'Sussex County Republican Party';
const asOf = '2026-11-09';
const republicanAsOf = '2026-05-18';
export const SUSSEX_COMMITTEE: DirectorySource = {
  key: directory,
  state: 'NJ',
  name: 'Party County Committee',
  publisher: 'Sussex County Clerk',
  url: page,
  hosts: ['www.sussexcountyclerk.org'],
  form: 'pdf',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-20' },
  fields: ['holder', 'party', 'seat', 'officeTitle', 'asOf', 'bodyPage'],
  notes:
    'Require the current November Democratic list with the reviewed layout. Read no contact columns and infer no individual service dates.',
};
export const SUSSEX_REPUBLICAN_COMMITTEE: DirectorySource = {
  key: republicanDirectory,
  state: 'NJ',
  name: 'Party County Committee (Republican)',
  publisher: 'Sussex County Clerk',
  url: page,
  hosts: ['www.sussexcountyclerk.org'],
  form: 'pdf',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-20' },
  fields: ['holder', 'party', 'seat', 'officeTitle', 'selection', 'asOf', 'bodyPage'],
  notes:
    'Require the current May Republican list with the reviewed 22-page layout covering all 119 Sussex districts (terms run through June 2029). Reads only district, party, voter name, and E/A selection columns in memory.',
};
// N.J.S.A. 19:5-3, 19:23-40: keep the 2026 list active until the June 2027 primary.
export function sussexPeriod(day: string) {
  return day >= '2026-12-21' && day < '2027-06-08';
}
export function sussexListing(html: string) {
  const $ = load(html);
  const a = $('a').filter(
    (_, el) => words($(el).text()) === 'Democratic County Committee members (PDF)',
  );
  return (
    a.length === 1 &&
    words(a.parent().text()).startsWith(
      'Current list of Democratic County Committee members (PDF)',
    ) &&
    URL.parse(a.attr('href') ?? '', page)?.href === report &&
    words($('body').text()).includes(SUSSEX_2026.quote)
  );
}
export function sussexRepublicanListing(html: string) {
  const $ = load(html);
  const a = $('a').filter(
    (_, el) => words($(el).text()) === 'Republican County Committee members (PDF)',
  );
  return (
    a.length === 1 &&
    words(a.parent().text()).startsWith(
      'Current list of Republican County Committee members (PDF)',
    ) &&
    URL.parse(a.attr('href') ?? '', page)?.href === republicanReport &&
    words($('body').text()).includes(SUSSEX_2026.quote)
  );
}

export function sussexMember(label: string, full: string, day: string) {
  const seat = sussexLabel(label);
  const holder = holderName(full);
  if (
    !seat ||
    !holder ||
    !holder.first ||
    !holder.last ||
    holder.full !== full ||
    /(?:,(?! (?:Jr\.?|Junior|Sr\.?|Senior|II|III|IV|V|VI)$))|\/|\b(?:vacant|unknown|unfilled|vacancy|deceased|candidate|acting|resigned|pending|open|interim|moved|removed|appointment|appointed|former)\b/iu.test(
      full,
    )
  )
    return null;
  const row = directoryRow({
    directory,
    unit: { name: sussexUnit, state: 'NJ', kind: null, county: null },
    officeTitle: 'County Committee Member',
    seat,
    holder,
    party: 'democratic',
    sourceUrl: page,
    bodyPage: report,
    readOn: day,
    asOf,
    quote: [
      'Sussex County Clerk',
      'Democratic County Committee',
      'NOV 9, 2026',
      label,
      'DEM',
      full,
    ].join(' … '),
  });
  return rowCarriesContact(row) ? null : row;
}

export function sussexRepublicanMember(
  label: string,
  full: string,
  day: string,
  selection?: 'elected' | 'appointed',
) {
  const seat = sussexLabel(label);
  const holder = holderName(full);
  if (
    !seat ||
    !holder ||
    !holder.first ||
    !holder.last ||
    holder.full !== full ||
    /(?:,(?! (?:Jr\.?|Junior|Sr\.?|Senior|II|III|IV|V|VI)$))|\/|\b(?:vacant|unknown|unfilled|vacancy|deceased|candidate|acting|resigned|pending|open|interim|moved|removed|appointment|appointed|former)\b/iu.test(
      full,
    )
  )
    return null;
  const row = directoryRow({
    directory: republicanDirectory,
    unit: { name: sussexRepublicanUnit, state: 'NJ', kind: null, county: null },
    officeTitle: 'County Committee Member',
    seat,
    holder,
    party: 'republican',
    ...(selection === undefined ? {} : { selection }),
    sourceUrl: page,
    bodyPage: republicanReport,
    readOn: day,
    asOf: republicanAsOf,
    quote: [
      'Sussex County Clerk',
      'Republican County Committee',
      '05/18/2026',
      label,
      'REP',
      full,
    ].join(' … '),
  });
  return rowCarriesContact(row) ? null : row;
}

// The district label precedes two rows, including explicit vacancies.
// A wrapped or ambiguous row withholds the district pair.
export function sussexGroups(pages: readonly (readonly PdfItem[])[], day: string) {
  const groups = new Map<string, (DirectoryRow | null | 'vacancy')[]>();
  let label: string | null = null;
  for (const pageItems of pages) {
    const items = pageItems.filter((i) => i.x === 56 || i.x === 94 || i.x === 174);
    for (const a of [...items].sort((a, b) => b.y - a.y || a.x - b.x)) {
      if (a.x !== 56) continue;
      const raw = a.str.toUpperCase();
      if (sussexLabel(raw)) {
        if (groups.has(raw)) return null;
        label = raw;
        groups.set(raw, []);
        continue;
      }
      if (!label || !/^\d{1,2}$/.test(a.str) || Number(a.str) !== Number(label.slice(-2)))
        return null;
      const nearby = items.filter((i) => Math.abs(i.y - a.y) <= 2);
      const party = nearby.filter((i) => i.x === 94);
      const matches = nearby.filter((i) => i.x === 174);
      const value = words(matches[0]?.str ?? '');
      const row =
        party.length === 1 && party[0]?.str === 'DEM' && matches.length === 1 && value
          ? value === 'VACANCY'
            ? 'vacancy'
            : sussexMember(label, value, day)
          : null;
      groups.get(label)?.push(row);
    }
  }
  return groups;
}

// The Republican clerk list uses x=41 (district label & number), x=92 (REP), x=144 (voter name or
// VACANCY), and x=312/315 (E/A selection). Non-district municipal chair rows have no district
// number at x=41 and are ignored.
export function sussexRepublicanGroups(pages: readonly (readonly PdfItem[])[], day: string) {
  const groups = new Map<string, (DirectoryRow | null | 'vacancy')[]>();
  let label: string | null = null;
  for (const pageItems of pages) {
    const items = pageItems.filter(
      (i) => i.x === 41 || i.x === 92 || i.x === 144 || i.x === 312 || i.x === 315,
    );
    for (const a of [...items].sort((a, b) => b.y - a.y || a.x - b.x)) {
      if (a.x !== 41) continue;
      const raw = a.str.toUpperCase();
      if (sussexLabel(raw)) {
        if (groups.has(raw)) return null;
        label = raw;
        groups.set(raw, []);
        continue;
      }
      if (!/^\d{1,2}$/.test(a.str)) continue;
      if (!label || Number(a.str) !== Number(label.slice(-2))) return null;
      const nearby = items.filter((i) => Math.abs(i.y - a.y) <= 2);
      const party = nearby.filter((i) => i.x === 92);
      const matches = nearby.filter((i) => i.x === 144);
      const ea = nearby.find((i) => i.x === 312 || i.x === 315)?.str.toUpperCase();
      const selection = ea === 'E' ? 'elected' : ea === 'A' ? 'appointed' : undefined;
      const value = words(matches[0]?.str ?? '');
      const row =
        party.length === 1 && party[0]?.str === 'REP'
          ? matches.length === 0 || value === '' || value === 'VACANCY'
            ? 'vacancy'
            : matches.length === 1
              ? sussexRepublicanMember(label, value, day, selection)
              : null
          : null;
      groups.get(label)?.push(row);
    }
  }
  return groups;
}
export function sussexRows(groups: NonNullable<ReturnType<typeof sussexGroups>>) {
  const names = new Map<string, number>();
  const key = (r: DirectoryRow | null | 'vacancy') =>
    r && r !== 'vacancy' && r.holder ? nameKey(r.holder.first, r.holder.last) : null;
  for (const pair of groups.values())
    for (const r of pair) {
      const k = key(r);
      if (k) names.set(k, (names.get(k) ?? 0) + 1);
    }
  const rows: DirectoryRow[] = [];
  for (const pair of groups.values()) {
    if (pair.length !== 2 || pair.some((r) => r !== 'vacancy' && names.get(key(r) ?? '') !== 1))
      continue;
    for (const r of pair) if (r && r !== 'vacancy') rows.push(r);
  }
  return rows;
}

async function read(ctx: RunContext, url: string, dirKey: string) {
  const parts: Uint8Array[] = [];
  const result = await ctx.fetcher.stream(
    {
      url,
      state: 'NJ',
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
  if (result.kind !== 'streamed') return readFailure(dirKey, failureOf(url, result));
  if (result.status !== 200 || result.aborted || result.finalUrl !== url)
    return { kind: 'fetch_error', directory: dirKey, url } as const;
  return Buffer.concat(parts);
}
export async function readSussex(
  ctx: RunContext,
  parsePdf: (bytes: Uint8Array) => Promise<PdfItem[][]> = pdfItems,
): Promise<DirectoryRead> {
  if (!sussexPeriod(ctx.today)) return { kind: 'not_found', directory, url: page };
  const html = await read(ctx, page, directory);
  if (!Buffer.isBuffer(html)) return html;
  if (!sussexListing(html.toString('utf8'))) return { kind: 'format', directory, url: page };
  const bytes = await read(ctx, report, directory);
  if (!Buffer.isBuffer(bytes)) return bytes;
  const invalid = { kind: 'format', directory, url: report } as const;
  const actualDigest = createHash('sha256').update(bytes).digest('hex');
  if (actualDigest !== digest) {
    ctx.log.info('local.nj_sussex_edition_changed', { directory, digest: actualDigest });
  }
  let pages: PdfItem[][];
  try {
    pages = await parsePdf(bytes);
  } catch {
    return invalid;
  }
  if (
    pages.length !== 30 ||
    !pages[0]?.some((i) => i.x === 41 && i.str.includes('Democratic County Committee')) ||
    !pages[0].some((i) => i.x === 41 && i.str.includes('NOV 9, 2026')) ||
    !pages[0].some((i) => i.x === 174 && i.str === 'Member Name')
  )
    return invalid;
  const groups = sussexGroups(pages, ctx.today);
  if (
    !groups ||
    !completeSussex([...groups.keys()]) ||
    [...groups.values()].some((g) => g.length !== 2)
  )
    return invalid;
  const rows = sussexRows(groups);
  if (!rows.length) return invalid;
  const vacancies = [...groups.values()].flat().filter((r) => r === 'vacancy').length;
  return {
    kind: 'ok',
    directory,
    rows,
    counts: countsOf(rows, 2, 0, 238 - rows.length - vacancies),
    failed: [],
    refused: [],
    unreadLines: [],
  };
}
export async function readSussexRepublican(
  ctx: RunContext,
  parsePdf: (bytes: Uint8Array) => Promise<PdfItem[][]> = pdfItems,
): Promise<DirectoryRead> {
  if (!sussexPeriod(ctx.today))
    return { kind: 'not_found', directory: republicanDirectory, url: page };
  const html = await read(ctx, page, republicanDirectory);
  if (!Buffer.isBuffer(html)) return html;
  if (!sussexRepublicanListing(html.toString('utf8')))
    return { kind: 'format', directory: republicanDirectory, url: page };
  const bytes = await read(ctx, republicanReport, republicanDirectory);
  if (!Buffer.isBuffer(bytes)) return bytes;
  const invalid = {
    kind: 'format',
    directory: republicanDirectory,
    url: republicanReport,
  } as const;
  const actualDigest = createHash('sha256').update(bytes).digest('hex');
  if (actualDigest !== republicanDigest) {
    ctx.log.info('local.nj_sussex_edition_changed', {
      directory: republicanDirectory,
      digest: actualDigest,
    });
  }
  let pages: PdfItem[][];
  try {
    pages = await parsePdf(bytes);
  } catch {
    return invalid;
  }
  if (
    pages.length !== 22 ||
    !pages[0]?.some(
      (i) => i.x === 41 && i.str.includes('Republican County Committee Membership'),
    ) ||
    !pages[0].some((i) => i.x === 118 && i.str.includes('UPDATED: 05/18/2026')) ||
    !pages[0].some((i) => i.x === 144 && i.str === 'Voter Name')
  )
    return invalid;
  const groups = sussexRepublicanGroups(pages, ctx.today);
  if (
    !groups ||
    !completeSussex([...groups.keys()]) ||
    [...groups.values()].some((g) => g.length !== 2)
  )
    return invalid;
  const rows = sussexRows(groups);
  if (!rows.length) return invalid;
  const vacancies = [...groups.values()].flat().filter((r) => r === 'vacancy').length;
  return {
    kind: 'ok',
    directory: republicanDirectory,
    rows,
    counts: countsOf(rows, 2, 0, 238 - rows.length - vacancies),
    failed: [],
    refused: [],
    unreadLines: [],
  };
}
