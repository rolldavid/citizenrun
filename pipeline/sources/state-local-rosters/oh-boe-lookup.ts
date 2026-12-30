// Ohio County Boards of Elections shared elected-officials lookup on lookup.boe.ohio.gov.
// Posts the public screen form with category X3 (all officials excluding central committee
// members) across the 64 Ohio counties served on the shared host, streaming each HTML response
// strictly in memory so session tokens and contact divs never reach disk or cache.
import { load } from 'cheerio';
import type { CheerioAPI } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import { classifyOhioOfficeHeading } from './oh-boe-headings.ts';
import type { OhioOffice } from './oh-boe-headings.ts';
import { byteOrder } from './pdf-roster-helpers.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  hasUnsafeComma,
  holderName,
  isTermEndBeyondReaderFloor,
  readFailure,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, FetchFailure } from './types.ts';

export { classifyOhioOfficeHeading };

export const SOURCE_IDS = ['oh-boe-lookup'] as const;

export const OH_BOE_DEFAULT_CATEGORY = 'X3';
const HIDDEN_FIELDS = ['__VIEWSTATE', '__VIEWSTATEGENERATOR', '__EVENTVALIDATION'] as const;
const MAX_BYTES = 8_000_000;
const MAX_STALE_DAYS = 14;
const SEP = ' | ';

export type OhioBoeCounty = {
  readonly fips: string;
  readonly county: string;
  readonly slug: string;
};

/** The 64 Ohio counties hosted on lookup.boe.ohio.gov/vtrapp/<slug>/cnm.aspx. */
export const OH_BOE_LOOKUP_COUNTIES: readonly OhioBoeCounty[] = (
  [
    ['39001', 'Adams'],
    ['39003', 'Allen'],
    ['39005', 'Ashland'],
    ['39009', 'Athens'],
    ['39011', 'Auglaize'],
    ['39013', 'Belmont'],
    ['39015', 'Brown'],
    ['39019', 'Carroll'],
    ['39021', 'Champaign'],
    ['39023', 'Clark'],
    ['39027', 'Clinton'],
    ['39029', 'Columbiana'],
    ['39031', 'Coshocton'],
    ['39037', 'Darke'],
    ['39039', 'Defiance'],
    ['39041', 'Delaware'],
    ['39043', 'Erie'],
    ['39045', 'Fairfield'],
    ['39047', 'Fayette'],
    ['39051', 'Fulton'],
    ['39053', 'Gallia'],
    ['39055', 'Geauga'],
    ['39059', 'Guernsey'],
    ['39065', 'Hardin'],
    ['39067', 'Harrison'],
    ['39071', 'Highland'],
    ['39073', 'Hocking'],
    ['39075', 'Holmes'],
    ['39077', 'Huron'],
    ['39079', 'Jackson'],
    ['39081', 'Jefferson'],
    ['39083', 'Knox'],
    ['39087', 'Lawrence'],
    ['39089', 'Licking'],
    ['39091', 'Logan'],
    ['39095', 'Lucas'],
    ['39097', 'Madison'],
    ['39101', 'Marion'],
    ['39103', 'Medina'],
    ['39105', 'Meigs'],
    ['39109', 'Miami'],
    ['39111', 'Monroe'],
    ['39113', 'Montgomery'],
    ['39119', 'Muskingum'],
    ['39121', 'Noble'],
    ['39125', 'Paulding'],
    ['39127', 'Perry'],
    ['39129', 'Pickaway'],
    ['39131', 'Pike'],
    ['39135', 'Preble'],
    ['39137', 'Putnam'],
    ['39139', 'Richland'],
    ['39141', 'Ross'],
    ['39145', 'Scioto'],
    ['39147', 'Seneca'],
    ['39149', 'Shelby'],
    ['39153', 'Summit'],
    ['39157', 'Tuscarawas'],
    ['39159', 'Union'],
    ['39161', 'Van Wert'],
    ['39163', 'Vinton'],
    ['39165', 'Warren'],
    ['39167', 'Washington'],
    ['39169', 'Wayne'],
  ] as const
).map(([fips, county]) => ({
  fips,
  county,
  slug: county.toLowerCase().replace(/\s+/gu, ''),
}));

export function ohioBoeCountyUrl(slug: string): string {
  return `https://lookup.boe.ohio.gov/vtrapp/${slug}/cnm.aspx`;
}

export const OH_BOE_LOOKUP: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'OH',
  name: 'Ohio County Boards of Elections — Elected Officials Lookup (All Local Officials)',
  publisher: 'Ohio County Boards of Elections',
  url: ohioBoeCountyUrl('lucas'),
  hosts: ['lookup.boe.ohio.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-24',
  },
  fields: [
    'officeTitle',
    'bodyName',
    'seat',
    'holder',
    'party',
    'termStart',
    'termEnd',
    'termYears',
    'selection',
    'bodySize',
    'electionYears',
    'asOf',
  ],
  notes:
    'Public county board of elections elected-officials report on lookup.boe.ohio.gov using category X3 across 64 Ohio counties. Streams responses in memory, drops contact divs at parse time, enforces seat counts, skips expired or future-start rows, and flags appointed village roles safely.',
};

export type ParsedOhioBoeRow = {
  readonly officeCode: string | null;
  readonly dedupeKey: string;
  readonly row: DirectoryRow;
};

/**
 * One card of the list without its address and contact columns. A blank card already carries the
 * heading, seats and term years of the card it follows; `title` is empty when none is known.
 */
export type OhioBoeBlock = {
  readonly title: string;
  readonly totalSeats: number | null;
  readonly termYears: number | null;
  readonly officeCode: string | null;
  /** The name as printed; empty on a vacant or empty card. */
  readonly name: string;
  readonly party: string | null;
  readonly termBegin: string | null;
  readonly termEnd: string | null;
  readonly nextElection: string | null;
  readonly status: '' | 'vacant' | 'appointed';
};

export type OhioBoeCounts = {
  readonly offices: number;
  readonly vacant: number;
  readonly skippedNonLocal: number;
  readonly skippedAppointedStaff: number;
  /** Cards of a board the app has no office for. */
  readonly noOffice: number;
  /** Cards whose heading names no place, and whose office code is not known either. */
  readonly noPlace: number;
  readonly overSeats: number;
  readonly invalid: number;
  readonly accepted: number;
};

export type ParsedOhioBoeReport = {
  readonly asOf: string | null;
  readonly rows: readonly ParsedOhioBoeRow[];
  readonly counts: OhioBoeCounts;
  /** The office codes behind `noPlace`, so their places can be looked up once. */
  readonly unknownCodes: readonly string[];
  /** How many people the page names for each office (`ohioOfficeKey`); no end with an empty seat. */
  readonly offices: ReadonlyMap<string, number>;
};

function isValidIsoDate(day: string): boolean {
  if (!/^20\d\d-\d\d-\d\d$/u.test(day)) return false;
  const parsed = Date.parse(day);
  return Number.isFinite(parsed) && new Date(parsed).toISOString().slice(0, 10) === day;
}

export function parseUsDate(raw: string): string | null {
  const m = /^(\d{1,2})\/(\d{1,2})\/((?:19|20)?\d\d)$/u.exec(raw.trim());
  if (!m?.[1] || !m[2] || !m[3]) return null;
  const year = m[3].length === 2 ? `20${m[3]}` : m[3];
  const day = `${year}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`;
  return isValidIsoDate(day) ? day : null;
}

const MAINTENANCE_RE =
  /\b(?:under\s+maintenance|temporarily\s+unavailable|not\s+a\s+customer|service\s+unavailable|application\s+error)\b/iu;

/** True when a 200 response is a maintenance notice or non-customer error page. */
export function isOhioBoeMaintenancePage(html: string): boolean {
  const $ = load(html);
  const text = words($('body').text());
  return (
    $('form select[name="cmbDistrictCat"]').length === 0 &&
    (MAINTENANCE_RE.test(text) || text.length < 40)
  );
}

/** Builds the WebForms POST payload for a confirmed category (default `X3`). */
export function buildOhioBoeFormBody(
  html: string,
  category: string = OH_BOE_DEFAULT_CATEGORY,
): string | null {
  const $ = load(html);
  const form = $('form');
  const select = form.find('select[name="cmbDistrictCat"]');
  const option = select.find(`option[value="${category}"]`);
  if (
    form.length !== 1 ||
    !/(?:^|\/)cnm\.aspx$/iu.test(form.attr('action') ?? '') ||
    form.attr('method')?.toLowerCase() !== 'post' ||
    select.length !== 1 ||
    option.length !== 1 ||
    form.find('input[type=radio][name=output][value=rdo_screen]').length !== 1 ||
    form.find('input[type=submit][name=btnsubmit][value="Display Officials"]').length !== 1
  ) {
    return null;
  }
  const params = new URLSearchParams();
  for (const fieldName of HIDDEN_FIELDS) {
    const field = form.find(`input[type=hidden][name="${fieldName}"]`);
    const value = field.attr('value');
    if (field.length !== 1 || !value) return null;
    params.set(fieldName, value);
  }
  params.set('output', 'rdo_screen');
  params.set('cmbDistrictCat', category);
  params.set('btnsubmit', 'Display Officials');
  return params.toString();
}

const PARTY_MAP: Readonly<Record<string, string>> = {
  D: 'Democratic',
  DEM: 'Democratic',
  R: 'Republican',
  REP: 'Republican',
  I: 'Independent',
  IND: 'Independent',
  L: 'Libertarian',
  LIB: 'Libertarian',
  G: 'Green',
  N: 'Nonpartisan',
  NP: 'Nonpartisan',
};

const BLOCKED_HOLDER_RE =
  /\b(?:vacant|vacancy|unfilled|unknown|resigned|deceased|disputed|pending|office|address|phone|email|none|no\s+candidate|seat)\b/iu;

const HOLDER_LINE_RE = /^(.+?)(?:\s+\(([A-Za-z]{1,3})\))?(?:\s+\*Appointed\*)?$/u;

type OfficeCard = {
  readonly title: string;
  readonly headerText: string;
  readonly officeCode: string | null;
  readonly holderBlocks: readonly ReturnType<CheerioAPI>[];
  /** A break line stands before the card: it belongs to another office than the card before it. */
  readonly afterBreak: boolean;
};

const HIDDEN_CODE =
  'input[type=hidden][id$="hid_office"], input[type=hidden][name$="hid_office"]' as const;

/** One card's heading and holders; `within` finds the elements of that card alone. */
function officeCard(
  within: (selector: string) => ReturnType<CheerioAPI>,
  afterBreak: boolean,
): OfficeCard {
  const inHeader = within('.officeHeader h2').first();
  const heading = inHeader.length > 0 ? inHeader : within('h2').first();
  const litSpan = heading.find('span[id$="lit_office"]').first();
  const titleSpan = litSpan.length > 0 ? litSpan : heading.find('span').first();
  const headerText = words(heading.text());
  const holders = within('.officeData');
  return {
    title: words(titleSpan.length > 0 ? titleSpan.text() : headerText),
    headerText,
    officeCode: words(within(HIDDEN_CODE).first().attr('value') ?? '') || null,
    holderBlocks: holders.toArray().map((_, i) => holders.eq(i)),
    afterBreak,
  };
}

function officeCards($: CheerioAPI): OfficeCard[] {
  if ($('.officeWrap').length > 0) {
    const cards: OfficeCard[] = [];
    let afterBreak = true;
    const marks = $('.officeWrap, hr.officeBreak');
    for (let i = 0; i < marks.length; i += 1) {
      const mark = marks.eq(i);
      if (mark.is('hr')) {
        afterBreak = true;
        continue;
      }
      cards.push(officeCard((selector) => mark.find(selector), afterBreak));
      afterBreak = false;
    }
    return cards;
  }
  // Some counties set no wrapper and part the cards with <hr class='officeBreak'/>.
  const bodyHtml = $('form').html() ?? $('body').html() ?? '';
  if (!/<hr[^>]+officeBreak/iu.test(bodyHtml)) return [];
  return bodyHtml
    .split(/<hr[^>]*class=['"]?officeBreak['"]?[^>]*\/?>/iu)
    .map((chunk) => {
      const sub = load(`<div>${chunk}</div>`);
      return officeCard((selector) => sub(selector), true);
    })
    .filter((card) => card.title !== '' || card.holderBlocks.length > 0);
}

function countIn(text: string, pattern: RegExp): number | null {
  const found = pattern.exec(text)?.[1];
  return found === undefined ? null : Number.parseInt(found, 10);
}

function dateAfter(text: string, label: string): string | null {
  const found = new RegExp(`${label}:\\s*(\\d{1,2}/\\d{1,2}/(?:19|20)?\\d\\d)(?!\\d)`, 'iu').exec(
    text,
  )?.[1];
  return found === undefined ? null : parseUsDate(found);
}

/**
 * The cards of a page as clean blocks. The boards print the heading, the seats and the term years
 * on an office's first card only and draw a break line after its last one: a card without a heading
 * takes those of the card before it, unless a break or another office code stands between. A page
 * with a heading that follows no break draws its lines some other way, and no card without a heading
 * is read there. Reads only the first child (the person) and the last (the dates) of a holder; the
 * children between hold addresses, phones and emails.
 */
function ohioBoeBlocks($: CheerioAPI): OhioBoeBlock[] {
  type Office = Pick<OhioBoeBlock, 'title' | 'totalSeats' | 'termYears' | 'officeCode'>;
  const unknown = { title: '', totalSeats: null, termYears: null };
  let office: Office | null = null;
  let code: string | null = null;
  const blocks: OhioBoeBlock[] = [];
  const cards = officeCards($);
  const drawn = cards.every((card) => card.title === '' || card.afterBreak);
  for (const card of cards) {
    if (card.title !== '') {
      const rest = card.headerText.startsWith(card.title)
        ? card.headerText.slice(card.title.length)
        : card.headerText;
      office = {
        title: card.title,
        totalSeats: countIn(rest, /Total\s+Seats:\s*(\d{1,3})\b/iu),
        termYears: countIn(rest, /\((\d{1,2})\s+Year\s+Term\)/iu),
        officeCode: card.officeCode,
      };
      code = null;
    } else if (
      office === null ||
      !drawn ||
      card.afterBreak ||
      (card.officeCode !== null && code !== null && card.officeCode !== code)
    ) {
      office = { ...unknown, officeCode: card.officeCode };
    }
    code = card.officeCode ?? code;
    for (const holder of card.holderBlocks) {
      const children = holder.children();
      const person = children.length < 2 ? '' : words(children.first().text());
      const dates = children.length < 2 ? '' : words(children.last().text());
      const vacant = /\b(?:vacant|vacancy|unfilled|no\s+candidate)\b/iu.test(person);
      const match = HOLDER_LINE_RE.exec(person);
      blocks.push({
        ...office,
        name: vacant ? '' : words(match?.[1] ?? ''),
        party: vacant ? null : (match?.[2]?.toUpperCase() ?? null),
        termBegin: dateAfter(dates, 'Commences'),
        termEnd: dateAfter(dates, 'Expires'),
        nextElection: dateAfter(dates, 'Next\\s+Election'),
        status: vacant ? 'vacant' : /\*Appointed\*/iu.test(person) ? 'appointed' : '',
      });
    }
  }
  return blocks;
}

/** The clean blocks of one county's page and the day it was last updated; null for another page. */
export function readOhioBoeBlocks(
  html: string,
  opts: { readonly readOn: string; readonly maxStaleDays?: number },
): { readonly asOf: string; readonly blocks: readonly OhioBoeBlock[] } | null {
  if (!isValidIsoDate(opts.readOn) || isOhioBoeMaintenancePage(html)) return null;
  const $ = load(html);
  const stamps = [
    ...words($('body').text()).matchAll(
      /The Elected Official Information was last updated:\s*(\d{1,2}\/\d{1,2}\/(?:20)?\d\d)\s+\d{1,2}:\d\d:\d\d\s+[AP]M/gu,
    ),
  ];
  const asOf = parseUsDate(stamps[0]?.[1] ?? '');
  if (stamps.length !== 1 || asOf === null) return null;
  if (!isFreshOhioBoePage(asOf, opts.readOn, opts.maxStaleDays)) return null;
  return { asOf, blocks: ohioBoeBlocks($) };
}

/** Whether a page's own date is at most `maxStaleDays` before the day it was read. */
export function isFreshOhioBoePage(
  asOf: string,
  readOn: string,
  maxStaleDays: number = MAX_STALE_DAYS,
): boolean {
  return asOf <= readOn && Date.parse(readOn) - Date.parse(asOf) <= maxStaleDays * 86_400_000;
}

/** One office of one county's page, whatever ward or term its heading adds. */
export function ohioOfficeKey(row: Pick<DirectoryRow, 'unit' | 'officeTitle' | 'seat'>): string {
  return [row.unit.kind ?? '', row.unit.name, row.officeTitle ?? '', row.seat ?? '']
    .join(SEP)
    .toLowerCase();
}

/** Seats a whole board of each kind can have; another number belongs to a part of the board. */
function boardSizeOf(kind: string | null, title: string, seats: number | null): number | null {
  if (seats === null) return null;
  if (kind === 'township' || title === 'County Commissioner') return seats === 3 ? seats : null;
  if (kind === 'village' || kind === 'school_district')
    return seats >= 5 && seats <= 9 ? seats : null;
  return null;
}

/**
 * The people in office on `today` as directory rows. An office with more people than its printed
 * seats is withheld whole. `readOn` is the day the page was read, which can lie before `today`.
 */
export function ohioBoeRows(
  blocks: readonly OhioBoeBlock[],
  opts: {
    readonly county: string;
    readonly sourceUrl: string;
    readonly readOn: string;
    readonly today: string;
    readonly asOf: string;
  },
): Omit<ParsedOhioBoeReport, 'asOf'> {
  const counts = {
    offices: 0,
    vacant: 0,
    skippedNonLocal: 0,
    skippedAppointedStaff: 0,
    noOffice: 0,
    noPlace: 0,
    overSeats: 0,
    invalid: 0,
    accepted: 0,
  };
  const groups = new Map<string, OhioBoeBlock[]>();
  for (const block of blocks) {
    const key = [block.title, block.officeCode ?? '', block.totalSeats ?? ''].join(SEP);
    const group = groups.get(key);
    if (group === undefined) groups.set(key, [block]);
    else group.push(block);
  }
  counts.offices = groups.size;

  const unknownCodes = new Set<string>();
  const kept: { readonly office: OhioOffice; readonly rows: readonly ParsedOhioBoeRow[] }[] = [];
  const offices = new Map<string, number>();
  const answer = (office: OhioOffice, people: number): void => {
    const key = ohioOfficeKey(office);
    offices.set(key, (offices.get(key) ?? 0) + people);
  };
  for (const group of groups.values()) {
    const head = group[0];
    if (head === undefined) continue;
    const people = group.filter((block) => block.status !== 'vacant');
    counts.vacant += group.length - people.length;
    const office = classifyOhioOfficeHeading(head.title, opts.county, head.officeCode);
    if (office === null) {
      counts.invalid += people.length;
      continue;
    }
    if (typeof office === 'string') {
      if (office === 'non_local') counts.skippedNonLocal += people.length;
      else if (office === 'appointed_staff') counts.skippedAppointedStaff += people.length;
      else if (office === 'no_office') counts.noOffice += people.length;
      else {
        counts.noPlace += people.length;
        if (head.officeCode !== null) unknownCodes.add(head.officeCode);
      }
      continue;
    }

    if (people.length < group.length) answer(office, Infinity);

    // Retain rows whose printed start has arrived and whose end is within the one-year reader
    // floor so stage 9 decides past-term holds when no successor has taken office yet.
    let sitting = people.filter((block) => {
      const current =
        block.termEnd !== null &&
        !isTermEndBeyondReaderFloor(block.termEnd, opts.today) &&
        (block.termBegin === null || block.termBegin <= opts.today);
      if (!current) counts.invalid += 1;
      return current;
    });
    // On a change of office where both the outgoing and incoming terms appear together, prefer
    // the newly commenced holder so the old term does not trip the over-seat guard.
    if (head.totalSeats !== null && sitting.length > head.totalSeats) {
      sitting = sitting.filter(
        (block) =>
          !sitting.some(
            (other) =>
              other !== block &&
              other.termBegin !== null &&
              block.termEnd !== null &&
              other.termBegin >= block.termEnd,
          ),
      );
    }

    const rows: ParsedOhioBoeRow[] = [];
    const seen = new Set<string>();
    for (const block of sitting) {
      const holder = BLOCKED_HOLDER_RE.test(block.name) ? null : holderName(block.name);
      if (
        holder === null ||
        holder.first === null ||
        holder.last === null ||
        hasUnsafeComma(block.name, holder)
      ) {
        counts.invalid += 1;
        continue;
      }
      const nameKey = holder.full.toLowerCase();
      if (seen.has(nameKey)) continue;
      seen.add(nameKey);
      const isAppointed = block.status === 'appointed';
      const election = block.nextElection;
      const quote = [
        block.title,
        `${block.name}${block.party === null ? '' : ` (${block.party})`}${isAppointed ? ' *Appointed*' : ''}`,
        `${block.termBegin === null ? '' : `Commences: ${block.termBegin} `}Expires: ${block.termEnd ?? ''}`,
      ].join(SEP);
      rows.push({
        officeCode: block.officeCode,
        dedupeKey: [
          office.unit.kind ?? '',
          office.unit.name.toLowerCase(),
          // Township names repeat from county to county; no township lies in two counties.
          office.unit.kind === 'township' ? opts.county.toLowerCase() : '',
          office.officeTitle.toLowerCase(),
          (office.seat ?? '').toLowerCase(),
          nameKey,
        ].join('|'),
        row: directoryRow({
          directory: OH_BOE_LOOKUP.key,
          unit: office.unit,
          officeTitle: office.officeTitle,
          bodyName: office.bodyName,
          seat: office.seat,
          holder,
          party: block.party === null ? null : (PARTY_MAP[block.party] ?? null),
          termStart: isAppointed ? null : block.termBegin,
          termEnd: block.termEnd,
          termYears: block.termYears,
          selection: isAppointed ? 'appointed' : office.defaultSelection,
          electionMonth: election === null ? null : Number.parseInt(election.slice(5, 7), 10),
          electionYears: election === null ? [] : [Number.parseInt(election.slice(0, 4), 10)],
          bodySize: office.wholeBody
            ? boardSizeOf(office.unit.kind, office.officeTitle, head.totalSeats)
            : null,
          sourceUrl: opts.sourceUrl,
          quote,
          readOn: opts.readOn,
          asOf: opts.asOf,
        }),
      });
    }

    // Board-size safety: withhold the office when more people sit than it has seats.
    if (head.totalSeats !== null && head.totalSeats >= 1 && rows.length > head.totalSeats) {
      counts.overSeats += rows.length;
      continue;
    }
    if (rows.length > 0) answer(office, rows.length);
    kept.push({ office, rows });
  }

  // A board under two headings has the seats of both, so neither heading gives its size.
  const boards = new Map<string, number>();
  const boardOf = (office: OhioOffice) =>
    [office.unit.kind ?? '', office.unit.name, office.officeTitle].join(SEP);
  for (const { office } of kept) {
    boards.set(boardOf(office), (boards.get(boardOf(office)) ?? 0) + 1);
  }
  const rows = kept.flatMap(({ office, rows: own }) =>
    boards.get(boardOf(office)) === 1
      ? own
      : own.map((item) => ({ ...item, row: { ...item.row, bodySize: null } })),
  );
  counts.accepted = rows.length;
  return { rows, counts, unknownCodes: [...unknownCodes].sort(byteOrder), offices };
}

const NO_ROWS = {
  rows: [],
  counts: {
    offices: 0,
    vacant: 0,
    skippedNonLocal: 0,
    skippedAppointedStaff: 0,
    noOffice: 0,
    noPlace: 0,
    overSeats: 0,
    invalid: 0,
    accepted: 0,
  },
  unknownCodes: [],
  offices: new Map<string, number>(),
} as const;

/**
 * Parses an Ohio lookup.boe.ohio.gov X3 (or compatible) HTML report into validated `DirectoryRow`
 * records, stripping all address/phone/email divs strictly in memory.
 */
export function parseOhioBoeLookupHtml(
  html: string,
  opts: {
    readonly county: string;
    readonly sourceUrl: string;
    readonly readOn: string;
    readonly category?: string;
    readonly maxStaleDays?: number;
  },
): ParsedOhioBoeReport {
  const page = readOhioBoeBlocks(html, opts);
  if (page === null) return { asOf: null, ...NO_ROWS };
  return {
    asOf: page.asOf,
    ...ohioBoeRows(page.blocks, { ...opts, today: opts.readOn, asOf: page.asOf }),
  };
}

/**
 * One row for each person and office, of one county's page or of several that spell a name alike,
 * keeping the row with the latest termStart (or latest termEnd as tie-breaker).
 */
export function mergeOhioBoeCountyRows(rows: readonly ParsedOhioBoeRow[]): DirectoryRow[] {
  const best = new Map<string, DirectoryRow>();
  for (const item of rows) {
    const existing = best.get(item.dedupeKey);
    if (existing === undefined) {
      best.set(item.dedupeKey, item.row);
      continue;
    }
    const existingStart = existing.termStart ?? '';
    const candidateStart = item.row.termStart ?? '';
    const existingEnd = existing.termEnd ?? '';
    const candidateEnd = item.row.termEnd ?? '';
    if (
      candidateStart > existingStart ||
      (candidateStart === existingStart && candidateEnd > existingEnd)
    ) {
      best.set(item.dedupeKey, item.row);
    }
  }
  return [...best.values()].sort(
    (a, b) =>
      byteOrder(a.unit.name, b.unit.name) ||
      byteOrder(a.officeTitle ?? '', b.officeTitle ?? '') ||
      byteOrder(a.holder?.full ?? '', b.holder?.full ?? ''),
  );
}

async function fetchOhioBoeScreen(
  ctx: RunContext,
  url: string,
  county: string,
  form?: string,
): Promise<{ readonly kind: 'ok'; readonly html: string } | FetchFailure> {
  const chunks: Uint8Array[] = [];
  const result = await ctx.fetcher.stream(
    {
      url,
      class: 'adapter',
      transientStream: true,
      state: 'OH',
      maxBytes: MAX_BYTES,
      followRedirect: () => false,
      ...(form === undefined
        ? {}
        : {
            method: 'POST' as const,
            headers: { 'content-type': 'application/x-www-form-urlencoded' },
            body: Buffer.from(form),
          }),
    },
    async (body) => {
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array)) return 'abort';
        chunks.push(chunk);
      }
      return 'done';
    },
  );
  if (result.kind !== 'streamed') return failureOf(url, result);
  if (result.finalUrl !== url || result.aborted || result.status !== 200) {
    return { kind: 'fetch_error', url };
  }
  const html = new TextDecoder().decode(Buffer.concat(chunks));
  const $ = load(html);
  const title = words($('title').text()).replace(/\s*,\s*Ohio,?$/u, '');
  if (
    isOhioBoeMaintenancePage(html) ||
    (title !== '' && title !== `Elected Officials - ${county}`) ||
    $('a')
      .toArray()
      .some((a) => /\b(?:terms|use policy|conditions)\b/iu.test($(a).text()))
  ) {
    return { kind: 'refused', url, status: 200 };
  }
  return { kind: 'ok', html };
}

/** Reads Ohio county BOE lookup X3 reports across the configured counties. */
export async function readOhioBoeLookup(
  ctx: RunContext,
  opts?: {
    readonly counties?: readonly OhioBoeCounty[];
    readonly category?: string;
  },
): Promise<DirectoryRead> {
  const directory = OH_BOE_LOOKUP.key;
  const counties = opts?.counties ?? OH_BOE_LOOKUP_COUNTIES;
  const category = opts?.category ?? OH_BOE_DEFAULT_CATEGORY;

  const collected: DirectoryRow[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  let documents = 0;
  let unread = 0;

  for (const entry of counties) {
    const url = ohioBoeCountyUrl(entry.slug);
    const first = await fetchOhioBoeScreen(ctx, url, entry.county);
    if (first.kind !== 'ok') {
      if (first.kind === 'deferred') return { kind: 'deferred', directory };
      if (first.kind === 'refused') refused.push(url);
      else failed.push(url);
      continue;
    }
    const form = buildOhioBoeFormBody(first.html, category);
    if (form === null) {
      failed.push(url);
      continue;
    }
    const second = await fetchOhioBoeScreen(ctx, url, entry.county, form);
    if (second.kind !== 'ok') {
      if (second.kind === 'deferred') return { kind: 'deferred', directory };
      if (second.kind === 'refused') refused.push(url);
      else failed.push(url);
      continue;
    }
    documents += 2;
    const parsed = parseOhioBoeLookupHtml(second.html, {
      county: entry.county,
      sourceUrl: url,
      readOn: ctx.today,
      category,
    });
    unread += parsed.counts.invalid + parsed.counts.overSeats + parsed.counts.noPlace;
    // Each county keeps its own rows: two counties spell one person's name in two ways, so a town or
    // district they share is settled for the whole office, not name by name.
    collected.push(...mergeOhioBoeCountyRows(parsed.rows));
  }

  if (documents === 0) {
    if (refused.length > 0 && failed.length === 0) {
      return readFailure(directory, {
        kind: 'refused',
        url: refused[0] ?? OH_BOE_LOOKUP.url,
        status: null,
      });
    }
    return readFailure(directory, { kind: 'fetch_error', url: failed[0] ?? OH_BOE_LOOKUP.url });
  }

  const { rows, droppedContact } = cleanRows(collected);
  if (rows.length === 0) {
    return { kind: 'format', directory, url: OH_BOE_LOOKUP.url };
  }
  return {
    kind: 'ok',
    directory,
    rows,
    counts: countsOf(rows, documents, droppedContact, unread),
    refused,
    failed,
    unreadLines: [],
  };
}
