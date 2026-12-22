// Maryland: the Maryland Manual On-Line, published by the Maryland State Archives. For every
// county (and Baltimore City) it states the form of government and the official site, and its
// legislative and executive branch pages list the officials "Elected by Voters" with party, seat,
// role and when their terms expire. Each municipality's page lists its elected council and mayor
// the same way, with the month of its elections; the municipal elections calendar gives the month
// for every municipality. The pages also print offices' and staff members' addresses, phones and
// emails: those lines are never read, and a row that carries one is dropped (D-084).
import { looksPersonal } from '@citizenrun/shared';
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  holderName,
  officialUrl,
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type {
  DirectoryRead,
  DirectoryRow,
  DirectorySource,
  DirectoryUnit,
  FetchedBody,
} from './types.ts';

const MANUAL = 'https://msa.maryland.gov/msa/mdmanual/';
export const MD_COUNTY_INDEX = `${MANUAL}01glance/html/county.html`;
export const MD_MUNICIPAL_INDEX = `${MANUAL}01glance/html/mun.html`;
export const MD_MUNICIPAL_ELECTIONS = `${MANUAL}01glance/html/munelect.html`;

export const MD_MANUAL: DirectorySource = {
  key: 'md-manual',
  state: 'MD',
  name: 'Maryland Manual On-Line: counties and municipalities',
  publisher: 'Maryland State Archives',
  url: MD_COUNTY_INDEX,
  hosts: ['msa.maryland.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: `${MANUAL}html/mmtoc.html`,
    sentence:
      'This web site is presented for reference purposes under the doctrine of fair use. When this material is used, in whole or in part, proper citation and credit must be attributed to the Maryland State Archives.',
    readOn: '2026-12-14',
  },
  fields: [
    'officeTitle',
    'bodyName',
    'seat',
    'holder',
    'role',
    'party',
    'termEnd',
    'termYears',
    'selection',
    'electionMonth',
    'formOfGovernment',
    'meetingSchedule',
    'unitSite',
    'officePage',
  ],
  notes:
    'Credit to the Maryland State Archives is required wherever the material is shown. County pages, their legislative and executive branch pages, every municipal page and the municipal elections calendar.',
};

const PAGE_MAX_BYTES = 3_000_000;

/** The Manual's pages are Windows-1252, as their server sends them. */
export function decodeManual(bytes: Uint8Array): string {
  return new TextDecoder('windows-1252').decode(bytes);
}

const MONTHS: Readonly<Record<string, number>> = {
  jan: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  may: 5,
  jun: 6,
  jul: 7,
  aug: 8,
  sep: 9,
  sept: 9,
  oct: 10,
  nov: 11,
  dec: 12,
};

function monthOf(written: string): number | null {
  return (
    MONTHS[written.toLowerCase().replace(/\.$/u, '').slice(0, 4)] ??
    MONTHS[written.toLowerCase().slice(0, 3)] ??
    null
  );
}

function linksMatching(html: string, base: string, pattern: RegExp): string[] {
  const $ = load(html);
  const found: string[] = [];
  $('a[href]').each((_, element) => {
    let url: URL;
    try {
      url = new URL(($(element).attr('href') ?? '').trim(), base);
    } catch {
      return;
    }
    url.protocol = 'https:';
    url.hash = '';
    if (url.hostname !== 'msa.maryland.gov' || !pattern.test(url.pathname)) return;
    if (!found.includes(url.toString())) found.push(url.toString());
  });
  return found;
}

/** The county pages the county index links (`36loc/<x>/html/<x>.html`). */
export function findCountyPages(html: string, base: string = MD_COUNTY_INDEX): string[] {
  return linksMatching(html, base, /^\/msa\/mdmanual\/36loc\/([a-z]+)\/html\/\1\.html$/u);
}

/** The municipal pages the municipal index links (`37mun/<name>/html/<letter>.html`). */
export function findMunicipalPages(html: string, base: string = MD_MUNICIPAL_INDEX): string[] {
  return linksMatching(html, base, /^\/msa\/mdmanual\/37mun\/[a-z0-9]+\/html\/[a-z]\.html$/u);
}

/** The month of each municipality's elections, by its page, from the elections calendar. */
export function municipalElectionMonths(
  html: string,
  base: string = MD_MUNICIPAL_ELECTIONS,
): Map<string, number> {
  const $ = load(html);
  const months = new Map<string, number>();
  let month: number | null = null;
  $('h4, a[href]').each((_, element) => {
    if (element.tagName === 'h4') {
      month = monthOf(words($(element).text()));
      return;
    }
    if (month === null) return;
    const [url] = linksMatching(
      $.html(element),
      base,
      /^\/msa\/mdmanual\/37mun\/[a-z0-9]+\/html\/[a-z]\.html$/u,
    );
    if (url !== undefined && !months.has(url)) months.set(url, month);
  });
  return months;
}

/** A county page's form of government, official site and branch pages. */
export function readCountyPage(
  html: string,
  base: string,
): {
  unit: DirectoryUnit | null;
  formOfGovernment: string | null;
  unitSite: string | null;
  branches: string[];
  quote: string;
} {
  const $ = load(html);
  const titled = unitOfTitle(words($('title').text()));
  // Baltimore is listed with the counties: it is a city independent of any county.
  const unit = titled?.kind === 'municipality' ? { ...titled, kind: 'city' as const } : titled;
  const text = $('body').text();
  const form = /Form of Government:\s*([^\n]+?)(?:\s+since\s+\d{4})?\s*(?:\n|$)/u.exec(text);
  const formOfGovernment = form?.[1] === undefined ? null : words(form[1]);
  let unitSite: string | null = null;
  const siteLine = /(?:^|\n)\s*(?:County|City) Government:\s*(\S+)/u.exec(text);
  if (siteLine?.[1] !== undefined) unitSite = officialUrl(siteLine[1]);
  const branches: string[] = [];
  $('a[href]').each((_, element) => {
    const label = words($(element).text());
    if (label !== 'Legislative Branch' && label !== 'Executive Branch') return;
    try {
      const url = new URL(($(element).attr('href') ?? '').trim(), base);
      url.protocol = 'https:';
      if (url.hostname === 'msa.maryland.gov' && !branches.includes(url.toString()))
        branches.push(url.toString());
    } catch {
      // a link that is not a URL is not a branch page
    }
  });
  // The quote is the page's own words: the form-of-government line and the site line.
  const quote = [form?.[0], unitSite === null ? undefined : siteLine?.[0]]
    .filter((line): line is string => line !== undefined)
    .map((line) => words(line))
    .join(' / ');
  return { unit, formOfGovernment, unitSite, branches, quote };
}

/** `Allegany County, Maryland - …`, `Aberdeen, Harford County, Maryland`, `Baltimore City, …`. */
export function unitOfTitle(title: string): DirectoryUnit | null {
  const county = /^([^,]+?) County, Maryland\b/u.exec(title);
  if (county?.[1] !== undefined)
    return { state: 'MD', name: county[1], kind: 'county', county: null };
  const municipality = /^([^,]+), ([^,]+?) Count(?:y|ies), Maryland\b/u.exec(title);
  if (municipality?.[1] !== undefined) {
    return {
      state: 'MD',
      name: municipality[1],
      kind: 'municipality',
      county: municipality[2] ?? null,
    };
  }
  // A municipality that is a county seat, or Baltimore, is titled without its county.
  const alone = /^([^,]+?)(?: City)?, Maryland\b/u.exec(title);
  if (alone?.[1] !== undefined)
    return { state: 'MD', name: alone[1], kind: 'municipality', county: null };
  return null;
}

/** One line of a page: its text, the text of its italic parts and its links. */
type Segment = {
  readonly text: string;
  readonly italics: readonly string[];
  readonly links: readonly string[];
};

const BREAK =
  /<br\s*\/?>|<\/?p\b[^>]*>|<hr\b[^>]*>|<\/?ul\b[^>]*>|<\/?li\b[^>]*>|<\/?dd\b[^>]*>|<\/?h[1-6]\b[^>]*>|\n\s*\n/iu;

function segmentsOf(html: string, base: string): Segment[] {
  const $ = load(html);
  const body = $('body').html() ?? html;
  return body.split(BREAK).map((fragment) => {
    const $f = load(fragment, null, false);
    const links: string[] = [];
    $f('a[href]').each((_, element) => {
      const href = ($f(element).attr('href') ?? '').trim();
      if (/^mailto:/iu.test(href)) return;
      try {
        links.push(new URL(href, base).toString());
      } catch {
        // not a link
      }
    });
    return {
      text: words($f.root().text()),
      italics: $f('i')
        .map((_, element) => words($f(element).text()))
        .get()
        .filter((s) => s !== ''),
      links,
    };
  });
}

const ELECTED = /^Elected by Voters to (\d+)-year (terms?)(?: \(([A-Za-z]+)\.?\))?:/u;
const OTHER_BLOCK = /^(?:Elected|Appointed|Ex officio|Selected|Chosen)\b/u;
const HEADING = /^[A-Z][A-Z0-9 ,.&'’()/-]{3,}$/u;
const isHeading = (text: string): boolean => HEADING.test(text) && /[A-Z]{3}/u.test(text);
const SEAT =
  /^(?:Dist\.?\s|District\b|Ward\b|At[- ][Ll]arge\b|Seat\b|Precinct\b|Subdistrict\b|Zone\b|Division\b|[A-Z][a-z]+ District\b)/u;
const HONORIFIC =
  /,\s*(?:Esq|Ph\.?\s?D|M\.?D|Ed\.?\s?D|D\.?Min|D\.?C|D\.?D\.?S|D\.?V\.?M|R\.?N|J\.?D|C\.?P\.?A|P\.?E|D\.?O|M\.?P\.?A|M\.?B\.?A)\.?(?=,|\s|$)/giu;

/** The parts of an italic note split at its top-level commas. */
function partsOf(note: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let current = '';
  for (const ch of note) {
    if (ch === '(') depth += 1;
    if (ch === ')') depth = Math.max(0, depth - 1);
    if (ch === ',' && depth === 0) {
      parts.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  parts.push(current);
  return parts.map((part) => words(part)).filter((part) => part !== '');
}

type Member = {
  readonly name: string;
  readonly party: string | null;
  readonly seat: string | null;
  readonly role: string | null;
  /** The role is one the body gives a member (`President (chosen by Board…)`). */
  readonly chosenByBody: boolean;
  readonly year: string | null;
};

/** `Name (R), <i>President (chosen by Board…), Dist. 2,</i> 2027`, or null for a line naming no one. */
function memberOf(segment: Segment): Member | null {
  let plain = segment.text.replace(/\*+/gu, '');
  for (const italic of segment.italics) plain = plain.replace(italic, ' ');
  plain = words(plain);
  const yearMatch = /,?\s*((?:19|20)\d\d)\s*\.?$/u.exec(plain);
  const year = yearMatch?.[1] ?? null;
  if (yearMatch !== null) plain = plain.slice(0, yearMatch.index);
  const partyMatch = /\(([A-Z])\)/u.exec(plain);
  const party = partyMatch?.[1] ?? null;
  const name = words(
    (partyMatch === null ? plain : plain.slice(0, partyMatch.index))
      .replace(HONORIFIC, '')
      .replace(/^(?:(?:The\s+)?Hon(?:orable)?\.?|Dr\.?|Rev\.?)\s+/iu, '')
      .replace(/[,\s]+$/u, ''),
  );
  const parts = segment.italics.flatMap(partsOf);
  const seat = parts.find((part) => SEAT.test(part)) ?? null;
  const roleNote = parts.find((part) => !SEAT.test(part));
  const role = roleNote === undefined ? null : words(roleNote.replace(/\s*\(.*$/u, '')) || null;
  if (party === null && year === null && parts.length === 0) return null;
  const chosenByBody = roleNote !== undefined && /\(chosen by\b/u.test(roleNote);
  return { name, party, seat, role, chosenByBody, year };
}

type PageContext = {
  readonly unit: DirectoryUnit;
  readonly sourceUrl: string;
  readonly readOn: string;
  readonly electionMonth: number | null;
  /** Municipal pages: the first site after the council is the municipality's own. */
  readonly municipal: boolean;
};

/** The rows of every "Elected by Voters" list on a page, and the lines it could not read. */
export function readElectedLists(
  html: string,
  page: PageContext,
): { rows: DirectoryRow[]; unread: string[] } {
  const segments = segmentsOf(html, page.sourceUrl);
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  let heading: string | null = null;
  for (let i = 0; i < segments.length; i += 1) {
    const segment = segments[i];
    if (segment === undefined) continue;
    if (isHeading(segment.text)) heading = segment.text;
    const elected = ELECTED.exec(segment.text);
    if (elected === null) continue;
    const termYears = Number(elected[1]);
    const single = elected[2] === 'term';
    const month =
      elected[3] === undefined ? page.electionMonth : (monthOf(elected[3]) ?? page.electionMonth);
    // A list may begin on the same line as its heading ("…terms:</i> Name, 2027").
    const rest = words(segment.text.slice(elected[0].length));
    const memberSegments: Segment[] = [];
    if (rest !== '')
      memberSegments.push({ ...segment, text: rest, italics: segment.italics.slice(1) });
    let j = i + 1;
    for (; j < segments.length; j += 1) {
      const next = segments[j];
      if (next === undefined || next.text === '') break;
      if (single && memberSegments.length > 0) break;
      if (/^(?:Terms? expires?\b|Meetings:|\*)/u.test(next.text) || OTHER_BLOCK.test(next.text))
        break;
      if (isHeading(next.text)) break;
      memberSegments.push(next);
    }
    let termEnd: string | null = null;
    let meetingSchedule: string | null = null;
    let site: string | null = null;
    // What follows a list belongs to it until the next list or heading: its term's end and its
    // meetings come before any staff or office contact lines; a single official's own office
    // lines (address, phone, site) run to the end of the paragraph; a municipality's first site
    // after its council is the municipality's own.
    let staffSeen = false;
    for (let k = j; k < segments.length; k += 1) {
      const after = segments[k];
      if (after === undefined) continue;
      if (ELECTED.test(after.text) || OTHER_BLOCK.test(after.text) || isHeading(after.text)) break;
      if (single && after.text === '') break;
      if (looksPersonal(after.text)) staffSeen = true;
      const expires = /^Terms? expires? (?:([A-Z][a-z]{2,8})\.? )?((?:19|20)\d\d)\b/u.exec(
        after.text,
      );
      if (expires?.[2] !== undefined && termEnd === null && !staffSeen) {
        const m = expires[1] === undefined ? null : monthOf(expires[1]);
        termEnd = m === null ? expires[2] : `${expires[2]}-${String(m).padStart(2, '0')}`;
      }
      const meets = /^Meetings:\s*(.+)$/u.exec(after.text);
      if (meets?.[1] !== undefined && meetingSchedule === null && !staffSeen)
        meetingSchedule = words(meets[1]);
      if (/^web:/u.test(after.text) && site === null && (single || page.municipal)) {
        site = officialUrl(after.links[0] ?? '');
      }
    }
    for (const memberSegment of memberSegments) {
      for (const piece of splitPeople(memberSegment)) {
        if (/^(?:one |two )?vacanc(?:y|ies)\b/iu.test(piece.text)) continue;
        const member = memberOf(piece);
        const holder = member === null ? null : holderName(member.name);
        if (member === null || holder === null) {
          unread.push(piece.text);
          continue;
        }
        const isMayor = member.role === 'Mayor';
        // A single official is the office the note names (`County Executive`), unless the note
        // is a role the body gives one of its members (`President (chosen by Board…)`).
        const ownOffice = (single && !member.chosenByBody) || isMayor;
        const officeTitle = ownOffice ? (member.role ?? heading) : heading;
        rows.push(
          directoryRow({
            directory: MD_MANUAL.key,
            unit: page.unit,
            officeTitle,
            bodyName: ownOffice && !isMayor ? null : heading,
            seat: member.seat,
            holder,
            role: ownOffice ? null : member.role,
            party: member.party,
            termEnd: member.year ?? termEnd,
            termYears,
            selection: 'elected',
            electionMonth: month,
            meetingSchedule: single ? null : meetingSchedule,
            unitSite: page.municipal && !single ? site : null,
            officePage: single ? site : null,
            sourceUrl: page.sourceUrl,
            quote: piece.text,
            readOn: page.readOn,
          }),
        );
      }
    }
    i = j - 1;
  }
  return { rows, unread: withoutContact(unread) };
}

/** A line naming several people, `A (U), 2026; B (D), 2027`, as one segment each. */
function splitPeople(segment: Segment): Segment[] {
  if (!segment.text.includes(';')) return [segment];
  return segment.text.split(';').map((text) => ({
    text: words(text),
    italics: segment.italics.filter((italic) => text.includes(italic)),
    links: [],
  }));
}

type Fetched = Extract<FetchedBody, { kind: 'ok' }>;

/** Reads the county and municipal indexes, then every county, branch and municipal page. */
export async function readMarylandManual(ctx: RunContext): Promise<DirectoryRead> {
  const key = MD_MANUAL.key;
  const get = (url: string): Promise<FetchedBody> =>
    fetchBody(ctx, url, { class: 'adapter', maxBytes: PAGE_MAX_BYTES, state: 'MD' });
  const countyIndex = await get(MD_COUNTY_INDEX);
  if (countyIndex.kind !== 'ok') return readFailure(key, countyIndex);
  const countyPages = findCountyPages(decodeManual(countyIndex.bytes), countyIndex.finalUrl);
  if (countyPages.length === 0)
    return { kind: 'not_found', directory: key, url: countyIndex.finalUrl };
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  let documents = 1;
  const page = async (url: string): Promise<Fetched | null | 'deferred'> => {
    const got = await get(url);
    if (got.kind === 'ok') {
      documents += 1;
      return got;
    }
    if (got.kind === 'deferred') return 'deferred';
    (got.kind === 'refused' ? refused : failed).push(url);
    return null;
  };
  for (const url of countyPages) {
    const county = await page(url);
    if (county === 'deferred') return { kind: 'deferred', directory: key };
    if (county === null) continue;
    const read = readCountyPage(decodeManual(county.bytes), county.finalUrl);
    if (read.unit === null) {
      unread.push(`no county named on ${county.finalUrl}`);
      continue;
    }
    if (read.formOfGovernment !== null || read.unitSite !== null) {
      rows.push(
        directoryRow({
          directory: key,
          unit: read.unit,
          formOfGovernment: read.formOfGovernment,
          unitSite: read.unitSite,
          sourceUrl: county.finalUrl,
          quote: read.quote,
          readOn: ctx.today,
        }),
      );
    }
    for (const branchUrl of read.branches) {
      const branch = await page(branchUrl);
      if (branch === 'deferred') return { kind: 'deferred', directory: key };
      if (branch === null) continue;
      const lists = readElectedLists(decodeManual(branch.bytes), {
        unit: read.unit,
        sourceUrl: branch.finalUrl,
        readOn: ctx.today,
        electionMonth: null,
        municipal: false,
      });
      rows.push(...lists.rows);
      unread.push(...lists.unread);
    }
  }
  const munIndex = await page(MD_MUNICIPAL_INDEX);
  if (munIndex === 'deferred') return { kind: 'deferred', directory: key };
  const calendar = await page(MD_MUNICIPAL_ELECTIONS);
  if (calendar === 'deferred') return { kind: 'deferred', directory: key };
  const months =
    calendar === null
      ? new Map<string, number>()
      : municipalElectionMonths(decodeManual(calendar.bytes), calendar.finalUrl);
  const municipalPages =
    munIndex === null ? [] : findMunicipalPages(decodeManual(munIndex.bytes), munIndex.finalUrl);
  for (const url of municipalPages) {
    const municipality = await page(url);
    if (municipality === 'deferred') return { kind: 'deferred', directory: key };
    if (municipality === null) continue;
    const html = decodeManual(municipality.bytes);
    const unit = unitOfTitle(words(load(html)('title').text()));
    if (unit === null) {
      unread.push(`no municipality named on ${municipality.finalUrl}`);
      continue;
    }
    const lists = readElectedLists(html, {
      unit,
      sourceUrl: municipality.finalUrl,
      readOn: ctx.today,
      electionMonth: months.get(url) ?? null,
      municipal: true,
    });
    rows.push(...lists.rows);
    unread.push(...lists.unread);
  }
  const clean = cleanRows(rows);
  const kept = withoutContact(unread);
  return {
    kind: 'ok',
    directory: key,
    rows: clean.rows,
    counts: countsOf(clean.rows, documents, clean.droppedContact, kept.length),
    refused,
    failed,
    unreadLines: kept,
  };
}
