// Ohio county boards of elections central committee reports on lookup.boe.ohio.gov
// for Highland and Muskingum counties. Reads only precinct, party, sitting member
// name, and unexpired term dates; drops all contact divs at parse time.
import type { BJurisdiction } from '@citizenrun/shared';
import { load } from 'cheerio';
import type { CheerioAPI } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import type { DirectoryHolder } from '../../stages/local/state.ts';
import {
  HIGHLAND_PRECINCTS,
  MUSKINGUM_PRECINCTS,
  type OhioBatch8Precinct,
} from './oh-party-batch8-maps.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  holderName,
  readFailure,
  rowCarriesContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, FetchFailure } from './types.ts';

export const SOURCE_IDS = ['oh-boe-central-committees-batch8'] as const;

type PartyKey = 'democratic' | 'republican';

export type OhioBatch8Config = DirectorySource & {
  readonly county: string;
  readonly fips: string;
  readonly slug: string;
  readonly categoryValue: string;
  readonly categoryText: string;
  readonly precincts: ReadonlyMap<string, OhioBatch8Precinct>;
  readonly extractHeading: (title: string) => {
    readonly key: string;
    readonly party: PartyKey;
  } | null;
};

function normalizeHighlandLabel(raw: string): string {
  return words(raw)
    .toUpperCase()
    .replace(/\bNORTH EAST\b/gu, 'NORTHEAST')
    .replace(/\bNORTH WEST\b/gu, 'NORTHWEST')
    .replace(/\bSOUTH EAST\b/gu, 'SOUTHEAST')
    .replace(/\bSOUTH WEST\b/gu, 'SOUTHWEST')
    .replace(/\s+VILLAGE$/u, '');
}

function makeConfig(input: {
  readonly fips: string;
  readonly county: string;
  readonly categoryValue?: string;
  readonly categoryText?: string;
  readonly precincts: ReadonlyMap<string, OhioBatch8Precinct>;
  readonly extractHeading: OhioBatch8Config['extractHeading'];
}): OhioBatch8Config {
  const slug = input.county.toLowerCase();
  const categoryValue = input.categoryValue ?? '21';
  const categoryText = input.categoryText ?? 'CENTRAL COMMITTEE MEMBERS';
  return {
    key: 'oh-' + slug + '-central-committee',
    state: 'OH',
    county: input.county,
    fips: input.fips,
    slug,
    categoryValue,
    categoryText,
    precincts: input.precincts,
    extractHeading: input.extractHeading,
    publisher: input.county + ' County Board of Elections',
    name: 'Elected Officials, ' + categoryText,
    url: 'https://lookup.boe.ohio.gov/vtrapp/' + slug + '/cnm.aspx',
    hosts: ['lookup.boe.ohio.gov'],
    form: 'html',
    cadence: 'weekly',
    terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-22' },
    fields: ['officeTitle', 'seat', 'holder', 'party', 'termStart', 'termEnd', 'selection', 'asOf'],
    notes:
      'Current county central committee report on lookup.boe.ohio.gov mapped to reviewed 2020 voting districts. Require exact single-seat precincts and unexpired term dates; drop all contact divs at parse time.',
  };
}

export const ohioBatch8Sources: readonly OhioBatch8Config[] = [
  makeConfig({
    fips: '39071',
    county: 'Highland',
    precincts: HIGHLAND_PRECINCTS,
    extractHeading(title) {
      const m = /^(.+?)\s+(DEMOCRATIC|REPUBLICAN)\s+CENTRAL\s+COMMITTEE$/iu.exec(title);
      if (!m?.[1] || !m[2]) return null;
      const party: PartyKey = m[2].toUpperCase() === 'DEMOCRATIC' ? 'democratic' : 'republican';
      return { key: normalizeHighlandLabel(m[1]), party };
    },
  }),
  makeConfig({
    fips: '39119',
    county: 'Muskingum',
    categoryValue: 'X2',
    categoryText: 'ALL OFFICIALS - INCLUDING CENTRAL COMMITTEE MEMBERS',
    precincts: MUSKINGUM_PRECINCTS,
    extractHeading(title) {
      if (/\bState\s+Central\s+Committee\b/iu.test(title)) return null;
      const m = /^(Democ?ratic|Republican)\s+Central\s+Committee\s*-\s*(.+)$/iu.exec(title);
      if (!m?.[1] || !m[2]) return null;
      const party: PartyKey = /^dem/iu.test(m[1]) ? 'democratic' : 'republican';
      return { key: words(m[2]).toUpperCase(), party };
    },
  }),
];

const sourceByKey = new Map<string, OhioBatch8Config>(ohioBatch8Sources.map((s) => [s.key, s]));

export function ohioBatch8Source(key: string): OhioBatch8Config | undefined {
  return sourceByKey.get(key);
}

const parties: Record<PartyKey, 'Democratic' | 'Republican'> = {
  democratic: 'Democratic',
  republican: 'Republican',
};
const role = 'County Central Committee Member, Precinct ';

function unitName(county: string, party: PartyKey): string {
  return county + ' County ' + parties[party] + ' Party';
}

export function ohioBatch8Title(unit: string, title: string, seat: string | null): string | null {
  return seat && title === role + seat ? unit + ' ' + title : null;
}

const memberPattern =
  /^((?:[\p{L}.’'-]+|["“][\p{L}'’.-]+["”]|['‘][\p{L}'’.-]+['’]|\([\p{L}'’.-]{2,}\))(?: (?:[\p{L}.’'-]+|["“][\p{L}'’.-]+["”]|['‘][\p{L}'’.-]+['’]|\([\p{L}'’.-]{2,}\)))*(?:, (?:Jr\.?|Junior|Sr\.?|Senior|II|III|IV|V|VI))?) \(([DR])\)( \*Appointed\*)?$/u;
const unavailableName =
  /\b(?:vacant|vacancy|unfilled|unknown|resigned|deceased|appointed|disputed|pending|office|address|phone|email|none)\b/iu;

export function ohioBatch8District(row: DirectoryHolder): string | null {
  const source = ohioBatch8Source(row.directory);
  if (!source || !row.name || !row.seat) return null;
  const [rawTitle, memberLine, termDates, ...extra] = row.quote.split(' … ');
  if (!rawTitle || !memberLine || !termDates || extra.length > 0) return null;
  const parsed = source.extractHeading(rawTitle);
  if (!parsed) return null;
  const mapped = source.precincts.get(parsed.key);
  if (!mapped) return null;
  const member = memberPattern.exec(memberLine);
  const partyCode = parsed.party === 'democratic' ? 'D' : 'R';
  if (
    !member ||
    member[1] !== row.name ||
    member[2] !== partyCode ||
    unavailableName.test(row.name) ||
    holderName(row.name)?.full !== row.name ||
    row.unit_name !== unitName(source.county, parsed.party) ||
    row.seat !== mapped.seat ||
    row.office_title !== role + mapped.seat
  ) {
    return null;
  }
  return mapped.district;
}

export function ohioBatch8Unit(
  row: DirectoryHolder,
  units: readonly Pick<BJurisdiction, 'name' | 'state' | 'kind' | 'source_key'>[],
  today: string,
): string | null {
  const source = ohioBatch8Source(row.directory);
  if (
    !source ||
    row.source_url !== source.url ||
    row.unit_kind !== null ||
    !row.seat ||
    row.office_title !== role + row.seat ||
    !row.term_end ||
    !/^\d{4}-\d\d-\d\d$/u.test(row.term_end) ||
    row.term_end <= today ||
    !row.as_of ||
    row.as_of > row.read_on ||
    !(Date.parse(today) - Date.parse(row.as_of) <= 7 * 86_400_000) ||
    (row.term_start !== null && row.term_start > row.as_of) ||
    row.read_on > today ||
    !(Date.parse(today) - Date.parse(row.read_on) <= 7 * 86_400_000) ||
    !ohioBatch8District(row)
  ) {
    return null;
  }
  const party = (['democratic', 'republican'] as const).find(
    (p) => unitName(source.county, p) === row.unit_name,
  );
  if (!party) return null;
  const key = 'party:OH:' + source.fips + ':' + party;
  const found = units.filter(
    (u) =>
      u.kind === 'party' && u.state === 'OH' && u.source_key === key && u.name === row.unit_name,
  );
  return found.length === 1 ? key : null;
}

const hidden = ['__VIEWSTATE', '__VIEWSTATEGENERATOR', '__EVENTVALIDATION'] as const;

function committeeForm($: CheerioAPI, s: OhioBatch8Config, selected: boolean): boolean {
  const form = $('form');
  const select = form.find('select[name="cmbDistrictCat"]');
  const option = select.find('option[value="' + s.categoryValue + '"]');
  return (
    form.length === 1 &&
    form.attr('action') === './cnm.aspx' &&
    form.attr('method')?.toLowerCase() === 'post' &&
    select.length === 1 &&
    option.length === 1 &&
    words(option.text()) === s.categoryText &&
    (!selected || (option.is(':selected') && select.find(':selected').length === 1))
  );
}

export function batch8FormBody(html: string, s: OhioBatch8Config): string | null {
  const $ = load(html);
  if (
    !committeeForm($, s, false) ||
    $('form input[type=radio][name=output][value=rdo_screen]').length !== 1 ||
    $('form input[type=submit][name=btnsubmit][value="Display Officials"]').length !== 1
  ) {
    return null;
  }
  const body = new URLSearchParams();
  for (const name of hidden) {
    const field = $('form input[type=hidden][name="' + name + '"]');
    const value = field.attr('value');
    if (field.length !== 1 || !value) return null;
    body.set(name, value);
  }
  body.set('output', 'rdo_screen');
  body.set('cmbDistrictCat', s.categoryValue);
  body.set('btnsubmit', 'Display Officials');
  return body.toString();
}

function validDay(day: string): boolean {
  return (
    /^20\d\d-\d\d-\d\d$/u.test(day) &&
    Number.isFinite(Date.parse(day)) &&
    new Date(day).toISOString().slice(0, 10) === day
  );
}

function parseDate(raw: string): string | null {
  const [, m, d, y] = /^(\d{1,2})\/(\d{1,2})\/((?:20)?\d\d)$/u.exec(raw) ?? [];
  if (!m || !d || !y) return null;
  const day = y.padStart(4, '20') + '-' + m.padStart(2, '0') + '-' + d.padStart(2, '0');
  return validDay(day) ? day : null;
}

export function parseOhioBatch8(s: OhioBatch8Config, html: string, day: string): DirectoryRead {
  const { key: directory, url } = s;
  const invalid = { kind: 'format', directory, url } as const;
  if (!validDay(day)) return invalid;

  const $ = load(html);
  const cards = $('.officeWrap');
  const stamps = [
    ...words($('body').text()).matchAll(
      /The Elected Official Information was last updated: (\d\d?\/\d\d?\/(?:20)?\d\d) (?:0?[1-9]|1[0-2]):[0-5]\d:[0-5]\d [AP]M/gu,
    ),
  ];
  const asOf = parseDate(stamps[0]?.[1] ?? '');
  if (
    !committeeForm($, s, true) ||
    stamps.length !== 1 ||
    !asOf ||
    asOf > day ||
    Date.parse(day) - Date.parse(asOf) > 7 * 86_400_000 ||
    cards.length === 0
  ) {
    return invalid;
  }

  const seen = new Set<string>();
  const accepted = new Map<string, DirectoryRow>();
  let relevant = 0;
  let vacant = 0;

  for (const card of cards.toArray()) {
    const heading = $(card).find('.officeHeader h2');
    const labelEl = heading.find('span');
    const title = words(labelEl.text());
    const parsed = sourceHeadingOrNull(s, title);
    const mapped = parsed ? s.precincts.get(parsed.key) : undefined;
    if (!parsed || !mapped) continue;

    relevant++;
    const id = parsed.party + ':' + mapped.district;
    if (seen.has(id)) {
      accepted.delete(id);
      continue;
    }
    seen.add(id);

    const header = words(heading.text());
    if (/\bVacanc(?:y|ies):\s*[1-9]/iu.test(header)) {
      vacant++;
      continue;
    }

    const data = $(card).find('.officeData');
    const fields = data.children();
    const person = fields.first();
    const line = words(person.text());
    if (
      heading.length !== 1 ||
      labelEl.length !== 1 ||
      !header.startsWith(title) ||
      !/^\((?:2|4) Year Term\) Total Seats:\s*1$/u.test(header.slice(title.length).trim()) ||
      data.length !== 1 ||
      fields.length !== 4 ||
      person.children().length !== 0
    ) {
      continue;
    }

    const member = memberPattern.exec(line);
    const name = member?.[1] ?? '';
    const dates =
      /^(Commences: (\d\d?\/\d\d?\/20\d\d) Expires: (\d\d?\/\d\d?\/20\d\d)) Next Election: \d\d?\/\d\d?\/20\d\d$/iu.exec(
        words(fields.last().text()),
      );
    const termStart = parseDate(dates?.[2] ?? '');
    const termEnd = parseDate(dates?.[3] ?? '');
    const holder = holderName(name);
    const expectedCode = parsed.party === 'democratic' ? 'D' : 'R';
    if (
      !member ||
      member[2] !== expectedCode ||
      unavailableName.test(name) ||
      !holder?.first ||
      !holder.last ||
      holder.full !== name ||
      !dates?.[1] ||
      !termStart ||
      !termEnd ||
      termStart > asOf ||
      termEnd <= day ||
      Date.parse(termEnd) - Date.parse(termStart) > 1465 * 86_400_000
    ) {
      continue;
    }

    const appointed = Boolean(member[3]);
    const row = directoryRow({
      directory,
      unit: {
        state: 'OH',
        kind: null,
        name: unitName(s.county, parsed.party),
        county: s.county + ' County',
      },
      holder,
      seat: mapped.seat,
      officeTitle: role + mapped.seat,
      party: parties[parsed.party],
      selection: appointed ? 'appointed' : null,
      termStart: appointed ? null : termStart,
      termEnd,
      sourceUrl: url,
      quote: [title, line, dates[1]].join(' … '),
      readOn: day,
      asOf,
    });
    if (!rowCarriesContact(row)) accepted.set(id, row);
  }

  const { rows, droppedContact } = cleanRows([...accepted.values()]);
  if (!rows.length && relevant !== vacant) return invalid;
  return {
    kind: 'ok',
    directory,
    rows,
    counts: countsOf(rows, 2, droppedContact, Math.max(0, relevant - rows.length - vacant)),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

function sourceHeadingOrNull(s: OhioBatch8Config, title: string) {
  return title ? s.extractHeading(title) : null;
}

async function fetchScreen(
  ctx: RunContext,
  s: OhioBatch8Config,
  form?: string,
): Promise<{ kind: 'ok'; html: string } | FetchFailure> {
  const { url } = s;
  const chunks: Uint8Array[] = [];
  const result = await ctx.fetcher.stream(
    {
      url,
      class: 'adapter',
      transientStream: true,
      state: 'OH',
      maxBytes: 8_000_000,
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
  const title = words($('title').text()).replace(/\s*,\s*Ohio$/u, '');
  if (
    title !== 'Elected Officials - ' + s.county ||
    $('a')
      .toArray()
      .some((a) => /\b(?:terms|use policy|conditions)\b/iu.test($(a).text()))
  ) {
    return { kind: 'refused', url, status: 200 };
  }
  return { kind: 'ok', html };
}

export async function readOhioBatch8(ctx: RunContext, s: OhioBatch8Config): Promise<DirectoryRead> {
  const { key: directory, url } = s;
  if (!ohioBatch8Sources.includes(s)) return { kind: 'not_found', directory, url };
  const first = await fetchScreen(ctx, s);
  if (first.kind !== 'ok') return readFailure(directory, first);
  const form = batch8FormBody(first.html, s);
  if (!form) return { kind: 'format', directory, url };
  const result = await fetchScreen(ctx, s, form);
  if (result.kind !== 'ok') return readFailure(directory, result);
  return parseOhioBatch8(s, result.html, ctx.today);
}
