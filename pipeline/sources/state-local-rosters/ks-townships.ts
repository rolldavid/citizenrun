// County registers of serving elected township officers. The three Kansas
// offices are distinct single seats. Neither a year in a heading nor an
// expiration year is an exact service date.
import { nameKey } from '@citizenrun/shared';
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import {
  countsOf,
  directoryRow,
  failureOf,
  holderName,
  isTermEndBeyondReaderFloor,
  readFailure,
  rowCarriesContact,
  words,
  type DirectoryRead,
  type DirectoryRow,
} from './types.ts';
import { pdfItems, type PdfItem } from './va.ts';

function county(fips: string) {
  return { fips, key: 'ks-' + fips + '-townships' };
}
export const ksTownships = [
  {
    ...county('20015'),
    county: 'Butler',
    url: 'https://www.bucoks.gov/DocumentCenter/View/266/2026-Township-list',
    heading: 'Butler County Township Officials',
  },
  {
    ...county('20045'),
    county: 'Douglas',
    url: 'https://www.dgcoks.gov/county-clerk/voting-and-elections/elected-officials',
    heading: 'Elected Officials and Reports',
  },
  {
    ...county('20121'),
    county: 'Miami',
    url: 'https://www.miamicountyks.gov/DocumentCenter/View/310/County-Boards',
    heading: 'Township Boards',
    revision: 'Rev 12.03.2026',
    asOf: '2026-12-03',
  },
] as const;
type Source = (typeof ksTownships)[number];
type Entry = {
  town: string;
  title: string;
  name: string;
  end: string | null;
  asOf?: string | null;
  revision?: string | null;
  termHeading?: string | null;
};
type Page = readonly PdfItem[];
const roles = ['Clerk', 'Treasurer', 'Trustee'];
// Under K.S.A. 80-104, township clerks were on the 2026 ballot and take office on the
// second Monday in January (2027-01-11, so prior terms run through 2027-01-10), while
// trustees and treasurers (elected 2024) serve through January 2029.
export const KS_CLERK_TERM_END = '2027-01-10';
export const KS_CLERK_NEXT_TERM_START = '2027-01-11';
export const KS_TRUSTEE_TERM_END = '2028-12-31';
export const KS_CLERK_NEXT_TERM_END = '2031-01-12';

export type KsPeriodOptions = {
  readonly termEnd?: string | null;
  readonly asOf?: string | null;
};

/** True when a clerk row carries post-2027 term evidence or a revision date on/after 2027-01-11. */
export function ksClerkUpdated(opts?: KsPeriodOptions): boolean {
  const endYear = opts?.termEnd ? Number(opts.termEnd.slice(0, 4)) : NaN;
  if (Number.isFinite(endYear) && endYear > 2027) return true;
  if (opts?.asOf && opts.asOf >= KS_CLERK_NEXT_TERM_START) return true;
  return false;
}

/** Statutory term end date for a Kansas township officer row. */
export function ksTermEnd(title: string, opts?: KsPeriodOptions): string {
  if (title === 'Clerk') {
    return ksClerkUpdated(opts) ? KS_CLERK_NEXT_TERM_END : KS_CLERK_TERM_END;
  }
  return KS_TRUSTEE_TERM_END;
}

export function ksPeriod(day: string, title?: string, opts?: KsPeriodOptions): boolean {
  if (day < '2026-12-20') return false;
  if (title === 'Clerk') {
    if (ksClerkUpdated(opts))
      return day >= KS_CLERK_NEXT_TERM_START && day <= KS_CLERK_NEXT_TERM_END;
    return day <= KS_CLERK_TERM_END;
  }
  return day < '2029-01-01';
}

/** Active term window plus the 60-day post-term-end hold window for pre-turnover lists. */
export function ksHoldPeriod(
  day: string,
  title?: string,
  opts?: KsPeriodOptions,
  holdDays = 60,
): boolean {
  if (ksPeriod(day, title, opts)) return true;
  if (day < '2026-12-20') return false;
  if (title === 'Clerk' && ksClerkUpdated(opts) && day < KS_CLERK_NEXT_TERM_START) return false;
  const stop = title === undefined ? KS_TRUSTEE_TERM_END : ksTermEnd(title, opts);
  const elapsed =
    (Date.parse(`${day}T00:00:00.000Z`) - Date.parse(`${stop}T00:00:00.000Z`)) / 86_400_000;
  return Number.isFinite(elapsed) && elapsed >= 0 && elapsed <= holdDays;
}

function butler(pages: readonly Page[]) {
  const entries: Entry[] = [];
  for (const page of pages) {
    if (
      page.filter((c) => c.x === 292 && c.str === '2026').length !== 1 ||
      page.filter((c) => c.x === 210 && c.str === ksTownships[0].heading).length !== 1
    )
      return null;
    let town = '';
    // PDF extraction order differs from printed order. Only the role/heading
    // and name columns participate, never the neighboring contact columns.
    const labels = page.filter((c) => c.x === 41).sort((a, b) => b.y - a.y);
    for (const line of labels) {
      const label = words(line.str);
      const names = page.filter((c) => c.x === 104 && c.y === line.y);
      if (label.endsWith(' Township')) {
        if (names.length) return null;
        town = label.slice(0, -' Township'.length);
        continue;
      }
      // A named extra position disqualifies this group in the role check.
      if (!roles.includes(label) && !names.length) continue;
      if (!town || names.length > 1) return null;
      entries.push({ town, title: label, name: words(names[0]?.str ?? ''), end: null });
    }
  }
  return entries;
}

const miamiOffices = [
  {
    x: 148,
    title: 'Trustee',
    label: 'Trustee and Treasurer',
    term: '4-Year Term: January 2025 – January 2029',
    end: '2029-01',
  },
  {
    x: 144,
    title: 'Treasurer',
    label: 'Trustee and Treasurer',
    term: '4-Year Term: January 2025 – January 2029',
    end: '2029-01',
  },
  {
    x: 152,
    title: 'Clerk',
    label: 'Township Clerk',
    term: '4-Year Term: January 2023 – January 2027',
    end: '2027-01',
  },
];
const MIAMI_CLERK_TERMS = [
  { term: '4-Year Term: January 2023 – January 2027', end: '2027-01' },
  { term: '4-Year Term: January 2027 – January 2031', end: '2031-01' },
] as const;

function parseMiamiRevision(text: string): string | null {
  const m = /^Rev (\d{2})\.(\d{2})\.(20\d\d)$/u.exec(text);
  if (!m?.[1] || !m[2] || !m[3]) return null;
  const iso = `${m[3]}-${m[1]}-${m[2]}`;
  const parsed = new Date(`${iso}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === iso
    ? iso
    : null;
}

function formatMiamiRevision(iso: string): string {
  const [y, m, d] = iso.split('-');
  return `Rev ${m ?? ''}.${d ?? ''}.${y ?? ''}`;
}

function miami(pages: readonly Page[], day: string) {
  const source = ksTownships[2];
  const first = pages[0];
  if (!first) return null;
  // The heading dates belong to the office, not the individual's start of service.
  let clerkTerm: (typeof MIAMI_CLERK_TERMS)[number] | null = null;
  for (const { title, label, term } of miamiOffices) {
    const matches = first.filter((c) => c.str === label);
    if (title === 'Clerk') {
      const matchedTerms = MIAMI_CLERK_TERMS.filter((candidate) => {
        const terms = first.filter((c) => c.str === candidate.term);
        return (
          matches.length === 1 &&
          terms.length === 1 &&
          matches[0] !== undefined &&
          terms[0] !== undefined &&
          matches[0].y - 21 === terms[0].y
        );
      });
      if (matchedTerms.length !== 1 || !matchedTerms[0]) return null;
      clerkTerm = matchedTerms[0];
      continue;
    }
    const terms = first.filter((c) => c.str === term);
    if (
      matches.length !== 1 ||
      terms.length !== 1 ||
      !matches[0] ||
      !terms[0] ||
      matches[0].y - 21 !== terms[0].y
    )
      return null;
  }
  if (!clerkTerm) return null;
  const entries: Entry[] = [];
  for (const page of pages) {
    if (!page.some((c) => c.x === 225 && c.str === source.heading)) break;
    const revCells = page.filter((c) => c.x === 499 && /^Rev \d{2}\.\d{2}\.20\d\d$/u.test(c.str));
    if (revCells.length !== 1 || !revCells[0]) return null;
    const revStr = revCells[0].str;
    const revAsOf = parseMiamiRevision(revStr);
    const validRev =
      revStr === source.revision ||
      (revAsOf !== null && revAsOf >= KS_CLERK_NEXT_TERM_START && revAsOf <= day);
    if (!revAsOf || !validRev) return null;
    // Pages can contain both township and other boards. A different table's
    // treasurer has a different column and cannot form a township officer trio.
    const headings = page.filter((c) => c.x === 56).sort((a, b) => b.y - a.y);
    for (const [i, h] of headings.entries()) {
      const next = headings[i + 1]?.y ?? 0;
      const fields = page
        .filter((c) => c.y < h.y && c.y > next && c.x >= 140 && c.x <= 160)
        .sort((a, b) => b.y - a.y);
      if (
        fields.length !== miamiOffices.length ||
        !miamiOffices.every(({ title, x }, j) => fields[j]?.str === title && fields[j].x === x)
      )
        continue;
      for (const [j, field] of fields.entries()) {
        const names = page.filter((c) => c.y === field.y && c.x >= 180 && c.x <= 290);
        if (names.length > 1) return null;
        const spec = miamiOffices[j];
        const isClerk = spec?.title === 'Clerk';
        entries.push({
          town: h.str,
          title: field.str,
          name: words(names[0]?.str ?? ''),
          end: isClerk ? clerkTerm.end : (spec?.end ?? null),
          asOf: revAsOf,
          revision: revStr,
          termHeading: isClerk ? clerkTerm.term : (spec?.term ?? null),
        });
      }
    }
  }
  return entries;
}

function douglas(html: string) {
  const $ = load(html);
  const headings = $('h1').toArray();
  if (!headings.length || headings.some((h) => words($(h).text()) !== ksTownships[1].heading))
    return null;
  const groups = $('.views-bootstrap-tabs').filter((_, el) =>
    $(el)
      .find('button.nav-link')
      .toArray()
      .some((b) => words($(b).text()).endsWith(' Township')),
  );
  if (groups.length !== 1) return null;
  const panels = groups.children('.tab-content').children('.tab-pane');
  const buttons = groups.children('.nav-tabs').children('button.nav-link');
  // The CMS emits additional empty panes with no corresponding button.
  if (panels.filter((_, p) => words($(p).text()) !== '').length !== buttons.length) return null;
  const entries: Entry[] = [];
  const seen = new Set<string>();
  for (const b of buttons.toArray()) {
    const id = $(b).attr('aria-controls');
    const label = words($(b).text());
    if (
      !id ||
      seen.has(id) ||
      $(b).attr('data-bs-target') !== '#' + id ||
      !label.endsWith(' Township')
    )
      return null;
    seen.add(id);
    const panel = panels.filter((_, p) => $(p).attr('id') === id);
    if (panel.length !== 1 || panel.find('div.official-details').length !== roles.length)
      return null;
    const town = label.slice(0, -' Township'.length);
    for (const block of panel.find('div.official-details').toArray()) {
      const name = $(block).children('h3.card-title'),
        title = $(block).children('h4.card-title');
      const years = $(block)
        .children('div')
        .toArray()
        .flatMap((node) => {
          const end = /^Term Expires: (20\d\d)$/.exec(words($(node).text()))?.[1];
          return end ? [end] : [];
        });
      if (name.length !== 1 || title.length !== 1 || years.length !== 1) return null;
      entries.push({
        town,
        name: words(name.text()),
        title: words(title.text()),
        end: years[0] ?? null,
      });
    }
  }
  return entries;
}

/** The same page carries the county, city and school cards in the same markup: read them with the same card rule. */
function douglasOthers(s: Source, html: string, day: string): DirectoryRow[] {
  const $ = load(html);
  const out: DirectoryRow[] = [];
  for (const block of $('div.official-details').toArray()) {
    const pane = $(block).closest('.tab-pane').attr('id');
    const tab = words(
      $('button')
        .filter((_, b) => $(b).attr('aria-controls') === pane)
        .first()
        .text(),
    );
    const title = words($(block).children('h4.card-title').text());
    const name = words($(block).children('h3.card-title').text());
    const holder = holderName(name);
    const end = /Term Expires:\s*(20\d\d)/.exec(words($(block).text()))?.[1] ?? null;
    if (isTermEndBeyondReaderFloor(end, day)) continue;
    const school = /^Public School Board/.test(title);
    const county = /^County (?:Commission|Officials)$/.test(tab);
    const city = /^(?:Baldwin City|Eudora|Lawrence|Lecompton)$/.test(tab) && !school;
    if (!holder?.first || !holder.last || !(county || city || school)) continue;
    const row = directoryRow({
      directory: s.key,
      unit: {
        kind: county ? 'county' : city ? 'city' : 'school_district',
        state: 'KS',
        name: county ? 'Douglas County' : tab,
        county: s.county,
      },
      holder,
      officeTitle: title,
      termEnd: end,
      readOn: day,
      sourceUrl: s.url,
      quote: [s.heading, tab, name, title, 'Term Expires: ' + String(end)].join(' … '),
    });
    if (!rowCarriesContact(row)) out.push(row);
  }
  return out;
}

export function ksOfficer(
  s: Source,
  { town, title, name, end, asOf, revision, termHeading }: Entry,
  day: string,
) {
  const holder = holderName(name);
  const miamiOffice = miamiOffices.find((o) => o.title === title);
  const resolvedAsOf = s.county === 'Miami' ? (asOf ?? s.asOf) : null;
  const validMiamiAsOf =
    s.county !== 'Miami' ||
    resolvedAsOf === s.asOf ||
    (resolvedAsOf !== null &&
      /^\d{4}-\d{2}-\d{2}$/u.test(resolvedAsOf) &&
      resolvedAsOf >= KS_CLERK_NEXT_TERM_START &&
      resolvedAsOf <= day);
  const validMiamiEnd =
    s.county !== 'Miami' ||
    (miamiOffice !== undefined &&
      (end === miamiOffice.end ||
        (title === 'Clerk' && end === '2031-01' && day >= KS_CLERK_NEXT_TERM_START)));
  const validDouglasEnd =
    s.county !== 'Douglas' ||
    (title === 'Clerk'
      ? end === '2026' ||
        (day >= KS_CLERK_NEXT_TERM_START &&
          end !== null &&
          /^20\d\d$/u.test(end) &&
          Number(end) > 2027 &&
          Number(end) <= 2031)
      : end === '2028');
  const periodOpts: KsPeriodOptions = { termEnd: end, asOf: resolvedAsOf };
  if (
    !ksHoldPeriod(day, title, periodOpts) ||
    !roles.includes(title) ||
    !holder?.first ||
    !holder.last ||
    holder.full !== name ||
    !/^[A-Za-z][A-Za-z.' -]{0,60}$/.test(town) ||
    !/^[\p{L}.'’ -]+(?:, (?:Jr\.?|Sr\.?|II|III|IV|V))?$/iu.test(name) ||
    /\b(?:clerk|township|trustee|treasurer|county|former|acting|vacant|vacancy|open|unknown|none|interim|elect|office|position|appointed|deceased|unfilled|pending|resigned|retired|tbd)\b/i.test(
      name,
    ) ||
    (s.county === 'Butler' && end !== null) ||
    !validDouglasEnd ||
    !validMiamiEnd ||
    !validMiamiAsOf
  )
    return null;
  const resolvedMiamiTerm =
    termHeading ??
    (title === 'Clerk' && end === '2031-01'
      ? MIAMI_CLERK_TERMS[1].term
      : (miamiOffice?.term ?? ''));
  const resolvedMiamiRevision =
    revision ??
    (s.county === 'Miami' && resolvedAsOf && resolvedAsOf !== s.asOf
      ? formatMiamiRevision(resolvedAsOf)
      : s.county === 'Miami'
        ? s.revision
        : '');
  const quote =
    s.county === 'Miami' && miamiOffice
      ? [s.heading, miamiOffice.label, resolvedMiamiTerm, town, title, name, resolvedMiamiRevision]
      : s.county === 'Butler'
        ? ['2026', s.heading, town + ' Township', title, name]
        : [s.heading, town + ' Township', name, title, 'Term Expires: ' + String(end)];
  const row = directoryRow({
    directory: s.key,
    unit: { kind: 'township', state: 'KS', name: town, county: s.county },
    holder,
    officeTitle: title,
    termEnd: end,
    asOf: resolvedAsOf,
    readOn: day,
    sourceUrl: s.url,
    quote: quote.join(' … '),
  });
  return rowCarriesContact(row) ? null : row;
}

export function parseKsTownships(
  s: Source,
  data: string | readonly Page[],
  day: string,
): DirectoryRead {
  const { key: directory, url } = s;
  const bad = { kind: 'format', directory, url } as const;
  if (!ksPeriod(day)) return bad;
  const entries =
    typeof data === 'string'
      ? s.county === 'Douglas'
        ? douglas(data)
        : null
      : s.county === 'Butler'
        ? butler(data)
        : s.county === 'Miami'
          ? miami(data, day)
          : null;
  if (!entries?.length) return bad;
  const groups = new Map<string, Entry[]>();
  for (const row of entries) {
    const k = row.town.toLowerCase();
    const group = groups.get(k) ?? [];
    group.push(row);
    groups.set(k, group);
  }
  const rows: DirectoryRow[] = [];
  for (const group of groups.values()) {
    if (
      group
        .map((r) => r.title)
        .sort()
        .join('|') !== roles.join('|')
    )
      continue;
    const officers = group.map((e) => ksOfficer(s, e, day)).filter((r) => r !== null);
    const names = new Set(
      officers.map((r) => nameKey(r.holder?.first ?? null, r.holder?.last ?? null)),
    );
    if (names.has(null) || names.size !== officers.length) continue;
    rows.push(...officers);
  }
  const others =
    s.county === 'Douglas' && typeof data === 'string' ? douglasOthers(s, data, day) : [];
  rows.push(...others);
  if (!rows.length) return bad;
  return {
    kind: 'ok',
    directory,
    rows,
    counts: countsOf(rows, 1, 0, Math.max(0, entries.length + others.length - rows.length)),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}
export async function readKsTownships(ctx: RunContext, s: Source): Promise<DirectoryRead> {
  const { key: directory, url } = s;
  if (!ksTownships.includes(s) || !ksPeriod(ctx.today))
    return { kind: 'not_found', directory, url };
  const chunks: Uint8Array[] = [];
  const response = await ctx.fetcher.stream(
    {
      url,
      class: 'adapter',
      state: 'KS',
      maxBytes: 2_000_000,
      followRedirect: () => false,
      transientStream: true,
    },
    async (body) => {
      for await (const c of body) {
        if (!(c instanceof Uint8Array)) return 'abort';
        chunks.push(c);
      }
      return 'done';
    },
  );
  if (response.kind !== 'streamed') return readFailure(directory, failureOf(url, response));
  if (response.aborted || response.status !== 200 || response.finalUrl !== url)
    return { kind: 'fetch_error', directory, url };
  const bytes = Buffer.concat(chunks);
  try {
    const data = bytes.subarray(0, 5).equals(Buffer.from('%PDF-'))
      ? await pdfItems(bytes)
      : bytes.toString('utf8');
    return parseKsTownships(s, data, ctx.today);
  } catch {
    return { kind: 'format', directory, url };
  }
}
