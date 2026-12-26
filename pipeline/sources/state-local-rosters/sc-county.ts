// Read the March directory and the current county pages as two observations
// from one publisher. Neither supplies an individual's term or party.
import { createHash } from 'node:crypto';
import { looksPersonal, nameKey } from '@citizenrun/shared';
import { load } from 'cheerio';
import { getDocumentProxy } from 'unpdf';
import { meetingClassesOf } from '../../crawlers/parsers/bodies/sentences.ts';
import type { Fact } from '../../lib/facts.ts';
import type { RunContext } from '../../lib/runner.ts';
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
  type FetchFailure,
} from './types.ts';
import type { PdfItem } from './va.ts';

const host = 'https://www.sccounties.org';
export const SC_DIRECTORY = {
  key: 'sc-ac-counties',
  url: host + '/publications/directory-county-officials',
  pdf: host + '/sites/default/files/uploads/resource-files/2026-directory-for-web_compressed.pdf',
  date: '2026-03-26',
};
const size = 97378156;
const digest = 'da7e8658f0f617d90ed5677ae755e42815925b0dee830f39c8c7310b758725e5';
// FIPS order. The print directory orders McCormick after Marlboro.
export const scCounties =
  'Abbeville Aiken Allendale Anderson Bamberg Barnwell Beaufort Berkeley Calhoun Charleston Cherokee Chester Chesterfield Clarendon Colleton Darlington Dillon Dorchester Edgefield Fairfield Florence Georgetown Greenville Greenwood Hampton Horry Jasper Kershaw Lancaster Laurens Lee Lexington McCormick Marion Marlboro Newberry Oconee Orangeburg Pickens Richland Saluda Spartanburg Sumter Union Williamsburg York'
    .split(' ')
    .map((n) => n + ' County');
const offices = [
  ['Auditor', 'auditor', 'county-clerk'],
  ['Clerk of Court', 'clerk-of-court', 'county-row-other'],
  ['Coroner', 'coroner', 'county-row-other'],
  ['Probate Judge', 'judge-of-probate', 'trial-judge'],
  ['Sheriff', 'sheriff', 'sheriff'],
  ['Treasurer', 'treasurer', 'county-treasurer'],
] as const;
const byTitle = new Map<string, (typeof offices)[number]>(offices.map((s) => [s[0], s]));
// Statutory four-year cycles and term starts matching data/templates/sc/counties.yaml & courts.yaml:
// - Sheriff, Clerk of Court, Coroner (S.C. Const. art. V, § 24): 2024-2028 cycle (end 2028-12-31).
// - Treasurer and Auditor (S.C. Code §§ 4-11-10, 12-45-20): terms start July 1 (end 2027-06-30).
// - Probate Judge (S.C. Code § 14-23-30): 2026-2030 cycle (prior term ends 2026-12-31).
export const SC_DIRECTORY_MAX_STOP = '2028-12-31';
export const scRoleStop = (role?: string): string => {
  if (role === 'Sheriff' || role === 'Clerk of Court' || role === 'Coroner') return '2028-12-31';
  if (role === 'Treasurer' || role === 'Auditor') return '2027-06-30';
  return '2026-12-31';
};
export const scPeriod = (day: string, role?: string) =>
  day >= '2026-12-20' && day <= (role === undefined ? SC_DIRECTORY_MAX_STOP : scRoleStop(role));
/** Active term window plus the 60-day post-term-end hold window for saved or unchanged rows. */
export function scHoldPeriod(day: string, role?: string, holdDays = 60): boolean {
  if (scPeriod(day, role)) return true;
  if (day < '2026-12-20') return false;
  const stop = role === undefined ? SC_DIRECTORY_MAX_STOP : scRoleStop(role);
  const elapsed =
    (Date.parse(`${day}T00:00:00.000Z`) - Date.parse(`${stop}T00:00:00.000Z`)) / 86_400_000;
  return Number.isFinite(elapsed) && elapsed >= 0 && elapsed <= holdDays;
}
const urlFor = (area: string) =>
  host + '/county/' + area.toLowerCase().replace(' ', '-') + '/directory';

function fact(parts: readonly string[], day: string) {
  const [file, area, role, name] = parts;
  if (
    !role ||
    !scHoldPeriod(day, role) ||
    parts.length !== 4 ||
    file !== SC_DIRECTORY.pdf ||
    !area ||
    !name ||
    !byTitle.has(role)
  )
    return null;
  const i = scCounties.indexOf(area);
  if (
    i < 0 ||
    !/^[\p{L}.'’, -]+$/u.test(name) ||
    /\b(?:elect|chief|interim|former|retired|suspended|resigned|vacant|open|deputy|temporary|tbd|vacancy|acting|judge|court|county|clerk|sheriff|auditor|coroner|treasurer|office|unknown|pending|appointed|assistant)\b/iu.test(
      name,
    )
  )
    return null;
  const holder = holderName(name);
  if (!holder?.first || !holder.last || holder.full !== name || !nameKey(holder.first, holder.last))
    return null;
  const row = directoryRow({
    directory: SC_DIRECTORY.key,
    unit: { kind: 'county', state: 'SC', name: area, county: null },
    sourceUrl: urlFor(area),
    officeTitle: role,
    holder,
    readOn: day,
    asOf: SC_DIRECTORY.date,
    quote: parts.join(' … '),
  });
  return rowCarriesContact(row) ? null : { row, holder, fips: String(45001 + 2 * i) };
}
export function scRule(title: string) {
  const spec = byTitle.get(title);
  return spec
    ? {
        template: spec[1],
        type: spec[2],
        period: (day: string) => scPeriod(day, title),
        holdPeriod: (day: string) => scHoldPeriod(day, title),
        allowHeldRead: true,
        termEnd: scRoleStop(title),
        fact,
      }
    : null;
}

export type ScPage = { area: string; names: ReadonlyMap<string, string> };
export function scPrint(page: readonly PdfItem[]): ScPage | null {
  const labels = page.filter((t) => t.y === 761);
  const area = labels[0]?.str;
  if (labels.length !== 1 || !area || !scCounties.includes(area)) return null;
  const names = new Map<string, string>();
  for (const [title] of offices) {
    const roles = page.filter((t) => t.str === title && t.x >= 159 && t.x <= 182);
    if (roles.length !== 1) continue;
    const cells = page.filter((t) => t.y === roles[0]?.y && t.x < 159);
    const cell = cells[0];
    if (cells.length === 1 && cell?.x === 60) names.set(title, cell.str);
  }
  return { area, names };
}

export type ScMeetingClass = 'daytime' | 'evenings' | 'weekends';

export type ScCouncilMeeting = {
  readonly area: string;
  readonly fips: string;
  readonly sourceUrl: string;
  readonly meetingTimes: readonly ScMeetingClass[];
  readonly quote: string;
  readonly readOn: string;
};

const SC_MEETING_CLASSES = new Set<string>(['daytime', 'evenings', 'weekends']);
const SC_MEETING_PLACEHOLDER =
  /\b(?:tbd|to be determined|to be announced|tba|no regular meetings?|none|n\/?a|as needed|on call|varies|variable|unknown)\b/iu;

/**
 * Extracts and classifies the "Council Meets" regular meeting line from a South Carolina
 * Association of Counties county directory page.
 */
export function parseScCouncilMeets(html: string): {
  readonly classes: readonly ScMeetingClass[];
  readonly quote: string;
} | null {
  const $ = load(html);
  const candidates: string[] = [];

  // Label/value sibling blocks (Drupal field divs, definition lists, or table header/cell pairs).
  $('.field__label, dt, th, strong, b, span').each((_, el) => {
    const label = words($(el).text()).replace(/:$/u, '');
    if (!/^council\s+meets$/iu.test(label)) return;
    const next = $(el).next();
    if (next.length === 1) {
      const sibling = words(next.text());
      if (sibling) candidates.push(sibling);
    }
    const parentText = words($(el).parent().text());
    const afterLabel = /^council\s+meets\s*:?\s*(.+)$/iu.exec(parentText)?.[1]?.trim();
    if (afterLabel) candidates.push(afterLabel);
  });

  // Fallback: inline line in paragraphs, list items, or divs.
  $('p, li, div').each((_, el) => {
    if ($(el).children('p, li, div, table').length > 0) return;
    const text = words($(el).text());
    const m = /^council\s+meets\s*:\s*(.+)$/iu.exec(text);
    if (m?.[1]) candidates.push(m[1].trim());
  });

  for (const raw of candidates) {
    const schedule = raw.replace(/\s+/gu, ' ').trim();
    if (
      schedule.length < 3 ||
      schedule.length > 220 ||
      SC_MEETING_PLACEHOLDER.test(schedule) ||
      looksPersonal(schedule)
    ) {
      continue;
    }
    const classified = meetingClassesOf(schedule);
    if (!('classes' in classified)) continue;
    const classes = classified.classes
      .split(',')
      .map((c) => c.trim())
      .filter((c): c is ScMeetingClass => SC_MEETING_CLASSES.has(c));
    if (classes.length === 0) continue;
    const quote = `Council Meets: ${schedule}`;
    if (looksPersonal(quote)) continue;
    return { classes, quote };
  }
  return null;
}

/**
 * Extracts a validated county council meeting schedule from a South Carolina county directory page.
 */
export function scPairMeeting(page: ScPage, html: string, day: string): ScCouncilMeeting | null {
  if (!scPeriod(day)) return null;
  const idx = scCounties.indexOf(page.area);
  if (idx < 0) return null;
  const $ = load(html);
  const head = $('h1');
  const url = $('link[rel=canonical]');
  if (
    head.length !== 1 ||
    words(head.text()) !== page.area ||
    url.length !== 1 ||
    url.attr('href') !== urlFor(page.area)
  ) {
    return null;
  }
  const parsed = parseScCouncilMeets(html);
  if (parsed === null) return null;
  return {
    area: page.area,
    fips: String(45001 + 2 * idx),
    sourceUrl: urlFor(page.area),
    meetingTimes: parsed.classes,
    quote: parsed.quote,
    readOn: day,
  };
}

/** Converts a parsed South Carolina county council meeting into a grounded `meeting_times` fact. */
export function scCouncilMeetingFact(
  meeting: ScCouncilMeeting,
  officeSlug: string,
  checkedAt: string,
): Fact {
  const value = [...meeting.meetingTimes];
  return {
    table: 'offices',
    key: officeSlug,
    field: 'meeting_times',
    value,
    evidence: {
      kind: 'page',
      value,
      rule_citation: null,
      source_url: meeting.sourceUrl,
      quote: meeting.quote,
      checked_at: checkedAt,
    },
    origin: 's09-local',
  };
}

export function scPair(page: ScPage, html: string, day: string) {
  const { area, names } = page;
  const $ = load(html);
  const head = $('h1'),
    table = $('main table'),
    url = $('link[rel=canonical]');
  if (
    head.length !== 1 ||
    words(head.text()) !== area ||
    url.length !== 1 ||
    url.attr('href') !== urlFor(area) ||
    table.length !== 1 ||
    table
      .find('th')
      .toArray()
      .map((t) => words($(t).text()))
      .join('|') !== 'Name|Position|Phone|Address'
  )
    return null;
  const live = new Map<string, string | null>();
  for (const tr of table.find('tr').toArray()) {
    const cols = $(tr).children('td');
    if (!cols.length) continue;
    if (cols.length !== 4 || cols.filter('[colspan],[rowspan]').length) return null;
    const title = words(cols.eq(1).text());
    if (!byTitle.has(title)) continue;
    const valid =
      !cols.slice(0, 2).children().length &&
      !$(tr).is('[hidden]') &&
      !cols.slice(0, 2).is('[hidden]');
    live.set(title, valid && !live.has(title) ? words(cols.eq(0).text()) : null);
  }
  const rows: DirectoryRow[] = [];
  for (const [title, name] of names) {
    if (live.get(title) !== name) continue;
    const proof = fact([SC_DIRECTORY.pdf, area, title, name], day);
    if (proof) rows.push(proof.row);
  }
  return rows;
}

export async function scDocument(
  ctx: RunContext,
  url: string,
  maxBytes: number,
): Promise<Uint8Array | FetchFailure> {
  const bytes = new Uint8Array(maxBytes);
  let used = 0;
  const result = await ctx.fetcher.stream(
    {
      url,
      class: 'adapter',
      state: 'SC',
      transientStream: true,
      maxBytes,
      followRedirect: () => false,
    },
    async (body) => {
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array) || used + chunk.length > maxBytes) return 'abort';
        bytes.set(chunk, used);
        used += chunk.length;
      }
      return 'done';
    },
  );
  if (result.kind !== 'streamed') return failureOf(url, result);
  if (result.aborted || result.status !== 200 || result.finalUrl !== url)
    return { kind: 'fetch_error', url };
  return bytes.subarray(0, used);
}

async function extract(bytes: Uint8Array) {
  if (bytes.byteLength !== size || createHash('sha256').update(bytes).digest('hex') !== digest)
    return null;
  const pdf = await getDocumentProxy(bytes, { verbosity: 0 });
  const pages = new Map<string, ScPage>();
  if (pdf.numPages !== 76) return null;
  for (let n = 18; n <= 63; n++) {
    // On these three pages the text layer drops a letter in the county
    // heading. Do not repair spellings or infer a county from page order.
    if (n === 30 || n === 36 || n === 37) continue;
    const p = await pdf.getPage(n);
    const lines: PdfItem[] = [];
    for (const item of (await p.getTextContent()).items) {
      if (!('str' in item)) continue;
      const str = words(item.str);
      if (!str) continue;
      const transform = item.transform as readonly number[];
      lines.push({
        x: Math.round(transform[4] ?? 0),
        y: Math.round(transform[5] ?? 0),
        str,
        width: Math.round(item.width),
      });
    }
    p.cleanup();
    const page = scPrint(lines);
    if (!page || pages.has(page.area)) return null;
    pages.set(page.area, page);
  }
  return pages;
}

export async function readScDirectory(ctx: RunContext): Promise<DirectoryRead> {
  const { key: directory, pdf: url } = SC_DIRECTORY;
  const invalid = { kind: 'format', directory, url } as const;
  if (!scPeriod(ctx.today)) return { kind: 'not_found', directory, url };
  const bytes = await scDocument(ctx, url, size);
  if (!(bytes instanceof Uint8Array)) return readFailure(directory, bytes);
  const pages = await extract(bytes).catch(() => null);
  if (!pages) return invalid;
  const pending: DirectoryRow[] = [],
    counts = new Map<string, number>();
  for (const page of pages.values()) {
    const html = await scDocument(ctx, urlFor(page.area), 250000);
    if (!(html instanceof Uint8Array)) return readFailure(directory, html);
    const rows = scPair(page, new TextDecoder().decode(html), ctx.today);
    if (!rows) return { ...invalid, url: urlFor(page.area) };
    for (const row of rows) {
      if (!row.holder) continue;
      const key = nameKey(row.holder.first, row.holder.last);
      if (!key) continue;
      counts.set(key, 1 + (counts.get(key) ?? 0));
      pending.push(row);
    }
  }
  const rows = pending.filter(
    (r) => r.holder && counts.get(nameKey(r.holder.first, r.holder.last) ?? '') === 1,
  );
  if (!rows.length) return invalid;
  return {
    kind: 'ok',
    directory,
    rows,
    counts: countsOf(rows, 1 + pages.size, 0, pages.size * offices.length - rows.length),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}
