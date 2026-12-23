// Ohio county boards of elections central committee reports on lookup.boe.ohio.gov
// for Auglaize, Carroll, Clinton, Erie, Fayette, Fulton, Guernsey, Hocking, Holmes,
// Monroe, Noble, Paulding, Pike, Seneca, Union, Van Wert, and Washington counties.
// Reads only precinct, party, sitting member name, and term dates; drops all contact divs.
import { load } from 'cheerio';
import type { CheerioAPI } from 'cheerio';
import type { BJurisdiction } from '@citizenrun/shared';
import type { RunContext } from '../../lib/runner.ts';
import type { DirectoryHolder } from '../../stages/local/state.ts';
import {
  AUGLAIZE_PRECINCTS,
  CARROLL_PRECINCTS,
  CLINTON_PRECINCTS,
  ERIE_PRECINCTS,
  FAYETTE_PRECINCTS,
  FULTON_PRECINCTS,
  GUERNSEY_PRECINCTS,
  HOCKING_PRECINCTS,
  HOLMES_PRECINCTS,
  MONROE_PRECINCTS,
  NOBLE_PRECINCTS,
  PAULDING_PRECINCTS,
  PIKE_PRECINCTS,
  SENECA_PRECINCTS,
  UNION_PRECINCTS,
  VAN_WERT_PRECINCTS,
  WASHINGTON_PRECINCTS,
  type Batch7Precinct,
} from './oh-party-batch7-maps.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  holderName,
  readFailure,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, FetchFailure } from './types.ts';

export const SOURCE_IDS = ['oh-boe-central-committees-batch7'] as const;

type PartyKey = 'democratic' | 'republican';

export type OhioBatch7Config = DirectorySource & {
  readonly county: string;
  readonly fips: string;
  readonly slug: string;
  readonly categoryValue: string;
  readonly categoryText: string;
  readonly pairedPartyInMember: boolean;
  readonly precincts: ReadonlyMap<string, Batch7Precinct>;
  readonly extractHeading: (title: string) => {
    readonly key: string;
    readonly party: PartyKey | null;
  } | null;
};

function makeConfig(input: {
  readonly fips: string;
  readonly county: string;
  readonly slug?: string;
  readonly categoryValue?: string;
  readonly categoryText?: string;
  readonly pairedPartyInMember?: boolean;
  readonly precincts: ReadonlyMap<string, Batch7Precinct>;
  readonly extractHeading: OhioBatch7Config['extractHeading'];
}): OhioBatch7Config {
  const slug = input.slug ?? input.county.toLowerCase().replace(/\s+/gu, '');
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
    pairedPartyInMember: input.pairedPartyInMember ?? false,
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
      'Current county central committee report mapped to reviewed 2020 voting districts. Require an exact single-seat precinct and current term dates; drop all contact fields at parse.',
  };
}

function partyOf(token: string): PartyKey | null {
  const upper = token.toUpperCase();
  if (
    upper === 'D' ||
    upper === 'DEM' ||
    upper === 'DCC' ||
    upper === 'DEMOCRAT' ||
    upper === 'DEMOCRATIC'
  ) {
    return 'democratic';
  }
  if (upper === 'R' || upper === 'REP' || upper === 'RCC' || upper === 'REPUBLICAN') {
    return 'republican';
  }
  return null;
}

export const ohioBatch7Sources: readonly OhioBatch7Config[] = [
  makeConfig({
    fips: '39011',
    county: 'Auglaize',
    precincts: AUGLAIZE_PRECINCTS,
    extractHeading(title) {
      const m =
        /^(Democratic|Republican)\s*-\s*Member of County Central Committee\s*-\s*(.+)$/iu.exec(
          title,
        );
      if (!m?.[1] || !m[2]) return null;
      const party = partyOf(m[1]);
      return party ? { key: words(m[2]).toUpperCase(), party } : null;
    },
  }),
  makeConfig({
    fips: '39019',
    county: 'Carroll',
    precincts: CARROLL_PRECINCTS,
    extractHeading(title) {
      const m = /^PRECINCT CENTRAL COMMITTEE\s*-\s*(DEMOCRAT|REPUBLICAN)\s*-\s*(.+)$/iu.exec(title);
      if (!m?.[1] || !m[2]) return null;
      const party = partyOf(m[1]);
      return party ? { key: words(m[2]).toUpperCase(), party } : null;
    },
  }),
  makeConfig({
    fips: '39027',
    county: 'Clinton',
    precincts: CLINTON_PRECINCTS,
    extractHeading(title) {
      const m = /^PCT\s+\d+:\s*(.+?)\s*-\s*(Democratic|Republican)\s+Central Committee$/iu.exec(
        title,
      );
      if (!m?.[1] || !m[2]) return null;
      const party = partyOf(m[2]);
      return party ? { key: words(m[1]).toUpperCase(), party } : null;
    },
  }),
  makeConfig({
    fips: '39043',
    county: 'Erie',
    precincts: ERIE_PRECINCTS,
    extractHeading(title) {
      const m = /^\d{4}\s+(.+?)\/\s*(DEMOCRATIC|REPUBLICAN)\s+COUNTY CENTRAL COMMITTEE0?$/iu.exec(
        title,
      );
      if (!m?.[1] || !m[2]) return null;
      const party = partyOf(m[2]);
      return party ? { key: words(m[1]).toUpperCase(), party } : null;
    },
  }),
  makeConfig({
    fips: '39047',
    county: 'Fayette',
    precincts: FAYETTE_PRECINCTS,
    extractHeading(title) {
      const m = /^(.+?)\s*\((D|R)\)\s*CENTRAL COMM$/iu.exec(title);
      if (!m?.[1] || !m[2]) return null;
      const party = partyOf(m[2]);
      return party ? { key: words(m[1]).toUpperCase(), party } : null;
    },
  }),
  makeConfig({
    fips: '39051',
    county: 'Fulton',
    precincts: FULTON_PRECINCTS,
    extractHeading(title) {
      const m = /^(.+?)\s+(DEM|REP)\s+CC$/iu.exec(title);
      if (!m?.[1] || !m[2]) return null;
      const party = partyOf(m[2]);
      return party ? { key: words(m[1]).toUpperCase(), party } : null;
    },
  }),
  makeConfig({
    fips: '39059',
    county: 'Guernsey',
    precincts: GUERNSEY_PRECINCTS,
    extractHeading(title) {
      const m = /^(.+?)\s+CENTRAL COMM\.?\s+(DEM|REP)$/iu.exec(title);
      if (!m?.[1] || !m[2]) return null;
      const party = partyOf(m[2]);
      return party ? { key: words(m[1]).toUpperCase(), party } : null;
    },
  }),
  makeConfig({
    fips: '39073',
    county: 'Hocking',
    precincts: HOCKING_PRECINCTS,
    extractHeading(title) {
      const m = /^(DEMOCRAT(?:IC)?|REPUBLICAN)\s+CENTRAL COMMITTEE\s+(.+)$/iu.exec(title);
      if (!m?.[1] || !m[2]) return null;
      const party = partyOf(m[1]);
      return party ? { key: words(m[2]).toUpperCase(), party } : null;
    },
  }),
  makeConfig({
    fips: '39075',
    county: 'Holmes',
    precincts: HOLMES_PRECINCTS,
    extractHeading(title) {
      const m = /^(.+?)\s+(DEM|REP)\s+Member of County Central Committee$/iu.exec(title);
      if (!m?.[1] || !m[2]) return null;
      const party = partyOf(m[2]);
      return party ? { key: words(m[1]).toUpperCase(), party } : null;
    },
  }),
  makeConfig({
    fips: '39111',
    county: 'Monroe',
    precincts: MONROE_PRECINCTS,
    extractHeading(title) {
      const m = /^Member of County Central Committee\s*-\s*(Dem|Rep)\s*-\s*(.+)$/iu.exec(title);
      if (!m?.[1] || !m[2]) return null;
      const party = partyOf(m[1]);
      return party ? { key: words(m[2]).toUpperCase(), party } : null;
    },
  }),
  makeConfig({
    fips: '39121',
    county: 'Noble',
    precincts: NOBLE_PRECINCTS,
    extractHeading(title) {
      const m =
        /^(.+?)\s+PRECINCT CENTRAL COMMITT?EE(?:\s+MEMBER)?\s*-\s*(DEMOCRAT|REPUBLICAN)$/iu.exec(
          title,
        );
      if (!m?.[1] || !m[2]) return null;
      const party = partyOf(m[2]);
      return party ? { key: words(m[1]).toUpperCase(), party } : null;
    },
  }),
  makeConfig({
    fips: '39125',
    county: 'Paulding',
    precincts: PAULDING_PRECINCTS,
    extractHeading(title) {
      const m = /^(.+?)\s+(DCC|RCC)$/iu.exec(title);
      if (!m?.[1] || !m[2]) return null;
      const party = partyOf(m[2]);
      return party ? { key: words(m[1]).toUpperCase(), party } : null;
    },
  }),
  makeConfig({
    fips: '39131',
    county: 'Pike',
    precincts: PIKE_PRECINCTS,
    extractHeading(title) {
      const m = /^(.+?)\s+(DEM|REP)\s+CENTRAL COMM$/iu.exec(title);
      if (!m?.[1] || !m[2]) return null;
      const party = partyOf(m[2]);
      return party ? { key: words(m[1]).toUpperCase(), party } : null;
    },
  }),
  makeConfig({
    fips: '39147',
    county: 'Seneca',
    pairedPartyInMember: true,
    precincts: SENECA_PRECINCTS,
    extractHeading(title) {
      const m = /^Member of County Central Committee\s+(.+)$/iu.exec(title);
      return m?.[1] ? { key: words(m[1]).toUpperCase(), party: null } : null;
    },
  }),
  makeConfig({
    fips: '39159',
    county: 'Union',
    precincts: UNION_PRECINCTS,
    extractHeading(title) {
      const m = /^MEMBER OF COUNTY CENTRAL COMMITTEE\s*-\s*(DEM|REP)\s*-\s*(.+)$/iu.exec(title);
      if (!m?.[1] || !m[2]) return null;
      const party = partyOf(m[1]);
      return party ? { key: words(m[2]).toUpperCase(), party } : null;
    },
  }),
  makeConfig({
    fips: '39161',
    county: 'Van Wert',
    slug: 'vanwert',
    precincts: VAN_WERT_PRECINCTS,
    extractHeading(title) {
      const m = /^(.+?)\s+(DEM|REP)\s+CC$/iu.exec(title);
      if (!m?.[1] || !m[2]) return null;
      const party = partyOf(m[2]);
      return party ? { key: words(m[1]).toUpperCase(), party } : null;
    },
  }),
  makeConfig({
    fips: '39167',
    county: 'Washington',
    precincts: WASHINGTON_PRECINCTS,
    extractHeading(title) {
      const m =
        /^MEMBER OF COUNTY CENTRAL COMMITTEE\s*-\s*(DEMOCRAT|REPUBLICAN)\s*-\s*(.+)$/iu.exec(title);
      if (!m?.[1] || !m[2]) return null;
      const party = partyOf(m[1]);
      return party ? { key: words(m[2]).toUpperCase(), party } : null;
    },
  }),
];

const byKey = new Map(ohioBatch7Sources.map((s) => [s.key, s]));
const bySeatByKey = new Map(
  ohioBatch7Sources.map((s) => [
    s.key,
    new Map([...s.precincts.values()].map((p) => [p.seat, p.district])),
  ]),
);

export function ohioBatch7Source(key: string): OhioBatch7Config | undefined {
  return byKey.get(key);
}

const PARTIES: Record<PartyKey, string> = {
  democratic: 'Democratic',
  republican: 'Republican',
};
const ROLE = 'County Central Committee Member, Precinct ';
const HIDDEN = ['__VIEWSTATE', '__VIEWSTATEGENERATOR', '__EVENTVALIDATION'] as const;

function unitName(s: OhioBatch7Config, p: PartyKey): string {
  return s.county + ' County ' + PARTIES[p] + ' Party';
}

function validDay(day: string): boolean {
  return (
    /^20\d\d-\d\d-\d\d$/u.test(day) &&
    Number.isFinite(Date.parse(day)) &&
    new Date(day).toISOString().slice(0, 10) === day
  );
}

function parseUsDate(raw: string): string | null {
  const [, m, d, y] = /^(\d{1,2})\/(\d{1,2})\/((?:20)?\d\d)$/u.exec(raw) ?? [];
  if (!m || !d || !y) return null;
  const day = y.padStart(4, '20') + '-' + m.padStart(2, '0') + '-' + d.padStart(2, '0');
  return validDay(day) ? day : null;
}

function hasCommitteeForm($: CheerioAPI, s: OhioBatch7Config, selected: boolean): boolean {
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

export function batch7FormBody(html: string, s: OhioBatch7Config): string | null {
  const $ = load(html);
  if (
    !hasCommitteeForm($, s, false) ||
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
  body.set('cmbDistrictCat', s.categoryValue);
  body.set('btnsubmit', 'Display Officials');
  return body.toString();
}

const MEMBER_RE =
  /^((?:[\p{L}.’'-]+|["“][\p{L}'’.-]+["”]|['‘][\p{L}'’.-]+['’]|\([\p{L}'’.-]{2,}\))(?: (?:[\p{L}.’'-]+|["“][\p{L}'’.-]+["”]|['‘][\p{L}'’.-]+['’]|\([\p{L}'’.-]{2,}\)))*(?:, (?:Jr\.?|Junior|Sr\.?|Senior|II|III|IV|V|VI))?) \(([DR])\)( \*Appointed\*)?$/u;

const NON_INCUMBENT =
  /\b(?:vacant|vacancy|unfilled|unknown|resigned|deceased|appointed|disputed|pending|office|address|phone|email|none)\b/iu;

export function parseOhioBatch7(html: string, day: string, s: OhioBatch7Config): DirectoryRead {
  const { key: directory, url } = s;
  const invalid = { kind: 'format', directory, url } as const;
  const $ = load(html);
  const titleText = words($('title').text()).replace(/\s*,\s*Ohio,?$/iu, '');
  if (
    titleText !== 'Elected Officials - ' + s.county ||
    $('a')
      .toArray()
      .some((a) => /\b(?:terms|use policy|conditions)\b/iu.test($(a).text()))
  ) {
    return { kind: 'refused', directory, url, status: 200 };
  }

  const cards = $('.officeWrap');
  const stamps = [
    ...words($('body').text()).matchAll(
      /The Elected Official Information was last updated: (\d\d?\/\d\d?\/(?:20)?\d\d) (?:0?[1-9]|1[0-2]):[0-5]\d:[0-5]\d [AP]M/gu,
    ),
  ];
  const asOf = parseUsDate(stamps[0]?.[1] ?? '');
  if (
    !hasCommitteeForm($, s, true) ||
    !validDay(day) ||
    stamps.length !== 1 ||
    !asOf ||
    asOf > day ||
    Date.parse(day) - Date.parse(asOf) > 7 * 86_400_000 ||
    cards.length === 0
  ) {
    return invalid;
  }

  type ParsedCard = {
    readonly party: PartyKey;
    readonly target: Batch7Precinct;
    readonly name: string;
    readonly termStart: string;
    readonly termEnd: string;
    readonly appointed: boolean;
    readonly quote: string;
  };

  const seenSeats = new Set<string>();
  const duplicateSeats = new Set<string>();
  const precinctCardCounts = new Map<string, number>();
  const parsed: ParsedCard[] = [];
  let vacant = 0;

  for (const card of cards.toArray()) {
    const heading = $(card).find('.officeHeader h2');
    const label = heading.find('span');
    const title = words(label.text());
    const data = $(card).find('.officeData');
    const fields = data.children();
    const person = fields.first();
    const line = words(person.text());

    const extracted = s.extractHeading(title);
    const target = extracted ? s.precincts.get(extracted.key) : undefined;
    if (!extracted || !target) continue;

    if (s.pairedPartyInMember) {
      precinctCardCounts.set(target.seat, (precinctCardCounts.get(target.seat) ?? 0) + 1);
    }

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
    const memberParty = member?.[2] ? partyOf(member[2]) : null;
    const party = extracted.party ?? memberParty;
    if (!member || !memberParty || !party || memberParty !== party) continue;

    const seatId = party + ':' + target.seat;
    if (seenSeats.has(seatId)) {
      duplicateSeats.add(seatId);
      continue;
    }
    seenSeats.add(seatId);

    const name = member[1] ?? '';
    const dates =
      /^(Commences: (\d\d?\/\d\d?\/20\d\d) Expires: (\d\d?\/\d\d?\/20\d\d))(?:\s+Next Election: \d\d?\/\d\d?\/20\d\d)?$/iu.exec(
        words(fields.last().text()),
      );
    const termStart = parseUsDate(dates?.[2] ?? '');
    const termEnd = parseUsDate(dates?.[3] ?? '');
    const holder = holderName(name);
    if (
      !holder?.first ||
      !holder.last ||
      holder.full !== name ||
      NON_INCUMBENT.test(name) ||
      !dates ||
      !termStart ||
      !termEnd ||
      termStart > asOf ||
      termEnd <= day ||
      Date.parse(termEnd) - Date.parse(termStart) > 1500 * 86_400_000
    ) {
      continue;
    }

    parsed.push({
      party,
      target,
      name,
      termStart,
      termEnd,
      appointed: Boolean(member[3]),
      quote: [title, line, dates[1]].join(' … '),
    });
  }

  const candidates: DirectoryRow[] = [];
  for (const item of parsed) {
    if (duplicateSeats.has(item.party + ':' + item.target.seat)) continue;
    if (s.pairedPartyInMember && (precinctCardCounts.get(item.target.seat) ?? 0) > 2) continue;
    const holder = holderName(item.name);
    if (!holder) continue;
    candidates.push(
      directoryRow({
        directory,
        unit: {
          state: 'OH',
          kind: null,
          name: unitName(s, item.party),
          county: s.county + ' County',
        },
        holder,
        seat: item.target.seat,
        officeTitle: ROLE + item.target.seat,
        party: item.party,
        selection: item.appointed ? 'appointed' : null,
        termStart: item.appointed ? null : item.termStart,
        termEnd: item.termEnd,
        sourceUrl: url,
        quote: item.quote,
        readOn: day,
        asOf,
      }),
    );
  }

  const { rows, droppedContact } = cleanRows(candidates);
  if (!rows.length && cards.length !== vacant) return invalid;
  return {
    kind: 'ok',
    directory,
    rows,
    counts: countsOf(rows, 2, droppedContact, Math.max(0, cards.length - rows.length - vacant)),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

export function ohioBatch7Title(unit: string, title: string, seat: string | null): string | null {
  return seat && title === ROLE + seat ? unit + ' ' + title : null;
}

export function ohioBatch7District(row: DirectoryHolder): string | null {
  const seats = bySeatByKey.get(row.directory);
  return seats && row.seat ? (seats.get(row.seat) ?? null) : null;
}

export function ohioBatch7Unit(
  row: DirectoryHolder,
  units: readonly Pick<BJurisdiction, 'name' | 'state' | 'kind' | 'source_key'>[],
  today: string,
): string | null {
  const s = byKey.get(row.directory);
  if (
    !s ||
    row.source_url !== s.url ||
    row.unit_kind !== null ||
    !row.seat ||
    !ohioBatch7District(row) ||
    row.office_title !== ROLE + row.seat ||
    !row.term_end ||
    !/^\d{4}-\d\d-\d\d$/u.test(row.term_end) ||
    row.term_end <= today ||
    !row.as_of ||
    row.as_of > row.read_on ||
    !(Date.parse(today) - Date.parse(row.as_of) <= 7 * 86_400_000) ||
    (row.term_start != null && row.term_start > row.as_of) ||
    row.read_on > today ||
    !(Date.parse(today) - Date.parse(row.read_on) <= 7 * 86_400_000)
  ) {
    return null;
  }
  const party = (['democratic', 'republican'] as const).find(
    (p) => unitName(s, p) === row.unit_name && row.roster_party === p,
  );
  if (!party) return null;
  const key = 'party:OH:' + s.fips + ':' + party;
  const found = units.filter(
    (u) =>
      u.kind === 'party' && u.state === 'OH' && u.source_key === key && u.name === row.unit_name,
  );
  return found.length === 1 ? key : null;
}

async function fetchScreen(
  ctx: RunContext,
  s: OhioBatch7Config,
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
  return { kind: 'ok', html: new TextDecoder().decode(Buffer.concat(chunks)) };
}

export async function readOhioBatch7(ctx: RunContext, s: OhioBatch7Config): Promise<DirectoryRead> {
  const { key: directory, url } = s;
  if (!ohioBatch7Sources.includes(s)) return { kind: 'not_found', directory, url };
  const first = await fetchScreen(ctx, s);
  if (first.kind !== 'ok') return readFailure(directory, first);
  const form = batch7FormBody(first.html, s);
  if (!form) return { kind: 'format', directory, url };
  const second = await fetchScreen(ctx, s, form);
  if (second.kind !== 'ok') return readFailure(directory, second);
  return parseOhioBatch7(second.html, ctx.today, s);
}
