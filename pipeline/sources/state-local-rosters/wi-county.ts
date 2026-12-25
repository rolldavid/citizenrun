// The Blue Book lists serving county officers as of April 2025. Use it only
// to confirm names from current association rosters within the same cycle.
import { createHash } from 'node:crypto';
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  holderName,
  readFailure,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';
import { pdfItems } from './va.ts';
import type { PdfItem } from './va.ts';

const members = 'https://www.wiconstitutionalofficers.org/all-counties/';
const treasurers = 'https://wicountytreasurers.com/index.php/meet-the-treasurers/';
const blueBook =
  'https://legis.wisconsin.gov/lrb/media/ew3pg5v4/2025210-officials-and-employees.pdf';
const edition = '447aa6cb9e90a26e333de631002d95d99d85d0a505a9f1eb7d6a063f7f6df583';
export const WI_COUNTY_OFFICERS: DirectorySource = {
  key: 'wi-county-constitutional-officers',
  state: 'WI',
  publisher: 'Wisconsin County Constitutional Officers Association',
  name: 'Member contacts',
  url: members,
  hosts: [members, treasurers, blueBook].map((u) => new URL(u).hostname),
  form: 'html',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: members, sentence: null, readOn: '2026-12-21' },
  fields: ['officeTitle', 'holder', 'party'],
  notes:
    'Only complete names with exact county and position, checked against Blue Book 2025–2026. Treasurers must also match the Current Treasurers directory. No contacts or inferred election status.',
};
const directory = WI_COUNTY_OFFICERS.key;
const titles = ['County Clerk', 'Treasurer', 'Register of Deeds'] as const;
type Title = (typeof titles)[number];
// Wis. Stat. 59.20(2)(a). These three offices are on the 2024–2028
// election cycle. Review again for the next biennial Blue Book.
export function wiCountyPeriod(day: string): boolean {
  return day >= '2026-12-21' && day < '2027-07-01';
}
const slug = (county: string) =>
  'https://www.wiconstitutionalofficers.org/' +
  county.toLowerCase().replaceAll('.', '').replaceAll(' ', '-') +
  '/';
export function wiCountyOfficeType(title: string | null) {
  if (title === null) return null;
  switch (title) {
    case 'County Clerk':
      return 'county-clerk';
    case 'Treasurer':
      return 'county-treasurer';
    case 'Register of Deeds':
      return 'county-row-other';
    default:
      return null;
  }
}
export function wiCountyTitle(county: string, title: string): string | null {
  if (!/^[A-Z][A-Za-z. ]{1,30} County$/.test(county) || !wiCountyOfficeType(title)) return null;
  // Unresolved disagreements with incumbent evidence.
  if (title === 'County Clerk' && ['Marinette County', 'Waupaca County'].includes(county))
    return null;
  return county + ' ' + (title === 'County Clerk' ? 'Clerk' : title);
}
export function wiCountyScope(
  row: {
    directory: string;
    unit_name: string;
    unit_kind: string | null;
    office_title: string | null;
    source_url: string;
    seat: string | null;
    read_on: string;
  },
  today: string,
): boolean {
  const age = Date.parse(today) - Date.parse(row.read_on);
  return (
    row.directory === directory &&
    row.source_url === members &&
    row.unit_kind === 'county' &&
    row.seat === null &&
    !!row.office_title &&
    wiCountyTitle(row.unit_name, row.office_title) !== null &&
    wiCountyPeriod(today) &&
    wiCountyPeriod(row.read_on) &&
    age >= 0 &&
    age <= 7 * 86400000
  );
}

// One-based PDF pages, county x, row band and office column. Only this
// reviewed edition uses these coordinates. Keep the printed party code (R, D, I); skip A (appointed).
const tables: readonly [number, number, number, number, number, number, Title][] = [
  [17, 45, 40, 190, 177, 264, 'County Clerk'],
  [18, 54, 40, 540, 186, 273, 'County Clerk'],
  [19, 45, 40, 520, 275, 370, 'Treasurer'],
  [20, 54, 280, 520, 284, 378, 'Treasurer'],
  [20, 54, 40, 239, 200, 293, 'Register of Deeds'],
  [21, 46, 40, 530, 191, 284, 'Register of Deeds'],
];
type BlueBookEntry = { readonly name: string; readonly party: 'R' | 'D' | 'I' | null };
function stateOfficials(pages: readonly (readonly PdfItem[])[], counties: ReadonlySet<string>) {
  const names = new Map<string, BlueBookEntry>();
  for (const [p, x, lo, hi, left, right, title] of tables) {
    const page = pages[p - 1] ?? [];
    for (const item of page) {
      if (Math.abs(item.x - x) >= 2 || item.y < lo || item.y > hi || !counties.has(item.str))
        continue;
      const cell = page
        .filter((c) => Math.abs(c.y - item.y) < 2 && c.x >= left - 1 && c.x < right - 1)
        .sort((a, b) => a.x - b.x)
        .map((c) => c.str)
        .join(' ');
      const key = item.str + '|' + title;
      if (names.has(key)) return null;
      const match = / \(([RID])\)$/u.exec(cell);
      names.set(
        key,
        match?.[1]
          ? { name: cell.slice(0, -4), party: match[1] as 'R' | 'D' | 'I' }
          : { name: '', party: null },
      );
    }
  }
  return names;
}
const normalize = (s: string) =>
  words(s)
    .toLowerCase()
    .replace(/,?\s+(jr|sr|ii|iii|iv|v)\.?$/iu, ' $1')
    .replace(/\.(?= |$)/g, '');
function treasury(html: string) {
  const $ = load(html);
  if (
    words($('h1').text()) !== 'Meet the Treasurers' ||
    !$('a')
      .toArray()
      .some((a) => words($(a).text()) === 'Current Treasurers')
  )
    return null;
  const names = new Map<string, string>();
  for (const el of $('.gdlr-core-personnel-list-content-wrap').toArray()) {
    const place = $(el).children('h3.gdlr-core-personnel-list-title');
    const person = $(el).children('.gdlr-core-personnel-list-position');
    const county = words(place.text());
    if (place.length !== 1 || person.length !== 1 || !county || names.has(county)) return null;
    names.set(county, words(person.text()));
  }
  return names.size === 72 ? names : null;
}

export function parseWiCountyMembers(
  html: string,
  extra: string,
  pages: readonly (readonly PdfItem[])[],
  day: string,
): DirectoryRead {
  const invalid = { kind: 'format', directory, url: members } as const;
  if (!wiCountyPeriod(day)) return invalid;
  const $ = load(html);
  const treasuryNames = treasury(extra);
  if (!treasuryNames || words($('h1').text()) !== 'Member Contacts') return invalid;
  const cards = new Map<string, string>();
  for (const node of $('article.post').toArray()) {
    const heading = $(node).children('h2').children('a');
    const unit = words(heading.text());
    const county = unit.replace(/ County$/, '');
    const paragraph = $(node).find('.post-content p');
    if (
      heading.length !== 1 ||
      heading.attr('href') !== slug(unit) ||
      !unit.endsWith(' County') ||
      cards.has(county) ||
      paragraph.length !== 1
    )
      return invalid;
    // Mask inline contact links before examining the text. Never complete a
    // truncated excerpt with a name from the book or an adjacent role.
    paragraph.find('a').replaceWith('|');
    cards.set(county, words(paragraph.text()));
  }
  if (cards.size !== 72) return invalid;
  const names = stateOfficials(pages, new Set(cards.keys()));
  if (!names) return invalid;
  const all: DirectoryRow[] = [];
  for (const [county, text] of cards) {
    const unit = county + ' County';
    if (
      /\b(?:deputy|elect|interim|acting|appointed|retired|former|vacant|assistant|vacancy|pending)\b/i.test(
        text,
      )
    )
      continue;
    for (const role of titles) {
      const entry = names.get(county + '|' + role);
      const printed = entry?.name ?? '';
      if (!printed || !wiCountyTitle(unit, role)) continue;
      const segments = text.split(role + ' ');
      const part = segments[1];
      if (
        segments.length !== 2 ||
        !part ||
        !segments[0]?.endsWith(role === 'County Clerk' ? ' Contacts' : '| ')
      )
        continue;
      const name =
        /^([A-Za-z.'’ -]+?(?:, (?:Jr\.?|Sr\.?|II|III|IV|V))?)\s*(?=\||\(?\d{3}[-.) ])/i.exec(
          part,
        )?.[1];
      if (!name || !text.includes(role + ' ' + name) || normalize(name) !== normalize(printed))
        continue;
      if (role === 'Treasurer' && normalize(treasuryNames.get(county) ?? '') !== normalize(name))
        continue;
      const holder = holderName(name);
      if (
        !holder ||
        holder.full !== name ||
        /\b(acting|interim|appointed|former|deputy|vacant|unknown|office|clerk|county|treasurer|register)\b/i.test(
          name,
        )
      )
        continue;
      all.push(
        directoryRow({
          directory,
          unit: { state: 'WI', kind: 'county', name: unit, county: null },
          officeTitle: role,
          holder,
          party: entry?.party ?? null,
          readOn: day,
          sourceUrl: members,
          quote: unit + ' … ' + role + ' ' + name + (entry?.party ? ' (' + entry.party + ')' : ''),
        }),
      );
    }
  }
  const { rows, droppedContact } = cleanRows(all);
  if (!titles.every((t) => rows.some((r) => r.officeTitle === t))) return invalid;
  return {
    kind: 'ok',
    directory,
    rows,
    counts: countsOf(rows, 3, droppedContact, cards.size * titles.length - all.length),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

async function stream(ctx: RunContext, url: string) {
  const chunks: Uint8Array[] = [];
  const r = await ctx.fetcher.stream(
    {
      url,
      state: 'WI',
      class: 'adapter',
      maxBytes: 1_000_000,
      transientStream: true,
      followRedirect: () => false,
    },
    async (body, meta) => {
      if (
        meta.contentType?.split(';')[0]?.trim().toLowerCase() !==
        (url === blueBook ? 'application/pdf' : 'text/html')
      )
        return 'abort';
      for await (const c of body) {
        if (!(c instanceof Uint8Array)) return 'abort';
        chunks.push(c);
      }
      return 'done';
    },
  );
  if (r.kind !== 'streamed') return readFailure(directory, failureOf(url, r));
  if (r.finalUrl !== url || r.status !== 200 || r.aborted)
    return { kind: 'format', directory, url } as const;
  return Buffer.concat(chunks);
}

export async function readWisconsinCountyOfficers(ctx: RunContext): Promise<DirectoryRead> {
  if (!wiCountyPeriod(ctx.today)) return { kind: 'not_found', directory, url: members };
  const pdf = await stream(ctx, blueBook);
  if (!Buffer.isBuffer(pdf)) return pdf;
  if (createHash('sha256').update(pdf).digest('hex') !== edition)
    return { kind: 'format', directory, url: blueBook };
  const html = await stream(ctx, members);
  if (!Buffer.isBuffer(html)) return html;
  const secondary = await stream(ctx, treasurers);
  if (!Buffer.isBuffer(secondary)) return secondary;
  return parseWiCountyMembers(
    html.toString('utf8'),
    secondary.toString('utf8'),
    await pdfItems(pdf),
    ctx.today,
  );
}
