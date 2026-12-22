import { nameKey } from '@citizenrun/shared';
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import {
  countsOf,
  directoryRow,
  failureOf,
  holderName,
  readFailure,
  rowCarriesContact,
  words,
  type DirectoryRead,
  type DirectoryRow,
} from './types.ts';

const root = 'https://www.coloradojudicial.gov';
export const CO_COURTS = { key: 'co-courts', url: root + '/trial-courts-district' };
// The 2026 retention cycle changes terms on the second Tuesday in January.
// Do not bridge turnover with a prior observation or claim who was retained.
export const coPeriod = (day: string) =>
  day >= '2026-12-20' && day < '2028-01-01' && day !== '2027-01-12';

// The public Trial Courts by District county list, checked against Colorado's
// template (C.R.S. Title 13). Denver's separate county court is outside it.
const districts = [
  'First|08047:Gilpin|08059:Jefferson',
  'Second|08031:Denver',
  'Third|08055:Huerfano|08071:Las Animas',
  'Fourth|08041:El Paso|08119:Teller',
  'Fifth|08019:Clear Creek|08037:Eagle|08065:Lake|08117:Summit',
  'Sixth|08007:Archuleta|08067:La Plata|08111:San Juan',
  'Seventh|08029:Delta|08051:Gunnison|08053:Hinsdale|08085:Montrose|08091:Ouray|08113:San Miguel',
  'Eighth|08057:Jackson|08069:Larimer',
  'Ninth|08045:Garfield|08097:Pitkin|08103:Rio Blanco',
  'Tenth|08101:Pueblo',
  'Eleventh|08015:Chaffee|08027:Custer|08043:Fremont|08093:Park',
  'Twelfth|08003:Alamosa|08021:Conejos|08023:Costilla|08079:Mineral|08105:Rio Grande|08109:Saguache',
  'Thirteenth|08063:Kit Carson|08075:Logan|08087:Morgan|08095:Phillips|08115:Sedgwick|08121:Washington|08125:Yuma',
  'Fourteenth|08049:Grand|08081:Moffat|08107:Routt',
  'Fifteenth|08009:Baca|08017:Cheyenne|08061:Kiowa|08099:Prowers',
  'Sixteenth|08011:Bent|08025:Crowley|08089:Otero',
  'Seventeenth|08001:Adams|08014:Broomfield',
  'Eighteenth|08005:Arapahoe',
  'Nineteenth|08123:Weld',
  'Twentieth|08013:Boulder',
  'Twenty-First|08077:Mesa',
  'Twenty-Second|08033:Dolores|08083:Montezuma',
  'Twenty-Third|08035:Douglas|08039:Elbert|08073:Lincoln',
];
export const coPages = districts.flatMap((entry, i) => {
  const [ordinal = '', ...counties] = entry.split('|'),
    number = i + 1;
  const suffix =
    ({ 1: 'st', 2: 'nd', 3: 'rd', 21: 'st', 22: 'nd', 23: 'rd' } as Record<number, string>)[
      number
    ] ?? 'th';
  return counties.map((pair) => {
    const fips = pair.slice(0, 5),
      county = pair.slice(6),
      denver = county === 'Denver';
    const label = denver ? 'Denver District Court' : county + ' County';
    const slug = county.toLowerCase().replace(/ /g, '-') + (denver ? '-district' : '-county');
    const base = root + '/courts/trial-courts/' + slug;
    return {
      county,
      fips,
      label,
      heading: (county === 'Clear Creek' ? county : label) + ' Judges and Staff',
      base,
      number,
      area: ordinal + ' Judicial District',
      district: String(number) + suffix + ' Judicial District',
      url:
        base +
        '/' +
        (county === 'Clear Creek' ? 'clear-creek' : slug + (denver ? '-court' : '')) +
        '-judges-and-staff',
    };
  });
});
export type CoPage = (typeof coPages)[number];
export function coIndex(html: string) {
  const $ = load(html),
    seen = new Set(
      $('main a[href]')
        .toArray()
        .map((e) => URL.parse($(e).attr('href') ?? '', root)?.href),
    );
  return coPages.every((p) => seen.has(p.base));
}

const district =
  /^(?:Chief District Court Judge|District Judge|Water Judge, District Court Judge|District Court (?:Chief )?Judge(?:,(?: (?:Water Judge|District Court Judge))?)?)$/;
export function coMember(page: CoPage, title: string, full: string, day: string) {
  const county = title === 'County Court Judge' || title === 'County Court Judge, Magistrate';
  if (!coPeriod(day) || (county ? page.county === 'Denver' : !district.test(title))) return null;
  const p = holderName(full);
  if (
    !p?.first ||
    !p.last ||
    p.full !== full ||
    !nameKey(p.first, p.last) ||
    !/^[\p{L} .’'"“”-]+(?:, (?:Jr\.?|Sr\.?|II|III|IV|V))?$/iu.test(full) ||
    /\b(?:senior|assigned|retir\w*|emeritus|vacan\w*|prior|acting|interim|temporary|former|deceased|resigned|pending|judge|magistrate|clerk|counsel|administrative|court|district|president|honorable|office|staff|tbd|unknown|contact|candidate|elect|bailiff|assistant|probation|pro tem|chief)\b/iu.test(
      full,
    )
  )
    return null;

  const row = directoryRow({
    directory: CO_COURTS.key,
    unit: { state: 'CO', name: page.county, kind: 'county', county: null },
    officeTitle: title,
    bodyName: county ? 'County Court' : 'District Court',
    seat: page.district,
    holder: p,
    readOn: day,
    sourceUrl: page.url,
    quote: [page.heading, full, title, page.district].join(' … '),
  });
  return rowCarriesContact(row) ? null : row;
}

export function coCourtRows(html: string, page: CoPage, day: string) {
  const $ = load(html, { sourceCodeLocationInfo: true }),
    main = $('main');
  if (
    !coPeriod(day) ||
    main.length !== 1 ||
    !main[0]?.sourceCodeLocation?.endTag ||
    main.find('h2').filter((_, e) => words($(e).text()) === page.heading).length !== 1
  )
    return null;
  const rows: DirectoryRow[] = [],
    invalid = new Set<string>(),
    seen = new Set<string>();
  for (const el of main.find('article.node--type-contact').toArray()) {
    const card = $(el);
    const titles = card.find('.field--name-field-contact-title');
    const title = words(titles.text());
    if (!/\bjudge\b/i.test(title)) continue;
    const group = title.startsWith('County ') ? 'County Court' : 'District Court';
    const name = card.find('h3 .field--name-title');
    const d = card.find('.field--name-field-district .field__item');
    const counties = card
      .find('.field--name-field-county .field__item')
      .toArray()
      .map((e) => words($(e).text()));
    const row = coMember(page, title, words(name.text()), day);
    const id = row?.holder && nameKey(row.holder.first, row.holder.last);
    if (
      !row ||
      !id ||
      seen.has(id) ||
      titles.length !== 1 ||
      name.length !== 1 ||
      d.length !== 1 ||
      words(d.text()) !== page.district ||
      !counties.includes(page.label) ||
      (group === 'County Court' && counties.length !== 1) ||
      card.closest('[hidden],[aria-hidden=true]').length ||
      card.find('[hidden],[aria-hidden=true]').length
    ) {
      invalid.add(group);
      continue;
    }
    seen.add(id);
    rows.push(row);
  }
  return rows.filter((r) => r.bodyName && !invalid.has(r.bodyName));
}
async function get(ctx: RunContext, url: string) {
  const chunks: Uint8Array[] = [];
  const response = await ctx.fetcher.stream(
    {
      url,
      class: 'adapter',
      state: 'CO',
      maxBytes: 1_000_000,
      transientStream: true,
      followRedirect: () => false,
    },
    async (body) => {
      for await (const c of body) {
        if (!(c instanceof Uint8Array)) return 'abort';
        chunks.push(c);
      }
      return 'done';
    },
  );
  if (response.kind !== 'streamed') return failureOf(url, response);
  if (response.aborted || response.status !== 200 || response.finalUrl !== url)
    return { kind: 'fetch_error', url } as const;
  return Buffer.concat(chunks).toString('utf8');
}
export async function readCoCourts(ctx: RunContext): Promise<DirectoryRead> {
  const { key: directory, url } = CO_COURTS;
  if (!coPeriod(ctx.today)) return { kind: 'not_found', directory, url };
  const index = await get(ctx, url);
  if (typeof index !== 'string') return readFailure(directory, index);
  if (!coIndex(index)) return { kind: 'format', directory, url };
  const rows: DirectoryRow[] = [];
  const failed: string[] = [];
  let errors = 0;
  const stop = Date.now() + 10 * 60 * 1000;
  for (const page of coPages) {
    if (Date.now() >= stop) return { kind: 'deferred', directory };
    const html = await get(ctx, page.url);
    if (typeof html !== 'string') {
      if (html.kind !== 'fetch_error' || ++errors > 2) return readFailure(directory, html);
      failed.push(page.url);
      continue;
    }
    const group = coCourtRows(html, page, ctx.today);
    if (!group?.length) failed.push(page.url);
    else rows.push(...group);
  }
  if (rows.length < 150) return { kind: 'format', directory, url };
  return {
    kind: 'ok',
    directory,
    rows,
    counts: countsOf(rows, 65, 0, failed.length),
    refused: [],
    failed,
    unreadLines: [],
  };
}
