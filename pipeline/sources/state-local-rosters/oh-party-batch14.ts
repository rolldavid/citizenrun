// Sitting Hardin County, Ohio Democratic and Republican Central Committee rosters
// published by the Hardin County Board of Elections on lookup.boe.ohio.gov (ORC § 3517.03).
// Reads only committee heading, sitting member name, appointment flag, and current term dates;
// street addresses, phone numbers, and email addresses are dropped at parse time.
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

export const SOURCE_IDS = [
  'oh-hardin-democratic-central-committee',
  'oh-hardin-republican-central-committee',
] as const;

const HARDIN_URL = 'https://lookup.boe.ohio.gov/vtrapp/hardin/cnm.aspx';
const CATEGORY_VALUE = '21';
const CATEGORY_TEXT = 'CENTRAL COMMITTEE MEMBERS';
const SEP = ' … ';
const HIDDEN = ['__VIEWSTATE', '__VIEWSTATEGENERATOR', '__EVENTVALIDATION'] as const;

export const OH_HARDIN_DEMOCRATIC_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'OH',
  name: 'Elected Officials, Central Committee Members — Democratic (Hardin County)',
  publisher: 'Hardin County Board of Elections',
  url: HARDIN_URL,
  hosts: ['lookup.boe.ohio.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-23' },
  fields: [
    'officeTitle',
    'bodyName',
    'seat',
    'holder',
    'party',
    'termStart',
    'termEnd',
    'selection',
    'asOf',
  ],
  notes:
    'Official Hardin County Board of Elections Central Committee Members report (category 21), Democratic seats. Reads only committee header, member name, appointment flag, and term dates; drops all address, phone, and email divs at parse time.',
};

export const OH_HARDIN_REPUBLICAN_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[1],
  state: 'OH',
  name: 'Elected Officials, Central Committee Members — Republican (Hardin County)',
  publisher: 'Hardin County Board of Elections',
  url: HARDIN_URL,
  hosts: ['lookup.boe.ohio.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-23' },
  fields: [
    'officeTitle',
    'bodyName',
    'seat',
    'holder',
    'party',
    'termStart',
    'termEnd',
    'selection',
    'asOf',
  ],
  notes:
    'Official Hardin County Board of Elections Central Committee Members report (category 21), Republican seats. Reads only committee header, member name, appointment flag, and term dates; drops all address, phone, and email divs at parse time.',
};

export const OH_PARTY_BATCH14_SOURCES: readonly DirectorySource[] = [
  OH_HARDIN_DEMOCRATIC_COMMITTEE,
  OH_HARDIN_REPUBLICAN_COMMITTEE,
] as const;

const NON_INCUMBENT =
  /\b(?:vacan\w*|open|unfilled|unknown|pending|resigned|deceased|interim|acting|former|removed|tbd|none)\b/iu;

const MEMBER_RE =
  /^((?:[\p{L}.’'-]+|["“][\p{L}'’.-]+["”]|['‘][\p{L}'’.-]+['’]|\([\p{L}'’.-]{2,}\))(?: (?:[\p{L}.’'-]+|["“][\p{L}'’.-]+["”]|['‘][\p{L}'’.-]+['’]|\([\p{L}'’.-]{2,}\)))*(?:, (?:Jr\.?|Junior|Sr\.?|Senior|II|III|IV|V|VI))?) \(([DR])\)( \*Appointed\*)?$/u;

const SUFFIX_CANON: Readonly<Record<string, string>> = {
  'JR.': 'Jr.',
  JR: 'Jr.',
  'SR.': 'Sr.',
  SR: 'Sr.',
  II: 'II',
  III: 'III',
  IV: 'IV',
  V: 'V',
  VI: 'VI',
};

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

function titleCaseToken(token: string): string {
  const upper = token.toUpperCase();
  if (SUFFIX_CANON[upper]) return SUFFIX_CANON[upper];
  if (/^[A-Z]\.?$/u.test(token)) return token.length === 1 ? token : token.toUpperCase();
  if (/^MC[A-Z]{2,}$/u.test(token)) {
    return 'Mc' + token.slice(2, 3) + token.slice(3).toLowerCase();
  }
  return token
    .split('-')
    .map((part) =>
      part
        .split("'")
        .map((sub) => (sub ? sub.slice(0, 1).toUpperCase() + sub.slice(1).toLowerCase() : ''))
        .join("'"),
    )
    .join('-');
}

function normalizeName(raw: string): string {
  const cleaned = words(raw.replaceAll('\u00a0', ' ').replace(/[‘’]/gu, "'"));
  if (!cleaned) return '';
  if (cleaned === cleaned.toUpperCase()) {
    return cleaned
      .split(' ')
      .map((tok) => {
        const comma = tok.endsWith(',');
        const core = comma ? tok.slice(0, -1) : tok;
        return titleCaseToken(core) + (comma ? ',' : '');
      })
      .join(' ');
  }
  return cleaned;
}

function cleanPerson(raw: string): HolderName | null {
  const cleaned = normalizeName(raw);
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

function hasHardinForm($: CheerioAPI, selected: boolean): boolean {
  const form = $('form');
  const select = form.find('select[name="cmbDistrictCat"]');
  const option = select.find('option[value="' + CATEGORY_VALUE + '"]');
  return (
    form.length === 1 &&
    form.attr('action') === './cnm.aspx' &&
    form.attr('method')?.toLowerCase() === 'post' &&
    select.length === 1 &&
    option.length === 1 &&
    words(option.text()) === CATEGORY_TEXT &&
    (!selected || (option.is(':selected') && select.find(':selected').length === 1))
  );
}

export function hardinFormBody(html: string): string | null {
  const $ = load(html);
  if (
    !hasHardinForm($, false) ||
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
  body.set('cmbDistrictCat', CATEGORY_VALUE);
  body.set('btnsubmit', 'Display Officials');
  return body.toString();
}

export function parseHardinCentralCommittee(
  html: string,
  day: string,
  party: 'democratic' | 'republican',
): DirectoryRead {
  const key = party === 'democratic' ? SOURCE_IDS[0] : SOURCE_IDS[1];
  const partyLetter = party === 'democratic' ? 'D' : 'R';
  const partyLabel = party === 'democratic' ? 'Democratic' : 'Republican';
  const invalid = { kind: 'format', directory: key, url: HARDIN_URL } as const;
  const $ = load(html);
  const titleText = words($('title').text()).replace(/\s*,\s*Ohio,?$/iu, '');
  if (
    titleText !== 'Elected Officials - Hardin' ||
    $('a')
      .toArray()
      .some((a) => /\b(?:terms|use policy|conditions)\b/iu.test($(a).text()))
  ) {
    return { kind: 'refused', directory: key, url: HARDIN_URL, status: 200 };
  }

  const cards = $('.officeWrap');
  const stamps = [
    ...words($('body').text()).matchAll(
      /The Elected Official Information was last updated: (\d\d?\/\d\d?\/(?:20)?\d\d) (?:0?[1-9]|1[0-2]):[0-5]\d:[0-5]\d [AP]M/gu,
    ),
  ];
  const asOf = parseUsDate(stamps[0]?.[1] ?? '');
  if (
    !hasHardinForm($, true) ||
    !validDay(day) ||
    stamps.length !== 1 ||
    !asOf ||
    asOf > day ||
    Date.parse(day) - Date.parse(asOf) > 14 * 86_400_000 ||
    cards.length === 0
  ) {
    return invalid;
  }

  const unitName = `Hardin County ${partyLabel} Party`;
  const bodyName = `Hardin County ${partyLabel} Central Committee`;
  const seenPeople = new Set<string>();
  const duplicatePeople = new Set<string>();
  const parsed: {
    readonly heading: string;
    readonly holder: HolderName;
    readonly termStart: string;
    readonly termEnd: string;
    readonly appointed: boolean;
    readonly quote: string;
  }[] = [];

  let activeSection: 'democratic' | 'republican' | null = null;
  let activeHeading = '';
  let vacant = 0;

  for (const card of cards.toArray()) {
    const headingEl = $(card).find('.officeHeader h2');
    const headingLabel = words(headingEl.find('span').text() || headingEl.text());
    if (/^Democrat(?:ic)? Central Committee/iu.test(headingLabel)) {
      activeSection = 'democratic';
      activeHeading = words(headingEl.find('span').text()) || 'Democrat Central Committee Person';
    } else if (/^Republican Central Committee/iu.test(headingLabel)) {
      activeSection = 'republican';
      activeHeading = words(headingEl.find('span').text()) || 'Republican Central Committee Member';
    }
    if (activeSection !== party) continue;

    const data = $(card).find('.officeData');
    const fields = data.children();
    const person = fields.first();
    const line = words(person.text());
    if (!line || /\bVacant Seat\b/iu.test(line)) {
      vacant++;
      continue;
    }

    const member = MEMBER_RE.exec(line);
    if (!member?.[1] || member[2] !== partyLetter) continue;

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

    const pid = personId(holder);
    if (seenPeople.has(pid)) duplicatePeople.add(pid);
    seenPeople.add(pid);

    parsed.push({
      heading: activeHeading,
      holder,
      termStart,
      termEnd,
      appointed: Boolean(member[3]),
      quote: [activeHeading, `${holder.full} (${partyLetter})`, dates[1]].join(SEP),
    });
  }

  const candidates: DirectoryRow[] = [];
  for (const item of parsed) {
    if (duplicatePeople.has(personId(item.holder))) continue;
    const row = directoryRow({
      directory: key,
      unit: { state: 'OH', kind: null, name: unitName, county: 'Hardin County' },
      officeTitle: 'County Central Committee Member',
      bodyName,
      seat: 'At-Large',
      holder: item.holder,
      party,
      selection: item.appointed ? 'appointed' : 'elected',
      termStart: item.termStart,
      termEnd: item.termEnd,
      sourceUrl: HARDIN_URL,
      quote: item.quote,
      readOn: day,
      asOf,
    });
    if (!rowCarriesContact(row)) candidates.push(row);
  }

  const { rows, droppedContact } = cleanRows(candidates);
  if (!rows.length) return invalid;
  return {
    kind: 'ok',
    directory: key,
    rows,
    counts: countsOf(rows, 2, droppedContact, vacant),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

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

async function readHardinParty(
  ctx: RunContext,
  party: 'democratic' | 'republican',
): Promise<DirectoryRead> {
  const key = party === 'democratic' ? SOURCE_IDS[0] : SOURCE_IDS[1];
  const first = await fetchStreamHtml(ctx, key, HARDIN_URL, 2_000_000);
  if (typeof first !== 'string') return first;
  const form = hardinFormBody(first);
  if (!form) return { kind: 'format', directory: key, url: HARDIN_URL };
  const second = await fetchStreamHtml(ctx, key, HARDIN_URL, 4_000_000, form);
  if (typeof second !== 'string') return second;
  return parseHardinCentralCommittee(second, ctx.today, party);
}

export function readHardinDemocraticCommittee(ctx: RunContext): Promise<DirectoryRead> {
  return readHardinParty(ctx, 'democratic');
}

export function readHardinRepublicanCommittee(ctx: RunContext): Promise<DirectoryRead> {
  return readHardinParty(ctx, 'republican');
}
