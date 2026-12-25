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
type Entry = { town: string; title: string; name: string; end: string | null };
type Page = readonly PdfItem[];
const roles = ['Clerk', 'Treasurer', 'Trustee'];
// Under K.S.A. 80-104, township clerks were on the 2026 ballot and take office on the
// second Monday in January (2027-01-11, so prior terms run through 2027-01-10), while
// trustees and treasurers (elected 2024) serve through January 2029.
export function ksPeriod(day: string, title?: string): boolean {
  if (day < '2026-12-20') return false;
  if (title === 'Clerk') return day <= '2027-01-10';
  return day < '2029-01-01';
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
function miami(pages: readonly Page[]) {
  const source = ksTownships[2];
  const first = pages[0];
  if (!first) return null;
  // The heading dates belong to the office, not the individual's start of service.
  for (const { label, term } of miamiOffices) {
    const matches = first.filter((c) => c.str === label);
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
  const entries: Entry[] = [];
  for (const page of pages) {
    if (!page.some((c) => c.x === 225 && c.str === source.heading)) break;
    if (page.filter((c) => c.x === 499 && c.str === source.revision).length !== 1) return null;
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
        entries.push({
          town: h.str,
          title: field.str,
          name: words(names[0]?.str ?? ''),
          end: miamiOffices[j]?.end ?? null,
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
    if (end !== null && end < day.slice(0, 4)) continue;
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

export function ksOfficer(s: Source, { town, title, name, end }: Entry, day: string) {
  const holder = holderName(name);
  const miamiOffice = miamiOffices.find((o) => o.title === title);
  if (
    !ksPeriod(day, title) ||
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
    (s.county === 'Douglas' && end !== (title === 'Clerk' ? '2026' : '2028')) ||
    (s.county === 'Miami' && (!miamiOffice || end !== miamiOffice.end))
  )
    return null;
  const quote =
    s.county === 'Miami' && miamiOffice
      ? [s.heading, miamiOffice.label, miamiOffice.term, town, title, name, s.revision]
      : s.county === 'Butler'
        ? ['2026', s.heading, town + ' Township', title, name]
        : [s.heading, town + ' Township', name, title, 'Term Expires: ' + String(end)];
  const row = directoryRow({
    directory: s.key,
    unit: { kind: 'township', state: 'KS', name: town, county: s.county },
    holder,
    officeTitle: title,
    termEnd: end,
    asOf: s.county === 'Miami' ? s.asOf : null,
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
          ? miami(data)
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
  if (s.county === 'Douglas' && typeof data === 'string') rows.push(...douglasOthers(s, data, day));
  if (!rows.length) return bad;
  return {
    kind: 'ok',
    directory,
    rows,
    counts: countsOf(rows, 1, 0, entries.length - rows.length),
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
