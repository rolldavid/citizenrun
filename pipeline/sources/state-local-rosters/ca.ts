// The California Roster (Secretary of State): the yearly directory of county and city officials
// that each local jurisdiction reports to the Secretary of State. Two of its PDF sections are read:
// "County Officials" (the supervisors by district, every county officer, the superior court
// judges and the county's site) and "Incorporated Cities and Town Officials" (the mayor, vice
// mayor, council members with their district where printed, the city officers, the council's
// regular meeting time and the city's site). Addresses, phones, faxes, emails, office hours and
// populations are dropped at parse (D-084). The roster page is read each run for the current
// year's files, never written here.
import { nameKey, parseName } from '@citizenrun/shared';
import { load } from 'cheerio';
import { extractPdfText } from '../../crawlers/text-pdf.ts';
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
import type { DirectoryRead, DirectoryRow, DirectorySource, DirectoryUnit } from './types.ts';

export const CA_ROSTER_PAGE = 'https://www.sos.ca.gov/administration/california-roster';

export const CA_ROSTER: DirectorySource = {
  key: 'ca-roster',
  state: 'CA',
  name: 'California Roster',
  publisher: 'California Secretary of State',
  url: CA_ROSTER_PAGE,
  hosts: ['www.sos.ca.gov', 'admin.cdn.sos.ca.gov'],
  form: 'pdf',
  cadence: 'on_publication',
  terms: {
    decision: 'allow',
    url: 'https://www.sos.ca.gov/administration/privacy-policy/',
    sentence: null,
    readOn: '2026-12-05',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'role', 'meetingSchedule', 'unitSite'],
  notes:
    'The county and city sections of the yearly roster; each jurisdiction reports its own entry, so an entry may be older than the edition.',
};

/** The largest roster page and section PDF read. */
const PAGE_MAX_BYTES = 2_000_000;
const PDF_MAX_BYTES = 30_000_000;

/** The current edition's county and city section files, as the roster page links them. */
export type RosterFiles = {
  readonly year: number;
  readonly counties: string;
  readonly cities: string;
};

const SECTION_FILE = /\/ca(?:l)?-roster\/(\d{4})\/(?:\d{4}-)?(counties|cities-towns)\.pdf$/iu;

/** The newest edition that links both sections; null when the page links no such pair. */
export function findRosterFiles(html: string, base: string = CA_ROSTER_PAGE): RosterFiles | null {
  const $ = load(html);
  const byYear = new Map<number, { counties?: string; cities?: string }>();
  $('a[href]').each((_, element) => {
    let url: URL;
    try {
      url = new URL(($(element).attr('href') ?? '').trim(), base);
    } catch {
      return;
    }
    if (url.protocol !== 'https:') return;
    const match = SECTION_FILE.exec(url.pathname);
    if (match === null) return;
    const year = Number(match[1]);
    const entry = byYear.get(year) ?? {};
    if ((match[2] ?? '').toLowerCase() === 'counties') entry.counties ??= url.toString();
    else entry.cities ??= url.toString();
    byYear.set(year, entry);
  });
  const years = [...byYear.keys()].sort((a, b) => b - a);
  for (const year of years) {
    const entry = byYear.get(year);
    if (entry?.counties !== undefined && entry.cities !== undefined) {
      return { year, counties: entry.counties, cities: entry.cities };
    }
  }
  return null;
}

/** What one section of the roster came to. */
export type SectionParse = { readonly rows: DirectoryRow[]; readonly unread: string[] };

type Source = { readonly sourceUrl: string; readonly readOn: string };

/** Running heads and notes the PDF repeats on every page. */
const RUNNING_HEAD =
  /^(?:County Officials|Incorporated Cities and Town Officials|California Roster \d{4}.*|Please Note:.*|\(.+ cont\.\))$/u;

function textLines(text: string): string[] {
  return text
    .split(/[\n\f]/u)
    .map((line) => words(line))
    .filter((line) => line !== '' && !RUNNING_HEAD.test(line));
}

const LABEL = /^([A-Z][A-Za-z/&'().,\s-]{1,60}?):\s*(.*)$/u;

/** A `Label: value` line's parts, or null. */
function labelled(line: string): { label: string; value: string } | null {
  const match = LABEL.exec(line);
  if (match === null) return null;
  return { label: words(match[1] ?? ''), value: words(match[2] ?? '') };
}

const SUFFIX_PIECE =
  /^(?:Jr\.?|Sr\.?|II|III|IV|V|Esq\.?|Ph\.?\s?D\.?|M\.?D\.?|Ed\.?\s?D\.?|J\.?D\.?|C\.?P\.?A\.?|P\.?E\.?|D\.?D\.?S\.?|R\.?N\.?|D\.?V\.?M\.?|D\.?Min\.?|D\.?O\.?|CMC|MMC)$/iu;

/** Splits `Name, Qualifier` into the name (with a suffix piece kept) and the rest. */
function nameAndRest(value: string): { name: string; rest: string | null } {
  const pieces = value.split(',').map((piece) => words(piece));
  let name = pieces.shift() ?? '';
  while (pieces.length > 0 && SUFFIX_PIECE.test(pieces[0] ?? '')) {
    name = `${name}, ${pieces.shift() ?? ''}`;
  }
  const rest = words(pieces.join(', '));
  return { name, rest: rest === '' ? null : rest };
}

/** A name with credentials dropped and a trailing comma suffix joined (`Llamas, Jr.`). */
function nameText(raw: string): string {
  return words(
    raw
      .replace(
        /,\s*(?:Ph\.?\s?D\.?|Esq\.?|M\.?D\.?|Ed\.?\s?D\.?|J\.?D\.?|C\.?P\.?A\.?|P\.?E\.?|D\.?D\.?S\.?|R\.?N\.?|D\.?V\.?M\.?|D\.?Min\.?|D\.?O\.?|CMC|MMC)\b\.?/giu,
        '',
      )
      .replace(/,\s*(Jr\.?|Sr\.?|II|III|IV|V)$/iu, ' $1')
      .replace(
        /^(?:(?:The\s+)?Hon(?:orable)?\.?|Judge|Dr\.?|Rev\.?|Captain|Assistant Chief|Chief)\s+/iu,
        '',
      ),
  );
}

// ---- County Officials

const COUNTY_DROPPED = new Set([
  'Address',
  'Mailing Address',
  'Telephone',
  'Fax',
  'Email',
  'Business Hours',
  'Office Hours',
  'Incorporated',
  'Legislative Districts',
  'Population',
  'County Seat',
  'Superior Court Website',
]);

const SUPERVISOR_SEAT = /^(?:Supervisor(?:ial)?\s+)?(District\s+[0-9A-Z]+)\s*[:–—-]\s*(.+)$/iu;

/** A unit name line: words with no colon or digit, followed by the entry's `Address:` line. */
function isEntryStart(lines: readonly string[], i: number): boolean {
  const line = lines[i] ?? '';
  return /^[\p{Lu}][\p{L} .’'-]{1,40}$/u.test(line) && /^Address:/u.test(lines[i + 1] ?? '');
}

/** The "County Officials" section's text (pages joined with a form feed). */
export function parseCountiesText(text: string, source: Source): SectionParse {
  const lines = textLines(text);
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  let unit: DirectoryUnit | null = null;
  let unitSite: string | null = null;
  let section: 'officers' | 'board' | 'judges' = 'officers';
  let officer: { label: string; lines: string[] } | null = null;
  let judges: string[] = [];
  let presiding: { role: string; value: string; line: string }[] = [];

  const base = (u: DirectoryUnit) => ({ directory: CA_ROSTER.key, unit: u, ...source });

  const flushOfficer = () => {
    if (officer === null || unit === null) return;
    const value = words(officer.lines.join(' '));
    const quote = `${officer.label}: ${value}`;
    for (const part of value.split(';')) {
      const { name, rest } = nameAndRest(part);
      const holder = holderName(nameText(name));
      if (holder === null) {
        unread.push(quote);
        continue;
      }
      rows.push(
        directoryRow({
          ...base(unit),
          officeTitle: officer.label,
          holder,
          role: rest,
          unitSite,
          quote,
        }),
      );
    }
    officer = null;
  };

  const flushJudges = () => {
    if (unit === null) return;
    if (judges.length === 0) {
      // A county that prints no list names its judges only on the presiding lines.
      for (const entry of presiding) {
        const holder = holderName(nameText(nameAndRest(entry.value).name));
        if (holder === null) unread.push(entry.line);
        else {
          rows.push(
            directoryRow({
              ...base(unit),
              officeTitle: 'Superior Court Judges',
              holder,
              role: entry.role,
              quote: entry.line,
            }),
          );
        }
      }
      presiding = [];
      return;
    }
    presiding = [];
    let joined = '';
    for (const line of judges) {
      joined = joined.endsWith('-') ? `${joined}${line}` : words(`${joined} ${line}`);
    }
    const pieces = joined.split(',').map((piece) => words(piece));
    const names: string[] = [];
    for (const piece of pieces) {
      if (SUFFIX_PIECE.test(piece) && names.length > 0) {
        names[names.length - 1] = `${names[names.length - 1] ?? ''}, ${piece}`;
      } else if (piece !== '') names.push(piece);
    }
    for (const written of names) {
      const holder = holderName(nameText(written));
      if (holder === null) {
        unread.push(written);
        continue;
      }
      rows.push(
        directoryRow({
          ...base(unit),
          officeTitle: 'Superior Court Judges',
          holder,
          quote: written,
        }),
      );
    }
    judges = [];
  };

  const flushUnit = () => {
    flushOfficer();
    flushJudges();
  };

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? '';
    if (isEntryStart(lines, i)) {
      flushUnit();
      unit = { state: 'CA', name: line, kind: 'county', county: null };
      unitSite = null;
      section = 'officers';
      continue;
    }
    if (unit === null) continue;
    if (line === 'Elected and Appointed Officials') continue;
    if (line === 'Board of Supervisors') {
      flushOfficer();
      section = 'board';
      continue;
    }
    if (line === 'Superior Court Judges') {
      flushOfficer();
      section = 'judges';
      continue;
    }
    const seat = section === 'board' ? SUPERVISOR_SEAT.exec(line) : null;
    if (seat !== null) {
      const { name } = nameAndRest(seat[2] ?? '');
      const holder = holderName(nameText(name));
      if (holder === null) unread.push(line);
      else {
        rows.push(
          directoryRow({
            ...base(unit),
            officeTitle: 'Board of Supervisors',
            bodyName: 'Board of Supervisors',
            seat: words(seat[1] ?? ''),
            holder,
            selection: 'elected',
            unitSite,
            quote: line,
          }),
        );
      }
      continue;
    }
    const field = labelled(line);
    if (field !== null) {
      flushOfficer();
      if (section === 'board') section = 'officers';
      if (field.label === 'Website') {
        unitSite = officialUrl(field.value);
        if (unitSite !== null) {
          rows.push(directoryRow({ ...base(unit), unitSite, quote: line }));
        }
        continue;
      }
      if (COUNTY_DROPPED.has(field.label)) continue;
      if (section === 'judges') {
        // The presiding judges are named again in the list, when the county prints one.
        presiding.push({ role: field.label, value: field.value, line });
        continue;
      }
      officer = { label: field.label, lines: [field.value] };
      continue;
    }
    if (section === 'judges') judges.push(line);
    else if (officer !== null) officer.lines.push(line);
  }
  flushUnit();
  return { rows, unread };
}

// ---- Incorporated Cities and Town Officials

const CITY_DROPPED = new Set([
  'Address',
  'Telephone',
  'Fax',
  'Email',
  'Office Hours',
  'Incorporated',
  'Legislative Districts',
  'Chartered City Population',
  'Population',
  'Council Chambers Address',
]);

const COUNCIL_LABELS = new Set(['City Council', 'Council', 'Town Council']);
const VICE_MAYOR = 'Vice Mayor/Mayor Pro Tempore';
const MEETING_LABEL = 'Regular Meeting Dates';
const CITY_OFFICERS = new Set([
  'Mayor',
  VICE_MAYOR,
  'City Manager',
  'Town Manager',
  'City Clerk',
  'Town Clerk',
  'City Attorney',
  'Town Attorney',
  'Treasurer',
  'City Treasurer',
  'Police Chief',
  'Fire Chief',
  'School Superintendent',
]);

const MEETING =
  /\b(?:(?:mon|tues|wednes|thurs|fri|satur|sun)days?|meets?|meetings?|every|monthly|month|\d{1,2}(?::\d{2})?\s*(?:a\.?\s?m\.?|p\.?\s?m\.?)|1st|2nd|3rd|4th|first|second|third|fourth|noon)\b/iu;

const SEAT_MARKER =
  /(?:,?\s*Council\s*Member,?\s*)?\b((?:District|Ward|Seat)\s+(?:\d+|[A-Z])\b)/giu;
const ROLE_IN_PARENS = /\(([^)]*)\)/u;

type CouncilMember = {
  readonly written: string;
  readonly name: string;
  readonly seat: string | null;
  readonly role: string | null;
};

function memberOf(written: string, seat: string | null): CouncilMember {
  let text = words(written);
  let role: string | null = null;
  const paren = ROLE_IN_PARENS.exec(text);
  if (paren !== null) {
    role = words(paren[1] ?? '') || null;
    text = words(text.replace(ROLE_IN_PARENS, ' '));
  }
  text = text.replace(/^[\s,;:–—-]+|[\s,;:–—-]+$/gu, '');
  const leadRole = /^(vice[- ]mayor|mayor pro tem(?:pore)?|deputy mayor)\s+/iu.exec(text);
  if (leadRole !== null) {
    role ??= words(leadRole[1] ?? '') || null;
    text = text.slice(leadRole[0].length);
  }
  text = text
    .replace(/^(?:councilmember|council member|council|mayor)\s+/iu, '')
    .replace(/^[\s,;:–—-]+|[\s,;:–—-]+$/gu, '');
  return { written: words(written), name: text, seat, role };
}

/** Splits a council list as written into its members, with the seat each one is printed with. */
export function splitCouncil(lines: readonly string[]): CouncilMember[] {
  const text = words(lines.join(' '));
  const markers = [...text.matchAll(SEAT_MARKER)];
  if (markers.length > 0) {
    const markerFirst = /^(?:District|Ward|Seat)\b/iu.test(text);
    const members: CouncilMember[] = [];
    markers.forEach((marker, i) => {
      const seat = words(marker[1] ?? '');
      const start = marker.index;
      const end = start + marker[0].length;
      if (markerFirst) {
        const next = markers[i + 1]?.index ?? text.length;
        members.push(memberOf(text.slice(end, next), seat));
      } else {
        const previous = markers[i - 1];
        const from = previous === undefined ? 0 : previous.index + previous[0].length;
        members.push(memberOf(text.slice(from, start), seat));
      }
    });
    return members.filter((member) => member.name !== '');
  }
  const separated = /[,;]|\band\b/u.test(text);
  const pieces = separated ? text.split(/[,;]|\band\b/u) : [...lines];
  const merged: string[] = [];
  for (const raw of pieces) {
    const piece = words(raw);
    if (piece === '') continue;
    if (SUFFIX_PIECE.test(piece) && merged.length > 0) {
      merged[merged.length - 1] = `${merged[merged.length - 1] ?? ''}, ${piece}`;
    } else merged.push(piece);
  }
  return merged.map((piece) => memberOf(piece, null));
}

const CITY_START = /^(?:(City|Town) of (.+)|([\p{Lu}][\p{L} .’'-]{1,60}))$/u;
const CITY_COUNTY = /^\((?:City and )?County of (.+)\)$/u;

/** The "Incorporated Cities and Town Officials" section's text (pages joined with a form feed). */
export function parseCitiesText(text: string, source: Source): SectionParse {
  const lines = textLines(text);
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  let unit: DirectoryUnit | null = null;
  let unitSite: string | null = null;
  let unitRows: DirectoryRow[] = [];
  let unitMayorCount = 0;
  let field: { label: string; lines: string[]; meeting: string[] } | null = null;

  const base = (u: DirectoryUnit) => ({ directory: CA_ROSTER.key, unit: u, ...source });

  const commitUnit = () => {
    if (unit === null) return;
    if (unitMayorCount > 1) {
      unread.push(`${unit.name}: held block with ${String(unitMayorCount)} mayors`);
    } else {
      rows.push(...unitRows);
    }
    unitRows = [];
    unitMayorCount = 0;
  };

  const flush = () => {
    if (field === null || unit === null) {
      field = null;
      return;
    }
    const { label } = field;
    const value = words(field.lines.join(' '));
    if (COUNCIL_LABELS.has(label)) {
      const meeting = words(field.meeting.join(' '));
      for (const member of splitCouncil(field.lines)) {
        const holder = holderName(nameText(member.name));
        if (holder === null) {
          unread.push(member.written);
          continue;
        }
        unitRows.push(
          directoryRow({
            ...base(unit),
            officeTitle: label,
            bodyName: label,
            seat: member.seat,
            holder,
            role: member.role,
            unitSite,
            quote: member.written,
          }),
        );
      }
      if (meeting !== '') {
        unitRows.push(
          directoryRow({
            ...base(unit),
            bodyName: label,
            meetingSchedule: meeting,
            quote: meeting,
          }),
        );
      }
    } else if (label === MEETING_LABEL) {
      if (value !== '') {
        unitRows.push(
          directoryRow({ ...base(unit), meetingSchedule: value, quote: `${label}: ${value}` }),
        );
      }
    } else {
      if (label === 'Mayor') unitMayorCount += 1;
      const quote = `${label}: ${value}`;
      for (const part of value.split(';')) {
        const { name, rest } = nameAndRest(part);
        let seat: string | null = null;
        let role = rest;
        const seatMatch =
          rest === null
            ? null
            : /^(?:Council Member,?\s*)?((?:District|Ward|Seat)\s+\S+)$/iu.exec(rest);
        if (seatMatch !== null) {
          seat = words(seatMatch[1] ?? '');
          role = null;
        }
        const holder = holderName(nameText(name));
        if (holder === null) {
          unread.push(quote);
          continue;
        }
        const vice = label === VICE_MAYOR;
        unitRows.push(
          directoryRow({
            ...base(unit),
            officeTitle: vice ? 'City Council' : label,
            ...(vice ? { bodyName: 'City Council', role: label } : { role }),
            seat,
            holder,
            unitSite,
            quote,
          }),
        );
      }
    }
    field = null;
  };

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? '';
    const start = CITY_START.exec(line);
    const county = CITY_COUNTY.exec(lines[i + 1] ?? '');
    if (start !== null && county !== null) {
      flush();
      commitUnit();
      unit = {
        state: 'CA',
        name: words(start[2] ?? start[3] ?? ''),
        kind: start[1] === 'Town' ? 'town' : 'city',
        county: words(county[1] ?? ''),
      };
      unitSite = null;
      i += 1;
      continue;
    }
    if (unit === null) continue;
    const parsed = labelled(line);
    const known =
      parsed !== null &&
      (CITY_DROPPED.has(parsed.label) ||
        CITY_OFFICERS.has(parsed.label) ||
        COUNCIL_LABELS.has(parsed.label) ||
        parsed.label === MEETING_LABEL ||
        parsed.label === 'Website');
    if (parsed !== null && known) {
      flush();
      if (parsed.label === 'Website') {
        unitSite = officialUrl(parsed.value);
        if (unitSite !== null)
          unitRows.push(directoryRow({ ...base(unit), unitSite, quote: line }));
        continue;
      }
      if (CITY_DROPPED.has(parsed.label)) continue;
      field = { label: parsed.label, lines: [parsed.value], meeting: [] };
      continue;
    }
    if (field === null) continue;
    if (COUNCIL_LABELS.has(field.label) && (field.meeting.length > 0 || MEETING.test(line))) {
      field.meeting.push(line);
    } else field.lines.push(line);
  }
  flush();
  commitUnit();
  return { rows, unread };
}

/** Reads a section PDF's text; tests pass their own. */
export type PdfTextReader = (bytes: Uint8Array) => Promise<string>;

const pdfText: PdfTextReader = async (bytes) => (await extractPdfText(bytes)).text;

/**
 * Reads the roster page, the current edition's county and city sections, and returns their rows,
 * through the fetcher (robots.txt read and recorded, the host's pace and daily count).
 */
export async function readCaliforniaRoster(
  ctx: RunContext,
  deps: { readonly pdfText?: PdfTextReader } = {},
): Promise<DirectoryRead> {
  const readText = deps.pdfText ?? pdfText;
  const page = await fetchBody(ctx, CA_ROSTER_PAGE, {
    class: 'adapter',
    maxBytes: PAGE_MAX_BYTES,
    state: 'CA',
  });
  if (page.kind === 'deferred') return readFailure(CA_ROSTER.key, page);
  const year = Number(ctx.today.slice(0, 4));
  const directFor = (edition: number) => ({
    year: edition,
    counties: `https://admin.cdn.sos.ca.gov/ca-roster/${String(edition)}/counties.pdf`,
    cities: `https://admin.cdn.sos.ca.gov/ca-roster/${String(edition)}/cities-towns.pdf`,
  });
  const candidates =
    page.kind === 'ok'
      ? (() => {
          const found = findRosterFiles(Buffer.from(page.bytes).toString('utf8'), page.finalUrl);
          return found ? [found] : null;
        })()
      : year > 2026
        ? [directFor(year), directFor(year - 1)]
        : [directFor(year)];
  if (candidates === null)
    return {
      kind: 'not_found',
      directory: CA_ROSTER.key,
      url: page.kind === 'ok' ? page.finalUrl : CA_ROSTER_PAGE,
    };

  const readEdition = async (files: {
    readonly year: number;
    readonly counties: string;
    readonly cities: string;
  }) => {
    const rows: DirectoryRow[] = [];
    const unread: string[] = [];
    const refused: string[] = [];
    const failed: string[] = [];
    const fetchFailed: string[] = [];
    let documents = page.kind === 'ok' ? 1 : 0;
    for (const [url, parse] of [
      [files.counties, parseCountiesText],
      [files.cities, parseCitiesText],
    ] as const) {
      const file = await fetchBody(ctx, url, {
        class: 'adapter',
        maxBytes: PDF_MAX_BYTES,
        state: 'CA',
      });
      if (file.kind === 'deferred') return { deferred: readFailure(CA_ROSTER.key, file) } as const;
      if (file.kind === 'refused') {
        refused.push(url);
        continue;
      }
      if (file.kind === 'fetch_error') {
        fetchFailed.push(url);
        failed.push(url);
        continue;
      }
      documents += 1;
      let text: string;
      try {
        text = await readText(file.bytes);
      } catch {
        failed.push(url);
        continue;
      }
      const parsed = parse(text, { sourceUrl: file.finalUrl, readOn: ctx.today });
      rows.push(...parsed.rows);
      unread.push(...parsed.unread);
    }
    return { files, rows, unread, refused, failed, fetchFailed, documents } as const;
  };

  const primary = candidates[0];
  if (primary === undefined) {
    return {
      kind: 'not_found',
      directory: CA_ROSTER.key,
      url: page.kind === 'ok' ? page.finalUrl : CA_ROSTER_PAGE,
    };
  }
  let attempt = await readEdition(primary);
  if ('deferred' in attempt) return attempt.deferred;
  // If the current year's CDN folder is not published yet (e.g. 2027 in early January),
  // fall back to the prior year's folder.
  const secondary = candidates[1];
  if (
    secondary !== undefined &&
    (attempt.rows.length === 0 || attempt.fetchFailed.length > 0) &&
    attempt.refused.length === 0
  ) {
    const fallback = await readEdition(secondary);
    if ('deferred' in fallback) return fallback.deferred;
    if (fallback.rows.length > 0) attempt = fallback;
  }

  const { files, rows, unread, refused, failed, fetchFailed, documents } = attempt;
  const clean = cleanRows(rows);
  // Never report an empty or transiently broken section read as `ok`: otherwise s09-local records
  // `ca-roster=ok` with 0 rows (or drops an entire section) and skips retries for the full cadence.
  if (page.kind !== 'ok' && clean.rows.length === 0) return readFailure(CA_ROSTER.key, page);
  if (refused.length === 2) {
    return {
      kind: 'refused',
      directory: CA_ROSTER.key,
      url: refused[0] ?? files.counties,
      status: null,
    };
  }
  if (fetchFailed.length > 0) {
    return {
      kind: 'fetch_error',
      directory: CA_ROSTER.key,
      url: fetchFailed[0] ?? CA_ROSTER_PAGE,
    };
  }
  if (clean.rows.length === 0) {
    return { kind: 'format', directory: CA_ROSTER.key, url: failed[0] ?? files.cities };
  }
  return {
    kind: 'ok',
    directory: CA_ROSTER.key,
    rows: clean.rows,
    counts: countsOf(clean.rows, documents, clean.droppedContact, unread.length),
    refused,
    failed,
    unreadLines: withoutContact(unread),
  };
}

export type CaliforniaCouncilHolding = {
  readonly kind: string;
  readonly directory?: string;
  readonly officeKey: string;
  readonly name: string;
  readonly first: string | null;
  readonly last: string | null;
};

export type CaliforniaOfficeInfo = {
  readonly jurisdictionKey: string;
  readonly jurisdictionKind: string;
  readonly officeTypeId: string;
};

export type CaliforniaExistingHolder = {
  readonly officeKey: string;
  readonly nameKey: string;
};

function councilNameKey(holding: CaliforniaCouncilHolding): string | null {
  if (holding.first !== null || holding.last !== null) {
    return nameKey(holding.first, holding.last);
  }
  const parts = parseName(holding.name, 'auto');
  return nameKey(parts.first, parts.last);
}

function isCaliforniaCityCouncil(info: CaliforniaOfficeInfo | undefined): boolean {
  return (
    info !== undefined &&
    info.jurisdictionKind === 'city' &&
    (info.officeTypeId === 'city-council' || info.officeTypeId === 'county-commission')
  );
}

/**
 * Holds back a California city's entire `ca-roster` council block when half or more of its
 * roster council members differ from newer sources (official city pages, Legistar, city-specific
 * directories, or prior-stage officeholders) so newer council members win.
 */
export function holdStaleCaliforniaCityBlocks<T extends CaliforniaCouncilHolding>(input: {
  readonly holdings: readonly T[];
  readonly existingHolders: readonly CaliforniaExistingHolder[];
  readonly offices: ReadonlyMap<string, CaliforniaOfficeInfo>;
}): {
  readonly holdings: T[];
  readonly heldCities: readonly string[];
  readonly heldRows: number;
} {
  const rosterByCity = new Map<string, Set<string>>();
  const newerByCity = new Map<string, Set<string>>();

  for (const holding of input.holdings) {
    const info = input.offices.get(holding.officeKey);
    if (!isCaliforniaCityCouncil(info) || info === undefined) continue;
    const key = councilNameKey(holding);
    if (key === null) continue;
    const target =
      holding.kind === 'directory' && holding.directory === CA_ROSTER.key
        ? rosterByCity
        : newerByCity;
    let names = target.get(info.jurisdictionKey);
    if (names === undefined) {
      names = new Set<string>();
      target.set(info.jurisdictionKey, names);
    }
    names.add(key);
  }

  for (const holder of input.existingHolders) {
    const info = input.offices.get(holder.officeKey);
    if (!isCaliforniaCityCouncil(info) || info === undefined) continue;
    let names = newerByCity.get(info.jurisdictionKey);
    if (names === undefined) {
      names = new Set<string>();
      newerByCity.set(info.jurisdictionKey, names);
    }
    names.add(holder.nameKey);
  }

  const staleCities = new Set<string>();
  for (const [city, rosterNames] of rosterByCity) {
    const newerNames = newerByCity.get(city);
    if (newerNames === undefined || newerNames.size === 0 || rosterNames.size === 0) continue;
    let differing = 0;
    for (const name of newerNames) {
      if (!rosterNames.has(name)) differing += 1;
    }
    if (differing * 2 >= rosterNames.size) {
      staleCities.add(city);
    }
  }

  if (staleCities.size === 0) {
    return { holdings: [...input.holdings], heldCities: [], heldRows: 0 };
  }

  const kept: T[] = [];
  let heldRows = 0;
  for (const holding of input.holdings) {
    if (holding.kind === 'directory' && holding.directory === CA_ROSTER.key) {
      const info = input.offices.get(holding.officeKey);
      if (
        isCaliforniaCityCouncil(info) &&
        info !== undefined &&
        staleCities.has(info.jurisdictionKey)
      ) {
        heldRows += 1;
        continue;
      }
    }
    kept.push(holding);
  }

  return {
    holdings: kept,
    heldCities: [...staleCities].sort(),
    heldRows,
  };
}
