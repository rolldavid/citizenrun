// State & County Directory 2026, p. 45–127 (PDF pages 49–131). The county
// heading, role column, indented district and name column are sufficient.
// The mailing and telephone columns never enter a directory row or a quote.
import { createHash } from 'node:crypto';
import { nameKey } from '@citizenrun/shared';
import { bucketKeys } from '../../lib/bucket.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  holderName,
  readFailure,
  type DirectoryRead,
  type DirectoryRow,
  type DirectorySource,
} from './types.ts';
import { pdfItems, type PdfItem } from './va.ts';

export const MS_DIRECTORY: DirectorySource = {
  key: 'ms-sos-county-officials',
  state: 'MS',
  name: '2026 Mississippi State and County Directory, County Elected Officials',
  publisher: 'Mississippi Secretary of State',
  url: 'https://www.sos.ms.gov/sites/default/files/publications/State%20%26%20County%20Officials_2026.pdf',
  hosts: ['www.sos.ms.gov'],
  form: 'pdf',
  cadence: 'on_publication',
  terms: {
    decision: 'allow',
    url: 'https://www.sos.ms.gov/disclaimer',
    sentence: 'Users agree to use the SOS website solely for lawful purposes.',
    readOn: '2026-12-20',
  },
  fields: ['officeTitle', 'holder', 'seat', 'asOf'],
  notes:
    'Dated county register. Require the reviewed edition. Drop contacts, combined roles, incomplete boards and conflicting entries.',
};
const edition = '6d166af1ae953fd87da0df82b6c0a266469400b7281b26ad991bac3d9e83b73f';
export const MS_AS_OF = '2026-04-29';
// County officers serve four-year terms next elected in November 2027, starting
// the first Monday of January 2028 (2028-01-03; Miss. Code Ann. § 23-15-193(1),
// Miss. Const. art. 5, §§ 135, 136). Election commissioners are staggered across
// the 2023/2027 (Districts 2 and 4) and 2024/2028 (Districts 1, 3 and 5) cycles
// (Miss. Code Ann. § 23-15-213(1)–(2)), so no office in this directory turns
// over before January 3, 2028.
export function msCurrent(day: string) {
  return day >= MS_AS_OF && day <= '2028-01-02';
}
const roles = new Map([
  ['Chancery Clerk', 'county-row-other'],
  ['Circuit Clerk', 'county-row-other'],
  ['Coroner', 'county-row-other'],
  ['County Surveyor', 'county-row-other'],
  ['Sheriff', 'sheriff'],
  ['Tax Assessor', 'county-assessor'],
]);
export function msOffice(title: string, seat: string | null) {
  if (seat === null) {
    const type = roles.get(title);
    if (!type) return null;
    const suffix = title === 'County Surveyor' ? 'Surveyor' : title;
    return { suffix, type, template: suffix.toLowerCase().replaceAll(' ', '-'), district: null };
  }
  const digit = /^District ([1-5])$/u.exec(seat)?.[1];
  if (!digit) return null;
  if (title === 'Supervisors')
    return {
      suffix: 'Board of Supervisors, ' + seat,
      type: 'county-commission',
      template: 'board-of-supervisors',
      district: digit,
    };
  if (title === 'Election Commissioners')
    return {
      suffix: 'Election Commissioner, ' + seat,
      type: 'county-clerk',
      template: 'election-commissioner-district-' + digit,
      district: null,
    };
  return null;
}
// Hold groups with first/last-name conflicts from the Dec 20 comparison
// of eight association lists, plus post-publication election notices.
// https://www.mssupervisors.org/ms-counties/adams (also rankin, lee,
// forrest, hinds, jackson, lafayette and lincoln). A post-publication
// supervisor election was ordered in Hinds. Election vacancies and
// special elections also appear in two local notices:
// https://warrencountyms.gov/elected-officials/election-commission/
// https://www.sunflowercircuitclerk.com/elections.php
const held = new Map([
  [
    'Supervisors',
    new Set([
      'ADAMS COUNTY',
      'RANKIN COUNTY',
      'LEE COUNTY',
      'FORREST COUNTY',
      'HINDS COUNTY',
      'JACKSON COUNTY',
      'LAFAYETTE COUNTY',
    ]),
  ],
  ['Chancery Clerk', new Set(['JACKSON COUNTY', 'LAFAYETTE COUNTY'])],
  ['Sheriff', new Set(['LAFAYETTE COUNTY'])],
  ['Circuit Clerk', new Set(['LINCOLN COUNTY'])],
  ['Election Commissioners', new Set(['WARREN COUNTY', 'SUNFLOWER COUNTY'])],
]);
export function msHeld(county: string, title: string) {
  return county === 'HARRISON COUNTY' || held.get(title)?.has(county) === true;
}
export function msName(value: string) {
  if (value.includes(',') && !/^[^,]+, (?:Jr\.?|Sr\.?|II|III|IV|V)$/iu.test(value)) return null;

  if (
    /\b(?:vacancy|vacant|office|county|city|court|interim|acting|appointed|unknown|pending|deceased|former|retired|none|unfilled|tbd|resigned|elect|district|collector|sheriff|assessor|clerk|deputy|supervisor)\b/iu.test(
      value,
    )
  )
    return null;
  const h = holderName(value);
  return h?.first && h.last && h.full === value ? h : null;
}
export function msQuote(county: string, title: string, seat: string | null, name: string) {
  return [county, title, seat, name].filter((v) => v !== null).join(' … ');
}
type Page = readonly PdfItem[];
function cell(page: Page, y: number) {
  const values = page.filter((i) => i.y === y && i.x >= 113 && i.x < 185 && !i.str.startsWith('.'));
  const item = values[0];
  return item && values.length === 1 && item.x >= 117 && item.x <= 143 ? msName(item.str) : null;
}

export function msCounty(page: Page, county: string, number: number, day: string) {
  const records: DirectoryRow[] = [];
  const labels = page
    .filter((i) => i.y < 573 && i.y > 20 && Math.abs(i.x - 36) <= 2 && !i.str.startsWith('.'))
    .sort((a, b) => b.y - a.y);
  const keys = new Map<string, number>();
  const add = (label: string, seat: string | null, y: number) => {
    const holder = cell(page, y);
    if (!holder) return;
    const key = nameKey(holder.first, holder.last);
    if (!key) return;
    keys.set(key, (keys.get(key) ?? 0) + 1);
    if (!msOffice(label, seat) || msHeld(county, label)) return;
    records.push(
      directoryRow({
        directory: MS_DIRECTORY.key,
        unit: { name: county, kind: 'county', state: 'MS', county: null },
        officeTitle: label,
        seat,
        holder,
        sourceUrl: MS_DIRECTORY.url + '#page=' + String(number),
        quote: msQuote(county, label, seat, holder.full),
        asOf: MS_AS_OF,
        readOn: day,
      }),
    );
  };
  for (const [index, label] of labels.entries()) {
    const title = label.str;
    if (labels.some((l) => l !== label && l.str === title)) continue;
    if (roles.has(title) || title === 'Tax Collector') {
      if (title === 'Tax Assessor') {
        const collectors = labels.filter((t) => t.str === 'Tax Collector');
        if (collectors.length !== 1 || !collectors[0] || !cell(page, collectors[0].y)) continue;
      }
      // The collector column supplies a duplicate-name check for a combined office.
      add(title, null, label.y);
    } else if (title === 'Supervisors' || title === 'Election Commissioners') {
      const next = labels[index + 1];
      if (!next) continue;
      const lines = page
        .filter(
          (i) => i.y < label.y && i.y > next.y && Math.abs(i.x - 48) <= 2 && !i.str.startsWith('.'),
        )
        .sort((a, b) => b.y - a.y);
      if (lines.length !== 5 || !lines.every((d, i) => d.str === 'District ' + String(i + 1)))
        continue;
      for (const line of lines) add(title, line.str, line.y);
    }
  }
  const unique = records.filter(
    (r) => keys.get(nameKey(r.holder?.first ?? null, r.holder?.last ?? null) ?? '') === 1,
  );
  return unique.filter(
    (r) => !r.seat || unique.filter((v) => v.officeTitle === r.officeTitle).length === 5,
  );
}

export function readMississippiPages(pages: readonly Page[], day: string): DirectoryRead {
  const { key: directory, url } = MS_DIRECTORY;
  const invalid = { kind: 'format', directory, url } as const;
  if (
    !msCurrent(day) ||
    pages.length !== 136 ||
    !pages.slice(0, 10).some((p) => p.some((i) => i.str.includes('April 29, 2026')))
  )
    return invalid;
  const counties = new Set<string>();
  const accepted: DirectoryRow[] = [];
  for (let index = 48; index < 131; index++) {
    const page = pages[index];
    const headers = page?.filter((i) => i.y > 590 && /^[A-Z ]+ COUNTY$/u.test(i.str));
    const county = headers?.[0]?.str;
    if (!page || !county || headers.length !== 1) return invalid;
    // Harrison spans two sheets. Neither sheet alone is a complete roster.
    if (index === 71 || index === 72) {
      if (county !== 'HARRISON COUNTY') return invalid;
      counties.add(county);
      continue;
    }
    if (counties.has(county) || county === 'HARRISON COUNTY') return invalid;
    counties.add(county);
    accepted.push(...msCounty(page, county, index + 1, day));
  }
  if (!counties.has('ADAMS COUNTY') || !counties.has('YAZOO COUNTY') || !accepted.length)
    return invalid;
  const { rows, droppedContact } = cleanRows(accepted);
  return {
    kind: 'ok',
    directory,
    rows,
    counts: countsOf(rows, 1, droppedContact, 82 * 16 - accepted.length),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

export async function readMississippi(ctx: RunContext): Promise<DirectoryRead> {
  const { key: directory, url } = MS_DIRECTORY;
  if (!msCurrent(ctx.today)) return { kind: 'not_found', directory, url };
  // The host's browser route must download a file, not render a viewer.
  // Use a private run-specific temporary object, removed even on a mismatch.
  const key = bucketKeys.dataset(directory, '2026', 'directory.pdf.part-' + ctx.runId);
  try {
    const result = await ctx.fetcher.download(
      { url, state: 'MS', class: 'adapter', maxBytes: 8_000_000, followRedirect: () => false },
      key,
    );
    if (result.kind !== 'ok') return readFailure(directory, failureOf(url, result));
    const bytes =
      result.cacheKey === key && result.finalUrl === url && result.status === 200
        ? await ctx.bucket.getBytes(key)
        : null;
    if (!bytes || createHash('sha256').update(bytes).digest('hex') !== edition)
      return { kind: 'format', directory, url };
    return readMississippiPages(await pdfItems(bytes), ctx.today);
  } finally {
    await ctx.bucket.delete([key]);
  }
}
