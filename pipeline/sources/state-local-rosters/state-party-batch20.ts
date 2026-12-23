// Official sitting state and county party leadership and central-committee rosters:
// 1. Nevada State Democratic Party — State Central Committee Membership Roster (nvdems.com PDF)
// 2. Nevada Republican Party — County Central Committee Chairs (nevadagop.org HTML)
// 3. Democratic Party of Virginia — State Steering Committee (vademocrats.org HTML)
// 4. Delaware Democratic Party — State Executive Committee Leadership (deldems.org HTML)
// 5. San Mateo County Democratic Party (CA) — Elected Central Committee Members (smcdems.org HTML)
// 6. Democratic Party of Georgia — State Party Officers (georgiademocrat.org HTML)
// Drops all email links, phone numbers, mailing addresses, and vacant seats at parse time.
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import { cleanPartyHolder, partyPersonId, validIsoDay } from './clarity-party-shared.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  readFailure,
  rowCarriesContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';
import { pdfItems } from './va.ts';
import type { PdfItem, PdfItemsReader } from './va.ts';

export const SOURCE_IDS = [
  'nv-democratic-state-central-committee',
  'nv-republican-county-chairs',
  'va-democratic-steering-committee',
  'de-democratic-state-executive-committee',
  'ga-democratic-officers',
] as const;

const SEP = ' … ';
const MAX_HTML_BYTES = 4_000_000;
const MAX_PDF_BYTES = 8_000_000;

const NV_DEM_SCC_PAGE = 'https://nvdems.com/party/state-central-committee/';
const NV_REP_COUNTIES_URL = 'https://nevadagop.org/about-us/nevada-republican-county-parties/';
const VA_DEM_STEERING_URL = 'https://vademocrats.org/your-party/state-steering-committee/';
const DE_DEM_LEADERSHIP_URL = 'https://www.deldems.org/about/state-party-leadership';
const GA_DEM_OFFICERS_URL = 'https://georgiademocrat.org/officers/';

const PARTY_FIELDS = [
  'officeTitle',
  'bodyName',
  'seat',
  'holder',
  'role',
  'party',
  'selection',
  'termStart',
  'termEnd',
  'asOf',
  'bodyPage',
] as const;

export const NV_DEMOCRATIC_STATE_CENTRAL_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'NV',
  name: 'Nevada State Democratic Party — State Central Committee Membership Roster',
  publisher: 'Nevada State Democratic Party',
  url: NV_DEM_SCC_PAGE,
  hosts: ['nvdems.com'],
  form: 'pdf',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-23' },
  fields: [...PARTY_FIELDS],
  notes:
    'Official Nevada State Democratic Party front-facing State Central Committee membership roster PDF linked from nvdems.com/party/state-central-committee/. Reads only section heading, member name, and committee role; omits vacant rows and carries zero personal contact fields.',
};

export const NV_REPUBLICAN_COUNTY_CHAIRS: DirectorySource = {
  key: SOURCE_IDS[1],
  state: 'NV',
  name: 'Nevada Republican Party — County Central Committee Chairs',
  publisher: 'Nevada Republican Party',
  url: NV_REP_COUNTIES_URL,
  hosts: ['nevadagop.org'],
  form: 'html',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-23' },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'role', 'party', 'selection'],
  notes:
    'Official Nevada Republican Party directory of sitting county Republican central committee chairs. Reads only county committee heading and Chair name; drops mailing addresses, phone numbers, and emails at parse time.',
};

export const VA_DEMOCRATIC_STEERING_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[2],
  state: 'VA',
  name: 'Democratic Party of Virginia — State Steering Committee',
  publisher: 'Democratic Party of Virginia',
  url: VA_DEM_STEERING_URL,
  hosts: ['vademocrats.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://vademocrats.org/dpva-terms-of-service/',
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'role', 'party', 'selection'],
  notes:
    'Official Democratic Party of Virginia State Steering Committee roster (officers, DNC members, congressional district chairs, and caucus leaders). Strips honorifics and removes all email protection anchors at parse time; DPVA terms page covers SMS alerts only.',
};

export const DE_DEMOCRATIC_STATE_EXECUTIVE_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[3],
  state: 'DE',
  name: 'Delaware Democratic Party — State Executive Committee',
  publisher: 'Delaware Democratic Party',
  url: DE_DEM_LEADERSHIP_URL,
  hosts: ['www.deldems.org'],
  form: 'html',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-23' },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'role', 'party', 'selection'],
  notes:
    'Official Delaware Democratic Party State Executive Committee roster (statewide officers and subdivision chairs, treasurers, and at-large members). Reads only position/subdivision labels and member names; drops all mailto links at parse time.',
};

export const GA_DEMOCRATIC_OFFICERS: DirectorySource = {
  key: SOURCE_IDS[4],
  state: 'GA',
  name: 'Democratic Party of Georgia — State Party Officers',
  publisher: 'Democratic Party of Georgia',
  url: GA_DEM_OFFICERS_URL,
  hosts: ['georgiademocrat.org'],
  form: 'html',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-23' },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'role', 'party', 'selection'],
  notes:
    'Official Democratic Party of Georgia sitting state party officers roster. Reads only officer name and title headings; zero personal contact fields.',
};

export const STATE_PARTY_BATCH20_SOURCES: readonly DirectorySource[] = [
  NV_DEMOCRATIC_STATE_CENTRAL_COMMITTEE,
  NV_REPUBLICAN_COUNTY_CHAIRS,
  VA_DEMOCRATIC_STEERING_COMMITTEE,
  DE_DEMOCRATIC_STATE_EXECUTIVE_COMMITTEE,
  GA_DEMOCRATIC_OFFICERS,
] as const;

const MONTHS: Readonly<Record<string, string>> = {
  january: '01',
  february: '02',
  march: '03',
  april: '04',
  may: '05',
  june: '06',
  july: '07',
  august: '08',
  september: '09',
  october: '10',
  november: '11',
  december: '12',
};

function parseMonthDayYear(raw: string): string | null {
  const m = /\b([A-Za-z]+)\s+(\d{1,2}),\s*(20\d{2})\b/u.exec(raw);
  if (!m?.[1] || !m[2] || !m[3]) return null;
  const month = MONTHS[m[1].toLowerCase()];
  if (!month) return null;
  const iso = `${m[3]}-${month}-${m[2].padStart(2, '0')}`;
  return validIsoDay(iso) ? iso : null;
}

function finalizeRows(
  directory: string,
  url: string,
  candidates: readonly DirectoryRow[],
  unreadLines: readonly string[] = [],
  documents: number = 1,
): DirectoryRead {
  const { rows, droppedContact } = cleanRows(candidates);
  const sorted = [...rows].sort((a, b) => {
    const ka = `${a.unit.name}|${a.officeTitle ?? ''}|${a.seat ?? ''}|${a.role ?? ''}|${a.holder?.full ?? ''}`;
    const kb = `${b.unit.name}|${b.officeTitle ?? ''}|${b.seat ?? ''}|${b.role ?? ''}|${b.holder?.full ?? ''}`;
    return ka < kb ? -1 : ka > kb ? 1 : 0;
  });
  if (sorted.length === 0) return { kind: 'format', directory, url };
  return {
    kind: 'ok',
    directory,
    rows: sorted,
    counts: countsOf(sorted, documents, droppedContact, unreadLines.length),
    refused: [],
    failed: [],
    unreadLines,
  };
}

// --- 1. Nevada State Democratic Party — State Central Committee (PDF) ---

export function nvDemSccPdfUrl(html: string): string | null {
  const $ = load(html);
  for (const a of $('a[href]').toArray()) {
    const href = $(a).attr('href') ?? '';
    if (/\.pdf(?:\?|$)/iu.test(href) && /scc[_-]?roster/iu.test(href)) {
      try {
        const u = new URL(href, NV_DEM_SCC_PAGE);
        if (u.protocol === 'https:' && u.hostname === 'nvdems.com') return u.toString();
      } catch {
        continue;
      }
    }
  }
  return null;
}

export function parseNvDemSccPdf(
  pages: readonly (readonly PdfItem[])[],
  pdfUrl: string,
  day: string,
): DirectoryRead {
  const key = SOURCE_IDS[0];
  const invalid = { kind: 'format', directory: key, url: NV_DEM_SCC_PAGE } as const;
  if (!validIsoDay(day)) return invalid;

  let asOf: string | null = null;
  let section = '';
  let termStart: string | null = null;
  let termEnd: string | null = null;
  let selection: 'elected' | 'appointed' = 'elected';
  const seen = new Set<string>();
  const rows: DirectoryRow[] = [];

  for (const page of pages) {
    const lineGroups: { y: number; items: PdfItem[] }[] = [];
    for (const item of page) {
      let grp = lineGroups.find((g) => Math.abs(g.y - item.y) <= 2);
      if (!grp) {
        grp = { y: item.y, items: [] };
        lineGroups.push(grp);
      }
      grp.items.push(item);
    }
    lineGroups.sort((a, b) => b.y - a.y);

    for (const grp of lineGroups) {
      grp.items.sort((a, b) => a.x - b.x);
      const fullLine = words(grp.items.map((i) => i.str).join(' '));
      if (!fullLine) continue;

      const minX = grp.items[0]?.x ?? 0;
      if (minX < 70) {
        const dateFound = parseMonthDayYear(fullLine);
        if (dateFound && asOf === null) asOf = dateFound;
        section = fullLine;
        const termMatch = /\(ELECTED\s+(20\d{2})\s*[-–]\s*(20\d{2})\)/iu.exec(fullLine);
        termStart = termMatch?.[1] ?? null;
        termEnd = termMatch?.[2] ?? null;
        selection = /APPOINT/iu.test(fullLine) ? 'appointed' : 'elected';
        continue;
      }

      const first = words(
        grp.items
          .filter((i) => i.x >= 70 && i.x < 185)
          .map((i) => i.str)
          .join(' '),
      );
      const last = words(
        grp.items
          .filter((i) => i.x >= 185 && i.x < 340)
          .map((i) => i.str)
          .join(' '),
      );
      const role = words(
        grp.items
          .filter((i) => i.x >= 340)
          .map((i) => i.str)
          .join(' '),
      );
      if (!first || !last || !role) continue;

      const holder = cleanPartyHolder(`${first} ${last}`);
      if (!holder) continue;

      const isAppointment = /appointment/iu.test(role) || selection === 'appointed';
      const cdMatch = /^CD\s*(\d+)\s+Member$/iu.exec(role);
      const countyChairMatch = /^Chair,\s*(.+)$/iu.exec(role);
      const countyElectedMatch = /^County\s+Elected\s+Member\s*-\s*(.+)$/iu.exec(role);

      const officeTitle = countyChairMatch
        ? 'County Party Chair'
        : cdMatch
          ? 'State Central Committee Member'
          : /BOARD OF OFFICERS/iu.test(section)
            ? role
            : 'State Central Committee Member';
      const seat = cdMatch?.[1]
        ? `CD ${cdMatch[1]}`
        : countyChairMatch?.[1]
          ? words(countyChairMatch[1])
          : countyElectedMatch?.[1]
            ? words(countyElectedMatch[1])
            : role;

      const dedupe = `${partyPersonId(holder)}|${role.toLowerCase()}`;
      if (seen.has(dedupe)) continue;
      seen.add(dedupe);

      const row = directoryRow({
        directory: key,
        unit: {
          state: 'NV',
          kind: null,
          name: 'Nevada State Democratic Party',
          county: null,
        },
        officeTitle,
        bodyName: 'Nevada Democratic State Central Committee',
        seat,
        holder,
        role,
        party: 'democratic',
        selection: isAppointment ? 'appointed' : 'elected',
        termStart,
        termEnd,
        bodyPage: pdfUrl,
        sourceUrl: NV_DEM_SCC_PAGE,
        quote: ['Nevada State Democratic Party', role, holder.full].join(SEP),
        readOn: day,
        asOf,
      });
      if (!rowCarriesContact(row)) rows.push(row);
    }
  }
  return finalizeRows(key, NV_DEM_SCC_PAGE, rows, [], 2);
}

export async function readNvDemocraticStateCentralCommittee(
  ctx: RunContext,
  deps: { readonly pdfItems?: PdfItemsReader } = {},
): Promise<DirectoryRead> {
  const key = SOURCE_IDS[0];
  const page = await fetchBody(ctx, NV_DEM_SCC_PAGE, {
    class: 'adapter',
    maxBytes: MAX_HTML_BYTES,
    state: 'NV',
  });
  if (page.kind !== 'ok') return readFailure(key, page);
  const pdfUrl = nvDemSccPdfUrl(Buffer.from(page.bytes).toString('utf8'));
  if (!pdfUrl) return { kind: 'not_found', directory: key, url: page.finalUrl };

  const pdfRes = await fetchBody(ctx, pdfUrl, {
    class: 'adapter',
    maxBytes: MAX_PDF_BYTES,
    state: 'NV',
  });
  if (pdfRes.kind !== 'ok') return readFailure(key, pdfRes);
  if (Buffer.from(pdfRes.bytes.slice(0, 5)).toString('ascii') !== '%PDF-') {
    return { kind: 'format', directory: key, url: pdfRes.finalUrl };
  }
  try {
    const pages = await (deps.pdfItems ?? pdfItems)(pdfRes.bytes);
    return parseNvDemSccPdf(pages, pdfRes.finalUrl, ctx.today);
  } catch {
    return { kind: 'format', directory: key, url: pdfRes.finalUrl };
  }
}

// --- 2. Nevada Republican Party — County Chairs (HTML) ---

export function parseNvRepCountyChairsHtml(
  html: string,
  sourceUrl: string,
  day: string,
): DirectoryRead {
  const key = SOURCE_IDS[1];
  const invalid = { kind: 'format', directory: key, url: sourceUrl } as const;
  if (!validIsoDay(day)) return invalid;

  const $ = load(html);
  const seen = new Set<string>();
  const rows: DirectoryRow[] = [];

  let curCounty: string | null = null;
  let curBody = '';

  $('h3, p').each((_, el) => {
    const tag = el.tagName.toLowerCase();
    const text = words($(el).text());
    if (!text) return;
    if (tag === 'h3') {
      const m = /^(.+?)\s+(?:Republican\s+)?Central\s+Committee$/iu.exec(text);
      if (m?.[1]) {
        curCounty = words(m[1]);
        curBody = text;
      } else {
        curCounty = null;
        curBody = '';
      }
      return;
    }
    if (tag === 'p' && curCounty) {
      const chairMatch = /^Chair(?:man|woman|person)?\s*:\s*(.+)$/iu.exec(text);
      if (!chairMatch?.[1]) return;
      // Truncate before any stray phone/email/address suffix if concatenated on one line.
      const rawName = words(
        chairMatch[1].split(/(?:\bPhone\b|\bEmail\b|\bMailing\b|\bAddress\b|\|)/iu)[0]?.trim() ??
          '',
      );
      const holder = cleanPartyHolder(rawName);
      if (!holder) return;
      const dedupe = `${curCounty.toLowerCase()}|${partyPersonId(holder)}`;
      if (seen.has(dedupe)) return;
      seen.add(dedupe);

      const isCounty = /County$/iu.test(curCounty);
      const row = directoryRow({
        directory: key,
        unit: {
          state: 'NV',
          kind: null,
          name: `${curCounty} Republican Party`,
          county: isCounty ? curCounty : curCounty === 'Carson City' ? 'Carson City' : null,
        },
        officeTitle: 'County Party Chair',
        bodyName: curBody,
        seat: curCounty,
        holder,
        role: 'Chair',
        party: 'republican',
        selection: 'elected',
        bodyPage: sourceUrl,
        sourceUrl,
        quote: ['Nevada Republican Party', curBody, `Chair: ${holder.full}`].join(SEP),
        readOn: day,
      });
      if (!rowCarriesContact(row)) rows.push(row);
    }
  });
  return finalizeRows(key, sourceUrl, rows);
}

export async function readNvRepublicanCountyChairs(ctx: RunContext): Promise<DirectoryRead> {
  const res = await fetchBody(ctx, NV_REP_COUNTIES_URL, {
    class: 'adapter',
    maxBytes: MAX_HTML_BYTES,
    state: 'NV',
  });
  if (res.kind !== 'ok') return readFailure(SOURCE_IDS[1], res);
  return parseNvRepCountyChairsHtml(
    Buffer.from(res.bytes).toString('utf8'),
    res.finalUrl,
    ctx.today,
  );
}

// --- 3. Democratic Party of Virginia — State Steering Committee (HTML) ---

function stripVaHonorific(raw: string): string {
  return words(
    raw
      .replace(
        /^(?:Former\s+DPVA\s+Chair|Hon\.|Mr\.|Ms\.|Mrs\.|Dr\.|Rev\.|Sen\.|Del\.|Rep\.|Mayor|Judge|Delegate|Senator|Councilmember)\s+/iu,
        '',
      )
      .replace(/^(?:Hon\.|Mr\.|Ms\.|Mrs\.|Dr\.)\s+/iu, ''),
  );
}

export function parseVaDemSteeringHtml(
  html: string,
  sourceUrl: string,
  day: string,
): DirectoryRead {
  const key = SOURCE_IDS[2];
  const invalid = { kind: 'format', directory: key, url: sourceUrl } as const;
  if (!validIsoDay(day)) return invalid;

  const $ = load(html);
  // Strip all email protection and mailto links before reading text.
  $('a[href*="/cdn-cgi/l/email-protection"], a[href^="mailto:"]').remove();

  const seen = new Set<string>();
  const rows: DirectoryRow[] = [];

  $('p.wp-block-paragraph, .entry-content p').each((_, el) => {
    const strong = $(el).find('strong').first();
    if (strong.length === 0) return;
    const rawName = words(strong.text());
    if (!rawName) return;

    const clone = $(el).clone();
    clone.find('strong').first().remove();
    const rawRole = words(
      clone
        .text()
        .replace(/\[email[^\]]*\]/giu, '')
        .replace(/\|\s*$/u, '')
        .replace(/^\s*\|\s*/u, ''),
    );
    if (!rawRole || rawRole.length > 100) return;
    if (
      !/(?:chair|vice chair|secretary|treasurer|dnc|president|member|leader|counsel|parliamentarian)/iu.test(
        rawRole,
      )
    ) {
      return;
    }

    const cleanedName = stripVaHonorific(rawName);
    const holder = cleanPartyHolder(cleanedName);
    if (!holder) return;
    const dedupe = `${partyPersonId(holder)}|${rawRole.toLowerCase()}`;
    if (seen.has(dedupe)) return;
    seen.add(dedupe);

    const row = directoryRow({
      directory: key,
      unit: {
        state: 'VA',
        kind: null,
        name: 'Democratic Party of Virginia',
        county: null,
      },
      officeTitle: rawRole,
      bodyName: 'Democratic Party of Virginia State Steering Committee',
      seat: rawRole,
      holder,
      role: rawRole,
      party: 'democratic',
      selection: 'elected',
      bodyPage: sourceUrl,
      sourceUrl,
      quote: ['Democratic Party of Virginia', rawRole, holder.full].join(SEP),
      readOn: day,
    });
    if (!rowCarriesContact(row)) rows.push(row);
  });
  return finalizeRows(key, sourceUrl, rows);
}

export async function readVaDemocraticSteeringCommittee(ctx: RunContext): Promise<DirectoryRead> {
  const res = await fetchBody(ctx, VA_DEM_STEERING_URL, {
    class: 'adapter',
    maxBytes: MAX_HTML_BYTES,
    state: 'VA',
  });
  if (res.kind !== 'ok') return readFailure(SOURCE_IDS[2], res);
  return parseVaDemSteeringHtml(Buffer.from(res.bytes).toString('utf8'), res.finalUrl, ctx.today);
}

// --- 4. Delaware Democratic Party — State Executive Committee (HTML) ---

export function parseDeDemLeadershipHtml(
  html: string,
  sourceUrl: string,
  day: string,
): DirectoryRead {
  const key = SOURCE_IDS[3];
  const invalid = { kind: 'format', directory: key, url: sourceUrl } as const;
  if (!validIsoDay(day)) return invalid;

  const $ = load(html);
  const seen = new Set<string>();
  const rows: DirectoryRow[] = [];

  let currentSection = 'Statewide Officer';
  $('h2, h3, .paragraph--type--people').each((_, el) => {
    const $el = $(el);
    const tag = el.tagName.toLowerCase();
    if (tag === 'h2' || tag === 'h3') {
      const heading = words($el.text());
      if (heading) currentSection = heading;
      return;
    }
    const pos = words($el.find('.field--name-field-position').first().text());
    const dist = words($el.find('.field--name-field-district').first().text());
    let rawName = words($el.find('.field--name-field-person').first().text());
    if (!rawName) {
      // Some cards render the person's name inside a plain .field > a[href^="mailto:"] anchor.
      $el.children('.field').each((__, field) => {
        if (rawName) return;
        const $f = $(field);
        if (
          $f.hasClass('socials') ||
          $f.hasClass('field--name-field-position') ||
          $f.hasClass('field--name-field-district')
        ) {
          return;
        }
        const candidate = words($f.text());
        if (candidate && !candidate.includes('@')) rawName = candidate;
      });
    }
    if (!rawName) return;
    const holder = cleanPartyHolder(rawName);
    if (!holder) return;

    const sectionSingular = /chairs$/iu.test(currentSection)
      ? 'Subdivision Chair'
      : /treasurers$/iu.test(currentSection)
        ? 'Subdivision Treasurer'
        : /at-large/iu.test(currentSection)
          ? 'At-Large Executive Committee Member'
          : 'State Executive Committee Member';
    const officeTitle = pos || sectionSingular;
    const seat = dist || pos || currentSection;
    const role = pos || (dist ? `${sectionSingular}, ${dist}` : sectionSingular);

    const dedupe = `${partyPersonId(holder)}|${seat.toLowerCase()}|${officeTitle.toLowerCase()}`;
    if (seen.has(dedupe)) return;
    seen.add(dedupe);

    const row = directoryRow({
      directory: key,
      unit: {
        state: 'DE',
        kind: null,
        name: 'Delaware Democratic Party',
        county: null,
      },
      officeTitle,
      bodyName: 'Delaware Democratic State Executive Committee',
      seat,
      holder,
      role,
      party: 'democratic',
      selection: 'elected',
      termStart: '2025-06-21',
      bodyPage: sourceUrl,
      sourceUrl,
      quote: ['Delaware Democratic Party', role, holder.full].join(SEP),
      readOn: day,
    });
    if (!rowCarriesContact(row)) rows.push(row);
  });
  return finalizeRows(key, sourceUrl, rows);
}

export async function readDeDemocraticStateExecutiveCommittee(
  ctx: RunContext,
): Promise<DirectoryRead> {
  const res = await fetchBody(ctx, DE_DEM_LEADERSHIP_URL, {
    class: 'adapter',
    maxBytes: MAX_HTML_BYTES,
    state: 'DE',
  });
  if (res.kind !== 'ok') return readFailure(SOURCE_IDS[3], res);
  return parseDeDemLeadershipHtml(Buffer.from(res.bytes).toString('utf8'), res.finalUrl, ctx.today);
}

// --- 5. Democratic Party of Georgia — State Party Officers (HTML) ---

export function parseGaDemOfficersHtml(
  html: string,
  sourceUrl: string,
  day: string,
): DirectoryRead {
  const key = SOURCE_IDS[4];
  const invalid = { kind: 'format', directory: key, url: sourceUrl } as const;
  if (!validIsoDay(day)) return invalid;

  const $ = load(html);
  const headings = $('h2.elementor-heading-title, main h2')
    .toArray()
    .map((h) => words($(h).text()))
    .filter(Boolean);

  const startIdx = headings.findIndex((t) => /^Officers$/iu.test(t));
  const slice = startIdx >= 0 ? headings.slice(startIdx + 1) : headings;

  const seen = new Set<string>();
  const rows: DirectoryRow[] = [];

  for (let i = 0; i + 1 < slice.length; i++) {
    const nameRaw = slice[i] ?? '';
    const roleRaw = slice[i + 1] ?? '';
    if (/^Get Involved/iu.test(nameRaw) || /^Paid for by/iu.test(nameRaw)) break;
    if (!/(?:chair|secretary|treasurer)/iu.test(roleRaw) || roleRaw.length > 90) continue;
    const holder = cleanPartyHolder(nameRaw);
    if (!holder) continue;
    i++; // consume paired role heading

    const dedupe = `${partyPersonId(holder)}|${roleRaw.toLowerCase()}`;
    if (seen.has(dedupe)) continue;
    seen.add(dedupe);

    const row = directoryRow({
      directory: key,
      unit: {
        state: 'GA',
        kind: null,
        name: 'Democratic Party of Georgia',
        county: null,
      },
      officeTitle: roleRaw,
      bodyName: 'Democratic Party of Georgia State Committee',
      seat: roleRaw,
      holder,
      role: roleRaw,
      party: 'democratic',
      selection: 'elected',
      bodyPage: sourceUrl,
      sourceUrl,
      quote: ['Democratic Party of Georgia', roleRaw, holder.full].join(SEP),
      readOn: day,
    });
    if (!rowCarriesContact(row)) rows.push(row);
  }
  return finalizeRows(key, sourceUrl, rows);
}

export async function readGaDemocraticOfficers(ctx: RunContext): Promise<DirectoryRead> {
  const res = await fetchBody(ctx, GA_DEM_OFFICERS_URL, {
    class: 'adapter',
    maxBytes: MAX_HTML_BYTES,
    state: 'GA',
  });
  if (res.kind !== 'ok') return readFailure(SOURCE_IDS[4], res);
  return parseGaDemOfficersHtml(Buffer.from(res.bytes).toString('utf8'), res.finalUrl, ctx.today);
}
