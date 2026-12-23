// Sitting Ohio party committee & county chair rosters:
// 1. Muskingum County Board of Elections Democratic Central Committee (ORC § 3517.03, 2024-2028)
// 2. Muskingum County Board of Elections Republican Central Committee (ORC § 3517.03, 2026-2030)
// 3. Ohio Democratic County Chairs Association directory of sitting county chairs (88 counties)
// Drops all addresses, phone numbers, email addresses, and social links at parse time.
import { nameKey } from '@citizenrun/shared';
import { load } from 'cheerio';
import type { CheerioAPI } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  hasUnsafeComma,
  holderName,
  readFailure,
  rowCarriesContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, HolderName } from './types.ts';

export const SOURCE_IDS = ['oh-democratic-county-chairs'] as const;

const MUSKINGUM_URL = 'https://lookup.boe.ohio.gov/vtrapp/muskingum/cnm.aspx';
const OHDCCA_URL = 'https://www.ohiodcca.org/who-we-are/find-your-county-chair/';
const SEP = ' … ';
const HIDDEN = ['__VIEWSTATE', '__VIEWSTATEGENERATOR', '__EVENTVALIDATION'] as const;

export const OH_MUSKINGUM_DEMOCRATIC_COMMITTEE: DirectorySource = {
  key: 'oh-muskingum-democratic-central-committee',
  state: 'OH',
  name: 'Elected Officials, DEM CENT COMM (Muskingum County)',
  publisher: 'Muskingum County Board of Elections',
  url: MUSKINGUM_URL,
  hosts: ['lookup.boe.ohio.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-23' },
  fields: ['officeTitle', 'seat', 'holder', 'party', 'termStart', 'termEnd', 'selection', 'asOf'],
  notes:
    'Official Muskingum County Board of Elections Democratic Central Committee report (category 18). Reads only seat label, sitting member name, appointment flag, and current term dates; drops all address, phone, and email divs at parse time.',
};

export const OH_MUSKINGUM_REPUBLICAN_COMMITTEE: DirectorySource = {
  key: 'oh-muskingum-republican-central-committee',
  state: 'OH',
  name: 'Elected Officials, REP CENT COMM (Muskingum County)',
  publisher: 'Muskingum County Board of Elections',
  url: MUSKINGUM_URL,
  hosts: ['lookup.boe.ohio.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-23' },
  fields: ['officeTitle', 'seat', 'holder', 'party', 'termStart', 'termEnd', 'selection', 'asOf'],
  notes:
    'Official Muskingum County Board of Elections Republican Central Committee report (category 20). Reads only seat label, sitting member name, appointment flag, and current term dates; drops all address, phone, and email divs at parse time.',
};

export const OH_DEMOCRATIC_COUNTY_CHAIRS: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'OH',
  name: 'County Chairs | Ohio Democratic County Chairs Association',
  publisher: 'Ohio Democratic County Chairs Association',
  url: OHDCCA_URL,
  hosts: ['www.ohiodcca.org'],
  form: 'html',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-23' },
  fields: ['officeTitle', 'holder', 'party'],
  notes:
    'Directory of sitting Ohio Democratic County Party Chairs across Ohio counties. Reads only County, First Name, and Last Name from the county chairs table; drops email, website, and social columns and ignores the county headquarters table.',
};

export const OH_PARTY_BATCH8_SOURCES: readonly DirectorySource[] = [
  OH_MUSKINGUM_DEMOCRATIC_COMMITTEE,
  OH_MUSKINGUM_REPUBLICAN_COMMITTEE,
  OH_DEMOCRATIC_COUNTY_CHAIRS,
] as const;

const OHIO_COUNTIES = new Set<string>([
  'Adams',
  'Allen',
  'Ashland',
  'Ashtabula',
  'Athens',
  'Auglaize',
  'Belmont',
  'Brown',
  'Butler',
  'Carroll',
  'Champaign',
  'Clark',
  'Clermont',
  'Clinton',
  'Columbiana',
  'Coshocton',
  'Crawford',
  'Cuyahoga',
  'Darke',
  'Defiance',
  'Delaware',
  'Erie',
  'Fairfield',
  'Fayette',
  'Franklin',
  'Fulton',
  'Gallia',
  'Geauga',
  'Greene',
  'Guernsey',
  'Hamilton',
  'Hancock',
  'Hardin',
  'Harrison',
  'Henry',
  'Highland',
  'Hocking',
  'Holmes',
  'Huron',
  'Jackson',
  'Jefferson',
  'Knox',
  'Lake',
  'Lawrence',
  'Licking',
  'Logan',
  'Lorain',
  'Lucas',
  'Madison',
  'Mahoning',
  'Marion',
  'Medina',
  'Meigs',
  'Mercer',
  'Miami',
  'Monroe',
  'Montgomery',
  'Morgan',
  'Morrow',
  'Muskingum',
  'Noble',
  'Ottawa',
  'Paulding',
  'Perry',
  'Pickaway',
  'Pike',
  'Portage',
  'Preble',
  'Putnam',
  'Richland',
  'Ross',
  'Sandusky',
  'Scioto',
  'Seneca',
  'Shelby',
  'Stark',
  'Summit',
  'Trumbull',
  'Tuscarawas',
  'Union',
  'Van Wert',
  'Vinton',
  'Warren',
  'Washington',
  'Wayne',
  'Williams',
  'Wood',
  'Wyandot',
]);

const NON_INCUMBENT =
  /\b(?:vacan\w*|open|unfilled|unknown|pending|resigned|deceased|interim|acting|former|removed|tbd|none|contact|hq|headquarters|office)\b/iu;

const MEMBER_RE =
  /^((?:[\p{L}.’'-]+|["“][\p{L}'’.-]+["”]|['‘][\p{L}'’.-]+['’]|\([\p{L}'’.-]{2,}\))(?: (?:[\p{L}.’'-]+|["“][\p{L}'’.-]+["”]|['‘][\p{L}'’.-]+['’]|\([\p{L}'’.-]{2,}\)))*(?:, (?:Jr\.?|Junior|Sr\.?|Senior|II|III|IV|V|VI))?) \(([DR])\)( \*Appointed\*)?$/u;

function validDay(day: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(day)) return false;
  const t = Date.parse(day);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === day;
}

function parseUsDate(raw: string): string | null {
  const m = /^(\d{1,2})\/(\d{1,2})\/((?:20)?\d{2})$/u.exec(raw.trim());
  if (!m?.[1] || !m[2] || !m[3]) return null;
  const year = m[3].length === 2 ? '20' + m[3] : m[3];
  const iso = year + '-' + m[1].padStart(2, '0') + '-' + m[2].padStart(2, '0');
  return validDay(iso) ? iso : null;
}

function cleanPerson(raw: string): HolderName | null {
  const cleaned = words(raw.replaceAll('\u00a0', ' ').replace(/[‘’]/gu, "'"));
  if (!cleaned || NON_INCUMBENT.test(cleaned)) return null;
  const holder = holderName(cleaned);
  if (!holder || holder.full !== cleaned || !holder.first || !holder.last) return null;
  if (hasUnsafeComma(cleaned, holder)) return null;
  return holder;
}

function personId(holder: HolderName): string {
  return (
    nameKey(holder.first, holder.last) ??
    holder.full
      .normalize('NFKC')
      .toLowerCase()
      .replace(/[^\p{L}]/gu, '')
  );
}

// --- 1 & 2. Muskingum County BOE Democratic & Republican Central Committees ---

type MuskingumSpec = {
  readonly key: string;
  readonly party: 'democratic' | 'republican';
  readonly partyLetter: 'D' | 'R';
  readonly partyLabel: 'Democratic' | 'Republican';
  readonly categoryValue: '18' | '20';
  readonly categoryText: 'DEM CENT COMM' | 'REP CENT COMM';
  readonly headingRe: RegExp;
};

const MUSKINGUM_DEM_SPEC: MuskingumSpec = {
  key: OH_MUSKINGUM_DEMOCRATIC_COMMITTEE.key,
  party: 'democratic',
  partyLetter: 'D',
  partyLabel: 'Democratic',
  categoryValue: '18',
  categoryText: 'DEM CENT COMM',
  // Official BOE page spells two townships "Demoratic Central Committee".
  headingRe: /^Democ?ratic Central Committee\s*-\s*(.+)$/iu,
};

const MUSKINGUM_REP_SPEC: MuskingumSpec = {
  key: OH_MUSKINGUM_REPUBLICAN_COMMITTEE.key,
  party: 'republican',
  partyLetter: 'R',
  partyLabel: 'Republican',
  categoryValue: '20',
  categoryText: 'REP CENT COMM',
  headingRe: /^Republican Central Committee\s*-\s*(.+)$/iu,
};

function hasMuskingumForm($: CheerioAPI, spec: MuskingumSpec, selected: boolean): boolean {
  const form = $('form');
  const select = form.find('select[name="cmbDistrictCat"]');
  const option = select.find('option[value="' + spec.categoryValue + '"]');
  return (
    form.length === 1 &&
    form.attr('action') === './cnm.aspx' &&
    form.attr('method')?.toLowerCase() === 'post' &&
    select.length === 1 &&
    option.length === 1 &&
    words(option.text()) === spec.categoryText &&
    (!selected || (option.is(':selected') && select.find(':selected').length === 1))
  );
}

export function muskingumFormBody(html: string, party: 'democratic' | 'republican'): string | null {
  const spec = party === 'democratic' ? MUSKINGUM_DEM_SPEC : MUSKINGUM_REP_SPEC;
  const $ = load(html);
  if (
    !hasMuskingumForm($, spec, false) ||
    $('form input[type=radio][name=output][value=rdo_screen]').length !== 1 ||
    $('form input[type=submit][name=btnsubmit][value="Display Officials"]').length !== 1
  ) {
    return null;
  }
  const body = new URLSearchParams();
  for (const name of HIDDEN) {
    const field = $('form input[type=hidden][name="' + name + '"]');
    const value = field.attr('value');
    if (field.length !== 1 || !value) return null;
    body.set(name, value);
  }
  body.set('output', 'rdo_screen');
  body.set('cmbDistrictCat', spec.categoryValue);
  body.set('btnsubmit', 'Display Officials');
  return body.toString();
}

export function parseMuskingumCentralCommittee(
  html: string,
  day: string,
  party: 'democratic' | 'republican',
): DirectoryRead {
  const spec = party === 'democratic' ? MUSKINGUM_DEM_SPEC : MUSKINGUM_REP_SPEC;
  const invalid = { kind: 'format', directory: spec.key, url: MUSKINGUM_URL } as const;
  const $ = load(html);
  const titleText = words($('title').text()).replace(/\s*,\s*Ohio,?$/iu, '');
  if (
    titleText !== 'Elected Officials - Muskingum' ||
    $('a')
      .toArray()
      .some((a) => /\b(?:terms|use policy|conditions)\b/iu.test($(a).text()))
  ) {
    return { kind: 'refused', directory: spec.key, url: MUSKINGUM_URL, status: 200 };
  }

  const cards = $('.officeWrap');
  const stamps = [
    ...words($('body').text()).matchAll(
      /The Elected Official Information was last updated: (\d\d?\/\d\d?\/(?:20)?\d\d) (?:0?[1-9]|1[0-2]):[0-5]\d:[0-5]\d [AP]M/gu,
    ),
  ];
  const asOf = parseUsDate(stamps[0]?.[1] ?? '');
  if (
    !hasMuskingumForm($, spec, true) ||
    !validDay(day) ||
    stamps.length !== 1 ||
    !asOf ||
    asOf > day ||
    Date.parse(day) - Date.parse(asOf) > 7 * 86_400_000 ||
    cards.length === 0
  ) {
    return invalid;
  }

  const unitName = `Muskingum County ${spec.partyLabel} Party`;
  const seenSeats = new Set<string>();
  const duplicateSeats = new Set<string>();
  const parsed: {
    readonly seat: string;
    readonly holder: HolderName;
    readonly termStart: string;
    readonly termEnd: string;
    readonly appointed: boolean;
    readonly quote: string;
  }[] = [];
  let vacant = 0;

  for (const card of cards.toArray()) {
    const heading = $(card).find('.officeHeader h2');
    const label = heading.find('span');
    const title = words(label.text());
    const data = $(card).find('.officeData');
    const fields = data.children();
    const person = fields.first();
    const line = words(person.text());

    const mTitle = spec.headingRe.exec(title);
    const seat = mTitle?.[1] ? words(mTitle[1]) : '';
    if (!seat) continue;

    const header = words(heading.text());
    if (/\bVacanc(?:y|ies):\s*[1-9]/iu.test(header) || /\bVacant Seat\b/iu.test(line)) {
      vacant++;
      continue;
    }

    const tail = header.slice(title.length).trim();
    if (
      heading.length !== 1 ||
      label.length !== 1 ||
      !header.startsWith(title) ||
      !/^\((?:2|4) Year Term\)(?:\s+Total Seats:\s*1)?$/u.test(tail) ||
      data.length !== 1 ||
      fields.length !== 4 ||
      person.children().length !== 0
    ) {
      continue;
    }

    const member = MEMBER_RE.exec(line);
    if (!member?.[1] || member[2] !== spec.partyLetter) continue;

    const seatKey = seat.toLowerCase();
    if (seenSeats.has(seatKey)) {
      duplicateSeats.add(seatKey);
      continue;
    }
    seenSeats.add(seatKey);

    const holder = cleanPerson(member[1]);
    const dates =
      /^(Commences: (\d\d?\/\d\d?\/20\d\d) Expires: (\d\d?\/\d\d?\/20\d\d))(?:\s+Next Election: \d\d?\/\d\d?\/20\d\d)?$/iu.exec(
        words(fields.last().text()),
      );
    const termStart = parseUsDate(dates?.[2] ?? '');
    const termEnd = parseUsDate(dates?.[3] ?? '');
    if (
      !holder ||
      !dates?.[1] ||
      !termStart ||
      !termEnd ||
      termStart > asOf ||
      termEnd <= day ||
      Date.parse(termEnd) - Date.parse(termStart) > 1500 * 86_400_000
    ) {
      continue;
    }

    parsed.push({
      seat,
      holder,
      termStart,
      termEnd,
      appointed: Boolean(member[3]),
      quote: [title, line, dates[1]].join(SEP),
    });
  }

  const candidates: DirectoryRow[] = [];
  for (const item of parsed) {
    if (duplicateSeats.has(item.seat.toLowerCase())) continue;
    const row = directoryRow({
      directory: spec.key,
      unit: { state: 'OH', kind: null, name: unitName, county: 'Muskingum County' },
      officeTitle: `County Central Committee Member, ${item.seat}`,
      seat: item.seat,
      holder: item.holder,
      party: spec.party,
      selection: item.appointed ? 'appointed' : null,
      termStart: item.appointed ? null : item.termStart,
      termEnd: item.termEnd,
      sourceUrl: MUSKINGUM_URL,
      quote: item.quote,
      readOn: day,
      asOf,
    });
    if (!rowCarriesContact(row)) candidates.push(row);
  }

  const { rows, droppedContact } = cleanRows(candidates);
  if (!rows.length && cards.length !== vacant) return invalid;
  return {
    kind: 'ok',
    directory: spec.key,
    rows,
    counts: countsOf(rows, 2, droppedContact, Math.max(0, cards.length - rows.length - vacant)),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

// --- 3. Ohio Democratic County Chairs Association ---

export function ohioDccaPeriod(day: string): boolean {
  return validDay(day) && day >= '2026-01-01' && day < '2028-07-01';
}

export function parseOhioDemocraticChairs(html: string, day: string): DirectoryRead {
  const key = OH_DEMOCRATIC_COUNTY_CHAIRS.key;
  const invalid = { kind: 'format', directory: key, url: OHDCCA_URL } as const;
  if (!ohioDccaPeriod(day)) return invalid;

  const $ = load(html);
  if (!/County Chairs/iu.test(words($('title').text()))) return invalid;

  // Locate the specific County Chairs table (ignore County Party HQ address table).
  const chairTables = $('table')
    .toArray()
    .filter((tbl) => {
      const headerRow = $(tbl)
        .find('tr')
        .toArray()
        .find((tr) => {
          const cells = $(tr)
            .find('th,td')
            .toArray()
            .map((c) => words($(c).text()));
          return cells[0] === 'County' && cells[1] === 'First Name' && cells[2] === 'Last Name';
        });
      return headerRow !== undefined;
    });

  if (chairTables.length !== 1 || !chairTables[0]) return invalid;

  const trs = $(chairTables[0]).find('tr').toArray();
  const seenCounties = new Set<string>();
  const duplicateCounties = new Set<string>();
  const parsed: {
    readonly county: string;
    readonly holder: HolderName;
    readonly quote: string;
  }[] = [];
  let dataRows = 0;

  for (const tr of trs) {
    const cells = $(tr)
      .find('td')
      .toArray()
      .map((td) => words($(td).text()));
    if (cells.length < 3) continue;
    const county = cells[0] ?? '';
    const first = cells[1] ?? '';
    const last = cells[2] ?? '';
    if (county === 'County' && first === 'First Name') continue;
    if (!OHIO_COUNTIES.has(county)) continue;
    dataRows++;

    if (!first || !last) continue;
    const holder = cleanPerson(first + ' ' + last);
    if (!holder) continue;

    if (seenCounties.has(county)) {
      duplicateCounties.add(county);
      continue;
    }
    seenCounties.add(county);

    parsed.push({
      county,
      holder,
      quote: [county + ' County', holder.full, 'County Chair'].join(SEP),
    });
  }

  if (parsed.length < 40) return invalid;

  const seenPeople = new Set<string>();
  const ambiguousPeople = new Set<string>();
  for (const item of parsed) {
    const pk = personId(item.holder);
    if (seenPeople.has(pk)) ambiguousPeople.add(pk);
    seenPeople.add(pk);
  }

  const candidates: DirectoryRow[] = [];
  for (const item of parsed) {
    if (duplicateCounties.has(item.county) || ambiguousPeople.has(personId(item.holder))) continue;
    const unitName = `${item.county} County Democratic Party`;
    const row = directoryRow({
      directory: key,
      unit: { state: 'OH', kind: null, name: unitName, county: item.county + ' County' },
      officeTitle: 'County Chair',
      holder: item.holder,
      party: 'democratic',
      sourceUrl: OHDCCA_URL,
      quote: item.quote,
      readOn: day,
    });
    if (!rowCarriesContact(row)) candidates.push(row);
  }

  const { rows, droppedContact } = cleanRows(candidates);
  if (!rows.length) return invalid;
  return {
    kind: 'ok',
    directory: key,
    rows,
    counts: countsOf(rows, 1, droppedContact, Math.max(0, dataRows - rows.length)),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

// --- Network Readers ---

async function fetchStreamHtml(
  ctx: RunContext,
  directory: string,
  url: string,
  maxBytes: number,
  form?: string,
): Promise<string | DirectoryRead> {
  const parts: Uint8Array[] = [];
  let total = 0;
  const result = await ctx.fetcher.stream(
    {
      url,
      state: 'OH',
      class: 'adapter',
      transientStream: true,
      maxBytes,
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
        total += chunk.byteLength;
        if (total > maxBytes) return 'abort';
        parts.push(chunk);
      }
      return 'done';
    },
  );
  if (result.kind !== 'streamed') return readFailure(directory, failureOf(url, result));
  if (result.aborted || result.status !== 200 || result.finalUrl !== url) {
    return { kind: 'fetch_error', directory, url };
  }
  return new TextDecoder().decode(Buffer.concat(parts));
}

async function readMuskingumParty(
  ctx: RunContext,
  party: 'democratic' | 'republican',
): Promise<DirectoryRead> {
  const key =
    party === 'democratic'
      ? OH_MUSKINGUM_DEMOCRATIC_COMMITTEE.key
      : OH_MUSKINGUM_REPUBLICAN_COMMITTEE.key;
  const first = await fetchStreamHtml(ctx, key, MUSKINGUM_URL, 2_000_000);
  if (typeof first !== 'string') return first;
  const form = muskingumFormBody(first, party);
  if (!form) return { kind: 'format', directory: key, url: MUSKINGUM_URL };
  const second = await fetchStreamHtml(ctx, key, MUSKINGUM_URL, 4_000_000, form);
  if (typeof second !== 'string') return second;
  return parseMuskingumCentralCommittee(second, ctx.today, party);
}

export function readMuskingumDemocraticCommittee(ctx: RunContext): Promise<DirectoryRead> {
  return readMuskingumParty(ctx, 'democratic');
}

export function readMuskingumRepublicanCommittee(ctx: RunContext): Promise<DirectoryRead> {
  return readMuskingumParty(ctx, 'republican');
}

export async function readOhioDemocraticChairs(ctx: RunContext): Promise<DirectoryRead> {
  const key = OH_DEMOCRATIC_COUNTY_CHAIRS.key;
  if (!ohioDccaPeriod(ctx.today)) return { kind: 'not_found', directory: key, url: OHDCCA_URL };
  const html = await fetchStreamHtml(ctx, key, OHDCCA_URL, 1_500_000);
  if (typeof html !== 'string') return html;
  return parseOhioDemocraticChairs(html, ctx.today);
}
