// Current officeholders from Lane Elections' two redacted, month-end lists.
// Only the public name, office, status and date cells enter a proof.
import { createHash } from 'node:crypto';
import { nameKey } from '@citizenrun/shared';
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import { LANE, laneCount, laneCodes } from '../or-precincts.ts';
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

export const SOURCE_IDS = ['or-lane-pcp'] as const;
const directory = SOURCE_IDS[0],
  page = LANE.directory,
  asOf = '2026-11-30';
export const LANE_PCP: DirectorySource = {
  key: directory,
  name: 'Lane County Precinct Committeeperson Lists',
  publisher: 'Lane County Elections',
  form: 'pdf',
  state: 'OR',
  url: page,
  hosts: ['www.lanecountyor.gov', 'www.lanecounty.org', 'cdnsm5-hosted.civiclive.com'],
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.lanecountyor.gov/liability_disclaimer',
    sentence:
      'Government personnel and the general public may use this system to review and retrieve publicly available government information.',
    readOn: '2026-12-21',
  },
  fields: ['holder', 'party', 'seat', 'officeTitle', 'asOf', 'bodyPage'],
  notes:
    'Read the reviewed month-end reports in memory. Retain only public role evidence for confirmed current precincts.',
};
const root =
  'https://www.lanecounty.org/UserFiles/Servers/Server_3585797/File/County%20Clerk/Elections/Month%20End%20Reports/';
export const laneReports = {
  democratic: {
    party: 'Democrat',
    unit: 'Lane County Democratic Party',
    label: 'Democratic Precinct Committeeperson List',
    url: root + 'DEM%20PCP%20Redacted%2011.30.26.pdf',
    pages: 27,
    total: 254,
    sha256: 'cbe596a57568c7617264059da4253ac65c553662718631995d7ffa261c73ca87',
  },
  republican: {
    party: 'Republican',
    unit: 'Lane County Republican Party',
    label: 'Republican Precinct Committeeperson List',
    url: root + 'Rep%20PCP%20REDACTED%2011.30.26.pdf',
    pages: 19,
    total: 118,
    sha256: '2e3d29c4a3824f5b8d77d2f5ec26dd71713d7d2f4bd7e90f78064201b47adb05',
  },
} as const;
const parties = ['democratic', 'republican'] as const;
type Party = (typeof parties)[number];
// ORS 248.015(6): 2026-2028 PCP term runs until the 35th day after the May 16, 2028 primary.
export const lanePeriod = (day: string) => day >= '2026-12-21' && day < '2028-06-20';
export function currentLaneLinks(html: string) {
  const $ = load(html);
  const entries = $('a[href]').filter(
    (_, a) =>
      /Precinct Committeeperson List/i.test(words($(a).text())) ||
      ($(a).attr('href')?.startsWith(root) === true && /PCP.*\.pdf/i.test($(a).attr('href') ?? '')),
  );
  return (
    entries.length === 2 &&
    parties.every((p) => {
      const file = laneReports[p];
      const link = entries.filter((_, a) => words($(a).text()) === file.label);
      return link.length === 1 && link.attr('href') === file.url;
    })
  );
}
export function laneMember(
  p: Party,
  code: string,
  raw: string,
  status: string,
  day: string,
  date?: string,
): DirectoryRow | null {
  const stamp = /^(\d{1,2})\/(\d{1,2})\/2026$/u.exec(date ?? '');
  if (
    !stamp?.[1] ||
    !stamp[2] ||
    !date ||
    !lanePeriod(day) ||
    !laneCodes.includes(code) ||
    !['Elected', 'Appointed'].includes(status)
  )
    return null;
  const iso = '2026-' + stamp[1].padStart(2, '0') + '-' + stamp[2].padStart(2, '0');
  if (
    iso < '2026-05-19' ||
    iso > asOf ||
    !Number.isFinite(Date.parse(iso)) ||
    new Date(iso).toISOString().slice(0, 10) !== iso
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
    /\b(?:vacant|vacancy|pending|unknown|resigned|candidate|removed|write.in)\b/iu.test(raw)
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
  const file = laneReports[p];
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
      file.label,
      '11.30.26',
      'County: LANE',
      'Party : ' + file.party,
      'Precinct : ' + code,
      raw,
      status,
      date,
    ].join(' … '),
  });
  return rowCarriesContact(row) ? null : row;
}

// A precinct can continue on the next page. The total beside the vacancies
// caption counts listed members. Use only independent primary seat quotas.
export function lanePages(pages: readonly (readonly PdfItem[])[], p: Party, day: string) {
  const groups = new Map<string, (DirectoryRow | null)[]>(),
    totals = new Map<string, number>();
  let code = '';
  if (!pages[0]?.some((a) => a.x === 100 && a.str === laneReports[p].party)) return null;
  for (const items of pages) {
    if (
      !items.some((a) => (a.x === 38 || a.x === 47) && a.str === 'County: LANE') ||
      items.some((a) => a.x === 100 && a.str !== laneReports[p].party)
    )
      return null;
    const near = (x: number, y: number) => items.filter((a) => a.x === x && Math.abs(a.y - y) <= 1);
    for (const a of [...items].sort((l, r) => r.y - l.y || l.x - r.x)) {
      if ((a.x === 53 || a.x === 57) && a.str === 'Precinct :') {
        const labels = near(a.x === 53 ? 124 : 127, a.y);
        const next = labels[0]?.str;
        if (
          !next ||
          labels.length !== 1 ||
          !laneCodes.includes(next) ||
          totals.has(next) ||
          (code && code !== next && !totals.has(code))
        )
          return null;
        code = next;
        continue;
      }
      if ((a.x === 301 || a.x === 338) && a.str === 'Total Vacancies:') {
        const counts = near(a.x === 301 ? 199 : 203, a.y);
        const count = counts[0]?.str;
        if (
          !code ||
          totals.has(code) ||
          counts.length !== 1 ||
          !count ||
          !/^\d{1,2}$/u.test(count) ||
          Number(count) > (laneCount(code) ?? 0)
        )
          return null;
        totals.set(code, Number(count));
        continue;
      }
      if (![455, 595, 596, 633].includes(a.x) || (a.str !== 'Elected' && a.str !== 'Appointed'))
        continue;
      if (!code || totals.has(code)) return null;
      const names = near(a.x === 633 ? 137 : 133, a.y);
      const dates = items.filter((t) => t.x === a.x && a.y > t.y && a.y - t.y < 14);
      const group = groups.get(code) ?? [];
      group.push(
        names.length === 1 && names[0] && dates.length === 1
          ? laneMember(p, code, words(names[0].str), a.str, day, words(dates[0]?.str ?? ''))
          : null,
      );
      groups.set(code, group);
    }
  }
  return { groups, totals };
}
export function laneRows(batches: readonly NonNullable<ReturnType<typeof lanePages>>[]) {
  const keys = new Set<string>(),
    repeated = new Set<string>();
  const key = (r: DirectoryRow | null) => r?.holder && nameKey(r.holder.first, r.holder.last);
  for (const batch of batches)
    for (const group of batch.groups.values())
      for (const row of group) {
        const k = key(row);
        if (!k) continue;
        if (keys.has(k)) repeated.add(k);
        keys.add(k);
      }
  const rows: DirectoryRow[] = [];
  for (const batch of batches)
    for (const [code, group] of batch.groups)
      if (
        group.length === batch.totals.get(code) &&
        group.every((r): r is DirectoryRow => !!r && !repeated.has(key(r) ?? ''))
      )
        rows.push(...group);
  return rows;
}
async function read(ctx: RunContext, url: string) {
  const parts: Uint8Array[] = [];
  const cdn = url.startsWith(root)
    ? 'https://cdnsm5-hosted.civiclive.com' + new URL(url).pathname
    : null;
  const result = await ctx.fetcher.stream(
    {
      url,
      state: 'OR',
      class: 'adapter',
      transientStream: true,
      maxBytes: 500000,
      followRedirect: (next) => next === cdn,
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
  if (
    result.status !== 200 ||
    result.aborted ||
    (result.finalUrl !== url && result.finalUrl !== cdn)
  )
    return { kind: 'fetch_error', directory, url } as const;
  return Buffer.concat(parts);
}
export async function readLane(ctx: RunContext): Promise<DirectoryRead> {
  if (!lanePeriod(ctx.today)) return { kind: 'not_found', directory, url: page };
  const html = await read(ctx, page);
  if (!Buffer.isBuffer(html)) return html;
  if (!currentLaneLinks(html.toString('utf8'))) return { kind: 'format', directory, url: page };
  const batches = [];
  let total = 0;
  for (const p of parties) {
    const file = laneReports[p],
      bytes = await read(ctx, file.url);
    if (!Buffer.isBuffer(bytes)) return bytes;
    const invalid = { kind: 'format', directory, url: file.url } as const;
    if (createHash('sha256').update(bytes).digest('hex') !== file.sha256) return invalid;
    const pages = await pdfItems(bytes);
    const batch = lanePages(pages, p, ctx.today);
    if (
      !batch ||
      pages.length !== file.pages ||
      batch.totals.size !== laneCodes.length ||
      [...batch.totals.values()].reduce((a, b) => a + b, 0) !== file.total
    )
      return invalid;
    total += file.total;
    batches.push(batch);
  }
  const rows = laneRows(batches);
  if (!rows.length) return { kind: 'format', directory, url: page };
  return {
    kind: 'ok',
    directory,
    rows,
    counts: countsOf(rows, 3, 0, total - rows.length),
    failed: [],
    refused: [],
    unreadLines: [],
  };
}
