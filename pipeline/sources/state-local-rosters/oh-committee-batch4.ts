// Public Elected Officials > Central Committee Members screens on lookup.boe.ohio.gov
// for 13 Ohio counties whose board precinct labels map one-to-one onto reviewed 2020
// voting districts. Read only the public officials screen without storing raw reports
// or retaining contact fields.
import type { BJurisdiction } from '@citizenrun/shared';
import { load } from 'cheerio';
import type { CheerioAPI } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import type { DirectoryHolder } from '../../stages/local/state.ts';
import { ohioBatch4Maps } from './oh-committee-batch4-maps.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, FetchFailure } from './types.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  holderName,
  readFailure,
  words,
} from './types.ts';

type Party = 'democratic' | 'republican';

export const SOURCE_IDS = ['oh-boe-central-committee-batch4'] as const;

type CountySpec = {
  readonly fips: string;
  readonly county: string;
  readonly pageTitle?: string;
  readonly parseTitle: (title: string) => { party: Party; label: string } | null;
};

function partyOf(token: string): Party | null {
  switch (token) {
    case 'DEM':
    case 'DEMOCRAT':
    case 'DEMOCRATIC':
      return 'democratic';
    case 'REP':
    case 'REPUBLICAN':
      return 'republican';
    default:
      return null;
  }
}

function prefixTitle(re: RegExp) {
  return (title: string) => {
    const [, token, label] = re.exec(title) ?? [];
    const party = token ? partyOf(token) : null;
    return party && label ? { party, label } : null;
  };
}

function suffixTitle(re: RegExp) {
  return (title: string) => {
    const [, label, token] = re.exec(title) ?? [];
    const party = token ? partyOf(token) : null;
    return party && label ? { party, label } : null;
  };
}

const countySpecs: readonly CountySpec[] = [
  {
    fips: '39005',
    county: 'Ashland',
    parseTitle: suffixTitle(/^(.+) - (DEM|REP) CENTRAL COMM$/u),
  },
  {
    fips: '39021',
    county: 'Champaign',
    parseTitle: suffixTitle(/^(.+) (DEM|REP) CENTRAL COMMITTEE$/u),
  },
  {
    fips: '39037',
    county: 'Darke',
    parseTitle: suffixTitle(/^(.+) - (DEM|REP) CENTRAL COMM$/u),
  },
  {
    fips: '39039',
    county: 'Defiance',
    parseTitle: prefixTitle(/^(DEM|REP) CENTRAL COMM (.+)$/u),
  },
  {
    fips: '39053',
    county: 'Gallia',
    parseTitle: suffixTitle(/^(.+) (DEM|REP) CENTRAL COMM$/u),
  },
  {
    fips: '39055',
    county: 'Geauga',
    parseTitle: suffixTitle(/^(.+) (DEMOCRATIC|REPUBLICAN) CENTRAL COMMITTEE$/u),
  },
  {
    fips: '39067',
    county: 'Harrison',
    parseTitle: suffixTitle(/^(.+) (DEMOCRATIC|REPUBLICAN) CENTRAL COMMITTEE$/u),
  },
  {
    fips: '39079',
    county: 'Jackson',
    parseTitle: prefixTitle(/^MEMBER OF COUNTY CENTRAL COMMITTEE, (DEM|REP) (.+)$/u),
  },
  {
    fips: '39103',
    county: 'Medina',
    parseTitle: prefixTitle(/^(DEM|REP) CENTRAL COMMITTEE (.+)$/u),
  },
  {
    fips: '39113',
    county: 'Montgomery',
    parseTitle: prefixTitle(/^(DEMOCRATIC|REPUBLICAN) CENTRAL COMMITTEE (.+)$/u),
  },
  {
    fips: '39135',
    county: 'Preble',
    pageTitle: 'Elected Officials - Preble Office',
    parseTitle: prefixTitle(/^CENTRAL COMMITTEE - (DEMOCRAT|REPUBLICAN)-+(.+)$/u),
  },
  {
    fips: '39139',
    county: 'Richland',
    parseTitle: suffixTitle(/^(.+) (DEM|REP) CC$/u),
  },
  {
    fips: '39149',
    county: 'Shelby',
    parseTitle: prefixTitle(/^MEMBER OF COUNTY CENTRAL COMMITTEE - (DEM|REP) - (.+)$/u),
  },
];

export const ohioBatch4Counties = new Map<string, string>(
  countySpecs.map((spec) => [spec.fips, spec.county]),
);

const specByFips = new Map<string, CountySpec>(countySpecs.map((spec) => [spec.fips, spec]));

export type OhioBatch4Source = DirectorySource & {
  readonly county: string;
  readonly fips: string;
  readonly pageTitle: string;
};

function makeSource(spec: CountySpec): OhioBatch4Source {
  const slug = spec.county.toLowerCase();
  return {
    key: 'oh-' + slug + '-central-committee',
    state: 'OH',
    county: spec.county,
    fips: spec.fips,
    pageTitle: spec.pageTitle ?? 'Elected Officials - ' + spec.county,
    publisher: spec.county + ' County Board of Elections',
    name: 'Elected Officials, Central Committee Members',
    url: 'https://lookup.boe.ohio.gov/vtrapp/' + slug + '/cnm.aspx',
    hosts: ['lookup.boe.ohio.gov'],
    form: 'html',
    cadence: 'weekly',
    terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-22' },
    fields: ['officeTitle', 'seat', 'holder', 'party', 'termStart', 'termEnd', 'selection', 'asOf'],
    notes:
      'Current county central committee report on lookup.boe.ohio.gov. Require a reviewed one-to-one single-seat precinct match and fresh report date. Omit all contact fields and withheld split precincts.',
  };
}

export const ohioBatch4Sources: readonly OhioBatch4Source[] = countySpecs.map(makeSource);

const sourceByKey = new Map<string, OhioBatch4Source>(ohioBatch4Sources.map((s) => [s.key, s]));

export function ohioBatch4Source(key: string): OhioBatch4Source | undefined {
  return sourceByKey.get(key);
}

const parties: Record<Party, 'Democratic' | 'Republican'> = {
  democratic: 'Democratic',
  republican: 'Republican',
};
const role = 'County Central Committee Member, Precinct ';

function unitName(county: string, party: Party) {
  return county + ' County ' + parties[party] + ' Party';
}

export function ohioBatch4Title(unit: string, title: string, seat: string | null) {
  return seat && title === role + seat ? unit + ' ' + title : null;
}

const memberPattern =
  /^((?:[\p{L}.’'-]+|["“][\p{L}'’.-]+["”]|['‘][\p{L}'’.-]+['’]|\([\p{L}'’.-]{2,}\))(?: (?:[\p{L}.’'-]+|["“][\p{L}'’.-]+["”]|['‘][\p{L}'’.-]+['’]|\([\p{L}'’.-]{2,}\)))*(?:, (?:Jr\.?|Junior|Sr\.?|Senior|II|III|IV|V|VI))?) \(([DR])\)( \*Appointed\*)?$/u;
const unavailableName =
  /\b(?:vacant|vacancy|unfilled|unknown|resigned|deceased|appointed|disputed|pending|office|address|phone|email|none)\b/iu;

export function ohioBatch4District(row: DirectoryHolder): string | null {
  const source = ohioBatch4Source(row.directory);
  if (!source || !row.name || !row.seat) return null;
  const spec = specByFips.get(source.fips);
  const map = ohioBatch4Maps.get(source.fips);
  if (!spec || !map) return null;
  const [rawTitle, memberLine, termDates, ...extra] = row.quote.split(' … ');
  if (!rawTitle || !memberLine || !termDates || extra.length > 0) return null;
  const parsedTitle = spec.parseTitle(rawTitle);
  if (!parsedTitle) return null;
  const mapped = map.get(parsedTitle.label);
  if (!mapped) return null;
  const member = memberPattern.exec(memberLine);
  const partyCode = parsedTitle.party === 'democratic' ? 'D' : 'R';
  if (
    !member ||
    member[1] !== row.name ||
    member[2] !== partyCode ||
    unavailableName.test(row.name) ||
    holderName(row.name)?.full !== row.name ||
    row.unit_name !== unitName(source.county, parsedTitle.party) ||
    row.seat !== mapped.seat ||
    row.office_title !== role + mapped.seat
  )
    return null;
  return mapped.district;
}

export function ohioBatch4Unit(
  row: DirectoryHolder,
  units: readonly Pick<BJurisdiction, 'name' | 'state' | 'kind' | 'source_key'>[],
  today: string,
): string | null {
  const source = ohioBatch4Source(row.directory);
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
    !ohioBatch4District(row)
  )
    return null;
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

const category = 'CENTRAL COMMITTEE MEMBERS';
const hidden = ['__VIEWSTATE', '__VIEWSTATEGENERATOR', '__EVENTVALIDATION'] as const;

function committeeForm($: CheerioAPI, selected: boolean): boolean {
  const form = $('form');
  const select = form.find('select[name="cmbDistrictCat"]');
  const option = select.find('option[value="21"]');
  return (
    form.length === 1 &&
    form.attr('action') === './cnm.aspx' &&
    form.attr('method')?.toLowerCase() === 'post' &&
    select.length === 1 &&
    option.length === 1 &&
    words(option.text()) === category &&
    (!selected || (option.is(':selected') && select.find(':selected').length === 1))
  );
}

export function batch4FormBody(html: string): string | null {
  const $ = load(html);
  if (
    !committeeForm($, false) ||
    $('form input[type=radio][name=output][value=rdo_screen]').length !== 1 ||
    $('form input[type=submit][name=btnsubmit][value="Display Officials"]').length !== 1
  )
    return null;
  const body = new URLSearchParams();
  for (const name of hidden) {
    const field = $('form input[type=hidden][name="' + name + '"]');
    const value = field.attr('value');
    if (field.length !== 1 || !value) return null;
    body.set(name, value);
  }
  body.set('output', 'rdo_screen');
  body.set('cmbDistrictCat', '21');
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

export function parseOhioBatch4(s: OhioBatch4Source, html: string, day: string): DirectoryRead {
  const { key: directory, url } = s;
  const invalid = { kind: 'format', directory, url } as const;
  const spec = specByFips.get(s.fips);
  const map = ohioBatch4Maps.get(s.fips);
  if (!spec || !map || !validDay(day)) return invalid;

  const $ = load(html);
  const cards = $('.officeWrap');
  const stamps = [
    ...words($('body').text()).matchAll(
      /The Elected Official Information was last updated: (\d\d?\/\d\d?\/(?:20)?\d\d) (?:0?[1-9]|1[0-2]):[0-5]\d:[0-5]\d [AP]M/gu,
    ),
  ];
  const asOf = parseDate(stamps[0]?.[1] ?? '');
  if (
    !committeeForm($, true) ||
    stamps.length !== 1 ||
    !asOf ||
    asOf > day ||
    Date.parse(day) - Date.parse(asOf) > 7 * 86_400_000 ||
    cards.length === 0
  )
    return invalid;

  const seen = new Set<string>();
  const accepted = new Map<string, DirectoryRow>();
  let vacant = 0;

  for (const card of cards.toArray()) {
    const heading = $(card).find('.officeHeader h2');
    const labelEl = heading.find('span');
    const title = words(labelEl.text());
    const parsedTitle = spec.parseTitle(title);
    const mapped = parsedTitle ? map.get(parsedTitle.label) : undefined;
    if (!parsedTitle || !mapped) continue;

    const id = parsedTitle.party + ':' + mapped.district;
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
    )
      continue;

    const member = memberPattern.exec(line);
    const name = member?.[1] ?? '';
    const dates =
      /^(Commences: (\d\d?\/\d\d?\/20\d\d) Expires: (\d\d?\/\d\d?\/20\d\d)) Next Election: \d\d?\/\d\d?\/20\d\d$/iu.exec(
        words(fields.last().text()),
      );
    const termStart = parseDate(dates?.[2] ?? '');
    const termEnd = parseDate(dates?.[3] ?? '');
    const holder = holderName(name);
    const expectedCode = parsedTitle.party === 'democratic' ? 'D' : 'R';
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
      Date.parse(termEnd) - Date.parse(termStart) > 1462 * 86_400_000
    )
      continue;

    const appointed = Boolean(member[3]);
    accepted.set(
      id,
      directoryRow({
        directory,
        unit: {
          state: 'OH',
          kind: null,
          name: unitName(s.county, parsedTitle.party),
          county: s.county + ' County',
        },
        holder,
        seat: mapped.seat,
        officeTitle: role + mapped.seat,
        party: parties[parsedTitle.party],
        selection: appointed ? 'appointed' : null,
        termStart: appointed ? null : termStart,
        termEnd,
        sourceUrl: url,
        quote: [title, line, dates[1]].join(' … '),
        readOn: day,
        asOf,
      }),
    );
  }

  const { rows, droppedContact } = cleanRows([...accepted.values()]);
  if (!rows.length && cards.length !== vacant) return invalid;
  return {
    kind: 'ok',
    directory,
    rows,
    counts: countsOf(rows, 2, droppedContact, cards.length - rows.length - vacant),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

async function fetchScreen(
  ctx: RunContext,
  s: OhioBatch4Source,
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
  if (result.finalUrl !== url || result.aborted || result.status !== 200)
    return { kind: 'fetch_error', url };
  const html = new TextDecoder().decode(Buffer.concat(chunks));
  const $ = load(html);
  const title = words($('title').text()).replace(/\s*,\s*Ohio$/u, '');
  if (
    title !== s.pageTitle ||
    $('a')
      .toArray()
      .some((a) => /\b(?:terms|use policy|conditions)\b/iu.test($(a).text()))
  )
    return { kind: 'refused', url, status: 200 };
  return { kind: 'ok', html };
}

export async function readOhioBatch4(ctx: RunContext, s: OhioBatch4Source): Promise<DirectoryRead> {
  const { key: directory, url } = s;
  if (!ohioBatch4Sources.includes(s)) return { kind: 'not_found', directory, url };
  const first = await fetchScreen(ctx, s);
  if (first.kind !== 'ok') return readFailure(directory, first);
  const form = batch4FormBody(first.html);
  if (!form) return { kind: 'format', directory, url };
  const result = await fetchScreen(ctx, s, form);
  if (result.kind !== 'ok') return readFailure(directory, result);
  return parseOhioBatch4(s, result.html, ctx.today);
}
